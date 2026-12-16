// Included in the generated AppDelegate.swift by withIOSScene.ts.
// Expo owns the factory for the process. UIKit supplies the window scene.
@objc(WeaselPlexSceneDelegate)
final class WeaselPlexSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options connection: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene,
          let app = appDelegate, let factory = app.reactNativeFactory else { return }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    // Reattach the existing React root if UIKit reconnects the single scene.
    let root = app.window?.rootViewController
    app.window?.rootViewController = nil
    app.window = window
    if let root {
      window.rootViewController = root
      window.makeKeyAndVisible()
    } else {
      var options = app.initialLaunchOptions ?? [:]
      app.initialLaunchOptions = nil
      if let url = connection.urlContexts.first?.url ?? connection.userActivities.first?.webpageURL {
        options[.url] = url
      }
      if let response = connection.notificationResponse {
        options[.remoteNotification] = response.notification.request.content.userInfo
      }
      factory.startReactNative(withModuleName: "main", in: window, launchOptions: options)
    }

    // Forward both cold and warm links through Expo's existing subscribers.
    self.scene(scene, openURLContexts: connection.urlContexts)
    for activity in connection.userActivities {
      self.scene(scene, continue: activity)
    }
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    for context in contexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      options[.sourceApplication] = context.options.sourceApplication
      options[.annotation] = context.options.annotation
      _ = appDelegate?.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue activity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }
}
