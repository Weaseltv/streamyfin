import ExpoModulesCore
import UIKit

/// Reads and sets the app's icon. The month rule is in utils/seasonalAppIcon.ts.
/// iOS shows its own short message after each change; that can't be turned off.
public class AppIconModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AppIcon")

    AsyncFunction("getStatus") { () -> [String: Any] in
      await MainActor.run {
        [
          "supported": UIApplication.shared.supportsAlternateIcons,
          "current": UIApplication.shared.alternateIconName ?? NSNull(),
          "clear": Self.nothingInTheWay(),
        ]
      }
    }

    // nil is the regular icon. Never pass that icon's own name.
    AsyncFunction("setIcon") { (name: String?) in
      try await Self.setIcon(name)
    }
  }

  @MainActor
  private static func setIcon(_ name: String?) async throws {
    try await UIApplication.shared.setAlternateIconName(name)
  }

  /// The app is in front, and no player, share sheet, alert or other screen is
  /// presented over it. A system permission question makes the scene inactive.
  @MainActor
  private static func nothingInTheWay() -> Bool {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) else {
      return false
    }
    return scene.windows.allSatisfy {
      $0.isHidden || $0.rootViewController?.presentedViewController == nil
    }
  }
}
