package expo.modules.mpvplayer

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Trace
import java.util.concurrent.Executors
import java.util.concurrent.CompletableFuture
import java.util.concurrent.atomic.AtomicLong
import android.system.Os
import android.util.Log
import android.view.Surface
import java.io.File
import java.util.Locale

/**
 * MPV renderer that wraps libmpv for video playback.
 * This mirrors the iOS MPVLayerRenderer implementation.
 */
/** See `startWatchdog` in MPVLayerRenderer. */
private const val START_DEADLINE_MS = 30_000L

class MPVLayerRenderer(private val context: Context) : MPVLib.EventObserver {
    
    companion object {
        private const val TAG = "MPVLayerRenderer"

        /**
         * R28: the one thread that runs every mpv call JS asks for, plus load
         * and teardown.
         *
         * Expo runs view AsyncFunctions on the UI thread, and every one of
         * them went straight into synchronous JNI (a seek, a track switch, a
         * track list read of ~10 property reads per track). One serial thread
         * keeps them in the order JS issued them and off the UI thread.
         * Main owns SurfaceView callbacks; the JNI work they request is
         * serialized here too. No UI callback waits for this queue.
         *
         * Process-wide rather than per player: the previous player's teardown
         * (stop, which releases the decoder) always finishes before the next
         * player's load starts, so two decoders are never being set up and
         * torn down at once.
         */
        private val commandExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "mpv-command").apply { isDaemon = true }
        }
        
        /** A rotation reports more than one surface size; redraw once it settles. */
        private const val PAUSED_REDRAW_DELAY_MS = 150L

        // Property observation format types
        const val MPV_FORMAT_NONE = 0
        const val MPV_FORMAT_STRING = 1
        const val MPV_FORMAT_OSD_STRING = 2
        const val MPV_FORMAT_FLAG = 3
        const val MPV_FORMAT_INT64 = 4
        const val MPV_FORMAT_DOUBLE = 5
        const val MPV_FORMAT_NODE = 6
    }

    private fun isTvDevice(): Boolean {
        val uiModeManager = context.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
        return uiModeManager.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
    }

    /**
     * True only on the Android emulator. Its goldfish/ranchu MediaCodec can't bind a
     * decode output surface (decode opens with surface 0x0): HEVC then fails cleanly and
     * mpv auto-falls-back to software, but H.264 "opens" deceptively and wedges the core
     * (no fallback) — black video, then any command (seek/pause) deadlocks the UI thread
     * → ANR. We force software decoding here.
     *
     * Only QEMU/SDK-exclusive signals are checked so a real device can never match — a
     * false positive would needlessly drop shipping hardware to software decoding. The
     * emulator reports ro.hardware=goldfish|ranchu, an sdk_* product, or a generic/
     * emulator build fingerprint, none of which appear on real devices.
     */
    private fun isEmulator(): Boolean {
        val hardware = Build.HARDWARE.lowercase()
        if (hardware == "goldfish" || hardware == "ranchu") return true

        val product = Build.PRODUCT
        if (product == "sdk" || product.startsWith("sdk_")) return true

        val fingerprint = Build.FINGERPRINT
        return fingerprint.startsWith("generic") ||
            fingerprint.contains("emulator", ignoreCase = true)
    }

    interface Delegate {
        fun onPositionChanged(position: Double, duration: Double, cacheSeconds: Double)
        fun onPauseChanged(isPaused: Boolean)
        fun onLoadingChanged(isLoading: Boolean)
        /** The file has run out (mpv then pauses itself), or no longer has after a seek back. */
        fun onEndedChanged(isEnded: Boolean)
        fun onReadyToSeek()
        fun onTracksReady()
        fun onError(message: String)
        /** A terminal playback failure inferred from END_FILE (see the handler). */
        fun onPlaybackFailed(message: String)
        fun onVideoDimensionsChanged(width: Int, height: Int)
    }
    
    var delegate: Delegate? = null
    
    private val mainHandler = Handler(Looper.getMainLooper())
    
    @Volatile private var surface: Surface? = null
    @Volatile private var isRunning = false

    // This renderer's own mpv handle. Per-instance (not singleton) — each
    // player screen gets a fresh mpv handle and drops the reference on stop.
    // We intentionally do NOT call a destroy() equivalent: libmpv 1.0's
    // nativeDestroy has an internal use-after-free we can't fix from Kotlin,
    // so we mirror Findroid and let the JVM GC + native finalization path
    // reclaim resources. Only one player is alive at a time in this app.
    private var mpv: MPVLib? = null

    // Cached state
    @Volatile private var cachedPosition: Double = 0.0
    @Volatile private var cachedDuration: Double = 0.0
    @Volatile private var cachedCacheSeconds: Double = 0.0
    @Volatile private var _isPaused: Boolean = true
    @Volatile private var _isLoading: Boolean = false
    /**
     * Set by load() right before it stops the previous file, cleared when the
     * new file's FILE_LOADED arrives. The END_FILE mpv emits for the old file
     * in between is ours, not a failure.
     */
    private var expectingEndFile: Boolean = false
    /**
     * True between the new file's START_FILE and its FILE_LOADED. An END_FILE
     * in that window is the file failing to open (unreachable host, network
     * gone, refused), which mpv reports with no duration and no position, so
     * the far-from-duration heuristic below can never see it.
     */
    private var openingFile: Boolean = false
    /**
     * From a load or a seek until its PLAYBACK_RESTART. Not the same as
     * _isLoading, which ends when the file opens or stops buffering: a stream
     * can open and then never deliver a frame.
     */
    private var waitingForPicture: Boolean = false

    // Start watchdog. mpv never reports an error for a stream that keeps
    // answering but never yields media (Jellyfin returning HTTP 500 for every
    // HLS segment is the case seen in the field): it retries forever behind a
    // spinner. If no PLAYBACK_RESTART lands within the deadline after a load
    // or a seek, stop and report a failure so the player shows Retry/Close.
    // 30s is generous on purpose: a server transcode can take 10-20s to
    // produce its first segment.
    private val startWatchdog = Runnable {
        runCommand("watchdog") {
            if (!isRunning || !(waitingForPicture || _isLoading)) return@runCommand
            waitingForPicture = false
            _isLoading = false
            _isSeeking = false
            expectingEndFile = true
            mpv?.command(arrayOf("stop"))
            notifyMain {
                delegate?.onLoadingChanged(false)
                delegate?.onPlaybackFailed("Playback did not start")
            }
        }
    }

    /** Live streams have no duration but do advance; only the empty 0/0 tick is not a position. */
    private fun hasMediaPosition(): Boolean = cachedDuration > 0.0 || cachedPosition > 0.0

    private fun armStartWatchdog() {
        mainHandler.removeCallbacks(startWatchdog)
        mainHandler.postDelayed(startWatchdog, START_DEADLINE_MS)
    }

    private fun disarmStartWatchdog() {
        mainHandler.removeCallbacks(startWatchdog)
    }
    private var _playbackSpeed: Double = 1.0
    private var isReadyToSeek: Boolean = false

    // Progress update throttling - CRITICAL for performance!
    // DO NOT REMOVE THIS THROTTLE - it is essential for battery life and CPU efficiency.
    //
    // Without throttling, time-pos fires every video frame (24+ times/sec at 24fps).
    // Each update crosses the React Native JS bridge, which is expensive on mobile.
    // Even if the JS side does nothing, 24+ bridge calls/sec wastes CPU and battery.
    //
    // Throttling to 1 update/sec during normal playback is sufficient for:
    // - Progress bar updates (users can't perceive 1-second granularity)
    // - Playback position tracking
    // - Any JS-side logic that needs current position
    //
    // During seeking, we bypass the throttle for responsive scrubbing.
    // This optimization reduced CPU usage by ~50% for downloaded file playback.
    private var lastProgressUpdateTime: Long = 0
    private var _isSeeking: Boolean = false
    
    // Video dimensions
    @Volatile private var _videoWidth: Int = 0
    @Volatile private var _videoHeight: Int = 0
    
    val videoWidth: Int
        get() = _videoWidth
    
    val videoHeight: Int
        get() = _videoHeight
    
    // Current video config
    private var currentUrl: String? = null
    private var currentHeaders: Map<String, String>? = null
    private var pendingExternalSubtitles: List<String> = emptyList()
    /** Index into `pendingExternalSubtitles` of the selected sidecar (-1 = none). */
    private var pendingSelectedExternalSubtitle: Int = -1
    /** Survives the FILE_LOADED drain, like `activeExternalSubtitles`, for recovery reloads. */
    private var activeSelectedExternalSubtitle: Int = -1
    @Volatile private var subtitleLoader: SubtitleLoader? = null
    private var subtitleBaseUrl: String? = null
    private var mediaReady = false
    private val sidecarResults = mutableMapOf<Int, CompletableFuture<Boolean>>()
    private val readySidecars = mutableMapOf<Int, String>()
    // Native filenames may now be temporary local files. Keep original source
    // ordinals/URLs visible to JS; a selected-last sidecar is a sparse set.
    private val sidecarOrdinals = mutableMapOf<String, Int>()

    private fun cancelSidecars() {
        subtitleLoader?.close()
        subtitleLoader = null
        sidecarResults.values.forEach { it.complete(false) }
        sidecarResults.clear()
        readySidecars.clear()
        sidecarOrdinals.clear()
        mediaReady = false
    }

    fun ensureExternalSubtitle(url: String, ordinal: Int): CompletableFuture<Boolean> {
        if (!acceptingCommands || nativeSourceTicket != sourceTicket.get() ||
            ordinal !in activeExternalSubtitles.indices || activeExternalSubtitles[ordinal] != url) {
            return CompletableFuture.completedFuture(false)
        }
        if (getSubtitleTracks().any { it["externalOrdinal"] == ordinal }) {
            return CompletableFuture.completedFuture(true)
        }
        sidecarResults[ordinal]?.let { return it }
        val result = CompletableFuture<Boolean>()
        sidecarResults[ordinal] = result
        val lifecycle = lifecycleTicket.get()
        val source = sourceTicket.get()
        val loader = subtitleLoader ?: SubtitleLoader(context).also { subtitleLoader = it }
        loader.fetch(url, currentHeaders, subtitleBaseUrl ?: currentUrl) { path ->
            commandExecutor.execute {
                if (!acceptingCommands || lifecycleTicket.get() != lifecycle ||
                    sourceTicket.get() != source || subtitleLoader !== loader || path == null) {
                    result.complete(false)
                    if (sidecarResults[ordinal] === result) sidecarResults.remove(ordinal)
                    return@execute
                }
                readySidecars[ordinal] = path
                if (mediaReady) addReadySidecar(ordinal)
            }
        }
        return result
    }

    private fun addReadySidecar(ordinal: Int) {
        val path = readySidecars.remove(ordinal) ?: return
        val result = sidecarResults[ordinal] ?: return
        traced("subAdd") {
            sidecarOrdinals[path.removePrefix("file://")] = ordinal
            val previousSid = getCurrentSubtitleTrack()
            mpv?.command(arrayOf("sub-add", path, "auto"))
            // "auto" can invoke default selection in special cases. Preserve
            // the current choice; only the latest JS selection may change it.
            if (previousSid > 0) setSubtitleTrack(previousSid) else disableSubtitles()
            invalidateTrackCaches()
            val added = getSubtitleTracks().any { it["externalOrdinal"] == ordinal }
            result.complete(added)
            if (!added) sidecarResults.remove(ordinal)
            notifyMain { delegate?.onTracksReady() }
        }
        if (!result.isDone) {
            result.complete(false)
            sidecarResults.remove(ordinal)
        }
    }

    // Persistent record of the external subtitle URLs attached to the
    // current item. pendingExternalSubtitles above is a one-shot staging
    // list: load() fills it and the FILE_LOADED handler drains it via
    // sub-add, so it is always empty by the time a resume-recovery reload
    // runs. This copy survives that drain so recoverVideoOutput() can hand
    // the same sidecar URLs back to load() and the tracks re-attach after
    // the decoder reset.
    private var activeExternalSubtitles: List<String> = emptyList()

    // Lifecycle and source tickets are invalidated synchronously on main.
    // A start can still be queued (mpv == null), so commands bind to tickets,
    // not to a handle snapshot taken before initialization has run.
    private val lifecycleTicket = AtomicLong(0)
    private val sourceTicket = AtomicLong(0)
    @Volatile private var acceptingCommands = false
    @Volatile private var nativeSourceTicket = 0L
    private var currentObserver: MPVLib.EventObserver? = null

    private fun traced(name: String, block: () -> Unit) {
        Trace.beginSection("mpv:$name")
        try { block() } catch (e: Exception) {
            Log.e(TAG, "mpv command $name failed: ${e.javaClass.simpleName}")
        } finally { Trace.endSection() }
    }

    fun runCommand(name: String, includeSource: Boolean = true, block: () -> Unit) {
        val lifecycle = lifecycleTicket.get()
        val source = sourceTicket.get()
        commandExecutor.execute {
            if (!acceptingCommands || lifecycleTicket.get() != lifecycle ||
                (includeSource && sourceTicket.get() != source) || mpv == null) return@execute
            traced(name, block)
        }
    }

    fun runLoad(block: () -> Unit) {
        sourceTicket.incrementAndGet()
        resetPendingSeek()
        runCommand("load", block = block)
    }

    fun <T> runQuery(name: String, fallback: T, block: () -> T, deliver: (T) -> Unit) {
        val lifecycle = lifecycleTicket.get()
        val source = sourceTicket.get()
        commandExecutor.execute {
            var result = fallback
            if (acceptingCommands && lifecycleTicket.get() == lifecycle &&
                sourceTicket.get() == source && mpv != null) {
                traced(name) { result = block() }
            }
            deliver(result)
        }
    }

    private fun notifyMain(includeSource: Boolean = true, block: () -> Unit) {
        val lifecycle = lifecycleTicket.get()
        val source = nativeSourceTicket
        mainHandler.post {
            if (acceptingCommands && lifecycleTicket.get() == lifecycle &&
                (!includeSource || sourceTicket.get() == source)) block()
        }
    }

    // Library dispatch holds its observer lock. Never wait or call JNI there:
    // snapshot the event and enqueue it for the same lifecycle/source owner.
    private fun observerFor(handle: MPVLib, lifecycle: Long) = object : MPVLib.EventObserver {
        private fun dispatch(block: () -> Unit) {
            val source = nativeSourceTicket
            commandExecutor.execute {
                if (acceptingCommands && lifecycleTicket.get() == lifecycle &&
                    sourceTicket.get() == source && mpv === handle) block()
            }
        }
        override fun eventProperty(property: String) = dispatch { this@MPVLayerRenderer.eventProperty(property) }
        override fun eventProperty(property: String, value: Long) = dispatch { this@MPVLayerRenderer.eventProperty(property, value) }
        override fun eventProperty(property: String, value: Boolean) = dispatch { this@MPVLayerRenderer.eventProperty(property, value) }
        override fun eventProperty(property: String, value: String) = dispatch { this@MPVLayerRenderer.eventProperty(property, value) }
        override fun eventProperty(property: String, value: Double) = dispatch { this@MPVLayerRenderer.eventProperty(property, value) }
        override fun event(eventId: Int) = dispatch { this@MPVLayerRenderer.event(eventId) }
    }

    private fun resetPendingSeek() = synchronized(seekLock) {
        pendingSeekAbsolute = null
        pendingSeekRelative = 0.0
        seekQueued = false
    }

    // Seek coalescing. A scrub or a burst of skip taps used to issue one
    // blocking mpv seek per event; only the latest target matters, so a burst
    // collapses into the one seek the command thread gets to next.
    private val seekLock = Any()
    private var pendingSeekAbsolute: Double? = null
    private var pendingSeekRelative: Double = 0.0
    private var seekQueued = false

    fun requestSeekTo(seconds: Double) {
        val clamped = maxOf(0.0, seconds)
        cachedPosition = clamped
        synchronized(seekLock) {
            pendingSeekAbsolute = clamped
            pendingSeekRelative = 0.0
        }
        scheduleSeek()
    }

    fun requestSeekBy(seconds: Double) {
        cachedPosition = maxOf(0.0, cachedPosition + seconds)
        synchronized(seekLock) {
            val absolute = pendingSeekAbsolute
            if (absolute != null) {
                pendingSeekAbsolute = maxOf(0.0, absolute + seconds)
            } else {
                pendingSeekRelative += seconds
            }
        }
        scheduleSeek()
    }

    private fun scheduleSeek() {
        synchronized(seekLock) {
            if (seekQueued) return
            seekQueued = true
        }
        runCommand("seek") {
            val (absolute, relative) = synchronized(seekLock) {
                seekQueued = false
                val pending = pendingSeekAbsolute to pendingSeekRelative
                pendingSeekAbsolute = null
                pendingSeekRelative = 0.0
                pending
            }
            when {
                absolute != null -> mpv?.command(arrayOf("seek", absolute.toString(), "absolute"))
                relative != 0.0 -> mpv?.command(arrayOf("seek", relative.toString(), "relative"))
            }
        }
    }

    // Track snapshots, rebuilt only when the track list or the selection
    // changes rather than on every read.
    @Volatile private var subtitleTracksCache: List<Map<String, Any>>? = null
    @Volatile private var audioTracksCache: List<Map<String, Any>>? = null

    private fun invalidateTrackCaches() {
        subtitleTracksCache = null
        audioTracksCache = null
    }
    private var initialSubtitleId: Int? = null
    private var initialAudioId: Int? = null
    
    val isPausedState: Boolean
        get() = _isPaused
    
    val currentPosition: Double
        get() = cachedPosition
    
    val duration: Double
        get() = cachedDuration
    
    /**
     * The VO driver to use. Stored so attachSurface can re-enable the same driver.
     */
    private var voDriver: String = "gpu-next"

    /**
     * The audio session mpv's AudioTrack opens on (`audiotrack-session-id`),
     * generated per player so Android audio effects can attach to it; see
     * [DialogueBoost]. 0 when the system could not generate one.
     */
    private var audioSessionId: Int = 0

    /** Created on first use; released with the player in [stop]. */
    private var dialogueBoost: DialogueBoost? = null

    /**
     * True on Android TV form-factor devices. Drives both the hwdec selection
     * in [start] and the TV-only resume-recovery gating in [MpvPlayerView].
     * Computed once from the system UI mode.
     */
    val isTv: Boolean = isTvDevice()

    fun start(voDriver: String = "gpu-next") {
        if (acceptingCommands) return
        val lifecycle = lifecycleTicket.incrementAndGet()
        acceptingCommands = true
        commandExecutor.execute {
            if (!acceptingCommands || lifecycleTicket.get() != lifecycle) return@execute
            traced("start") { startNative(voDriver, lifecycle) }
        }
    }

    private fun startNative(voDriver: String, lifecycle: Long) {
        try {
            // Per-instance handle — see class-level comment. Each player gets
            // its own mpv; we drop the reference in stop().
            val mpv = MPVLib.create(context)
            this.mpv = mpv
            val observer = observerFor(mpv, lifecycle)
            currentObserver = observer
            mpv.addObserver(observer)

            // mpv config directory — used by the config-dir option below and
            // as XDG_CONFIG_HOME for fontconfig.
            val mpvDir = File(context.getExternalFilesDir(null) ?: context.filesDir, "mpv")
            if (!mpvDir.exists()) mpvDir.mkdirs()

            // Point fontconfig (new in libmpv 1.0) at writable app dirs so it
            // persists its font index across runs instead of re-walking
            // /system/fonts on every subtitle/seek event. Each rebuild costs
            // ~1-2 s and ~10-30 MB of scudo:primary memory that scudo then
            // holds onto. Without this we see "No usable fontconfig
            // configuration file found, using fallback" on every re-init.
            try {
                val cacheDir = context.cacheDir.absolutePath
                val configDir = (context.getExternalFilesDir(null) ?: context.filesDir).absolutePath
                Os.setenv("XDG_CACHE_HOME", cacheDir, true)
                Os.setenv("XDG_CONFIG_HOME", configDir, true)
                Os.setenv("HOME", configDir, true)
            } catch (e: Exception) {
                Log.w(TAG, "Could not set XDG/HOME env for fontconfig: ${e.message}")
            }

            mpv?.setOptionString("config", "yes")
            mpv?.setOptionString("config-dir", mpvDir.path)
            
            // Configure mpv options before initialization (based on Findroid)
            this.voDriver = voDriver
            mpv?.setOptionString("vo", voDriver)
            mpv?.setOptionString("gpu-context", "android")
            mpv?.setOptionString("opengl-es", "yes")
            
            // Hardware decoder codecs (shared)
            mpv?.setOptionString("hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1")

            // Pause on initial cache fill (shared default). The actual
            // cache mode, cache-secs, and demuxer cache sizes come from
            // user preferences and are applied per-load in load().
            mpv?.setOptionString("cache-pause-initial", "yes")

            // Hardware decode path + TV-only memory options. Demuxer cache
            // sizes and cache-secs are NOT set here — they come from user
            // preferences via load().
            //  - Emulator: software decode. Its MediaCodec can't bind an
            //    output surface (surface 0x0); HEVC then fails cleanly and
            //    mpv auto-falls-back to software, but H.264 "opens"
            //    deceptively and wedges the core with no fallback (black
            //    video, then any command — seek/pause — deadlocks the UI
            //    thread → ANR). hwdec=no makes every codec render via the
            //    gpu-next VO. Real devices unaffected.
            //  - Real TV hardware: zero-copy `mediacodec` (fastest on
            //    low-power devices) + fast profile.
            //  - Real phone: `mediacodec-copy` (broadest compatibility).
            when {
                isEmulator() -> mpv?.setOptionString("hwdec", "no")
                isTv -> {
                    mpv?.setOptionString("hwdec", "mediacodec")
                    mpv?.setOptionString("profile", "fast")
                    // Don't retain already-played content for backward
                    // seeking over a network source — Jellyfin can re-fetch
                    // on demand. Saves up to ~30 MiB on long seeks and
                    // reduces swap pressure.
                    mpv?.setOptionString("demuxer-seekable-cache", "no")
                    // Larger audio buffer to absorb page-fault stalls
                    // (default ~0.2s). Cheap insurance against the audio
                    // underruns that happen when the kernel is swap-thrashing.
                    mpv?.setOptionString("audio-buffer", "0.5")
                }
                else -> mpv?.setOptionString("hwdec", "mediacodec-copy")
            }
            
            // Seeking optimization - faster seeking at the cost of less precision
            // Use keyframe seeking by default (much faster for network streams)
            mpv?.setOptionString("hr-seek", "no")
            // Drop frames during seeking for faster response
            mpv?.setOptionString("hr-seek-framedrop", "yes")
            
            // Subtitle settings
            mpv?.setOptionString("sub-scale-with-window", "no")
            mpv?.setOptionString("sub-use-margins", "no")
            mpv?.setOptionString("subs-match-os-language", "yes")
            mpv?.setOptionString("subs-fallback", "yes")
            mpv?.setOptionString("sub-vsfilter-bidi-compat", "yes")
            
            // No built-in Lua scripts. The app draws every control in React
            // Native, so mpv's own OSC, console, stats overlay, menus and
            // ytdl hook are never used, yet each engine started a Lua thread
            // and heap for every one of them: 7 threads per engine. Engines
            // are never destroyed (see MPVLib), so on a phone every play ->
            // back -> play cycle left those 7 behind (R01 spike, API 29 AVD).
            // Unknown option names are ignored by older libmpv builds.
            for (option in listOf(
                "osc", "ytdl", "load-stats-overlay", "load-console", "load-select",
                "load-positioning", "load-context-menu", "load-commands",
                "load-auto-profiles", "load-scripts"
            )) {
                mpv?.setOptionString(option, "no")
            }

            // Important: Start with force-window=no, will be set to yes when surface is attached
            mpv?.setOptionString("force-window", "no")
            mpv?.setOptionString("keep-open", "always")

            // Own audio session, so the dialogue boost effect can attach to
            // mpv's output (see DialogueBoost).
            audioSessionId = try {
                (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager)
                    .generateAudioSessionId().coerceAtLeast(0)
            } catch (e: Exception) {
                0
            }
            if (audioSessionId > 0) {
                val result = mpv.setOptionString("audiotrack-session-id", audioSessionId.toString())
                Log.i(TAG, "audio session $audioSessionId (audiotrack-session-id result=$result)")
            }

            mpv.initialize()

            // Observe properties
            observeProperties()
            
            isRunning = true
            Log.i(TAG, "MPV renderer started")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start MPV renderer: ${e.message}")
            notifyMain(false) { delegate?.onError("Failed to start renderer") }
        }
    }
    
    fun stop() {
        // Invalidate first, including a start that has not allocated yet.
        acceptingCommands = false
        lifecycleTicket.incrementAndGet()
        sourceTicket.incrementAndGet()
        isRunning = false
        surface = null
        disarmStartWatchdog()
        mainHandler.removeCallbacks(redrawPausedFrame)
        subtitleLoader?.cancel()
        resetPendingSeek()
        cachedPosition = 0.0
        cachedDuration = 0.0
        cachedCacheSeconds = 0.0
        _isPaused = true
        commandExecutor.execute {
            traced("stop") {
                // Read on the worker: an in-flight init may have created the
                // handle after main requested close. FIFO cleanup still owns it.
                val handle = mpv
                val observer = currentObserver
                dialogueBoost?.release()
                dialogueBoost = null
                audioSessionId = 0
                mpv = null
                currentObserver = null
                currentUrl = null
                currentHeaders = null
                cancelSidecars()
                subtitleBaseUrl = null
                pendingExternalSubtitles = emptyList()
                activeExternalSubtitles = emptyList()
                pendingSelectedExternalSubtitle = -1
                activeSelectedExternalSubtitle = -1
                initialSubtitleId = null
                initialAudioId = null
                isRunning = false
                invalidateTrackCaches()
                if (handle != null) {
                    // Do not destroy: retained-engine policy is unchanged.
                    try { handle.setOptionString("force-window", "no") } catch (_: Exception) {}
                    try { handle.command(arrayOf("stop")) } catch (_: Exception) {}
                    if (observer != null) try { handle.removeObserver(observer) } catch (_: Exception) {}
                    try { handle.detachSurface() } catch (_: Exception) {}
                }
            }
        }
    }

    /**
     * Attach surface and ensure video output is active.
     *
     * During PiP transitions, the surface is destroyed and recreated by Android.
     * We keep the VO pipeline alive (not killed with vo=null) so that rendering
     * resumes immediately when the new surface is attached — avoiding the black
     * screen that occurs when the VO is fully re-initialized via setOptionString.
     */
    fun attachSurface(surface: Surface) {
        this.surface = surface
        runCommand("attachSurface", false) {
            // A holder may destroy/recreate its surface while this is queued.
            if (this.surface !== surface || !surface.isValid) return@runCommand
            mpv?.attachSurface(surface)
            mpv?.setOptionString("force-window", "yes")
            lastSurfaceSize = null
            scheduleRedrawIfPaused()
        }
    }

    fun detachSurface() {
        surface = null
        runCommand("detachSurface", false) {
            mpv?.detachSurface()
            lastSurfaceSize = null
        }
    }

    @Volatile private var desiredSurfaceSize: Pair<Int, Int>? = null
    private var lastSurfaceSize: Pair<Int, Int>? = null
    fun updateSurfaceSize(width: Int, height: Int) {
        if (width <= 0 || height <= 0) return
        desiredSurfaceSize = width to height
        runCommand("surfaceSize", false) {
            val size = desiredSurfaceSize ?: return@runCommand
            if (size == lastSurfaceSize) return@runCommand
            mpv?.setPropertyString("android-surface-size", "${size.first}x${size.second}")
            lastSurfaceSize = size
            scheduleRedrawIfPaused()
        }
    }

    /**
     * mpv draws a paused picture once and keeps it. A new surface size (a
     * rotation, PiP) only applies from the next frame, so a phone rotated
     * while paused showed the old frame stretched to the new shape, or a
     * blank surface, until play (owner, round 2 parity review, F3: "Redraw
     * the paused picture after a rotation"). An exact seek to where playback
     * stands decodes that frame again and draws it at the new size.
     */
    private val redrawPausedFrame = Runnable {
        runCommand("redrawPaused") {
            if (!_isPaused || _isLoading || !isReadyToSeek) return@runCommand
            val position = mpv?.getPropertyDouble("time-pos") ?: return@runCommand
            mpv?.command(arrayOf("seek", position.toString(), "absolute+exact"))
        }
    }

    // Phones only: a TV never rotates, and its surface loss is handled by
    // recoverVideoOutput's reload.
    private fun scheduleRedrawIfPaused() {
        if (isTv || !_isPaused) return
        mainHandler.removeCallbacks(redrawPausedFrame)
        mainHandler.postDelayed(redrawPausedFrame, PAUSED_REDRAW_DELAY_MS)
    }

    /**
     * Restore video after a system-initiated surface loss (Android TV
     * screensaver / app background while paused). Triggered from the host
     * activity's onResume via [MpvPlayerView.runResumeRecovery].
     *
     * On TV, `hwdec=mediacodec` (zero-copy) binds MediaCodec directly to the
     * display surface. When the screensaver invalidates that surface, the
     * decoder is left bound to dead buffers and mpv auto-disables the video
     * track (vid=no). Re-attaching the surface + cycling hwdec + re-selecting
     * vid + seeking rebuilds the pipeline but leaves the video chain at EOF
     * ("video=eof" in playback-restart) — the recreated MediaCodec produces no
     * frames. Only a fresh `loadfile` deterministically recreates the decoder
     * against the live surface, so we reload at the cached position.
     *
     * This is the Android counterpart to iOS's `performDecoderReset()`, which
     * can get away with a `hwdec` cycle because VideoToolbox reinitializes
     * cleanly; zero-copy MediaCodec bound to a lost surface does not.
     */
    fun recoverVideoOutput(surface: Surface?) {
        if (!isRunning) {
            Log.w(TAG, "[Recover] recoverVideoOutput — renderer not running, skipping")
            return
        }
        val url = currentUrl ?: run {
            Log.w(TAG, "[Recover] recoverVideoOutput — no URL loaded, skipping")
            return
        }

        Log.i(
            TAG,
            "[Recover] reload recovery — pos=$cachedPosition, aid=${getCurrentAudioTrack()}, sid=${getCurrentSubtitleTrack()}"
        )

        // Re-attach the surface first (covers the case where the surface
        // survived and surfaceCreated never fired). The reload below fully
        // rebuilds the pipeline anyway, but this keeps the VO target current
        // while the load is in flight.
        surface?.takeIf { it.isValid }?.let { mpv?.attachSurface(it) }

        // Preserve the user's current audio/subtitle selection across the
        // reload — pass them INTO load() (not via the field: load() overwrites
        // the initial IDs from its parameters). They're re-applied when
        // FILE_LOADED fires. (0 / "no" means "off", which setSubtitleTrack /
        // setAudioTrack handle correctly.)
        val savedAid = getCurrentAudioTrack()
        val savedSid = getCurrentSubtitleTrack()

        // Full reload at the paused position. With keep-open=always +
        // cache-pause-initial=yes, mpv seeks to the position and holds on the
        // first decoded frame, so the paused frame reappears.
        load(
            url = url,
            headers = currentHeaders,
            startPosition = cachedPosition,
            initialAudioId = savedAid,
            initialSubtitleId = savedSid,
            externalSubtitles = activeExternalSubtitles,
            initialExternalSubtitleIndex = activeSelectedExternalSubtitle,
            externalSubtitleBaseUrl = subtitleBaseUrl
        )

        // Hold the paused state explicitly — we only get here while paused,
        // and load() doesn't touch the pause property.
        pause()
    }
    
    fun load(
        url: String,
        headers: Map<String, String>? = null,
        startPosition: Double? = null,
        externalSubtitles: List<String>? = null,
        initialExternalSubtitleIndex: Int = -1,
        externalSubtitleBaseUrl: String? = null,
        initialSubtitleId: Int? = null,
        initialAudioId: Int? = null,
        cacheEnabled: String? = null,
        cacheSeconds: Int? = null,
        demuxerMaxBytes: Int? = null,
        demuxerMaxBackBytes: Int? = null
    ) {
        nativeSourceTicket = sourceTicket.get()
        cancelSidecars()
        subtitleBaseUrl = externalSubtitleBaseUrl
        currentUrl = url
        currentHeaders = headers
        pendingExternalSubtitles = externalSubtitles ?: emptyList()
        activeExternalSubtitles = pendingExternalSubtitles
        pendingSelectedExternalSubtitle = initialExternalSubtitleIndex
        activeSelectedExternalSubtitle = initialExternalSubtitleIndex
        this.initialSubtitleId = initialSubtitleId
        this.initialAudioId = initialAudioId
        invalidateTrackCaches()

        _isLoading = true
        waitingForPicture = true
        isReadyToSeek = false
        // The stop below makes mpv emit END_FILE for whatever was playing.
        expectingEndFile = true
        notifyMain { delegate?.onLoadingChanged(true) }

        // Stop previous playback
        mpv?.command(arrayOf("stop"))

        // Set HTTP headers if provided
        updateHttpHeaders(headers)

        // Apply cache/buffer settings from user preferences (mirrors iOS).
        // These override the conservative defaults applied in start() so the
        // TV/mobile settings screen actually takes effect on Android.
        cacheEnabled?.let { mpv?.setOptionString("cache", it) }
        cacheSeconds?.let { mpv?.setOptionString("cache-secs", it.toString()) }
        demuxerMaxBytes?.let { mpv?.setOptionString("demuxer-max-bytes", "${it}MiB") }
        demuxerMaxBackBytes?.let { mpv?.setOptionString("demuxer-max-back-bytes", "${it}MiB") }
        
        // Set start position. mpv's time parser requires '.' as the decimal
        // separator; use Locale.US so devices with other default locales
        // (e.g. ',' as decimal separator) don't break resume-from-position.
        if (startPosition != null && startPosition > 0) {
            mpv?.setPropertyString("start", String.format(Locale.US, "%.2f", startPosition))
        } else {
            mpv?.setPropertyString("start", "0")
        }
        
        // Set initial audio track if specified
        if (initialAudioId != null && initialAudioId > 0) {
            setAudioTrack(initialAudioId)
        }
        
        // Set initial subtitle track if no external subs
        if (pendingExternalSubtitles.isEmpty()) {
            if (initialSubtitleId != null) {
                setSubtitleTrack(initialSubtitleId)
            } else {
                disableSubtitles()
            }
        } else {
            disableSubtitles()
        }
        
        // Only the selected sidecar starts IO. Readiness never waits for it;
        // later choices explicitly request their own original ordinal.
        if (initialExternalSubtitleIndex in activeExternalSubtitles.indices) {
            ensureExternalSubtitle(activeExternalSubtitles[initialExternalSubtitleIndex], initialExternalSubtitleIndex)
        }

        // A close/new source may have arrived during the earlier JNI calls.
        if (!acceptingCommands || nativeSourceTicket != sourceTicket.get()) return
        // Load the file
        mpv?.command(arrayOf("loadfile", url, "replace"))
        armStartWatchdog()
    }
    
    fun reloadCurrentItem() {
        currentUrl?.let { url ->
            load(url, currentHeaders)
        }
    }
    
    private fun updateHttpHeaders(headers: Map<String, String>?) {
        // mpv properties survive a loadfile, so headers set for a previous
        // item would otherwise be sent to the next one (possibly a remote
        // stream that must not see the proxy credentials).
        mpv?.setPropertyString("http-header-fields", "")
        if (headers.isNullOrEmpty()) return

        // http-header-fields is an mpv string *list*, and through the property
        // interface only the plain comma-separated form is understood: the
        // %<len>% escape arrives at the server as part of the field name, and
        // the -append modifier is ignored outright. A header value containing a
        // comma therefore cannot be expressed here (it would split into two).
        val headerString = headers.entries.joinToString(",") { "${it.key}: ${it.value}" }
        mpv?.setPropertyString("http-header-fields", headerString)
    }
    
    private fun observeProperties() {
        mpv?.observeProperty("duration", MPV_FORMAT_DOUBLE)
        mpv?.observeProperty("time-pos", MPV_FORMAT_DOUBLE)
        mpv?.observeProperty("pause", MPV_FORMAT_FLAG)
        mpv?.observeProperty("track-list/count", MPV_FORMAT_INT64)
        mpv?.observeProperty("paused-for-cache", MPV_FORMAT_FLAG)
        mpv?.observeProperty("eof-reached", MPV_FORMAT_FLAG)
        mpv?.observeProperty("demuxer-cache-duration", MPV_FORMAT_DOUBLE)
        // Video dimensions for PiP aspect ratio
        mpv?.observeProperty("video-params/w", MPV_FORMAT_INT64)
        mpv?.observeProperty("video-params/h", MPV_FORMAT_INT64)
    }

    // MARK: - Playback Controls
    
    fun play() {
        mpv?.setPropertyBoolean("pause", false)
    }
    
    fun pause() {
        mpv?.setPropertyBoolean("pause", true)
    }
    
    fun togglePause() {
        if (_isPaused) play() else pause()
    }
    
    fun setSpeed(speed: Double) {
        _playbackSpeed = speed
        mpv?.setPropertyDouble("speed", speed)
    }
    
    fun getSpeed(): Double {
        return mpv?.getPropertyDouble("speed") ?: _playbackSpeed
    }
    
    // MARK: - Subtitle Controls
    
    fun getSubtitleTracks(): List<Map<String, Any>> {
        subtitleTracksCache?.let { return it }
        val tracks = mutableListOf<Map<String, Any>>()
        
        val trackCount = mpv?.getPropertyInt("track-list/count") ?: 0
        
        for (i in 0 until trackCount) {
            val trackType = mpv?.getPropertyString("track-list/$i/type") ?: continue
            if (trackType != "sub") continue
            
            val trackId = mpv?.getPropertyInt("track-list/$i/id") ?: continue
            val track = mutableMapOf<String, Any>("id" to trackId)

            mpv?.getPropertyString("track-list/$i/title")?.let { track["title"] = it }
            mpv?.getPropertyString("track-list/$i/lang")?.let { track["lang"] = it }
            mpv?.getPropertyString("track-list/$i/codec")?.let { track["codec"] = it }

            // Identity fields used to map a Jellyfin subtitle to the real track
            // (instead of fragile positional counting). `external` + `external-filename`
            // uniquely identify a sub-added sidecar. `ff-index` is exposed for
            // diagnostics / potential future exact-index matching; the current
            // resolver matches embedded tracks by language/title, not ff-index.
            val external = mpv?.getPropertyBoolean("track-list/$i/external") ?: false
            track["external"] = external
            mpv?.getPropertyString("track-list/$i/external-filename")?.let { filename ->
                val ordinal = sidecarOrdinals[filename.removePrefix("file://")]
                track["externalFilename"] = ordinal?.let { activeExternalSubtitles.getOrNull(it) } ?: filename
                if (ordinal != null) track["externalOrdinal"] = ordinal
            }
            mpv?.getPropertyInt("track-list/$i/ff-index")?.let { track["ffIndex"] = it }

            val selected = mpv?.getPropertyBoolean("track-list/$i/selected") ?: false
            track["selected"] = selected

            tracks.add(track)
        }

        subtitleTracksCache = tracks
        return tracks
    }
    
    fun setSubtitleTrack(trackId: Int) {
        invalidateTrackCaches()
        Log.i(TAG, "setSubtitleTrack: setting sid to $trackId")
        if (trackId < 0) {
            mpv?.setPropertyString("sid", "no")
        } else {
            mpv?.setPropertyInt("sid", trackId)
        }
        applyBidiModeFor(trackId)
    }

    private fun applyBidiModeFor(trackId: Int) {
        val isAss = trackId >= 0 && subtitleCodecFor(trackId).let { it == "ass" || it == "ssa" }
        mpv?.setPropertyString("sub-ass-style-overrides", if (isAss) "Encoding=-1" else "")
    }

    private fun subtitleCodecFor(trackId: Int): String? {
        val trackCount = mpv?.getPropertyInt("track-list/count") ?: 0
        for (i in 0 until trackCount) {
            if (mpv?.getPropertyString("track-list/$i/type") != "sub") continue
            if (mpv?.getPropertyInt("track-list/$i/id") != trackId) continue
            return mpv?.getPropertyString("track-list/$i/codec")
        }
        return null
    }
    
    fun disableSubtitles() {
        invalidateTrackCaches()
        mpv?.setPropertyString("sid", "no")
        applyBidiModeFor(-1)
    }
    
    fun getCurrentSubtitleTrack(): Int {
        return mpv?.getPropertyInt("sid") ?: 0
    }
    
    fun addSubtitleFile(url: String, select: Boolean = true) {
        invalidateTrackCaches()
        val flag = if (select) "select" else "cached"
        mpv?.command(arrayOf("sub-add", url, flag))
        if (select) applyBidiModeFor(mpv?.getPropertyInt("sid") ?: -1)
        // Track runtime side-loads too, so they survive a resume-recovery
        // reload just like external subs passed to load().
        if (url.isNotEmpty() && url !in activeExternalSubtitles) {
            activeExternalSubtitles = activeExternalSubtitles + url
        }
    }
    
    // MARK: - Subtitle Positioning
    
    fun setSubtitlePosition(position: Int) {
        mpv?.setPropertyInt("sub-pos", position)
    }
    
    fun setSubtitleScale(scale: Double) {
        mpv?.setPropertyDouble("sub-scale", scale)
    }
    
    fun setSubtitleMarginY(margin: Int) {
        mpv?.setPropertyInt("sub-margin-y", margin)
    }
    
    fun setSubtitleAlignX(alignment: String) {
        mpv?.setPropertyString("sub-align-x", alignment)
    }
    
    fun setSubtitleAlignY(alignment: String) {
        mpv?.setPropertyString("sub-align-y", alignment)
    }
    
    fun setSubtitleFontSize(size: Int) {
        mpv?.setPropertyInt("sub-font-size", size)
    }

    fun setSubtitleBorderStyle(style: String) {
        mpv?.setPropertyString("sub-border-style", style)
    }

    fun setSubtitleBackgroundColor(color: String) {
        mpv?.setPropertyString("sub-back-color", color)
    }

    fun setSubtitleAssOverride(mode: String) {
        mpv?.setPropertyString("sub-ass-override", if (mode == "no") "scale" else mode)
    }

    // MARK: - Sync offsets, volume boost, dialogue boost, mono (iOS player menus)
    //
    // Same mpv properties and values as iOS MPVLayerRenderer.swift. Each
    // setter logs mpv's value read back, so a change can be checked in logcat.

    fun setSubtitleDelay(seconds: Double) {
        mpv?.setPropertyDouble("sub-delay", seconds)
        logPlayerMenuProperty("sub-delay")
    }

    fun setAudioDelay(seconds: Double) {
        mpv?.setPropertyDouble("audio-delay", seconds)
        logPlayerMenuProperty("audio-delay")
    }

    fun setVolumeBoost(percent: Int) {
        // Softvol gain: 100 = neutral, above amplifies. volume-max defaults
        // to 130, so lift the ceiling first or 150/200% writes get clamped.
        mpv?.setPropertyString("volume-max", "200")
        mpv?.setPropertyDouble("volume", percent.toDouble())
        logPlayerMenuProperty("volume-max", "volume")
    }

    /**
     * Speech-clarity EQ. iOS sets mpv's `af` to an FFmpeg equalizer chain;
     * this libmpv has no equalizer filter, so the same curve runs as an
     * Android effect on mpv's audio session (see [DialogueBoost]).
     */
    fun setDialogueBoost(enabled: Boolean) {
        if (audioSessionId <= 0) {
            Log.w(TAG, "[PlayerMenu] dialogue boost unavailable: no audio session")
            return
        }
        val boost = dialogueBoost ?: DialogueBoost(audioSessionId).also { dialogueBoost = it }
        Log.i(TAG, "[PlayerMenu] dialogue boost ${boost.setEnabled(enabled)}")
    }

    /**
     * Accessibility mono downmix: all channels into one, so both ears hear
     * the full mix. "auto-safe" is mpv's default layout pick.
     */
    fun setMonoDownmix(enabled: Boolean) {
        mpv?.setPropertyString("audio-channels", if (enabled) "mono" else "auto-safe")
        logPlayerMenuProperty("audio-channels")
    }

    private fun logPlayerMenuProperty(vararg names: String) {
        val values = names.joinToString(" ") { "$it=${mpv?.getPropertyString(it)}" }
        Log.i(TAG, "[PlayerMenu] $values current-ao=${mpv?.getPropertyString("current-ao")}")
    }

    // MARK: - Audio Track Controls
    
    fun getAudioTracks(): List<Map<String, Any>> {
        audioTracksCache?.let { return it }
        val tracks = mutableListOf<Map<String, Any>>()
        
        val trackCount = mpv?.getPropertyInt("track-list/count") ?: 0
        
        for (i in 0 until trackCount) {
            val trackType = mpv?.getPropertyString("track-list/$i/type") ?: continue
            if (trackType != "audio") continue
            
            val trackId = mpv?.getPropertyInt("track-list/$i/id") ?: continue
            val track = mutableMapOf<String, Any>("id" to trackId)
            
            mpv?.getPropertyString("track-list/$i/title")?.let { track["title"] = it }
            mpv?.getPropertyString("track-list/$i/lang")?.let { track["lang"] = it }
            mpv?.getPropertyString("track-list/$i/codec")?.let { track["codec"] = it }
            
            val channels = mpv?.getPropertyInt("track-list/$i/audio-channels")
            if (channels != null && channels > 0) {
                track["channels"] = channels
            }
            
            val selected = mpv?.getPropertyBoolean("track-list/$i/selected") ?: false
            track["selected"] = selected
            
            tracks.add(track)
        }
        
        audioTracksCache = tracks
        return tracks
    }
    
    fun setAudioTrack(trackId: Int) {
        invalidateTrackCaches()
        Log.i(TAG, "setAudioTrack: setting aid to $trackId")
        mpv?.setPropertyInt("aid", trackId)
    }
    
    fun getCurrentAudioTrack(): Int {
        return mpv?.getPropertyInt("aid") ?: 0
    }

    // MARK: - Video Scaling

    fun setZoomedToFill(zoomed: Boolean) {
        // panscan: 0.0 = fit (letterbox), 1.0 = fill (crop)
        val panscanValue = if (zoomed) 1.0 else 0.0
        Log.i(TAG, "setZoomedToFill: setting panscan to $panscanValue")
        mpv?.setPropertyDouble("panscan", panscanValue)
    }

    // MARK: - Technical Info

    fun getTechnicalInfo(): Map<String, Any> {
        val info = mutableMapOf<String, Any>()

        // Video dimensions
        mpv?.getPropertyInt("video-params/w")?.takeIf { it > 0 }?.let {
            info["videoWidth"] = it
        }
        mpv?.getPropertyInt("video-params/h")?.takeIf { it > 0 }?.let {
            info["videoHeight"] = it
        }

        // Video codec
        mpv?.getPropertyString("video-format")?.let {
            info["videoCodec"] = it
        }

        // Audio codec
        mpv?.getPropertyString("audio-codec-name")?.let {
            info["audioCodec"] = it
        }

        // FPS (container fps)
        mpv?.getPropertyDouble("container-fps")?.takeIf { it > 0 }?.let {
            info["fps"] = it
        }

        // Video bitrate (bits per second)
        mpv?.getPropertyInt("video-bitrate")?.takeIf { it > 0 }?.let {
            info["videoBitrate"] = it
        }

        // Audio bitrate (bits per second)
        mpv?.getPropertyInt("audio-bitrate")?.takeIf { it > 0 }?.let {
            info["audioBitrate"] = it
        }

        // Demuxer cache duration (seconds of video buffered)
        mpv?.getPropertyDouble("demuxer-cache-duration")?.let {
            info["cacheSeconds"] = it
        }

        // Configured cache limits — read back from mpv to confirm user
        // settings actually took effect. mpv stores byte sizes as int64
        // (bytes); convert to MiB for display.
        mpv?.getPropertyInt("demuxer-max-bytes")?.let { bytes ->
            info["demuxerMaxBytes"] = bytes / (1024 * 1024)
        }
        mpv?.getPropertyInt("demuxer-max-back-bytes")?.let { bytes ->
            info["demuxerMaxBackBytes"] = bytes / (1024 * 1024)
        }
        mpv?.getPropertyDouble("cache-secs")?.let { secs ->
            info["cacheSecsLimit"] = secs
        }

        // Dropped frames
        mpv?.getPropertyInt("frame-drop-count")?.let {
            info["droppedFrames"] = it
        }

        // Active video output driver (read from MPV to confirm what's actually applied)
        mpv?.getPropertyString("vo")?.let {
            info["voDriver"] = it
        }

        // Active hardware decoder.
        // hwdec-current yields e.g. "mediacodec",
        // "mediacodec-copy", "auto-copy" or empty when SW decoding.
        mpv?.getPropertyString("hwdec-current")?.let {
            info["hwdec"] = it
        }

        // Estimated video output fps (renderer-side, after filtering).
        // Useful for diagnosing display/pipeline drops vs container fps.
        mpv?.getPropertyDouble("estimated-vf-fps")?.takeIf { it > 0 }?.let {
            info["estimatedVfFps"] = it
        }

        return info
    }

    // MARK: - MPVLib.EventObserver
    
    override fun eventProperty(property: String) {
        // Property changed but no value provided
    }
    
    override fun eventProperty(property: String, value: Long) {
        when (property) {
            "track-list/count" -> {
                invalidateTrackCaches()
                if (value > 0) {
                    Log.i(TAG, "Track list updated: $value tracks available")
                    // Initial identity selection must follow FILE_LOADED's
                    // setup; later track arrivals can refresh the menu.
                    if (mediaReady) notifyMain { delegate?.onTracksReady() }
                }
            }
            "video-params/w" -> {
                val width = value.toInt()
                if (width > 0 && width != _videoWidth) {
                    _videoWidth = width
                    notifyVideoDimensionsIfReady()
                }
            }
            "video-params/h" -> {
                val height = value.toInt()
                if (height > 0 && height != _videoHeight) {
                    _videoHeight = height
                    notifyVideoDimensionsIfReady()
                }
            }
        }
    }
    
    private fun notifyVideoDimensionsIfReady() {
        if (_videoWidth > 0 && _videoHeight > 0) {
            Log.i(TAG, "Video dimensions: ${_videoWidth}x${_videoHeight}")
            notifyMain { delegate?.onVideoDimensionsChanged(_videoWidth, _videoHeight) }
        }
    }
    
    override fun eventProperty(property: String, value: Boolean) {
        when (property) {
            "pause" -> {
                if (value != _isPaused) {
                    _isPaused = value
                    // A user pause is not a stall; re-arm on resume if the
                    // stream still has not produced anything.
                    if (value) disarmStartWatchdog() else if (waitingForPicture || _isLoading) armStartWatchdog()
                    notifyMain { delegate?.onPauseChanged(value) }
                }
            }
            "paused-for-cache" -> {
                if (value != _isLoading) {
                    _isLoading = value
                    notifyMain { delegate?.onLoadingChanged(value) }
                }
            }
            "eof-reached" -> notifyMain { delegate?.onEndedChanged(value) }
        }
    }
    
    override fun eventProperty(property: String, value: String) {
        // Handle string properties if needed
    }
    
    override fun eventProperty(property: String, value: Double) {
        when (property) {
            "duration" -> {
                cachedDuration = value
                // A stream that has not produced media yet reports 0/0; see
                // hasMediaPosition(). Forwarding it overwrote the resume point
                // and the stop report then wiped it on the server.
                if (hasMediaPosition()) {
                    notifyMain { delegate?.onPositionChanged(cachedPosition, cachedDuration, cachedCacheSeconds) }
                }
            }
            "time-pos" -> {
                cachedPosition = value
                // Always update immediately when seeking, otherwise throttle to once per second
                val now = System.currentTimeMillis()
                val shouldUpdate = (_isSeeking || (now - lastProgressUpdateTime >= 1000)) && hasMediaPosition()
                if (shouldUpdate) {
                    lastProgressUpdateTime = now
                    notifyMain { delegate?.onPositionChanged(cachedPosition, cachedDuration, cachedCacheSeconds) }
                }
            }
            "demuxer-cache-duration" -> {
                cachedCacheSeconds = value
            }
        }
    }
    
    override fun event(eventId: Int) {
        when (eventId) {
            MPVLib.MPV_EVENT_START_FILE -> {
                // mpv has finished with whatever load() stopped and is now
                // opening the new file; any END_FILE from here on is this
                // file's own.
                expectingEndFile = false
                openingFile = true
            }
            MPVLib.MPV_EVENT_FILE_LOADED -> {
                expectingEndFile = false
                openingFile = false
                invalidateTrackCaches()
                mediaReady = true
                pendingExternalSubtitles = emptyList()
                pendingSelectedExternalSubtitle = -1

                // Apply the initial audio/subtitle selection now that the file's
                // tracks are enumerated. Setting sid/aid before `loadfile` does not
                // reliably stick for embedded tracks (the selection is silently
                // dropped), so we (re)apply here for embedded and external alike.
                // This is what makes a carried-over subtitle show up on the next
                // episode without a manual re-selection.
                initialAudioId?.let { if (it > 0) setAudioTrack(it) }
                initialSubtitleId?.let { setSubtitleTrack(it) } ?: disableSubtitles()

                // The first tracks-ready callback follows native initial
                // setup. JS selects by identity once; later arrivals preserve
                // a deliberate menu choice.
                notifyMain { delegate?.onTracksReady() }

                // Files already fetched are attached after the embedded-track
                // setup. Late IO completion schedules the same operation.
                readySidecars.keys.toList().forEach { addReadySidecar(it) }

                if (!isReadyToSeek) {
                    isReadyToSeek = true
                    notifyMain { delegate?.onReadyToSeek() }
                }
                
                if (_isLoading) {
                    _isLoading = false
                    notifyMain { delegate?.onLoadingChanged(false) }
                }
            }
            MPVLib.MPV_EVENT_SEEK -> {
                // Seek started - show loading indicator and enable immediate progress updates
                _isSeeking = true
                waitingForPicture = true
                armStartWatchdog()
                if (!_isLoading) {
                    _isLoading = true
                    notifyMain { delegate?.onLoadingChanged(true) }
                }
            }
            MPVLib.MPV_EVENT_PLAYBACK_RESTART -> {
                // A pre-load pause observation may update the cache while its
                // main callback is correctly discarded for the old source.
                // Publish an authoritative state at the first decoded frame,
                // even if the property value itself has not changed again.
                _isPaused = mpv?.getPropertyBoolean("pause") ?: _isPaused
                notifyMain { delegate?.onPauseChanged(_isPaused) }
                // Video playback has started/restarted (including after seek)
                disarmStartWatchdog()
                waitingForPicture = false
                _isSeeking = false
                if (_isLoading) {
                    _isLoading = false
                    notifyMain { delegate?.onLoadingChanged(false) }
                }
            }
            MPVLib.MPV_EVENT_END_FILE -> {
                // The end of the file load() replaced arrives after the new
                // file's timeout has started, and must not stop it.
                if (!expectingEndFile) {
                    disarmStartWatchdog()
                    waitingForPicture = false
                }
                // The pinned libmpv-android delivers event(int) with no
                // end-file reason, so unlike iOS this cannot read
                // MPV_END_FILE_REASON_ERROR. A file that ends while the
                // renderer is still active, was not replaced by load(), and
                // is nowhere near its duration did not end on purpose — treat
                // it as a failure so the player shows Retry/Close instead of a
                // frozen frame. Natural EOF lands within the last two seconds
                // and is excluded; a real end-file reason needs a JNI change
                // to the library and is a separate, later project.
                if (isRunning && openingFile && !expectingEndFile) {
                    // The file never opened. Before this, the END_FILE was
                    // swallowed and the start watchdog disarmed above, so a
                    // Resume with the network gone spun forever.
                    openingFile = false
                    Log.w(TAG, "Playback could not open the stream")
                    _isLoading = false
                    notifyMain {
                        delegate?.onLoadingChanged(false)
                        delegate?.onPlaybackFailed("Playback could not start")
                    }
                    return
                }
                openingFile = false
                val duration = cachedDuration
                val position = cachedPosition
                val looksLikeFailure =
                    isRunning &&
                    !expectingEndFile &&
                    duration > 0.0 &&
                    position < duration - 2.0
                if (looksLikeFailure) {
                    Log.w(TAG, "Playback ended unexpectedly at ${"%.1f".format(position)}s of ${"%.1f".format(duration)}s")
                    _isLoading = false
                    notifyMain {
                        // mpv does not flip pause on a fatal error, so the
                        // spinner would otherwise outlive the failure.
                        delegate?.onLoadingChanged(false)
                        delegate?.onPlaybackFailed("Playback stopped unexpectedly")
                    }
                } else {
                    Log.i(TAG, "Playback ended")
                }
            }
            MPVLib.MPV_EVENT_SHUTDOWN -> {
                Log.w(TAG, "MPV shutdown")
            }
        }
    }
}

