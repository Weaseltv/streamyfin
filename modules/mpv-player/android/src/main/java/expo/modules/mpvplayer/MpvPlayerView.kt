package expo.modules.mpvplayer

import java.util.concurrent.CompletableFuture

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewGroup
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Configuration for loading a video
 */
data class VideoLoadConfig(
    val url: String,
    val headers: Map<String, String>? = null,
    val externalSubtitles: List<String>? = null,
    /** Index into `externalSubtitles` of the initially-selected sidecar (-1 = none). */
    val initialExternalSubtitleIndex: Int = -1,
    val externalSubtitleBaseUrl: String? = null,
    val startPosition: Double? = null,
    val autoplay: Boolean = true,
    val initialSubtitleId: Int? = null,
    val initialAudioId: Int? = null,
    val voDriver: String? = null,
    val cacheEnabled: String? = null,
    val cacheSeconds: Int? = null,
    val demuxerMaxBytes: Int? = null,
    val demuxerMaxBackBytes: Int? = null,
)

/**
 * MpvPlayerView - ExpoView that hosts the MPV player.
 *
 * Uses SurfaceView (not TextureView) so the surface routes directly to
 * SurfaceFlinger (the OS compositor) rather than compositing into the
 * app's window surface. This matches mpv-android's architecture and
 * gives mpv a standalone surface.
 *
 * PiP black-screen mitigation: SurfaceView's surface is destroyed and
 * recreated on PiP entry/exit, and the new surface's initial dimensions
 * can be stale until the next layout pass. We push dimension updates to
 * mpv via both SurfaceHolder.Callback.surfaceChanged AND an
 * OnLayoutChangeListener, so the PiP transition (which fires layout
 * passes on the view itself) reaches mpv promptly.
 */
