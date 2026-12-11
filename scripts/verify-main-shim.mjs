import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// The built main bundle to check: the one `electron-vite build` wrote, or the file named on the
// command line (the unit test checks bundles of its own).
//
// electron-vite appends its CommonJS shims (`__dirname`, `__filename`, `require`) after what a
// regular expression takes for the bundle's last static import. The bundle keeps comments, and a
// comment that reads like one (the word "import" followed by a quoted run, as in "an import's notes
// ... the job's row") is matched too: the shims then land inside that comment, `__dirname` is never
// defined, and the app dies before its first window with no test failing (F7, 2026-12-11).
const mainFile = process.argv[2]
  ? resolve(process.argv[2])
  : new URL("../apps/desktop/out/main/index.js", import.meta.url);
const source = await readFile(mainFile, "utf8");
// The shims' own lines, as electron-vite writes them for either Node generation (the bundler drops
// the comment that announces them).
const declaration = /^const __dirname = .+;$/m.exec(source);
if (!declaration) {
  // No shim is needed only by a bundle that names none of the CommonJS globals.
  assert.doesNotMatch(
    source,
    /\b__dirname\b|\b__filename\b/,
    "The main bundle uses __dirname or __filename and holds no CommonJS shims"
  );
} else {
  // Everything above the shims is the bundle's static imports, one statement per line, and the
  // shims' own first lines: anything else means they were put inside a comment or after code.
  const above = source
    .slice(0, declaration.index)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && line !== "// -- CommonJS Shims --");
  const stray = above.find((line) => !/^(import\s.+;?|const __filename = .+;)$/.test(line));
  assert.equal(
    stray,
    undefined,
    "electron-vite put the CommonJS shims after text that is not an import: a comment in the main " +
      `process reads like one. A line above the shims: ${JSON.stringify((stray ?? "").slice(0, 160))}`
  );
}
