package expo.modules.transferguard

import android.annotation.SuppressLint
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.provider.Settings
import android.util.Log
import java.io.File
import java.security.KeyStore

/** Runs [TransferGuard] before anything else in the app starts. Serves no data. */
class TransferGuardProvider : ContentProvider() {
  override fun onCreate(): Boolean {
    val context = context ?: return false
    try {
      if (guard(context).run()) Log.i(TAG, "Cleared data copied from another phone")
    } catch (e: Exception) {
      // Opening with the data as it is beats not opening.
      Log.w(TAG, "Could not check where the app data came from", e)
    }
    return true
  }

  @SuppressLint("HardwareIds")
  private fun guard(context: Context): TransferGuard {
    val savedLogins = File(context.dataDir, "shared_prefs/$SECURE_STORE.xml")
    return TransferGuard(
      filesDir = context.filesDir,
      noBackupDir = context.noBackupFilesDir,
      androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID),
      copiedBeforeFirstStamp = {
        copiedAndNeverOpened(
          savedLogins,
          context.noBackupFilesDir,
          context.packageManager.getPackageInfo(context.packageName, 0).firstInstallTime
        ) {
          KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.aliases().hasMoreElements()
        }
      },
      clearData = { clearData(context) }
    )
  }

  /** What proves the data was copied goes last, so an interrupted clear is finished next time. */
  private fun clearData(context: Context) {
    context.getExternalFilesDir(null)?.listFiles()?.forEach { it.deleteRecursively() }
    context.dataDir.listFiles()
      ?.filter { it.name !in KEPT_DIRECTORIES }
      ?.forEach { it.deleteRecursively() }
    context.filesDir.listFiles()
      ?.filter { it.name != TransferGuard.STAMP_NAME }
      ?.forEach { it.deleteRecursively() }

    val preferences = File(context.dataDir, "shared_prefs").listFiles().orEmpty()
      .filter { it.name.endsWith(".xml") }
      .map { it.name.removeSuffix(".xml") }
    (preferences - SECURE_STORE).forEach { context.deleteSharedPreferences(it) }
    context.deleteSharedPreferences(SECURE_STORE)
    File(context.filesDir, TransferGuard.STAMP_NAME).delete()
  }

  override fun query(
    uri: Uri,
    projection: Array<String>?,
    selection: String?,
    selectionArgs: Array<String>?,
    sortOrder: String?
  ): Cursor? = null

  override fun getType(uri: Uri): String? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = 0
  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<String>?
  ): Int = 0

  private companion object {
    const val TAG = "TransferGuard"

    /** The preferences file of expo-secure-store. */
    const val SECURE_STORE = "SecureStore"

    /** Handled on their own, or never copied by Android. */
    val KEPT_DIRECTORIES = setOf("files", "shared_prefs", "no_backup", "cache", "code_cache", "lib")
  }
}
