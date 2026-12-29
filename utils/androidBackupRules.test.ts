import { expect, test } from "bun:test";
import appJson from "../app.json";
import {
  applyBackupRules,
  DATA_EXTRACTION_RULES,
  FULL_BACKUP_CONTENT,
} from "../plugins/withAndroidBackupRules";

// Written out here so that dropping one from the plugin fails.
const EVERY_DOMAIN = [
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

function excludedIn(xml: string, section: string): string[] {
  const body = xml.match(
    new RegExp(`<${section}>([\\s\\S]*?)</${section}>`),
  )?.[1];
  if (body === undefined) throw new Error(`no <${section}>`);
  expect(body).not.toContain("<include");
  return [...body.matchAll(/<exclude domain="(\w+)" path="\."\/>/g)].map(
    ([, domain]) => domain,
  );
}

test("no app data goes into a phone transfer or a cloud backup", () => {
  for (const [xml, section] of [
    [DATA_EXTRACTION_RULES, "device-transfer"],
    [DATA_EXTRACTION_RULES, "cloud-backup"],
    [FULL_BACKUP_CONTENT, "full-backup-content"],
  ]) {
    expect(excludedIn(xml, section).sort()).toEqual([...EVERY_DOMAIN].sort());
  }
});

test("the build applies the rules over Expo's default", () => {
  const plugins: unknown[] = appJson.expo.plugins;
  expect(plugins.flat()).toContain("./plugins/withAndroidBackupRules.ts");

  const application = {
    $: {
      "android:name": ".MainApplication",
      "android:allowBackup": "true",
    } as Record<string, string>,
  };
  applyBackupRules({ manifest: { application: [application] } } as never);
  expect(application.$).toMatchObject({
    "android:allowBackup": "false",
    "android:dataExtractionRules": "@xml/weaselplex_data_extraction_rules",
    "android:fullBackupContent": "@xml/weaselplex_backup_rules",
  });
});
