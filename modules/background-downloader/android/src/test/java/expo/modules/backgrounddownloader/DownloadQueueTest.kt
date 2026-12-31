package expo.modules.backgrounddownloader

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.PowerManager
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkAll
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The real module and its real service; only Android itself is a stand-in. */
class DownloadQueueTest {
  @get:Rule
  val folder = TemporaryFolder()

  @get:Rule
  val server = MockWebServer()

  /** Whether the app keeps the phone awake. */
  @Volatile private var awake = false
  @Volatile private var sleeps = 0
  /** Android won't start the service, as when the app is in the background. */
  @Volatile private var refused = false
  /** Connects the app to its service. Android never does that during the call that asks for it. */
  private var connect: (() -> Unit)? = null
  private var connectsSoon = true

  private val events = LinkedBlockingQueue<Pair<String, Map<String, Any?>>>()
  private val appContext = mockk<AppContext>()
  private val module = BackgroundDownloaderModule()

  @Before
  fun phone() {
    val wakeLock = mockk<PowerManager.WakeLock>()
    every { wakeLock.acquire() } answers { awake = true }
    every { wakeLock.release() } answers {
      awake = false
      sleeps++
    }
    every { wakeLock.isHeld } answers { awake }
    val power = mockk<PowerManager>()
    every { power.newWakeLock(any(), any()) } returns wakeLock

    val service = DownloadService()
    mockkObject(service, recordPrivateCalls = true)
    every { service.getSystemService(PowerManager::class.java) } returns power
    every { service.getSystemService(NotificationManager::class.java) } returns mockk(relaxed = true)
    every { service["createNotification"]() } returns mockk<Notification>()

    val context = mockk<Context>()
    var running = false
    every { context.startForegroundService(any()) } answers {
      if (refused) throw IllegalStateException("startForegroundService() not allowed")
      if (!running) service.onCreate()
      running = true
      service.onStartCommand(null, 0, 1)
      null
    }
    every { context.bindService(any<Intent>(), any<ServiceConnection>(), any<Int>()) } answers {
      val connection = secondArg<ServiceConnection>()
      connect = { connection.onServiceConnected(null, service.onBind(null)) }
      true
    }

    every { appContext.reactContext } returns context
    mockkObject(module)
    every { module.appContext } returns appContext
    every { module.sendEvent(any<String>(), any<Map<String, Any?>>()) } answers {
      events.add(firstArg<String>() to secondArg())
    }
  }

  @After
  fun done() = unmockkAll()

  private fun movie(delaySeconds: Long = 0) =
    MockResponse().setBody("movie").setHeadersDelay(delaySeconds, TimeUnit.SECONDS)

  /** What the app calls to download a title; its answer is the task's number. */
  private fun enqueue(itemId: String, url: String = server.url("/$itemId").toString()): Any? {
    val answer = CompletableFuture<Any?>()
    val promise = object : Promise {
      override fun resolve(value: Any?) {
        answer.complete(value)
      }
      override fun reject(code: String?, message: String?, cause: Throwable?) {
        answer.complete("refused")
      }
    }
    val function = module.definition().asyncFunctions.getValue("enqueueDownload")
    val args = arrayOf<Any?>(url, File(folder.root, itemId).path, mapOf("itemId" to itemId), null)
    function.javaClass.methods.first { it.name.startsWith("callUserImplementation") }
      .invoke(function, args, promise, appContext)
    return answer.get(10, TimeUnit.SECONDS).also { if (connectsSoon) finishConnecting() }
  }

  private fun finishConnecting() {
    connect?.invoke()
    connect = null
  }

  /** Waits for the next news of this kind and returns which title it is about. */
  private fun next(event: String): Any? {
    while (true) {
      val (name, payload) = events.poll(10, TimeUnit.SECONDS) ?: return "nothing"
      if (name == event) return payload["itemId"]
    }
  }

  private fun assertFallsAsleep() {
    // The module lets go right after it has told the app.
    for (wait in 1..100) if (awake) Thread.sleep(20)
    assertFalse("the phone is kept awake", awake)
  }

  @Test
  fun `the phone may sleep once the last download is done`() {
    server.enqueue(movie())
    enqueue("film")
    assertEquals("film", next("onDownloadComplete"))
    assertFallsAsleep()
  }

  @Test
  fun `a later download keeps the phone awake again`() {
    server.enqueue(movie())
    enqueue("first")
    assertEquals("first", next("onDownloadComplete"))
    assertFallsAsleep()

    server.enqueue(movie(delaySeconds = 1))
    enqueue("second")
    assertTrue(awake)
    assertEquals("second", next("onDownloadComplete"))
    assertFallsAsleep()
  }

  @Test
  fun `the phone stays awake from one queued download to the next`() {
    server.enqueue(movie(delaySeconds = 1))
    server.enqueue(movie())
    enqueue("first")
    enqueue("second")
    assertEquals("first", next("onDownloadComplete"))
    assertEquals("second", next("onDownloadComplete"))
    assertFallsAsleep()
    assertEquals(1, sleeps)
  }

  @Test
  fun `a download that fails before the service is up lets the phone sleep`() {
    connectsSoon = false
    enqueue("film", url = "not an address")
    assertEquals("film", next("onDownloadError"))
    Thread.sleep(100)
    finishConnecting()
    assertFallsAsleep()
  }

  @Test
  fun `a refused start is reported and the next download runs`() {
    refused = true
    assertEquals("refused", enqueue("first"))

    refused = false
    server.enqueue(movie())
    enqueue("second")
    assertEquals("second", next("onDownloadComplete"))
  }

  @Test
  fun `a refused start further down the queue is reported too`() {
    connectsSoon = false
    server.enqueue(movie(delaySeconds = 1))
    enqueue("first")
    enqueue("second")
    refused = true
    assertEquals("first", next("onDownloadComplete"))
    assertEquals("second", next("onDownloadError"))
  }
}
