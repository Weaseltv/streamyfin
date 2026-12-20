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

  return withSettingsGradle(config, (mod) => {
    const excludeList = EXCLUDED_ANDROID_PHONE_MODULES.map((name) =>
      JSON.stringify(name),
    ).join(", ");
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
};

export default withAndroidPhoneAutolinkingExclude;
