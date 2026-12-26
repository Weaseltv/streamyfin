import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Babel installs a process-wide Error.prepareStackTrace that breaks Axios on
// Bun 1.4. Compile the fixtures together outside the test runner's JS realm.
const worker = fileURLToPath(
  new URL("./testSupport/transformConsole.cjs", import.meta.url),
);
const log = 'console.log("retained");';
const [routine, warnings, shadowed, ...external]: string[] = JSON.parse(
  execFileSync(process.execPath, [worker], {
    encoding: "utf8",
    input: JSON.stringify([
      [
        "let effects = 0; const result = console.log(++effects, ...[2,3]); console.info(++effects); console.debug(++effects); return [effects, result];",
      ],
      ['console.warn("warning"); console.error("error");'],
      ["const console = { log: () => 42 }; return console.log();"],
      [log, "node_modules/example/index.js"],
      [log, "utils/jellyseerr/generated.ts"],
      [log, "../outside-module.js"],
    ]),
  }),
);

describe("release console output", () => {
  test("silences routine calls while preserving effects, spreads and undefined results", () => {
    // No console methods are provided. Any surviving call will throw.
    expect(new Function("console", routine)({})).toEqual([3, undefined]);
  });
  test("retains warnings and errors", () => {
    const output: string[] = [];
    new Function("console", warnings)({
      warn: (v: string) => output.push(v),
      error: (v: string) => output.push(v),
    });
    expect(output).toEqual(["warning", "error"]);
  });
  test("does not change a locally shadowed console", () => {
    expect(new Function(shadowed)()).toBe(42);
  });
  test("leaves dependency and generated-client logging untouched", () => {
    const output: string[] = [];
    for (const code of external) {
      new Function("console", code)({
        log: (value: string) => output.push(value),
      });
    }
    expect(output).toEqual(["retained", "retained", "retained"]);
  });
});
