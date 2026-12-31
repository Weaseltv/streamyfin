import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateImageAsync } from "@expo/image-utils";
import {
  AndroidConfig,
  type ConfigPlugin,
  withDangerousMod,
  withFinalizedMod,
} from "expo/config-plugins";
import { withoutAndroidModules } from "./withAndroidPhoneAutolinkingExclude";

type AndroidManifest = AndroidConfig.Manifest.AndroidManifest;
type Activity = AndroidConfig.Manifest.ManifestActivity;

const ARTWORK = "./assets/images/weaselplex-christmas-ios-1024.png";
const ICON = "ic_launcher_christmas";
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

/** The entry on the home screen before there were two icons, and still the regular one. */
const REGULAR_ALIAS = ".MainActivity";
const CHRISTMAS_ALIAS = ".ChristmasIcon";
/** What every entry opens. */
const ACTIVITY = ".PhoneActivity";

const entryPoint = (category: string) => ({
  action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
  category: [{ $: { "android:name": `android.intent.category.${category}` } }],
});

const isLauncherFilter = (
  filter: NonNullable<Activity["intent-filter"]>[number],
) =>
  filter.category?.some(
    ({ $ }) => $["android:name"] === "android.intent.category.LAUNCHER",
  );

const alias = (name: string, icon: string, enabled: "true" | "false") => ({
  $: {
    "android:name": name,
    "android:targetActivity": ACTIVITY,
    "android:enabled": enabled,
    "android:exported": "true" as const,
    "android:icon": `@mipmap/${icon}`,
    "android:roundIcon": `@mipmap/${icon}_round`,
  },
  "intent-filter": [entryPoint("LAUNCHER")],
});

/**
 * One home screen entry per icon, of which modules/christmas-icon enables one.
 *
 * - The regular entry keeps the name the activity had, because home screens
 *   remember an icon by that name.
 * - INFO makes the activity itself the app's launch intent. Notifications, the
 *   installer's Open button and libraries use that intent, sometimes long after
 *   they asked for it, when the entry of that time may be disabled.
 */
export function addIconAliases(manifest: AndroidManifest): AndroidManifest {
  const application =
    AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
  const filters = activity["intent-filter"] ?? [];
  if (!filters.some(isLauncherFilter)) {
    throw new Error("withAndroidChristmasIcon: MainActivity has no launcher");
  }
  activity.$["android:name"] = ACTIVITY;
  activity["intent-filter"] = [
    entryPoint("INFO"),
    ...filters.filter((filter) => !isLauncherFilter(filter)),
  ];
  application["activity-alias"] = [
    alias(REGULAR_ALIAS, "ic_launcher", "true"),
    alias(CHRISTMAS_ALIAS, ICON, "false"),
  ];
  return manifest;
}

/** Undoes addIconAliases, so that Expo finds its MainActivity in a second prebuild. */
export function removeIconAliases(manifest: AndroidManifest): AndroidManifest {
  const application =
    AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const activity = application.activity?.find(
    ({ $ }) => $["android:name"] === ACTIVITY,
  );
  if (!activity) return manifest;
  activity.$["android:name"] = REGULAR_ALIAS;
  activity["intent-filter"] = [
    entryPoint("LAUNCHER"),
    ...(activity["intent-filter"] ?? []).slice(1),
  ];
  delete application["activity-alias"];
  return manifest;
}

async function editManifest(
  projectRoot: string,
  edit: (manifest: AndroidManifest) => AndroidManifest,
) {
  const file = await AndroidConfig.Paths.getAndroidManifestAsync(projectRoot);
  const manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(file);
  await AndroidConfig.Manifest.writeAndroidManifestAsync(file, edit(manifest));
}

/** Expo generates MainActivity, whose name now belongs to the regular entry. */
async function writeActivity(projectRoot: string) {
  const main = await AndroidConfig.Paths.getMainActivityAsync(projectRoot);
  const source = main.contents.replace(
    /^(?:open )?class MainActivity\b/m,
    "open class MainActivity",
  );
  if (main.language !== "kt" || !source.includes("open class MainActivity")) {
    throw new Error("withAndroidChristmasIcon: unexpected MainActivity");
  }
  await writeFile(main.path, source);
  const packageLine = source.match(/^package .+$/m)?.[0];
  await writeFile(
    path.join(path.dirname(main.path), "PhoneActivity.kt"),
    `${packageLine}

/** The app's activity. Added by plugins/withAndroidChristmasIcon.ts, which explains the name. */
class PhoneActivity : MainActivity()
`,
  );
}

// The artwork fills its square. The inset keeps the hat and the lights inside
// the shape a home screen cuts, also when that is a circle.
const CHRISTMAS_ICON = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/christmasIconBackground"/>
    <foreground>
        <inset android:drawable="@mipmap/${ICON}_foreground" android:inset="18%"/>
    </foreground>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;

/**
 * The icon of the Christmas entry: the Christmas one from Android 10, the regular
 * one on Android 8 and 9. There modules/christmas-icon never changes the entry,
 * but 1.57 did, and phones it left on this entry have to keep it.
 */
export const iconFiles = (regular: string, regularRound: string) => ({
  [`mipmap-anydpi-v26/${ICON}.xml`]: regular,
  [`mipmap-anydpi-v26/${ICON}_round.xml`]: regularRound,
  [`mipmap-anydpi-v29/${ICON}.xml`]: CHRISTMAS_ICON,
  [`mipmap-anydpi-v29/${ICON}_round.xml`]: CHRISTMAS_ICON,
  "values/christmas_icon.xml": `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="christmasIconBackground">#01000D</color>
</resources>
`,
});

async function writeIcons(projectRoot: string) {
  const resources =
    await AndroidConfig.Paths.getResourceFolderAsync(projectRoot);
  const image = async (name: string, dp: number, round = false) => {
    for (const [density, scale] of Object.entries(DENSITIES)) {
      const size = dp * scale;
      const { source } = await generateImageAsync(
        { projectRoot, cacheType: `android-${name}` },
        {
          src: ARTWORK,
          width: size,
          height: size,
          resizeMode: "cover",
          backgroundColor: "transparent",
          borderRadius: round ? size / 2 : undefined,
        },
      );
      await writeFile(
        path.join(resources, `mipmap-${density}`, `${name}.webp`),
        source,
      );
    }
  };
  await image(ICON, 48);
  await image(`${ICON}_round`, 48, true);
  await image(`${ICON}_foreground`, 108);

  const regular = (name: string) =>
    readFile(path.join(resources, `mipmap-anydpi-v26/${name}.xml`), "utf8");
  const files = iconFiles(
    await regular("ic_launcher"),
    await regular("ic_launcher_round"),
  );
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(resources, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
}

/** The phone app's Christmas icon, which it shows by itself every December. */
const withAndroidChristmasIcon: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") {
    return withoutAndroidModules(config, ["christmas-icon"]);
  }
  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      await editManifest(mod.modRequest.projectRoot, removeIconAliases);
      return mod;
    },
  ]);
  return withFinalizedMod(config, [
    "android",
    async (mod) => {
      const { projectRoot } = mod.modRequest;
      await editManifest(projectRoot, addIconAliases);
      await writeActivity(projectRoot);
      await writeIcons(projectRoot);
      return mod;
    },
  ]);
};

export default withAndroidChristmasIcon;
