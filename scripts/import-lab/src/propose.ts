/**
 * The import lab's propose step, inside the container (network none, pure JS). For every selected
 * document with a `source.md` from the last run, writes in both modes `<id>/proposal-prompt.<mode>.json`
 * (the fixed instructions, the evidence sheet, the answer's strict schema, the trigger) and
 * `<id>/proposal-evidence.<mode>.json` (the numbered lines and their anchors, which `apply` reads),
 * copies the chosen mode's pair to `proposal-prompt.json` and `proposal-evidence.json`, then writes
 * `propose-report.json`. It reads `source.md`, `blocks.json`, `native-nav.json` and the detector's
 * `structure.json` (its warnings and units for the trigger, the offsets where its readers placed
 * native navigation entries, and in review mode its divisions, marked on the sheet).
 *
 *   node propose.mjs [--mode propose|review] [--only id,id | --filter text]
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { DigestBlock } from "./digest-core.ts";
import { parseLabManifest } from "./manifest.ts";
import type { NativeNav } from "./native-nav.ts";
import {
  proposeDocument,
  proposeModes,
  spread,
  type ProposeMode,
  type SnapshotLike
} from "./propose-core.ts";

const lab = { manifest: "/lab/manifest.json", out: "/lab/out" };

const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const only = value("--only") ? new Set(value("--only")!.split(",").filter(Boolean)) : null;
const filter = value("--filter")?.toLocaleLowerCase() ?? null;
const mode = (value("--mode") ?? "propose") as ProposeMode;
if (!proposeModes.includes(mode)) {
  console.error("--mode is propose or review.");
  process.exit(2);
}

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

const rows: Array<{
  id: string;
  lines: number;
  characters: number;
  thinned: boolean;
  cuts: string[];
  navigation: { kind: string; entries: number; placedByDetector: number };
  weak: boolean;
  reasons: string[];
  /** Both modes' sheets: characters and lines (review: also the lines marked and unmarked). */
  propose: { characters: number; lines: number };
  review: { characters: number; lines: number; marked: number; units: number; unmarked: number };
}> = [];
let skipped = 0;
for (const entry of entries) {
  const dir = join(lab.out, entry.id);
  const markdown = await readFile(join(dir, "source.md"), "utf8").catch(() => null);
  if (markdown === null) {
    skipped += 1;
    console.log(`${entry.id}: no source.md (run it first); skipped.`);
    continue;
  }
  const input = {
    entry,
    markdown,
    blocks: ((await readJson(join(dir, "blocks.json"))) as DigestBlock[] | null) ?? [],
    nav: (await readJson(join(dir, "native-nav.json"))) as NativeNav | null,
    structure: (await readJson(join(dir, "structure.json"))) as SnapshotLike | null
  };
  const built = Object.fromEntries(
    proposeModes.map((each) => [each, proposeDocument({ ...input, mode: each })])
  ) as Record<ProposeMode, ReturnType<typeof proposeDocument>>;
  for (const each of proposeModes) {
    const promptText = `${JSON.stringify(built[each].prompt, null, 2)}\n`;
    const evidenceText = `${JSON.stringify(built[each].evidence)}\n`;
    await writeFile(join(dir, `proposal-prompt.${each}.json`), promptText);
    await writeFile(join(dir, `proposal-evidence.${each}.json`), evidenceText);
    if (each !== mode) continue;
    await writeFile(join(dir, "proposal-prompt.json"), promptText);
    await writeFile(join(dir, "proposal-evidence.json"), evidenceText);
  }
  const { prompt } = built[mode];
  const reviewed = built.review.prompt;
  rows.push({
    id: entry.id,
    lines: prompt.evidenceLines,
    characters: prompt.sheetCharacters,
    thinned: prompt.cuts.length > 0,
    cuts: prompt.cuts,
    navigation: prompt.navigation,
    weak: prompt.trigger.weak,
    reasons: prompt.trigger.reasons,
    propose: {
      characters: built.propose.prompt.sheetCharacters,
      lines: built.propose.prompt.evidenceLines
    },
    review: {
      characters: reviewed.sheetCharacters,
      lines: reviewed.evidenceLines,
      marked: reviewed.review?.marked ?? 0,
      units: reviewed.review?.units ?? 0,
      unmarked: reviewed.review?.unmarked ?? 0
    }
  });
  console.log(
    `${entry.id}: ${prompt.evidenceLines} lines, ${prompt.sheetCharacters} characters` +
      `${prompt.cuts.length ? " (thinned)" : ""}${prompt.trigger.weak ? `; weak: ${prompt.trigger.reasons.join(", ")}` : ""}`
  );
}
const characters = spread(rows.map((row) => row.characters));
const lines = spread(rows.map((row) => row.lines));
const added = spread(rows.map((row) => row.review.characters - row.propose.characters));
const summary = {
  mode,
  documents: rows.length,
  skipped,
  characters,
  lines,
  thinned: rows.filter((row) => row.thinned).length,
  weak: rows.filter((row) => row.weak).length,
  propose: { characters: spread(rows.map((row) => row.propose.characters)) },
  review: {
    characters: spread(rows.map((row) => row.review.characters)),
    lines: spread(rows.map((row) => row.review.lines)),
    marked: spread(rows.map((row) => row.review.marked)),
    addedCharacters: added,
    unmarkedDocuments: rows.filter((row) => row.review.unmarked > 0).length
  }
};
await writeFile(
  join(lab.out, "propose-report.json"),
  `${JSON.stringify({ proposedAt: new Date().toISOString(), summary, rows }, null, 2)}\n`
);
console.log(
  `\n${rows.length} prompt(s) written, ${skipped} skipped. Characters: min ${characters.min}, median ` +
    `${characters.median}, max ${characters.max}. Lines: min ${lines.min}, median ${lines.median}, ` +
    `max ${lines.max}. Thinned by the caps: ${summary.thinned}. Called weak: ${summary.weak}.\n` +
    `Review sheets: characters min ${summary.review.characters.min}, median ` +
    `${summary.review.characters.median}, max ${summary.review.characters.max}; the marks add ` +
    `${added.min} to ${added.max} (median ${added.median}).\n` +
    `Files: out/<id>/proposal-{prompt,evidence}.json (mode ${mode}), ` +
    "out/<id>/proposal-{prompt,evidence}.{propose,review}.json, out/propose-report.json"
);

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}
