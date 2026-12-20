import {
  AndroidConfig,
  CodeGenerator,
  type ConfigPlugin,
  withMainApplication,
} from "expo/config-plugins";

/**
 * Raises Glide's RAM cache multiplier to 1.5x (`MemoryCategory.HIGH`) on
 * Android phone builds (`EXPO_TV !== "1"`).
 *
 * Calling `Glide.get(this).setMemoryCategory(MemoryCategory.HIGH)` in
 * `MainApplication.onCreate()` avoids defining a second `@GlideModule` (which
 * would collide with `expo-image`'s `ExpoImageAppGlideModule`). TV builds keep
 * Glide's default lower RAM footprint.
 */
const withAndroidGlideCache: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") return config;

  return withMainApplication(config, (mod) => {
    const { language } = mod.modResults;
    const isJava = language === "java";
    let contents = AndroidConfig.CodeMod.addImports(
      mod.modResults.contents,
      ["com.bumptech.glide.Glide", "com.bumptech.glide.MemoryCategory"],
      isJava,
    );

    const lineEnding = isJava ? ";" : "";
    const merged = CodeGenerator.mergeContents({
      src: contents,
      newSrc: `    Glide.get(this).setMemoryCategory(MemoryCategory.HIGH)${lineEnding}`,
      tag: "android-glide-memory-category",
      anchor: /super\.onCreate\(\)/,
      offset: 1,
      comment: "    //",
    });
    contents = merged.contents;

    mod.modResults.contents = contents;
    return mod;
  });
};

export default withAndroidGlideCache;
