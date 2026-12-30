import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../scripts/check-i18n-keys.ts");
const TEXTS = `${JSON.stringify({ home: { title: "Home", old: "Old" }, player: { play: "Play" } }, null, 2)}\n`;
/** A throwaway project: --fix-unused rewrites its texts, never the app's. */
let project = "";
const at = (...parts: string[]) => join(project, ...parts);

function write(path: string, text: string) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}
function removeUnused() {
  const { exitCode, stderr } = Bun.spawnSync({
    cmd: [process.execPath, SCRIPT, "--fix-unused"],
    cwd: project,
  });
  return { exitCode, error: `${stderr}` };
}
const texts = () => readFileSync(at("translations", "en.json"), "utf8");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "check-i18n-keys-"));
  write(at("translations", "en.json"), TEXTS);
  write(at("app", "player.tsx"), 't("player.play")');
  write(at("components", "home", "Home.tsx"), 't("home.title")');
});
afterEach(() => {
  chmodSync(at("components", "home"), 0o755);
  rmSync(project, { recursive: true, force: true });
});

test("unused texts are removed, a dead link in the project is no problem", () => {
  symlinkSync(at("gone"), at("dead-link"));
  removeUnused();
  expect(JSON.parse(texts())).toEqual({
    home: { title: "Home" },
    player: { play: "Play" },
  });
});

// Root can read every folder, whatever its permissions
test.skipIf(process.getuid?.() === 0)(
  "no text is removed when a folder can't be read",
  () => {
    chmodSync(at("components", "home"), 0o000);
    const { exitCode, error } = removeUnused();
    expect(texts()).toBe(TEXTS);
    expect(exitCode).toBe(1);
    expect(error).toContain(join("components", "home"));
  },
);

test("no text is removed when a path can't be checked", () => {
  // A link to itself: neither a file nor a folder can be told from it
  symlinkSync(at("components", "loop"), at("components", "loop"));
  const { exitCode, error } = removeUnused();
  expect(texts()).toBe(TEXTS);
  expect(exitCode).toBe(1);
  expect(error).toContain(join("components", "loop"));
});
