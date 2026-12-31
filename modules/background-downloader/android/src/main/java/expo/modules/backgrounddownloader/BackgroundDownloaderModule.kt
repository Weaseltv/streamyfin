package expo.modules.backgrounddownloader

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

data class DownloadTaskInfo(
  val url: String,
  val destinationPath: String?,
  val itemId: String? = null,
  /** Custom proxy auth headers for a server behind an access gateway. */
  val headers: Map<String, String>? = null
)

private data class QueuedDownload(
  val url: String,
  val destinationPath: String?,
  val itemId: String?,
  val headers: Map<String, String>?
)

class BackgroundDownloaderModule : Module() {
  companion object {
    private const val TAG = "BackgroundDownloader"
  }

  private val context
    get() = requireNotNull(appContext.reactContext)

  @Volatile
  private var _downloadManager: OkHttpDownloadManager? = null

  private fun getDownloadManager(): OkHttpDownloadManager =
    _downloadManager ?: synchronized(this) {
      _downloadManager ?: OkHttpDownloadManager().also { _downloadManager = it }
    }

  /// Guards all mutable download state below. The module is entered from the JS thread (function
  /// bodies) and from OkHttp dispatcher threads (download callbacks); the collections must never
  /// be touched from two of them at once. Methods suffixed `Locked` assume the lock is held.
  private val stateLock = Any()
  private val downloadTasks = mutableMapOf<Int, DownloadTaskInfo>()
  private val downloadQueue = mutableListOf<QueuedDownload>()
  private var taskIdCounter = 1

  @Volatile
  private var downloadService: DownloadService? = null
  @Volatile
  private var serviceBound = false

