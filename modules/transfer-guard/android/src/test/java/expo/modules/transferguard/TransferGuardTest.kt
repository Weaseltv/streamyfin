package expo.modules.transferguard

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val OLD_PHONE = "aaaaaaaaaaaaaaaa"
private const val NEW_PHONE = "bbbbbbbbbbbbbbbb"

class TransferGuardTest {
  @get:Rule
  val folder = TemporaryFolder()

  private inner class Phone(val androidId: String?, name: String) {
    val files: File = folder.newFolder(name, "files")
    val noBackup: File = folder.newFolder(name, "no_backup")
    val login = File(files, "login")
    val dataStamp = File(files, TransferGuard.STAMP_NAME)
    val phoneStamp = File(noBackup, TransferGuard.STAMP_NAME)

    fun open(copiedBeforeFirstStamp: Boolean = false, id: String? = androidId) =
      TransferGuard(files, noBackup, id, { copiedBeforeFirstStamp }) {
        files.listFiles()?.forEach { it.deleteRecursively() }
      }.run()

    /** Everything but no_backup. */
    fun transferTo(other: Phone) = files.copyRecursively(other.files, overwrite = true)
  }

  private fun usedPhone() = Phone(OLD_PHONE, "old").apply {
    assertFalse(open())
    login.writeText("token")
  }

  @Test
  fun `a stamped copy on another phone is cleared once and then left alone`() {
    val old = usedPhone()
    val new = Phone(NEW_PHONE, "new")
    old.transferTo(new)

    assertTrue(new.open())
    assertFalse(new.login.exists())
    assertNotEquals(Stamp.read(old.phoneStamp), Stamp.read(new.phoneStamp))

    new.login.writeText("signed in again")
    assertFalse(new.open())
    assertTrue(new.login.exists())
    assertFalse(old.open())
    assertTrue(old.login.exists())
  }

  @Test
  fun `restarts, updates and an update from an unstamped version keep the data`() {
    val phone = Phone(OLD_PHONE, "phone")
    phone.login.writeText("token from 1.55")
    repeat(3) { assertFalse(phone.open()) }
    assertTrue(phone.login.exists())
    assertEquals(Stamp.read(phone.dataStamp), Stamp.read(phone.phoneStamp))
  }

  @Test
  fun `one sign alone never clears anything`() {
    val phone = usedPhone()
    // The phone's id changed, but its own stamp is still here.
    assertFalse(phone.open(id = NEW_PHONE))
    // The phone's own stamp is lost or damaged, but it is the same phone.
    phone.phoneStamp.writeText("")
    assertFalse(phone.open())
    phone.phoneStamp.delete()
    assertFalse(phone.open())
    // The stamp kept with the data is damaged.
    phone.dataStamp.writeText("garbage")
    assertFalse(phone.open())
    // Android gave no id, now or when the stamp was made.
    phone.phoneStamp.delete()
    assertFalse(phone.open(id = null))
    phone.phoneStamp.delete()
    assertFalse(phone.open())
    assertTrue(phone.login.exists())
  }

  @Test
  fun `an unstamped copy that was never opened is cleared`() {
    val phone = Phone(NEW_PHONE, "phone")
    phone.login.writeText("token from the old phone")
    assertTrue(phone.open(copiedBeforeFirstStamp = true))
    assertFalse(phone.login.exists())
    assertFalse(phone.open())
  }

  @Test
  fun `unstamped logins count as copied only when older than the install and without a key`() {
    val installed = 1_700_000_000_000L
    val logins = folder.newFile("SecureStore.xml")
    fun copied(savedAt: Long, key: Boolean, content: String = "<map><string name=\"a\">b</string></map>"): Boolean {
      logins.writeText(content)
      logins.setLastModified(savedAt)
      return copiedAndNeverOpened(logins, installed) { key }
    }

    assertTrue(copied(installed - 60_000, key = false))
    // An update from 1.55: the key exists and the logins were saved after installing.
    assertFalse(copied(installed + 60_000, key = true))
    // Either sign alone: a lost key, or a clock that was wrong at install time.
    assertFalse(copied(installed + 60_000, key = false))
    assertFalse(copied(installed - 60_000, key = true))
    assertFalse(copied(installed - 60_000, key = false, content = "<map />"))
    assertFalse(copiedAndNeverOpened(File(folder.root, "absent"), installed) { false })
    logins.setLastModified(installed - 60_000)
    assertFalse(copiedAndNeverOpened(logins, 0L) { false })
  }
}
