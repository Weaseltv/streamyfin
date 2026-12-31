import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IOSConfig } from "expo/config-plugins";
import xcode from "xcode";
import app from "../app.json";
import {
  includeChristmasIcon,
  writeChristmasIcon,
} from "../plugins/withChristmasAppIcon";
import { CHRISTMAS_ICON } from "./seasonalAppIcon";

const dir = await mkdtemp(join(tmpdir(), "christmas-icon-"));
afterAll(() => rm(dir, { recursive: true }));

test("the regular icon is built in and the Christmas icon is an extra set", async () => {
  expect(app.expo.ios.icon).toBe("./assets/images/weaselplex-icon-1024.png");
  await writeChristmasIcon(".", dir);
  await writeChristmasIcon(".", dir);
  const set = join(dir, "Images.xcassets", `${CHRISTMAS_ICON}.appiconset`);
  expect((await readdir(set)).sort()).toEqual([
    "App-Icon-1024x1024@1x.png",
    "Contents.json",
  ]);
  const { images } = JSON.parse(
    await readFile(join(set, "Contents.json"), "utf8"),
  );
  expect(images).toEqual([
    {
      filename: "App-Icon-1024x1024@1x.png",
      idiom: "universal",
      platform: "ios",
      size: "1024x1024",
    },
  ]);
  const png = await readFile(join(set, images[0].filename));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024]);
  // Color type 2 is RGB without transparency, which Apple requires.
  expect(png[25]).toBe(2);
});

test("only the app itself includes the Christmas icon", async () => {
  const path = join(dir, "project.pbxproj");
  await writeFile(
    path,
    execFileSync("tar", [
      "xOf",
      "node_modules/expo/template.tgz",
      "package/ios/HelloWorld.xcodeproj/project.pbxproj",
    ]),
  );
  const project = xcode.project(path).parseSync();
  const extension = project.addTarget("Extra", "app_extension", "Extra");
  includeChristmasIcon(project);
  includeChristmasIcon(project);

  const names = (list: string) =>
    IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, list).map(
      ([, { buildSettings }]) =>
        buildSettings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES,
    );
  const [, target] = IOSConfig.Target.findFirstNativeTarget(project);
  expect(names(target.buildConfigurationList)).toEqual([
    CHRISTMAS_ICON,
    CHRISTMAS_ICON,
  ]);
  expect(names(extension.pbxNativeTarget.buildConfigurationList)).toEqual([
    undefined,
    undefined,
  ]);
});
