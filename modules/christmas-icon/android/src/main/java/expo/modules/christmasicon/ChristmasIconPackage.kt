package expo.modules.christmasicon

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/** Found by Expo's autolinking. Starts following the app's activities before the first opens. */
class ChristmasIconPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) = listOf(
    object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) =
        application.registerActivityLifecycleCallbacks(AppActivities)
    }
  )
}

internal object AppActivities : Application.ActivityLifecycleCallbacks {
  private var existing = 0
  private var started = 0

  /**
   * The floating window counts as started. A second activity is the one behind a web page the app
   * opened, such as the sign-in page, and the customer comes back from there.
   */
  val inUse: Boolean
    get() = started > 0 || existing > 1

  val any: Boolean
    get() = existing > 0

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
    existing++
  }

  override fun onActivityStarted(activity: Activity) {
    started++
  }

  override fun onActivityStopped(activity: Activity) {
    started--
    if (started == 0 && !activity.isChangingConfigurations) ChristmasIcon.onLeftScreen(activity)
  }

  override fun onActivityDestroyed(activity: Activity) {
    existing--
  }

  override fun onActivityResumed(activity: Activity) = Unit
  override fun onActivityPaused(activity: Activity) = Unit
  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
}
