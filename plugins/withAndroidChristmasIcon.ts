import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ConfigPlugin, withFinalizedMod } from "expo/config-plugins";

// The shared artwork fills a square. Keep the hat and lights inside the
// launcher mask, including on devices that use circular adaptive icons.
const withAndroidChristmasIcon: ConfigPlugin = (config) => {
  if (process.env.EXPO_TV === "1") return config;
  const icon = "./assets/images/weaselplex-christmas-ios-1024.png";
  config.android = {
    ...config.android,
    icon,
    adaptiveIcon: {
      ...config.android?.adaptiveIcon,
      foregroundImage: icon,
      backgroundColor: "#01000D",
    },
  };
  return withFinalizedMod(config, [
    "android",
    async (mod) => {
      const dir = join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/res/mipmap-anydpi-v26",
      );
      for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
        const path = join(dir, name);
        const xml = await readFile(path, "utf8");
        const foreground =
          '<foreground android:drawable="@mipmap/ic_launcher_foreground"/>';
        if (!xml.includes(foreground))
          throw new Error(`Unexpected foreground in ${name}`);
        await writeFile(
          path,
          xml.replace(
            foreground,
            `<foreground>
        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="18%"/>
    </foreground>`,
          ),
        );
      }
      return mod;
    },
  ]);
};

export default withAndroidChristmasIcon;
