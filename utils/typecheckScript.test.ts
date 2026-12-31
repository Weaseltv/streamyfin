import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** It starts the real type checker, which takes a while on a busy machine. */
const PATIENCE = 60_000;

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true });
});

/** Runs the real script in a small project with these files. */
function typecheck(files: Record<string, string>) {
  const project = mkdtempSync(join(tmpdir(), "typecheck-"));
  made.push(project);
  const all = {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "types": [], "lib": ["es5"] } }`,
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), text);
  }
  const { exitCode, stdout } = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../scripts/typecheck.ts")],
    { cwd: project },
  );
  return { passed: exitCode === 0, output: stdout.toString() };
}

test(
  "errors inside the jellyseerr submodule are ignored, however long",
  () => {
    const { passed } = typecheck({
      "utils/jellyseerr/server.ts":
        "export const user: { a: { id: number } } = {} as { a: { id: string } };\n",
    });
    expect(passed).toBe(true);
  },
  PATIENCE,
);

test(
  "an app error that mentions the jellyseerr submodule is reported",
  () => {
    const { passed, output } = typecheck({
      "app.ts": 'import { gone } from "./utils/jellyseerr/gone";\ngone();\n',
    });
    expect(passed).toBe(false);
    expect(output).toContain("app.ts(1,22): error TS2307");
  },
  PATIENCE,
);
