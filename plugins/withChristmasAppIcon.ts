import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ConfigPlugin,
  IOSConfig,
  withDangerousMod,
  withXcodeProject,
  type XcodeProject,
} from "expo/config-plugins";

// utils/seasonalAppIcon.ts asks iOS for the icon by this name.
const NAME = "ChristmasIcon";
const ARTWORK = "assets/images/weaselplex-christmas-ios-1024.png";

/** Adds the icon set beside Expo's AppIcon set. Apple wants no transparency. */
export async function writeChristmasIcon(projectRoot: string, appDir: string) {
  const set = join(appDir, "Images.xcassets", `${NAME}.appiconset`);
  const filename = "App-Icon-1024x1024@1x.png";
  await mkdir(set, { recursive: true });
  await copyFile(join(projectRoot, ARTWORK), join(set, filename));
  await writeFile(
    join(set, "Contents.json"),
    JSON.stringify(
      {
        images: [
          { filename, idiom: "universal", platform: "ios", size: "1024x1024" },
        ],
        info: { version: 1, author: "expo" },
      },
      null,
      2,
    ),
  );
}

/** Builds the icon into the app itself, not into its extensions. */
export function includeChristmasIcon(project: XcodeProject) {
  const [, app] = IOSConfig.Target.findFirstNativeTarget(project);
  for (const [
    ,
    { buildSettings },
  ] of IOSConfig.XcodeUtils.getBuildConfigurationsForListId(
    project,
    app.buildConfigurationList,
  )) {
    buildSettings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES = NAME;
  }
}

const withChristmasAppIcon: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") return config;
  config = withDangerousMod(config, [
    "ios",
    async (mod) => {
      const { projectRoot } = mod.modRequest;
      await writeChristmasIcon(
        projectRoot,
        IOSConfig.Paths.getSourceRoot(projectRoot),
      );
      return mod;
    },
  ]);
  return withXcodeProject(config, (mod) => {
    includeChristmasIcon(mod.modResults);
    return mod;
  });
};

export default withChristmasAppIcon;
