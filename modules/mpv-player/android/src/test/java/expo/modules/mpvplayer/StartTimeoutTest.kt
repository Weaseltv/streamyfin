package expo.modules.mpvplayer

import android.app.UiModeManager
import android.content.Context
import android.os.Handler
import dev.jdtech.mpv.MPVLib as LibMPV
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkConstructor
import io.mockk.mockkObject
import io.mockk.unmockkAll
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * The 30 seconds after which a stream without a picture becomes an error.
 *
 * The real renderer; only Android and mpv itself are stand-ins. The order of
 * mpv's events is its own, recorded from mpv 0.41.
 */
class StartTimeoutTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** What runs when the 30 seconds are over, while they are counting. */
    @Volatile private var timeout: Runnable? = null
    private val mpv get() = LibMPV.listener
    private lateinit var renderer: MPVLayerRenderer
    private val errors = mutableListOf<String>()

    @Before
    fun player() {
        mockkConstructor(Handler::class)
        every { anyConstructed<Handler>().post(any()) } answers {
            firstArg<Runnable>().run()
            true
        }
        every { anyConstructed<Handler>().postDelayed(any(), 30_000L) } answers {
            timeout = firstArg()
            true
        }
        every { anyConstructed<Handler>().removeCallbacks(any()) } answers {
            if (timeout === firstArg<Runnable>()) timeout = null
        }

        val context = mockk<Context>(relaxed = true)
        every { context.getSystemService(Context.UI_MODE_SERVICE) } returns mockk<UiModeManager>(relaxed = true)
        every { context.getExternalFilesDir(null) } returns folder.root
        every { context.cacheDir } returns folder.root

        renderer = MPVLayerRenderer(context)
        mockkObject(renderer, recordPrivateCalls = true)
        every { renderer["isEmulator"]() } returns false
        renderer.delegate = mockk(relaxed = true) {
            every { onPlaybackFailed(any()) } answers { errors += firstArg<String>() }
        }
        renderer.start()
        settle()
        mpv.eventProperty("pause", false)
    }

    @After
    fun done() = unmockkAll()

    /** Waits until the renderer's own thread has done all it was asked. */
    private fun settle() {
        val done = CountDownLatch(1)
        renderer.runQuery("settle", Unit, {}) { done.countDown() }
        assertTrue(done.await(5, TimeUnit.SECONDS))
    }

    private fun load(url: String) {
        renderer.runLoad { renderer.load(url) }
        settle()
    }

    private fun starts() = mpv.event(MPVLib.MPV_EVENT_START_FILE)
    private fun ends() = mpv.event(MPVLib.MPV_EVENT_END_FILE)
    private fun seeks() = mpv.event(MPVLib.MPV_EVENT_SEEK)
    private fun showsPicture() = mpv.event(MPVLib.MPV_EVENT_PLAYBACK_RESTART)

    private fun opens() {
        starts()
        mpv.event(MPVLib.MPV_EVENT_FILE_LOADED)
        mpv.eventProperty("duration", 1440.0)
        mpv.eventProperty("paused-for-cache", false)
    }

    /** 30 seconds go by in which mpv reports nothing. */
    private fun errorsAfterHalfAMinute(): List<String> {
        settle()
        timeout?.also { timeout = null }?.run()
        settle()
        return errors
    }

    @Test
    fun `a stream that opens without a picture gives an error`() {
        load("http://server/one")
        opens()
        assertEquals(listOf("Playback did not start"), errorsAfterHalfAMinute())
    }

    @Test
    fun `a seek that never gets a picture gives an error`() {
        load("http://server/one")
        opens()
        showsPicture()
        seeks()
        mpv.eventProperty("paused-for-cache", true)
        mpv.eventProperty("paused-for-cache", false)
        assertEquals(listOf("Playback did not start"), errorsAfterHalfAMinute())
    }

    @Test
    fun `the end of the old stream does not stop the new one's timeout`() {
        load("http://server/one")
        opens()
        showsPicture()
        load("http://server/two")
        ends()
        starts()
        assertEquals(listOf("Playback did not start"), errorsAfterHalfAMinute())
    }

    @Test
    fun `a stream that plays gives no error`() {
        load("http://server/one")
        opens()
        showsPicture()
        assertEquals(emptyList<String>(), errorsAfterHalfAMinute())
    }

    @Test
    fun `a pause is not a stall, and the wait starts over on resume`() {
        load("http://server/one")
        opens()
        mpv.eventProperty("pause", true)
        assertEquals(emptyList<String>(), errorsAfterHalfAMinute())
        mpv.eventProperty("pause", false)
        assertEquals(listOf("Playback did not start"), errorsAfterHalfAMinute())
    }

    @Test
    fun `a stream that cannot be opened gives one error`() {
        load("http://server/one")
        starts()
        ends()
        assertEquals(listOf("Playback could not start"), errorsAfterHalfAMinute())
    }

    @Test
    fun `leaving the player gives no error`() {
        load("http://server/one")
        opens()
        settle()
        renderer.stop()
        assertEquals(emptyList<String>(), errorsAfterHalfAMinute())
    }
}
