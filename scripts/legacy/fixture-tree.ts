/** Writes a throwaway source tree for the legacy tests (never under the repository). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface FixtureTree {
  readonly root: string;
  write(path: string, text: string): void;
  remove(path: string): void;
  dispose(): void;
}

export function fixtureTree(files: Readonly<Record<string, string>>): FixtureTree {
  const root = mkdtempSync(join(tmpdir(), "memora-legacy-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  return {
    root,
    write,
    remove: (path) => rmSync(join(root, path), { force: true }),
    dispose: () => rmSync(root, { recursive: true, force: true })
  };
}
