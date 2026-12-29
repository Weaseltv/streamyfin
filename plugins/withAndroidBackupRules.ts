import fs from "node:fs";
import path from "node:path";
import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidManifest,
  withDangerousMod,
} from "expo/config-plugins";

type AndroidManifest = AndroidConfig.Manifest.AndroidManifest;

/** Every place Android's backup can read app data from. `root` does not cover the others. */
export const BACKUP_DOMAINS = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
];

const excludeAll = (indent: string) =>
  BACKUP_DOMAINS.map(
    (domain) => `${indent}<exclude domain="${domain}" path="."/>`,
  ).join("\n");

/** Android 12 and newer. A section that is left out would copy everything. */
export const DATA_EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${excludeAll("    ")}
  </cloud-backup>
  <device-transfer>
${excludeAll("    ")}
  </device-transfer>
</data-extraction-rules>
`;

/** Android 11 and older. */
export const FULL_BACKUP_CONTENT = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
${excludeAll("  ")}
</full-backup-content>
`;

const RESOURCES = {
  weaselplex_data_extraction_rules: DATA_EXTRACTION_RULES,
  weaselplex_backup_rules: FULL_BACKUP_CONTENT,
};

/**
 * `allowBackup` alone is not enough: since Android 12 a phone-to-phone transfer
 * may ignore it, and only follows the rules.
 */
export function applyBackupRules(manifest: AndroidManifest): AndroidManifest {
  const application =
    AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  application.$["android:allowBackup"] = "false";
  application.$["android:dataExtractionRules"] =
    "@xml/weaselplex_data_extraction_rules";
  application.$["android:fullBackupContent"] = "@xml/weaselplex_backup_rules";
  return manifest;
}

/**
 * Keeps the app's data out of phone-to-phone transfers and cloud backups.
 *
 * Part of it cannot move: logins are encrypted with a key that stays in the old
 * phone. A copy therefore opened half signed in, with the old phone's device id
 * and downloads whose videos may be missing. `modules/transfer-guard` handles
 * copies made by versions without these rules.
 */
const withAndroidBackupRules: ConfigPlugin = (config) => {
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = applyBackupRules(mod.modResults);
    return mod;
  });
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const directory = path.join(
        await AndroidConfig.Paths.getResourceFolderAsync(
          mod.modRequest.projectRoot,
        ),
        "xml",
      );
      await fs.promises.mkdir(directory, { recursive: true });
      for (const [name, contents] of Object.entries(RESOURCES)) {
        await fs.promises.writeFile(
          path.join(directory, `${name}.xml`),
          contents,
        );
      }
      return mod;
    },
  ]);
};

export default withAndroidBackupRules;
