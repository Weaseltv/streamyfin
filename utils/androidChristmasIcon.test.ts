import { expect, test } from "bun:test";
import appJson from "../app.json";
import {
  addIconAliases,
  iconFiles,
  removeIconAliases,
} from "../plugins/withAndroidChristmasIcon";

const filter = (action: string, category: string, scheme?: string) => ({
  action: [{ $: { "android:name": `android.intent.action.${action}` } }],
  category: [{ $: { "android:name": `android.intent.category.${category}` } }],
  ...(scheme && { data: [{ $: { "android:scheme": scheme } }] }),
});

/** What Expo generates. */
const generated = () =>
  ({
    manifest: {
      application: [
        {
          $: { "android:name": ".MainApplication" },
          activity: [
            {
              $: {
                "android:name": ".MainActivity",
                "android:launchMode": "singleTask",
                "android:supportsPictureInPicture": "true",
              },
              "intent-filter": [
                filter("MAIN", "LAUNCHER"),
                filter("VIEW", "BROWSABLE", "weaselfin"),
              ],
            },
          ],
        },
      ],
    },
  }) as never;

const applicationOf = (manifest: ReturnType<typeof addIconAliases>) =>
  manifest.manifest.application![0] as any;

test("the build uses the icon plugin", () => {
  const plugins: unknown[] = appJson.expo.plugins;
  expect(plugins.flat()).toContain("./plugins/withAndroidChristmasIcon.ts");
});

test("the regular icon keeps the old name and is the only one enabled", () => {
  const aliases = applicationOf(addIconAliases(generated()))["activity-alias"];
  expect(aliases.map(({ $ }: any) => $)).toEqual([
    {
      "android:name": ".MainActivity",
      "android:targetActivity": ".PhoneActivity",
      "android:enabled": "true",
      "android:exported": "true",
      "android:icon": "@mipmap/ic_launcher",
      "android:roundIcon": "@mipmap/ic_launcher_round",
    },
    {
      "android:name": ".ChristmasIcon",
      "android:targetActivity": ".PhoneActivity",
      "android:enabled": "false",
      "android:exported": "true",
      "android:icon": "@mipmap/ic_launcher_christmas",
      "android:roundIcon": "@mipmap/ic_launcher_christmas_round",
    },
  ]);
  for (const alias of aliases) {
    expect(alias["intent-filter"]).toEqual([filter("MAIN", "LAUNCHER")]);
  }
});

test("links and the launch intent go to the activity, which is always enabled", () => {
  const [activity] = applicationOf(addIconAliases(generated())).activity;
  expect(activity.$).toEqual({
    "android:name": ".PhoneActivity",
    "android:launchMode": "singleTask",
    "android:supportsPictureInPicture": "true",
  });
  expect(activity["intent-filter"]).toEqual([
    filter("MAIN", "INFO"),
    filter("VIEW", "BROWSABLE", "weaselfin"),
  ]);
});

test("a second prebuild starts from what Expo generated", () => {
  expect(removeIconAliases(addIconAliases(generated()))).toEqual(generated());
  expect(removeIconAliases(generated())).toEqual(generated());
});

test("Android 8 and 9 show the regular icon on both entries", () => {
  const files = iconFiles("regular", "regular round");
  expect(files["mipmap-anydpi-v26/ic_launcher_christmas.xml"]).toBe("regular");
  expect(files["mipmap-anydpi-v26/ic_launcher_christmas_round.xml"]).toBe(
    "regular round",
  );
  for (const name of ["ic_launcher_christmas", "ic_launcher_christmas_round"]) {
    expect(files[`mipmap-anydpi-v29/${name}.xml`]).toContain(
      "@mipmap/ic_launcher_christmas_foreground",
    );
  }
});
