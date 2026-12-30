package expo.modules.backgrounddownloader

import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val EMPTY = "Server returned an empty file"
private const val WEB_PAGE = "Server returned a web page instead of media"
private const val SIGN_IN = "<!DOCTYPE html><html><body>Sign in</body></html>"

/** Real downloads from a server on this computer. */
class OkHttpDownloadManagerTest {
  @get:Rule
  val folder = TemporaryFolder()

  @get:Rule
  val server = MockWebServer()

  private val movie = ByteArray(300_000) { (it % 251).toByte() }
  private val file by lazy { File(folder.root, "movie.mp4") }

  private fun answer(body: String, type: String = "video/mp4") =
    server.enqueue(MockResponse().setHeader("Content-Type", type).setBody(body))

  /** What the app is told: null when the download finished, otherwise the error. */
  private fun download(): String? {
    val result = CompletableFuture<String?>()
    OkHttpDownloadManager().startDownload(
      taskId = 1,
      url = server.url("/movie").toString(),
      destinationPath = file.path,
      onProgress = { _, _ -> },
      onComplete = { result.complete(null) },
      onError = { result.complete(it) }
    )
    return result.get(30, TimeUnit.SECONDS)
  }

  @Test
  fun `an empty answer is a failed download`() {
    answer("")
    assertEquals(EMPTY, download())
    assertFalse(file.exists())
  }

  @Test
  fun `an empty answer of unknown length is a failed download`() {
    server.enqueue(MockResponse().setChunkedBody("", 1024))
    assertEquals(EMPTY, download())
    assertFalse(file.exists())
  }

  @Test
  fun `a web page is a failed download`() {
    answer("Please sign in", type = "text/html; charset=utf-8")
    assertEquals(WEB_PAGE, download())
    assertFalse(file.exists())
  }

  @Test
  fun `a web page sent as a video is a failed download`() {
    answer("\uFEFF\n  $SIGN_IN")
    assertEquals(WEB_PAGE, download())
    assertFalse(file.exists())
  }

  @Test
  fun `a web page leaves the video from an earlier download alone`() {
    file.writeBytes(movie)
    answer(SIGN_IN, type = "text/html")
    assertEquals(WEB_PAGE, download())
    assertArrayEquals(movie, file.readBytes())
  }

  @Test
  fun `a web page halfway leaves the first half to continue from`() {
    fun video() = MockResponse()
      .setHeader("Accept-Ranges", "bytes")
      .setHeader("ETag", "\"1\"")
    server.enqueue(
      video().setBody(Buffer().write(movie))
        .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
    )
    answer(SIGN_IN, type = "text/html")
    assertEquals(WEB_PAGE, download())
    assertFalse(file.exists())

    val half = File("${file.path}.part").length().toInt()
    server.enqueue(
      video().setResponseCode(206)
        .setHeader("Content-Range", "bytes $half-${movie.size - 1}/${movie.size}")
        .setBody(Buffer().write(movie, half, movie.size - half))
    )
    assertEquals(null, download())
    assertArrayEquals(movie, file.readBytes())
    repeat(2) { server.takeRequest() }
    assertEquals("bytes=$half-", server.takeRequest().getHeader("Range"))
  }

  @Test
  fun `videos and XML subtitles still download`() {
    server.enqueue(MockResponse().setBody(Buffer().write(movie)))
    assertEquals(null, download())
    assertArrayEquals(movie, file.readBytes())

    val subtitles = "<?xml version=\"1.0\"?><tt/>"
    answer(subtitles, type = "application/xml")
    assertEquals(null, download())
    assertEquals(subtitles, file.readText())
  }
}
