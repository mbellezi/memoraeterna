/**
 * The import lab's ceiling step, inside the container (network none, pure JS): the test of the
 * evidence sheet's quality. For every gold document with a `proposal-evidence.json`, writes the
 * answer a perfect chooser would give from that sheet (`<answers>/<id>.json`: each gold division
 * mapped to the sheet line of its title, units as the gold flags them) and
 * `out/ceiling-report.json`, which says why each gold division without a line has none: thinned
 * out by the caps, printed but not a candidate line, or not in the text. `lab.mjs ceiling` then
 * runs `apply` and `score --structures` on those answers.
 *
 * `--mode review` reads the review sheets (`proposal-evidence.review.json`) and writes
 * `out/ceiling-report.review.json`; `--from auto` writes instead the review baseline with no model,
 * the automatic reading returned unchanged (`out/auto-report.json`).
 *
 *   node ceiling.mjs --answers <dir> [--mode propose|review] [--from gold|auto]
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { StructureEvidence } from "@app/conversion";

import {
  automaticAnswer,
  ceilingAnswer,
  classifyMisses,
  uncappedLimits,
  type CeilingMiss
} from "./ceiling-core.ts";
import type { DigestBlock } from "./digest-core.ts";
import { parseLabManifest } from "./manifest.ts";
import type { NativeNav } from "./native-nav.ts";
import {
  proposeDocument,
  proposeModes,
  type ProposeMode,
  type SnapshotLike
} from "./propose-core.ts";
import { goldFileSchema } from "./scoring.ts";

const lab = { manifest: "/lab/manifest.json", gold: "/lab/gold", out: "/lab/out" };
const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const answers = value("--answers");
const from = value("--from") ?? "gold";
const mode = (value("--mode") ?? (from === "auto" ? "review" : "propose")) as ProposeMode;
if (!answers || !proposeModes.includes(mode) || (from !== "gold" && from !== "auto")) {
  console.error("ceiling needs --answers <dir> [--mode propose|review] [--from gold|auto].");
  process.exit(2);
}
if (from === "auto" && mode !== "review") {
  console.error("--from auto reads the review sheets: use it with --mode review.");
  process.exit(2);
}
await mkdir(answers, { recursive: true });
/** The mode's own evidence, else the last `propose`'s (written before modes existed). */
const evidencePath = (dir: string) =>
  [join(dir, `proposal-evidence.${mode}.json`), join(dir, "proposal-evidence.json")].find((path) =>
    existsSync(path)
  );

if (from === "auto") {
  const autoRows: Array<{ id: string; divisions: number; units: number; unmarked: number }> = [];
  for (const entry of parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8"))).entries) {
    const path = evidencePath(join(lab.out, entry.id));
    if (!path) continue;
    const evidence = JSON.parse(await readFile(path, "utf8")) as StructureEvidence;
    const answer = automaticAnswer(evidence);
    if (!answer) {
      console.error(`${entry.id}: ${path} is not a review sheet (run propose first).`);
      process.exit(2);
    }
    await writeFile(join(answers, `${entry.id}.json`), `${JSON.stringify(answer, null, 2)}\n`);
    autoRows.push({
      id: entry.id,
      divisions: answer.divisions.length,
      units: answer.divisions.filter((division) => division.unit).length,
      unmarked: evidence.review?.unmarked ?? 0
    });
  }
  await writeFile(
    join(lab.out, "auto-report.json"),
    `${JSON.stringify({ builtAt: new Date().toISOString(), rows: autoRows }, null, 2)}\n`
  );
  console.log(
    `${autoRows.length} unchanged-reading answer(s) written; ` +
      `${autoRows.filter((row) => row.unmarked > 0).length} sheet(s) leave detected divisions ` +
      "unmarked. Report: out/auto-report.json"
  );
  process.exit(0);
}

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const rows: Array<{ id: string; gold: number; mapped: number; misses: CeilingMiss[] }> = [];
for (const entry of manifest.entries) {
  const goldPath = join(lab.gold, `${entry.id}.json`);
  const dir = join(lab.out, entry.id);
  const path = evidencePath(dir);
  if (!existsSync(goldPath) || !path) continue;
  const gold = goldFileSchema.parse(JSON.parse(await readFile(goldPath, "utf8")));
  const evidence = JSON.parse(await readFile(path, "utf8")) as StructureEvidence;
  const { answer, mapped, unmatched } = ceilingAnswer(gold, evidence);
  await writeFile(join(answers, `${entry.id}.json`), `${JSON.stringify(answer, null, 2)}\n`);
  let misses: CeilingMiss[] = [];
  if (unmatched.length) {
    const markdown = await readFile(join(dir, "source.md"), "utf8");
    const { evidence: uncapped } = proposeDocument({
      entry,
      markdown,
      blocks: ((await readJson(join(dir, "blocks.json"))) as DigestBlock[] | null) ?? [],
      nav: (await readJson(join(dir, "native-nav.json"))) as NativeNav | null,
      structure: (await readJson(join(dir, "structure.json"))) as SnapshotLike | null,
      limits: uncappedLimits,
      mode
    });
    misses = classifyMisses(unmatched, uncapped, markdown);
  }
  rows.push({ id: entry.id, gold: gold.divisions.length, mapped, misses });
  if (misses.length)
    console.log(
      `${entry.id}: ${mapped} of ${gold.divisions.length} gold divisions on the sheet; missing: ` +
        misses.map((miss) => `${miss.reason}${miss.unit ? " (unit)" : ""}`).join(", ")
    );
}
const count = (reason: CeilingMiss["reason"]) =>
  rows.reduce(
    (total, row) => total + row.misses.filter((miss) => miss.reason === reason).length,
    0
  );
await writeFile(
  join(lab.out, mode === "review" ? "ceiling-report.review.json" : "ceiling-report.json"),
  `${JSON.stringify(
    {
      builtAt: new Date().toISOString(),
      mode,
      totals: {
        documents: rows.length,
        goldDivisions: rows.reduce((total, row) => total + row.gold, 0),
        mapped: rows.reduce((total, row) => total + row.mapped, 0),
        thinned: count("thinned"),
        notACandidate: count("not-a-candidate"),
        notInText: count("not-in-text")
      },
      rows
    },
    null,
    2
  )}\n`
);
console.log(
  `\n${rows.length} ceiling answer(s) written. Gold divisions without a sheet line: ${count("thinned")} thinned, ` +
    `${count("not-a-candidate")} printed but not candidates, ${count("not-in-text")} not in the text. ` +
    `Report: out/ceiling-report${mode === "review" ? ".review" : ""}.json`
);

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}
