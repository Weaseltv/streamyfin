package expo.modules.transferguard

import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Tells app data that was made on this phone from data that a phone-to-phone transfer or a
 * restored backup put here, and clears the second kind so the app opens like a new install.
 *
 * The backup rules (plugins/withAndroidBackupRules.ts) keep the data from being copied at all.
 * This is for copies made without them: by an older version on the old phone, or by a tool that
 * ignores them.
 *
 * Clearing signs the customer out and removes downloads, so it needs two independent signs that
 * the data came from another phone. With one sign or none, nothing is touched.
 */
internal class TransferGuard(
  private val filesDir: File,
  private val noBackupDir: File,
  private val androidId: String?,
  private val copiedBeforeFirstStamp: () -> Boolean,
  private val clearData: () -> Unit
) {
  /** Returns whether copied data was found and cleared. */
  fun run(): Boolean {
    // The same stamp is kept with the data, where a transfer copies it, and in no_backup, which
    // Android never copies. They match on every start after the first.
    val inData = Stamp.read(File(filesDir, STAMP_NAME))
    val onPhone = Stamp.read(File(noBackupDir, STAMP_NAME))
    if (inData != null && inData == onPhone) return false

    val copied = if (inData != null) {
      // ANDROID_ID survives updates and reinstalls, and differs on every phone.
      androidId != null && inData.androidId != null && inData.androidId != androidId
    } else {
      copiedBeforeFirstStamp()
    }
    if (copied) clearData()

    val stamp = Stamp(UUID.randomUUID().toString(), androidId)
    stamp.write(File(filesDir, STAMP_NAME))
    stamp.write(File(noBackupDir, STAMP_NAME))
    return copied
  }

  companion object {
    const val STAMP_NAME = "install-stamp"
  }
}

/** Which installation, on which phone, the data belongs to. Never leaves the phone. */
internal data class Stamp(val installId: String, val androidId: String?) {
  fun write(target: File) {
    target.parentFile?.mkdirs()
    val temporary = File(target.path + ".tmp")
    FileOutputStream(temporary).use {
      it.write("$HEADER\n$installId\n${androidId.orEmpty()}\n".toByteArray())
      it.fd.sync()
    }
    if (!temporary.renameTo(target)) temporary.delete()
  }

  companion object {
    private const val HEADER = "weaselplex-install-1"

    /** Null when missing or damaged. */
    fun read(file: File): Stamp? {
      val lines = try {
        file.readLines()
      } catch (_: java.io.IOException) {
        return null
      }
      if (lines.size < 3 || lines[0] != HEADER || lines[1].isEmpty()) return null
      return Stamp(lines[1], lines[2].ifEmpty { null })
    }
  }
}

/**
 * Data from a version that had no stamp (1.55 and older): was it copied here and not opened yet?
 *
 * The saved logins must be older than this installation, and the Keystore key that encrypted them
 * must be absent. An update keeps both the first install time and the key.
 *
 * Nothing may be in no_backup either. Android never copies that directory, and every version
 * writes there as soon as it runs (Firebase, WorkManager). So a file in it means the app has
 * already run on this phone and the customer may be using the copied login. The missing key
 * doesn't rule that out: a copied 1.55 works from MMKV and may make its key much later.
 */
internal fun copiedAndNeverOpened(
  savedLogins: File,
  noBackupDir: File,
  firstInstallTime: Long,
  hasKeystoreKey: () -> Boolean
): Boolean {
  if (firstInstallTime <= 0L || !savedLogins.isFile) return false
  // Unreadable counts as already used.
  if (noBackupDir.list()?.isEmpty() != true) return false
  val savedAt = savedLogins.lastModified()
  if (savedAt <= 0L || savedAt >= firstInstallTime) return false
  return savedLogins.readText().contains("<string") && !hasKeystoreKey()
}
