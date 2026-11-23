import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Meters and dialogs come from `components/ui` (`rules/frontend.md`, D17, T230): a progress or measure bar is
 * `Meter`, a modal is `Dialog` or `ConfirmDialog`. So the renderer's non-test sources hold no hand-written
 * `role="progressbar"` outside `components/ui/meter.tsx` and no native `<dialog` element outside
 * `components/ui/dialog*`. (`window.confirm` is held at 0 by `npm run ratchet`, `windowDialogs`.)
 */
const here = dirname(fileURLToPath(import.meta.url));
const renderer = resolve(here, "../../apps/desktop/src/renderer");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return /\.(tsx?|jsx?)$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name) ? [path] : [];
  });
}

const files = sources(renderer).map((path) => ({
  rel: relative(renderer, path).split("\\").join("/"),
  text: readFileSync(path, "utf8")
}));

describe("components/ui is the only home of meters and dialogs (T230)", () => {
  it("scans the renderer's sources", () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.some((file) => file.rel === "components/ui/meter.tsx")).toBe(true);
    expect(files.some((file) => file.rel === "components/ui/dialog.tsx")).toBe(true);
  });

  it('has no role="progressbar" outside components/ui/meter.tsx', () => {
    const found = files
      .filter((file) => file.rel !== "components/ui/meter.tsx")
      .filter((file) => /role=(?:"progressbar"|\{"progressbar"\}|'progressbar')/u.test(file.text))
      .map((file) => file.rel);
    expect(found).toEqual([]);
  });

  it("has no native <dialog element outside components/ui/dialog*", () => {
    const found = files
      .filter((file) => !/^components\/ui\/dialog[^/]*$/u.test(file.rel))
      .filter((file) =>
        /<dialog(?![\w-])/u.test(file.text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, ""))
      )
      .map((file) => file.rel);
    expect(found).toEqual([]);
  });
});
