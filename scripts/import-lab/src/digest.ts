/**
 * The import lab's digest step, inside the container (network none, pure JS). For every selected
 * document with a `source.md` from the last run, writes `<id>/digest.md`: the evidence sheet for
 * writing its gold (see digest-core.ts). It reads the manifest entry, `source.md`, `blocks.json`
 * and `native-nav.json`, never `structure.json`.
 *
 *   node digest.mjs [--only id,id | --filter text]
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { renderDigest, type DigestBlock } from "./digest-core.ts";
import { parseLabManifest } from "./manifest.ts";
import type { NativeNav } from "./native-nav.ts";

const lab = { manifest: "/lab/manifest.json", out: "/lab/out" };

const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const only = value("--only") ? new Set(value("--only")!.split(",").filter(Boolean)) : null;
const filter = value("--filter")?.toLocaleLowerCase() ?? null;

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const entries = manifest.entries.filter(
  (entry) =>
    (!only || only.has(entry.id)) &&
    (!filter ||
      entry.id.toLocaleLowerCase().includes(filter) ||
      entry.title.toLocaleLowerCase().includes(filter))
);
const unknown = only ? [...only].filter((id) => !entries.some((entry) => entry.id === id)) : [];
if (unknown.length) {
  console.error(`Not in the manifest: ${unknown.join(", ")}`);
  process.exit(2);
}

const sizes: number[] = [];
let skipped = 0;
for (const entry of entries) {
  const dir = join(lab.out, entry.id);
  const markdown = await readFile(join(dir, "source.md"), "utf8").catch(() => null);
  if (markdown === null) {
    skipped += 1;
    console.log(`${entry.id}: no source.md (run it first); skipped.`);
    continue;
  }
  const blocks = ((await readJson(join(dir, "blocks.json"))) as DigestBlock[] | null) ?? [];
  const nav = (await readJson(join(dir, "native-nav.json"))) as NativeNav | null;
  const { text, cuts } = renderDigest({ entry, markdown, blocks, nav });
  await writeFile(join(dir, "digest.md"), text);
  sizes.push(text.length);
  console.log(
    `${entry.id}: ${text.length} characters${cuts.length ? ` (${cuts.join("; ")})` : ""}`
  );
}
const sorted = sizes.toSorted((left, right) => left - right);
const median = sorted.length
  ? sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]!
    : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2
  : 0;
console.log(
  `\n${sizes.length} digest(s) written, ${skipped} skipped. Characters: min ${sorted[0] ?? 0}, ` +
    `median ${median}, max ${sorted.at(-1) ?? 0}. Files: out/<id>/digest.md`
);

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}
