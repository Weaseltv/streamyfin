import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ConfigPlugin,
  withAppDelegate,
  withInfoPlist,
} from "expo/config-plugins";

// Expo SDK 57's template starts React in a screen-sized window during launch.
// iOS 27 requires the window to belong to a scene when linked with SDK 27.
export function installSceneDelegate(source: string): string {
  if (source.includes("@objc(WeaselPlexSceneDelegate)")) return source;
  const start =
    / {4}window = UIWindow\(frame: UIScreen\.main\.bounds\)\s+factory\.startReactNative\(\s+withModuleName: "main",\s+in: window,\s+launchOptions: launchOptions\)/;
  if (!source.includes("var window: UIWindow?") || !start.test(source)) {
    throw new Error("Expo AppDelegate changed. Review iOS scene startup.");
  }
  const delegate = readFileSync(
    join(__dirname, "WeaselPlexSceneDelegate.swift"),
    "utf8",
  );
  const app = source
    .replace(
      "var window: UIWindow?",
      "var window: UIWindow?\n  var initialLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?",
    )
    .replace(start, "    initialLaunchOptions = launchOptions");
  return `import UIKit\nimport UserNotifications\n${app}\n${delegate}`;
}

const withIOSScene: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") return config;
  config = withInfoPlist(config, (context) => {
    context.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: "WeaselPlexSceneDelegate",
            UISceneClassName: "UIWindowScene",
          },
        ],
      },
    };
    return context;
  });
  return withAppDelegate(config, (context) => {
    context.modResults.contents = installSceneDelegate(
      context.modResults.contents,
    );
    return context;
  });
};

export default withIOSScene;