  private val serviceConnection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
      Log.d(TAG, "Service connected")
      val binder = service as DownloadService.DownloadServiceBinder
      synchronized(stateLock) {
        downloadService = binder.getService()
        serviceBound = true
        // The download this was started for can already have failed.
        if (downloadTasks.isEmpty()) downloadService?.stopDownload()
      }
    }

    override fun onServiceDisconnected(name: ComponentName?) {
      Log.d(TAG, "Service disconnected")
      downloadService = null
      serviceBound = false
    }
  }

  override fun definition() = ModuleDefinition {
    Name("BackgroundDownloader")

    Events(
      "onDownloadProgress",
      "onDownloadComplete",
      "onDownloadError",
      "onDownloadStarted"
    )

    OnCreate {
      Log.d(TAG, "Module created")
    }

    OnDestroy {
      Log.d(TAG, "Module destroyed")
      _downloadManager?.cancelAllDownloads()
      if (serviceBound) {
        try {
          context.unbindService(serviceConnection)
          serviceBound = false
        } catch (e: Exception) {
          Log.e(TAG, "Error unbinding service: ${e.message}")
        }
      }
    }

    // `metadata` carries the iOS Live Activity payload; here only `itemId` is used, echoed back in
    // events so JS can correlate them without a taskId bookkeeping layer. The parameter must exist
    // on both platforms regardless — JS always passes three arguments.
    AsyncFunction("startDownload") { urlString: String, destinationPath: String?, metadata: Map<String, Any?>?, headers: Map<String, String>?, promise: Promise ->
      try {
        val taskId = synchronized(stateLock) {
          startDownloadLocked(urlString, destinationPath, metadata?.get("itemId") as? String, headers)
        }
        promise.resolve(taskId)
      } catch (e: Exception) {
        promise.reject("DOWNLOAD_ERROR", "Failed to start download: ${e.message}", e)
      }
    }

    AsyncFunction("enqueueDownload") { urlString: String, destinationPath: String?, metadata: Map<String, Any?>?, headers: Map<String, String>?, promise: Promise ->
      try {
        Log.d(TAG, "Enqueuing download: url=$urlString")

        val taskId = synchronized(stateLock) {
          val itemId = metadata?.get("itemId") as? String

          // Nothing waiting or running: start now, so a failed start is this call's answer
          if (downloadQueue.isEmpty() && downloadTasks.isEmpty()) {
            startDownloadLocked(urlString, destinationPath, itemId, headers)
          } else {
            downloadQueue.add(
              QueuedDownload(
                url = urlString,
                destinationPath = destinationPath,
                itemId = itemId,
                headers = headers
              )
            )
            Log.d(TAG, "Queue size: ${downloadQueue.size}")
            // Return placeholder taskId for queued items
            -1
          }
        }
        promise.resolve(taskId)
      } catch (e: Exception) {
        promise.reject("DOWNLOAD_ERROR", "Failed to enqueue download: ${e.message}", e)
      }
    }

    Function("cancelDownload") { taskId: Int ->
      Log.d(TAG, "Cancelling download: taskId=$taskId")
      _downloadManager?.cancelDownload(taskId)
      synchronized(stateLock) { finishTaskLocked(taskId) }
    }

    Function("cancelQueuedDownload") { url: String ->
      synchronized(stateLock) {
        // Remove from queue by URL
        downloadQueue.removeAll { queuedItem ->
          queuedItem.url == url
        }
        Log.d(TAG, "Removed queued download: $url, queue size: ${downloadQueue.size}")
      }
    }

    Function("cancelAllDownloads") {
      Log.d(TAG, "Cancelling all downloads")
      _downloadManager?.cancelAllDownloads()
      synchronized(stateLock) {
        downloadTasks.clear()
        downloadQueue.clear()
      }
      stopDownloadService()
    }

    AsyncFunction("getActiveDownloads") { promise: Promise ->
      try {
        // Running and queued are snapshotted under one lock, so an item mid-transition
        // (dequeued and started) can never be missing from both lists.
        val downloads = synchronized(stateLock) {
          val running = downloadTasks.map { (taskId, taskInfo) ->
            val entry = mutableMapOf<String, Any>(
              "taskId" to taskId,
              "url" to taskInfo.url,
              "state" to "running"
            )
            taskInfo.itemId?.let { entry["itemId"] = it }
            taskInfo.destinationPath?.let { entry["destinationPath"] = it }
            entry
          }
          val queued = downloadQueue.map { queuedItem ->
            val entry = mutableMapOf<String, Any>(
              "taskId" to -1,
              "url" to queuedItem.url,
              "state" to "queued"
            )
            queuedItem.itemId?.let { entry["itemId"] = it }
            queuedItem.destinationPath?.let { entry["destinationPath"] = it }
            entry
          }
          running + queued
        }
        promise.resolve(downloads)
      } catch (e: Exception) {
        promise.reject("ERROR", "Failed to get active downloads: ${e.message}", e)
      }
    }
  }

  private fun startDownloadLocked(
    urlString: String,
    destinationPath: String?,
    itemId: String?,
    headers: Map<String, String>? = null
  ): Int {
    val taskId = taskIdCounter++

    if (destinationPath == null) {
      throw IllegalArgumentException("Destination path is required")
    }

    // Start foreground service if not running. Android refuses this while the app is in the
    // background, so it comes before the task exists: a leftover task would block the queue.
    startDownloadService()

    downloadTasks[taskId] = DownloadTaskInfo(
      url = urlString,
      destinationPath = destinationPath,
      itemId = itemId,
      headers = headers
    )
    downloadService?.startDownload()

    Log.d(TAG, "Starting download: taskId=$taskId, url=$urlString")

    // Send started event
    val payload = mutableMapOf<String, Any>(
      "taskId" to taskId,
      "url" to urlString
    )
    itemId?.let { payload["itemId"] = it }
    sendEvent("onDownloadStarted", payload)

    // Start the download with OkHttp
    getDownloadManager().startDownload(
      taskId = taskId,
      url = urlString,
      destinationPath = destinationPath,
      headers = headers,
      onProgress = { bytesWritten, totalBytes ->
        handleProgress(taskId, bytesWritten, totalBytes)
      },
      onComplete = { filePath ->
        handleDownloadComplete(taskId, filePath)
      },
      onError = { error ->
        handleError(taskId, error)
      }
    )

    return taskId
  }

  private fun processNextInQueueLocked(): Int {
    // Check if queue has items
    if (downloadQueue.isEmpty()) {
      Log.d(TAG, "Queue is empty")
      return -1
    }

    // Check if there are active downloads (one at a time)
    if (downloadTasks.isNotEmpty()) {
      Log.d(TAG, "Active downloads in progress (${downloadTasks.size}), waiting...")
      return -1
    }

    // Get next item from queue
    val next = downloadQueue.removeAt(0)
    Log.d(TAG, "Processing next in queue: ${next.url}")

    return try {
      startDownloadLocked(next.url, next.destinationPath, next.itemId, next.headers)
    } catch (e: Exception) {
      Log.e(TAG, "Error processing queue item: ${e.message}", e)
      val payload = mutableMapOf<String, Any>(
        "taskId" to -1,
        "error" to (e.message ?: "Failed to start download")
      )
      next.itemId?.let { payload["itemId"] = it }
      sendEvent("onDownloadError", payload)
      // Try to process next item
      processNextInQueueLocked()
    }
  }

  /** The next download starts before this one lets go, so the phone can't doze off in between. */
  private fun finishTaskLocked(taskId: Int) {
    downloadTasks.remove(taskId)
    processNextInQueueLocked()
    if (downloadTasks.isEmpty()) downloadService?.stopDownload()
  }

  // Called from OkHttp dispatcher threads.

  private fun handleProgress(taskId: Int, bytesWritten: Long, totalBytes: Long) {
    val progress = if (totalBytes > 0) {
      bytesWritten.toDouble() / totalBytes.toDouble()
    } else {
      0.0
    }

    val taskInfo = synchronized(stateLock) { downloadTasks[taskId] }

    // Update notification
    if (taskInfo != null) {
      val progressPercent = (progress * 100).toInt()
      downloadService?.updateProgress("Downloading video", progressPercent)
    }

    val payload = mutableMapOf<String, Any>(
      "taskId" to taskId,
      "bytesWritten" to bytesWritten,
      "totalBytes" to totalBytes,
      "progress" to progress
    )
    taskInfo?.itemId?.let { payload["itemId"] = it }
    sendEvent("onDownloadProgress", payload)
  }

  private fun handleDownloadComplete(taskId: Int, filePath: String) {
    val taskInfo = synchronized(stateLock) { downloadTasks[taskId] }

    if (taskInfo == null) {
      Log.e(TAG, "Download completed but task info not found: taskId=$taskId")
      return
    }

    Log.d(TAG, "Download completed: taskId=$taskId, filePath=$filePath")

    val payload = mutableMapOf<String, Any>(
      "taskId" to taskId,
      "filePath" to filePath,
      "url" to taskInfo.url
    )
    taskInfo.itemId?.let { payload["itemId"] = it }
    sendEvent("onDownloadComplete", payload)

    synchronized(stateLock) { finishTaskLocked(taskId) }
  }

  private fun handleError(taskId: Int, error: String) {
    val taskInfo = synchronized(stateLock) { downloadTasks[taskId] }

    Log.e(TAG, "Download error: taskId=$taskId, error=$error")

    val payload = mutableMapOf<String, Any>(
      "taskId" to taskId,
      "error" to error
    )
    taskInfo?.itemId?.let { payload["itemId"] = it }
    sendEvent("onDownloadError", payload)

    synchronized(stateLock) { finishTaskLocked(taskId) }
  }

  private fun startDownloadService() {
    if (!serviceBound) {
      val intent = Intent(context, DownloadService::class.java)
      context.startForegroundService(intent)
      context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
    }
  }

  private fun stopDownloadService() {
    val idle = synchronized(stateLock) { downloadTasks.isEmpty() }
    if (serviceBound && idle) {
      try {
        context.unbindService(serviceConnection)
        serviceBound = false
        downloadService = null

        val intent = Intent(context, DownloadService::class.java)
        context.stopService(intent)
      } catch (e: Exception) {
        Log.e(TAG, "Error stopping service: ${e.message}")
      }
    }
  }
}
