import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { installSceneDelegate } from "../plugins/withIOSScene";

test("Expo's installed iOS template starts React only in the connected scene", () => {
  const source = execFileSync(
    "tar",
    [
      "xOf",
      "node_modules/expo/template.tgz",
      "package/ios/HelloWorld/AppDelegate.swift",
    ],
    { encoding: "utf8" },
  );
  const result = installSceneDelegate(source);
  expect(installSceneDelegate(result)).toBe(result);
  expect(result).not.toContain("UIWindow(frame:");
  expect(result.match(/factory\.startReactNative\(/g)).toHaveLength(1);
  expect(result.indexOf("UIWindow(windowScene:")).toBeGreaterThan(0);
  expect(result.indexOf("factory.startReactNative(")).toBeGreaterThan(
    result.indexOf("UIWindow(windowScene:"),
  );
  expect(result).toContain(
    "super.application(application, didFinishLaunchingWithOptions: launchOptions)",
  );
  expect(result).toContain("openURLContexts:");
  expect(result).toContain("continue: activity");
  expect(() => installSceneDelegate("changed")).toThrow();
});
