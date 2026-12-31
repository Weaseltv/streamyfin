package expo.modules.christmasicon

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.util.Log
import java.time.ZonedDateTime

/** An update, a restart, a clock or time zone change, or the alarm set by [ChristmasIcon]. */
class ChristmasIconReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = ChristmasIcon.check(context)
}

/**
 * Shows the Christmas icon in December and the regular one the rest of the year.
 *
 * Each icon is an activity-alias from plugins/withAndroidChristmasIcon.ts, and one of the two is
 * enabled. Android removes the app's task when the alias that opened it is disabled, so the icon
 * only changes while the app isn't in use. Until then it stays as it is and an alarm tries again.
 *
 * Android 8 and 9 always show the regular icon: their home screens delete the app's icon when its
 * alias is disabled. The aliases stay as they are there, also where 1.57 has changed them.
 */
internal object ChristmasIcon {
  private const val TAG = "ChristmasIcon"
  private const val REGULAR_ALIAS = "MainActivity"
  private const val CHRISTMAS_ALIAS = "ChristmasIcon"

  /** Long enough to look something up in another app and come back. */
  private const val AFTER_LEAVING_MS = 60_000L

  /** Changes the icon if the season asks for it, and sets the alarm for the next look. */
  fun check(context: Context) = orTryLater(context) {
    val now = ZonedDateTime.now()
    val change = !isShown(context, isChristmas(now))
    if (change && inUse(context)) return@orTryLater tryLater(context)
    waitForNextChange(context, now)
    if (change) show(context, isChristmas(now))
  }

  /** The app left the screen. */
  fun onLeftScreen(context: Context) = orTryLater(context) {
    val now = ZonedDateTime.now()
    if (isShown(context, isChristmas(now))) {
      waitForNextChange(context, now)
    } else {
      setAlarm(context, AFTER_LEAVING_MS)
    }
  }

  private fun isShown(context: Context, christmas: Boolean) =
    isEnabled(context, CHRISTMAS_ALIAS) == christmas && isEnabled(context, REGULAR_ALIAS) != christmas

  private fun isEnabled(context: Context, alias: String) =
    when (context.packageManager.getComponentEnabledSetting(component(context, alias))) {
      PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> alias == REGULAR_ALIAS
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
      else -> false
    }

  /** The new icon first, so the home screen never finds the app without one. */
  private fun show(context: Context, christmas: Boolean) {
    val (shown, hidden) =
      if (christmas) CHRISTMAS_ALIAS to REGULAR_ALIAS else REGULAR_ALIAS to CHRISTMAS_ALIAS
    setState(context, shown, PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
    setState(context, hidden, PackageManager.COMPONENT_ENABLED_STATE_DISABLED)
    Log.i(TAG, "Now showing $shown")
    // Android now closes the screen the app still had in the background. The process ends with it,
    // as it does when Android needs the memory: living on without a screen crashed the app.
    if (AppActivities.any) Process.killProcess(Process.myPid())
  }

  private fun setState(context: Context, alias: String, state: Int) =
    context.packageManager.setComponentEnabledSetting(
      component(context, alias),
      state,
      PackageManager.DONT_KILL_APP
    )

  private fun component(context: Context, alias: String) =
    ComponentName(context.packageName, "${context.packageName}.$alias")

  /**
   * On screen, playing, in the floating window, or downloading. Playback pauses when the app
   * leaves the screen, and a download is a foreground service.
   */
  private fun inUse(context: Context): Boolean {
    if (AppActivities.inUse) return true
    // Deprecated for looking at other apps. It still lists the app's own services.
    @Suppress("DEPRECATION")
    return context.getSystemService(ActivityManager::class.java)
      .getRunningServices(Int.MAX_VALUE)
      .any { it.foreground }
  }

  private fun waitForNextChange(context: Context, now: ZonedDateTime) =
    alarms(context).setWindow(
      AlarmManager.RTC,
      nextIconChange(now).toInstant().toEpochMilli(),
      AlarmManager.INTERVAL_FIFTEEN_MINUTES,
      alarm(context)
    )

  private fun tryLater(context: Context) = setAlarm(context, AlarmManager.INTERVAL_HALF_HOUR)

  private fun setAlarm(context: Context, delayMs: Long) =
    alarms(context).set(AlarmManager.RTC, System.currentTimeMillis() + delayMs, alarm(context))

  private fun alarms(context: Context) = context.getSystemService(AlarmManager::class.java)

  /** Always the same one, so a new alarm replaces the old. None of them wakes the phone. */
  private fun alarm(context: Context) =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, ChristmasIconReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  /** An icon is never worth a crash. */
  private fun orTryLater(context: Context, block: () -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    try {
      block()
    } catch (e: Exception) {
      Log.w(TAG, "Could not change the icon, trying again later", e)
      runCatching { tryLater(context) }
    }
  }
}
