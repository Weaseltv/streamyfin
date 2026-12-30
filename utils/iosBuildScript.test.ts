import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../scripts/ios/build-ios.ts");
/** A throwaway project. The script never sees a real folder. */
let project = "";
const at = (...parts: string[]) => join(project, ...parts);

function write(path: string, text: string) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}
function command(name: string, script: string) {
  write(at("bin", name), `#!/bin/sh\n${script}`);
  chmodSync(at("bin", name), 0o755);
}

/** Runs the real script as on a Mac, with the stand-in commands below. */
function build(...args: string[]) {
  const { exitCode, stdout, stderr } = Bun.spawnSync({
    cmd: [
      process.execPath,
      "--preload",
      at("mac.ts"),
      SCRIPT,
      "--production",
      "--no-install",
      "--project-root",
      project,
      ...args,
    ],
    cwd: project,
    env: { ...process.env, PATH: `${at("bin")}:${process.env.PATH}` },
  });
  return { exitCode, output: `${stdout}${stderr}` };
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "ios-build-script-"));
  write(
    at("mac.ts"),
    'Object.defineProperty(process, "platform", { value: "darwin" });',
  );
  mkdirSync(at("ios", "App.xcworkspace"), { recursive: true });
  // Builds an app where the script looks for one, and notes that it ran
  command(
    "xcodebuild",
    `[ "$1" = -list ] && exit 0
touch "${at("built")}"
while [ $# -gt 0 ]; do
  case "$1" in
    -derivedDataPath) app="$2/Build/Products/Release-iphonesimulator/App.app" ;;
    -archivePath) app="$2/Products/Applications/App.app" ;;
  esac
  shift
done
mkdir -p "$app" && printf new > "$app/Info.plist"`,
  );
  // The "IPA" is a list of what would have been packed
  command("zip", 'cat Payload/App.app/Info.plist > "$3" && ls Payload >> "$3"');
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

test("simulator output never replaces a folder that isn't an app", () => {
  for (const folder of ["photos", "photos.app"]) {
    write(at(folder, "holiday.jpg"), "a photo");
    const { exitCode } = build("--simulator", "--output", at(folder));
    expect(existsSync(at(folder, "holiday.jpg"))).toBe(true);
    expect(exitCode).toBe(1);
    // Refused up front, not after a long build
    expect(existsSync(at("built"))).toBe(false);
  }
});

test("simulator output replaces the app of an earlier build", () => {
  write(at("out", "App.app", "Info.plist"), "old");
  write(at("out", "App.app", "removed-since.txt"), "old");
  const { exitCode } = build("--simulator", "--output", at("out", "App.app"));
  expect(exitCode).toBe(0);
  expect(readdirSync(at("out", "App.app"))).toEqual(["Info.plist"]);
  expect(readFileSync(at("out", "App.app", "Info.plist"), "utf8")).toBe("new");
});

test("packing an unsigned IPA leaves a Payload folder next to it alone", () => {
  write(at("out", "Payload", "notes.txt"), "someone else's");
  const { exitCode } = build("--output", at("out", "App.ipa"));
  expect(exitCode).toBe(0);
  expect(readFileSync(at("out", "App.ipa"), "utf8")).toBe("newApp.app\n");
  expect(readdirSync(at("out", "Payload"))).toEqual(["notes.txt"]);
  expect(readdirSync(at("out")).sort()).toEqual([
    "App.ipa",
    "App.xcarchive",
    "Payload",
  ]);
});

test("a failed IPA leaves nothing behind and nothing removed", () => {
  write(at("out", "Payload", "notes.txt"), "someone else's");
  command("zip", "exit 1");
  const { exitCode, output } = build("--output", at("out", "App.ipa"));
  expect(exitCode).toBe(1);
  expect(output).toContain("Failed to create IPA");
  expect(readdirSync(at("out", "Payload"))).toEqual(["notes.txt"]);
  expect(readdirSync(at("out")).sort()).toEqual(["App.xcarchive", "Payload"]);
});