class MpvPlayerView(context: Context, appContext: AppContext) : ExpoView(context, appContext),
    MPVLayerRenderer.Delegate, SurfaceHolder.Callback {

    companion object {
        private const val TAG = "MpvPlayerView"

        // Grace window after onActivityResumed before running the resume
        // recovery, so surfaceCreated (surface-destroyed case) has fired and
        // the holder has a valid surface. If the surface survived the
        // screensaver and surfaceCreated never fires, this still runs.
        private const val RESUME_RECOVERY_DELAY_MS = 300L

        // How often, and for how long, to look again after the host stops
        // while still reporting picture-in-picture (see registerBackgroundPause).
        private const val PIP_CLOSE_CHECK_INTERVAL_MS = 250L
        private const val PIP_CLOSE_CHECK_TRIES = 12
    }

    // Event dispatchers
    val onLoad by EventDispatcher()
    val onPlaybackStateChange by EventDispatcher()
    val onProgress by EventDispatcher()
    val onError by EventDispatcher()
    val onTracksReady by EventDispatcher()
    val onPictureInPictureChange by EventDispatcher()

    private var surfaceView: SurfaceView
    private var renderer: MPVLayerRenderer? = null
    private var pipController: PiPController? = null

    private var currentUrl: String? = null
    private var cachedPosition: Double = 0.0
    private var cachedDuration: Double = 0.0
    private var intendedPlayState: Boolean = false
    private var surfaceReady: Boolean = false
    private var pendingConfig: VideoLoadConfig? = null
    private var rendererStarted: Boolean = false
    private var activeSurface: Surface? = null

    // PiP state tracking
    private val pipHandler = Handler(Looper.getMainLooper())

    // R29: this player's audio-focus owner (calls, alarms, other audio,
    // headphones unplugged). See AudioFocusController.
    private val audioFocus = AudioFocusController(context, object : AudioFocusController.Delegate {
        override fun onFocusPause() = pauseForSystem()
        override fun onFocusResume() = play()
        override fun isPlaying() = intendedPlayState
    })

    // Resume-recovery state: recreate the decoder when returning from the
    // screensaver / app background while paused. See
    // MPVLayerRenderer.recoverVideoOutput for why zero-copy hwdec=mediacodec
    // needs this.
    private var hostActivity: Activity? = null
    private var lifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
    private var lifecycleRegistered = false
    private val recoverResumeRunnable = Runnable { runResumeRecovery() }

    init {
        setBackgroundColor(Color.BLACK)

        // SurfaceView for video rendering. Routes the surface directly to
        // SurfaceFlinger (the OS compositor), giving mpv a standalone
        // surface. TextureView composites into the app's window surface
        // which is less efficient and breaks PiP transitions.
        surfaceView = SurfaceView(context).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        surfaceView.holder.addCallback(this@MpvPlayerView)
        addView(surfaceView)

        // Push dimension updates to mpv on every view bounds change. This
        // is the primary PiP black-screen fix: entering PiP fires a layout
        // pass on the SurfaceView itself, and we proactively tell mpv the
        // new size so it resizes its EGL swapchain before rendering.
        surfaceView.addOnLayoutChangeListener { _, left, top, right, bottom,
                                                  oldLeft, oldTop, oldRight, oldBottom ->
            val w = right - left
            val h = bottom - top
            val oldW = oldRight - oldLeft
            val oldH = oldBottom - oldTop
            if (w > 0 && h > 0 && (w != oldW || h != oldH)) {
                renderer?.updateSurfaceSize(w, h)
            }
        }

        // Initialize PiP controller with Expo's AppContext for proper activity access
        pipController = PiPController(context, appContext)
        pipController?.setPlayerView(surfaceView)
        pipController?.delegate = object : PiPController.Delegate {
            override fun onPlay() {
                play()
            }

            override fun onPause() {
                pause()
            }

            override fun onSeekBy(seconds: Double) {
                seekBy(seconds)
            }

            override fun onPictureInPictureModeChanged(isInPiP: Boolean) {
                if (isInPiP) {
                    // Post size syncs after the PiP layout settles. Two passes
                    // catch both the immediate surface re-attach and the
                    // post-animation layout pass. Replaces the old TextureView
                    // measure/layout polling hack (forcePiPBufferSize).
                    pipHandler.removeCallbacksAndMessages(null)
                    pipHandler.postDelayed({ syncSurfaceSizeToView() }, 100)
                    pipHandler.postDelayed({ syncSurfaceSizeToView() }, 500)
                } else {
                    // Restore from PiP: surface resized back to fullscreen.
                    pipHandler.removeCallbacksAndMessages(null)
                    pipHandler.postDelayed({ syncSurfaceSizeToView() }, 100)
                }
                onPictureInPictureChange(mapOf("isActive" to isInPiP))
            }
        }

        // Renderer is created lazily in loadVideo once we have the voDriver setting
        renderer = MPVLayerRenderer(context)
        renderer?.delegate = this

        // Watch the host activity's lifecycle to recover the video pipeline
        // when returning from the screensaver while paused.
        registerLifecycleCallbacks()
        registerBackgroundPause()
    }

    /**
     * Start the renderer with the given VO driver.
     * Called lazily on first loadVideo so user settings are available.
     */
    private fun ensureRendererStarted(voDriver: String?) {
        if (rendererStarted) return

        try {
            renderer?.start(voDriver ?: "gpu-next")
            rendererStarted = true

            // If the surface is already alive (surfaceCreated fired before
            // loadVideo), attach it now. With SurfaceView the surface is
            // owned by the holder, so we read it from there directly rather
            // than stashing it on the side.
            surfaceView.holder.surface?.takeIf { it.isValid }?.let { surface ->
                activeSurface = surface
                renderer?.attachSurface(surface)
                syncSurfaceSizeToView()
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start renderer: ${e.message}")
            onError(mapOf("error" to "Failed to start renderer: ${e.message}"))
        }
    }

    // MARK: - SurfaceHolder.Callback

    override fun surfaceCreated(holder: SurfaceHolder) {
        val surface = holder.surface
        surfaceReady = true

        if (rendererStarted) {
            // The previous Surface reference is holder-owned; do NOT release
            // it (SurfaceView manages its lifecycle). Just track the new one.
            activeSurface = surface
            renderer?.attachSurface(surface)
            // Push the actual view dimensions immediately so mpv doesn't
            // render against stale full-screen geometry during PiP transitions.
            syncSurfaceSizeToView()
        }

        // If we have a pending load, execute it now
        pendingConfig?.let { config ->
            ensureRendererStarted(config.voDriver)
            loadVideoInternal(config)
            pendingConfig = null
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (width > 0 && height > 0) {
            renderer?.updateSurfaceSize(width, height)
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        surfaceReady = false
        renderer?.detachSurface()
        // Do NOT issue mpv "stop" here. Playback continues against the
        // demuxer; when surfaceCreated fires again (PiP entry/exit, app
        // background/foreground), we re-attach and frames resume. This
        // matches the keep-open=always setting in MPVLayerRenderer.
        //
        // Do NOT release activeSurface — SurfaceView owns it via the holder.
        activeSurface = null
    }

    /**
     * Read the actual SurfaceView width/height and push them to mpv.
     * The PiP transition can fire surfaceCreated before the view's layout
     * has settled to PiP dimensions, so we re-sync after layout passes.
     */
    private fun syncSurfaceSizeToView() {
        if (!surfaceReady) return
        val w = surfaceView.width
        val h = surfaceView.height
        if (w > 0 && h > 0) {
            renderer?.updateSurfaceSize(w, h)
        }
    }

    // MARK: - Video Loading

    fun loadVideo(config: VideoLoadConfig) {
        // Skip reload if same URL is already playing
        if (currentUrl == config.url) {
            return
        }

        if (!surfaceReady) {
            // Surface not ready, store config and load when ready
            pendingConfig = config
            return
        }

        // Ensure renderer is started with the configured VO driver
        ensureRendererStarted(config.voDriver)

        loadVideoInternal(config)
    }

    private fun loadVideoInternal(config: VideoLoadConfig) {
        currentUrl = config.url

        // On the command thread (R28): load stops the previous file and
        // queues the new one, both blocking JNI. The play() below is queued
        // behind it on the same thread, so the order is kept.
        val r = renderer
        r?.runLoad {
            r.load(
                url = config.url,
                headers = config.headers,
                startPosition = config.startPosition,
                externalSubtitles = config.externalSubtitles,
                initialExternalSubtitleIndex = config.initialExternalSubtitleIndex,
                externalSubtitleBaseUrl = config.externalSubtitleBaseUrl,
                initialSubtitleId = config.initialSubtitleId,
                initialAudioId = config.initialAudioId,
                cacheEnabled = config.cacheEnabled,
                cacheSeconds = config.cacheSeconds,
                demuxerMaxBytes = config.demuxerMaxBytes,
                demuxerMaxBackBytes = config.demuxerMaxBackBytes
            )
        }

        if (config.autoplay) {
            play()
        }

        onLoad(mapOf("url" to config.url))
    }

    // Convenience method for simple loads
    fun loadVideo(url: String, headers: Map<String, String>? = null) {
        loadVideo(VideoLoadConfig(url = url, headers = headers))
    }

    // MARK: - Playback Controls

    fun play() {
        if (!audioFocus.onPlay()) {
            // Refused: another app holds focus, or Android will not grant it
            // to an app in this state. Stay paused rather than play over it.
            // mpv reports a pause only when its state changes, and it may
            // already be paused, so tell JS here: its play button has already
            // switched to "playing".
            pauseForSystem()
            onPauseChanged(true)
            return
        }
        intendedPlayState = true
        val r = renderer
        r?.runCommand("play") { r.play() }
        pipController?.setPlaybackRate(1.0)
    }

    fun pause() {
        audioFocus.onUserPause()
        pauseForSystem()
    }

    /**
     * Pause the engine on its command thread (R28). Called directly for a
     * pause the system caused (focus loss, route change, leaving the screen);
     * [pause] is the user's pause and also cancels any pending auto-resume.
     */
    private fun pauseForSystem() {
        intendedPlayState = false
        val r = renderer
        r?.runCommand("pause") { r.pause() }
        pipController?.setPlaybackRate(0.0)
    }

    /**
     * Stop playback and release decoder resources.
     *
     * Delegates to [MPVLayerRenderer.stop], which issues mpv's "stop" command
     * on a background thread (flushing the demuxer and releasing the
     * MediaCodec hardware decoder) and drops the per-instance mpv handle.
     *
     * NOTE: this does NOT call `LibMPV.destroy()`. libmpv 1.0's
     * nativeDestroy has an internal use-after-free on the JNI global ref
     * path, so the native mpv handle is intentionally left for the JVM GC
     * / native finalizer rather than torn down synchronously. See
     * [MPVLib] class doc for the full rationale.
     *
     * Call this BEFORE navigating away from the player screen so the
     * decoder is reclaimed before the next screen (or the next episode's
     * player) mounts. Otherwise Expo Router renders the new screen first
     * and you briefly have two mpv instances + two 4K decoders alive —
     * instant OOM on a 2 GB device.
     */
    fun destroy() {
        // Deferred: JS calls destroy() and then loads the next episode on this
        // same view. Giving focus back at once would mean asking for it again
        // a moment later, which Android 15 can refuse when the app is not on
        // top (picture-in-picture).
        audioFocus.releaseSoon()
        renderer?.stop()

        // Reset view-level state so a subsequent loadVideo() on the SAME view
        // instance re-creates the mpv handle and re-attaches the still-live
        // SurfaceView surface. Without this, rendererStarted stays true and
        // ensureRendererStarted() early-returns, so renderer.start() is never
        // called again — but stop() already nulled the renderer's mpv handle.
        // The next loadVideo() then runs loadVideoInternal() -> renderer.load()
        // against mpv == null, where every mpv?.command() (including the
        // "stop" and load commands) silently no-ops, leaving a black frame.
        //
        // This path is hit by direct-player.tsx's goToNextItem()/stop(),
        // which call destroy() immediately before router.replace() to the
        // same route — Expo Router reuses the same MpvPlayerView instance,
        // so the next source load happens on this view without a remount.
        //
        // SurfaceView note: the surface is owned by the holder and survives
        // across destroy()/loadVideo() on the same view instance. The next
        // ensureRendererStarted() reads it from surfaceView.holder.surface.
        rendererStarted = false
        currentUrl = null
        activeSurface = null
    }

    fun seekTo(position: Double) {
        renderer?.requestSeekTo(position)
    }

    fun seekBy(offset: Double) {
        renderer?.requestSeekBy(offset)
    }

    fun setSpeed(speed: Double) {
        command("setSpeed") { it.setSpeed(speed) }
    }

    fun getSpeed(deliver: (Double) -> Unit) {
        query("getSpeed", 1.0, { it.getSpeed() }, deliver)
    }

    // Everything JS asks of the engine runs on the renderer's command thread
    // (R28); see MPVLayerRenderer.runCommand.
    private fun command(name: String, block: (MPVLayerRenderer) -> Unit) {
        val r = renderer ?: return
        r.runCommand(name) { block(r) }
    }

    private fun <T> query(name: String, fallback: T, block: (MPVLayerRenderer) -> T, deliver: (T) -> Unit) {
        val r = renderer ?: return deliver(fallback)
        r.runQuery(name, fallback, { block(r) }, deliver)
    }

    fun isPaused(): Boolean {
        return renderer?.isPausedState ?: true
    }

    fun getCurrentPosition(): Double {
        return cachedPosition
    }

    fun getDuration(): Double {
        return cachedDuration
    }

    // MARK: - Picture in Picture

    /** Whether the system entered picture-in-picture; see PiPController. */
    fun startPictureInPicture(): Boolean {
        return pipController?.startPictureInPicture() ?: false
    }

    fun stopPictureInPicture() {
        pipHandler.removeCallbacksAndMessages(null)
        pipController?.stopPictureInPicture()
    }

    fun isPictureInPictureSupported(): Boolean {
        return pipController?.isPictureInPictureSupported() ?: false
    }

    fun isPictureInPictureActive(): Boolean {
        return pipController?.isPictureInPictureActive() ?: false
    }

    // MARK: - Subtitle Controls

    fun ensureExternalSubtitle(url: String, ordinal: Int, deliver: (Boolean) -> Unit) {
        val r = renderer ?: return deliver(false)
        r.runQuery<CompletableFuture<Boolean>?>("ensureSubtitle", null,
            { r.ensureExternalSubtitle(url, ordinal) }) { result ->
            if (result == null) deliver(false)
            else result.whenComplete { value, _ -> deliver(value == true) }
        }
    }

    fun getSubtitleTracks(deliver: (List<Map<String, Any>>) -> Unit) {
        query("getSubtitleTracks", emptyList(), { it.getSubtitleTracks() }, deliver)
    }

    fun setSubtitleTrack(trackId: Int) {
        command("setSubtitleTrack") { it.setSubtitleTrack(trackId) }
    }

    fun disableSubtitles() {
        command("disableSubtitles") { it.disableSubtitles() }
    }

    fun getCurrentSubtitleTrack(deliver: (Int) -> Unit) {
        query("getCurrentSubtitleTrack", 0, { it.getCurrentSubtitleTrack() }, deliver)
    }

    fun addSubtitleFile(url: String, select: Boolean = true) {
        command("addSubtitleFile") { it.addSubtitleFile(url, select) }
    }

    // MARK: - Subtitle Positioning

    fun setSubtitlePosition(position: Int) {
        command("setSubtitlePosition") { it.setSubtitlePosition(position) }
    }

    fun setSubtitleScale(scale: Double) {
        command("setSubtitleScale") { it.setSubtitleScale(scale) }
    }

    fun setSubtitleMarginY(margin: Int) {
        command("setSubtitleMarginY") { it.setSubtitleMarginY(margin) }
    }

    fun setSubtitleAlignX(alignment: String) {
        command("setSubtitleAlignX") { it.setSubtitleAlignX(alignment) }
    }

    fun setSubtitleAlignY(alignment: String) {
        command("setSubtitleAlignY") { it.setSubtitleAlignY(alignment) }
    }

    fun setSubtitleFontSize(size: Int) {
        command("setSubtitleFontSize") { it.setSubtitleFontSize(size) }
    }

    fun setSubtitleBorderStyle(style: String) {
        command("setSubtitleBorderStyle") { it.setSubtitleBorderStyle(style) }
    }

    fun setSubtitleBackgroundColor(color: String) {
        command("setSubtitleBackgroundColor") { it.setSubtitleBackgroundColor(color) }
    }

    fun setSubtitleAssOverride(mode: String) {
        command("setSubtitleAssOverride") { it.setSubtitleAssOverride(mode) }
    }

    // MARK: - Sync offsets, volume boost, dialogue boost, mono

    fun setSubtitleDelay(seconds: Double) {
        command("setSubtitleDelay") { it.setSubtitleDelay(seconds) }
    }

    fun setAudioDelay(seconds: Double) {
        command("setAudioDelay") { it.setAudioDelay(seconds) }
    }

    fun setVolumeBoost(percent: Int) {
        command("setVolumeBoost") { it.setVolumeBoost(percent) }
    }

    fun setDialogueBoost(enabled: Boolean) {
        command("setDialogueBoost") { it.setDialogueBoost(enabled) }
    }

    fun setMonoDownmix(enabled: Boolean) {
        command("setMonoDownmix") { it.setMonoDownmix(enabled) }
    }

    // MARK: - Audio Track Controls

    fun getAudioTracks(deliver: (List<Map<String, Any>>) -> Unit) {
        query("getAudioTracks", emptyList(), { it.getAudioTracks() }, deliver)
    }

    fun setAudioTrack(trackId: Int) {
        command("setAudioTrack") { it.setAudioTrack(trackId) }
    }

    fun getCurrentAudioTrack(deliver: (Int) -> Unit) {
        query("getCurrentAudioTrack", 0, { it.getCurrentAudioTrack() }, deliver)
    }

    // MARK: - Video Scaling

    private var _isZoomedToFill: Boolean = false

    fun setZoomedToFill(zoomed: Boolean) {
        _isZoomedToFill = zoomed
        command("setZoomedToFill") { it.setZoomedToFill(zoomed) }
    }

    fun isZoomedToFill(): Boolean {
        return _isZoomedToFill
    }

    // MARK: - Technical Info

    fun getTechnicalInfo(deliver: (Map<String, Any>) -> Unit) {
        query("getTechnicalInfo", emptyMap(), { it.getTechnicalInfo() }, deliver)
    }

    // MARK: - MPVLayerRenderer.Delegate

    override fun onPositionChanged(position: Double, duration: Double, cacheSeconds: Double) {
        cachedPosition = position
        cachedDuration = duration

        // Update PiP progress
        if (pipController?.isPictureInPictureActive() == true) {
            pipController?.setCurrentTime(position, duration)
        }

        onProgress(mapOf(
            "position" to position,
            "duration" to duration,
            "progress" to if (duration > 0) position / duration else 0.0,
            "cacheSeconds" to cacheSeconds
        ))
    }

    override fun onPauseChanged(isPaused: Boolean) {
        pipController?.setPlaybackRate(if (isPaused) 0.0 else 1.0)

        onPlaybackStateChange(mapOf(
            "isPaused" to isPaused,
            "isPlaying" to !isPaused
        ))
    }

    override fun onLoadingChanged(isLoading: Boolean) {
        onPlaybackStateChange(mapOf(
            "isLoading" to isLoading
        ))
    }

    override fun onEndedChanged(isEnded: Boolean) {
        onPlaybackStateChange(mapOf(
            "isEnded" to isEnded
        ))
    }

    override fun onReadyToSeek() {
        onPlaybackStateChange(mapOf(
            "isReadyToSeek" to true
        ))
    }

    override fun onTracksReady() {
        onTracksReady(emptyMap<String, Any>())
    }

    override fun onVideoDimensionsChanged(width: Int, height: Int) {
        pipController?.setVideoDimensions(width, height)
    }

    override fun onError(message: String) {
        onError(mapOf("error" to message))
    }

    override fun onPlaybackFailed(message: String) {
        // Same JS event as iOS's structured failure, with the honest reason:
        // the Android library gives us no end-file reason to forward.
        onError(mapOf("error" to message, "reason" to "unknown"))
    }

    // MARK: - Resume Recovery

    /**
     * Recreate the decoder when returning from the Android TV screensaver (or
     * app background) while paused. Triggered from the host activity's
     * onResume; the work is in [MPVLayerRenderer.recoverVideoOutput]. The
     * playing case is skipped — the render thread re-primes the VO on surface
     * reattach by itself — as is PiP (it owns its surface lifecycle).
     */
    private fun runResumeRecovery() {
        if (!rendererStarted) return
        if (pipController?.isPictureInPictureActive() == true) return
        if (intendedPlayState) return  // playing self-heals
        val surface = surfaceView.holder.surface?.takeIf { it.isValid }
        Log.i(TAG, "[Recover] onResume recovery — paused, surfaceValid=${surface != null}")
        val r = renderer
        r?.runCommand("recoverVideoOutput") { r.recoverVideoOutput(surface) }
    }

    private fun registerLifecycleCallbacks() {
        if (lifecycleRegistered) return
        // Resume-recovery is TV-only. Only TV's zero-copy hwdec=mediacodec
        // binds MediaCodec directly to the display surface, so only TV needs
        // decoder recreation after a system-initiated surface loss (screensaver
        // / app background while paused). Phones (mediacodec-copy) and the
        // emulator self-heal via the surfaceCreated → attachSurface path, so we
        // don't even register there — no callback overhead, no spurious resets.
        if (renderer?.isTv != true) {
            Log.i(TAG, "[Recover] skipping lifecycle registration (isTv=${renderer?.isTv})")
            return
        }
        Log.i(TAG, "[Recover] registering lifecycle recovery (TV)")
        val app = context.applicationContext as? Application ?: run {
            Log.w(TAG, "Cannot register lifecycle callbacks: no Application")
            return
        }
        lifecycleCallbacks = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityResumed(activity: Activity) {
                val host = hostActivity ?: findActivity().also { hostActivity = it }
                if (activity !== host) {
                    if (host == null) {
                        Log.i(TAG, "[Recover] onActivityResumed — host unresolved, activity=${activity.javaClass.simpleName}; skipping")
                    }
                    return
                }
                Log.i(
                    TAG,
                    "[Recover] onActivityResumed — host resumed, hasMedia=${currentUrl != null}, pip=${pipController?.isPictureInPictureActive()}, paused=${!intendedPlayState}"
                )
                // Only recover when there's loaded media, we're paused, and not
                // in PiP. Playing self-heals; nothing loaded yet = nothing to
                // recover.
                if (currentUrl == null) return
                if (pipController?.isPictureInPictureActive() == true) return
                if (intendedPlayState) return
                // Post past the resume/surfaceCreated race so the holder has a
                // valid surface, then recreate the decoder against it.
                pipHandler.removeCallbacks(recoverResumeRunnable)
                pipHandler.postDelayed(recoverResumeRunnable, RESUME_RECOVERY_DELAY_MS)
            }
            override fun onActivityPaused(activity: Activity) {
                if (activity === hostActivity) {
                    Log.i(TAG, "[Recover] onActivityPaused — host paused")
                }
            }
            override fun onActivityStopped(activity: Activity) {
                if (activity === hostActivity) {
                    Log.i(TAG, "[Recover] onActivityStopped — host stopped")
                }
            }
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        }
        app.registerActivityLifecycleCallbacks(lifecycleCallbacks)
        lifecycleRegistered = true
    }

    /**
     * Phones pause video when the app leaves the screen, unless it is in
     * picture-in-picture (owner decision, 2026-09-25). Before this, pressing
     * Home with PiP off, locking the phone or closing the PiP window left the
     * video playing unseen with its audio still running. Playback stays
     * paused when the user returns, including after a call that covered the
     * app. Android TV keeps its behaviour. Closing the PiP window needs the
     * extra look below ([pipCloseCheck]).
     */
    private var backgroundPauseCallbacks: Application.ActivityLifecycleCallbacks? = null

    /**
     * Closing the PiP window (its X, or dragging it off the screen) stops the
     * host while it still reports picture-in-picture; it leaves PiP only
     * afterwards, still stopped. Returning early on that stop left the video
     * playing unseen with no way to reach it (customer report, 2026-11-28).
     * So a stop inside PiP is looked at again for a few seconds: a host that
     * is still stopped and has left PiP was closed, and pauses. One that stays
     * in PiP (the screen locked over the window) keeps playing as before.
     */
    private var hostStopped = false
    private var pipCloseChecksLeft = 0
    private val pipCloseCheck = object : Runnable {
        override fun run() {
            if (!hostStopped) return
            val activity = findActivity() ?: return
            if (!activity.isInPictureInPictureMode) {
                pauseOffScreen("PiP window closed")
                return
            }
            if (--pipCloseChecksLeft > 0) {
                pipCloseHandler.postDelayed(this, PIP_CLOSE_CHECK_INTERVAL_MS)
            }
        }
    }
    // Not pipHandler: the PiP delegate clears all of pipHandler's callbacks.
    private val pipCloseHandler = Handler(Looper.getMainLooper())

    private fun pauseOffScreen(reason: String) {
        // Also when already paused: a call that paused the video and then
        // covered the app must not start it again unseen when the call ends.
        audioFocus.onUserPause()
        if (!intendedPlayState) return
        Log.i(TAG, "Host left the screen ($reason): pausing")
        pauseForSystem()
    }

    private fun registerBackgroundPause() {
        if (renderer?.isTv == true || backgroundPauseCallbacks != null) return
        val app = context.applicationContext as? Application ?: return
        val callbacks = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityStopped(activity: Activity) {
                if (activity !== findActivity()) return
                hostStopped = true
                pipCloseHandler.removeCallbacks(pipCloseCheck)
                if (activity.isInPictureInPictureMode) {
                    pipCloseChecksLeft = PIP_CLOSE_CHECK_TRIES
                    pipCloseHandler.postDelayed(pipCloseCheck, PIP_CLOSE_CHECK_INTERVAL_MS)
                    return
                }
                pauseOffScreen("outside PiP")
            }
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {
                if (activity !== findActivity()) return
                hostStopped = false
                pipCloseHandler.removeCallbacks(pipCloseCheck)
            }
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        }
        app.registerActivityLifecycleCallbacks(callbacks)
        backgroundPauseCallbacks = callbacks
    }

    private fun unregisterBackgroundPause() {
        pipCloseHandler.removeCallbacks(pipCloseCheck)
        val callbacks = backgroundPauseCallbacks ?: return
        (context.applicationContext as? Application)?.unregisterActivityLifecycleCallbacks(callbacks)
        backgroundPauseCallbacks = null
    }

    private fun unregisterLifecycleCallbacks() {
        pipHandler.removeCallbacks(recoverResumeRunnable)
        if (!lifecycleRegistered) return
        val app = context.applicationContext as? Application
        lifecycleCallbacks?.let { app?.unregisterActivityLifecycleCallbacks(it) }
        lifecycleCallbacks = null
        lifecycleRegistered = false
    }

    private fun findActivity(): Activity? {
        // Prefer Expo's currentActivity. The view's Context is a ReactContext
        // whose base is the Application, not the Activity, so walking the
        // context chain does not reliably reach the Activity. Mirrors
        // PiPController.getActivity().
        appContext.currentActivity?.let { return it }
        var ctx: Context = context
        while (ctx is ContextWrapper) {
            if (ctx is Activity) return ctx
            ctx = ctx.baseContext
        }
        return null
    }

    // MARK: - Cleanup

    /**
     * Proactively tear down the player. Called from onDetachedFromWindow so
     * the app releases mpv + decoder buffers when the View detaches from the
     * window. The JS-facing destroy() is intentionally thinner (just
     * renderer.stop()) — see this thread for why the full teardown was kept
     * off the JS path.
     */
    fun cleanup() {
        audioFocus.release()
        unregisterBackgroundPause()
        pipHandler.removeCallbacksAndMessages(null)
        unregisterLifecycleCallbacks()
        pipController?.stopPictureInPicture()
        renderer?.stop()
        renderer?.delegate = null

        // SurfaceView owns the Surface via its holder — do NOT release it.
        activeSurface = null
        surfaceReady = false
        currentUrl = null
        rendererStarted = false
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        cleanup()
    }
}
