import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "..", "verify-main-shim.mjs");
const folder = mkdtempSync(join(tmpdir(), "main-shim-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const shims = [
  'import __cjs_mod__ from "node:module";',
  "const __filename = import.meta.filename;",
  "const __dirname = import.meta.dirname;",
  "const require = __cjs_mod__.createRequire(import.meta.url);",
  ""
].join("\n");

function check(name: string, bundle: string): string | null {
  const file = join(folder, name);
  writeFileSync(file, bundle);
  try {
    execFileSync(process.execPath, [script, file], { stdio: "pipe" });
    return null;
  } catch (error) {
    return String((error as { stderr?: Buffer }).stderr ?? error);
  }
}

describe("the built main bundle's CommonJS shims", () => {
  it("accepts shims that follow the last import", () => {
    const bundle = `import { app } from "electron";\nimport { join } from "node:path";\n${shims}app.on("ready", () => join(__dirname));\n`;
    expect(check("good.js", bundle)).toBeNull();
  });

  it("refuses shims that landed inside a comment", () => {
    const bundle = `import { app } from "electron";\n/**\n * an import's notes are placed. Called once the job'\n${shims}s row says so.\n */\napp.on("ready", () => __dirname);\n`;
    expect(check("in-comment.js", bundle)).toContain("not an import");
  });

  it("refuses a bundle that needs shims and has none", () => {
    expect(
      check("none.js", `import { app } from "electron";\napp.on("ready", () => __dirname);\n`)
    ).toContain("holds no CommonJS shims");
  });

  it("accepts a bundle that needs none", () => {
    expect(check("plain.js", `import { app } from "electron";\napp.quit();\n`)).toBeNull();
  });
});
