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
const marker = "// -- CommonJS Shims --";
const at = source.indexOf(marker);
if (at === -1) {
  // No shim is needed only by a bundle that names none of the CommonJS globals.
  assert.doesNotMatch(
    source,
    /\b__dirname\b|\b__filename\b/,
    "The main bundle uses __dirname or __filename and holds no CommonJS shims"
  );
} else {
  assert.equal(source.indexOf(marker, at + marker.length), -1, "The shims appear twice");
  const before = source.slice(0, at).trimEnd();
  const lastLine = before.slice(before.lastIndexOf("\n") + 1);
  assert.match(
    lastLine,
    /^(import\s.*|.*\bfrom\s*["'][^"']+["'];?)$/,
    "electron-vite put the CommonJS shims after text that is not an import: a comment in the main " +
      `process reads like one. The line before the shims: ${JSON.stringify(lastLine.slice(0, 160))}`
  );
}
