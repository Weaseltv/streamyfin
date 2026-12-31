import {
  CodeGenerator,
  type ConfigPlugin,
  withSettingsGradle,
} from "expo/config-plugins";

const EXCLUDED_ANDROID_PHONE_MODULES = [
  "exoplayer-player",
  "tv-recommendations",
  "expo-audio",
];

/** Leaves native modules out of the Android build. Call it once per build. */
export const withoutAndroidModules: ConfigPlugin<readonly string[]> = (
  config,
  names,
) =>
  withSettingsGradle(config, (mod) => {
    const excludeList = names.map((name) => JSON.stringify(name)).join(", ");
    const merged = CodeGenerator.mergeContents({
      src: mod.modResults.contents,
      newSrc: `expoAutolinking.exclude = [${excludeList}]`,
      tag: "android-phone-autolinking-exclude",
      anchor: /expoAutolinking\.useExpoModules\(\)/,
      offset: 0,
      comment: "//",
    });
    mod.modResults.contents = merged.contents;
    return mod;
  });

/**
 * Excludes Android TV / unused Media3 native modules from Expo autolinking on
 * Android phone builds (`EXPO_TV !== "1"`). TV builds keep all three modules.
 *
 * Sets `expoAutolinking.exclude` directly before `expoAutolinking.useExpoModules()`
 * in `android/settings.gradle`; `expo-modules-autolinking` merges these CLI
 * `--exclude` entries with `package.json`'s `expo.autolinking.android.exclude`.
 */
const withAndroidPhoneAutolinkingExclude: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") return config;
  return withoutAndroidModules(config, EXCLUDED_ANDROID_PHONE_MODULES);
};

export default withAndroidPhoneAutolinkingExclude;
