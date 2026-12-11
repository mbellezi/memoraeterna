/**
 * The import lab's score step, inside the container (network none, pure JS). Compares every
 * `<id>/structure.json` of the last run with `gold/<id>.json` when one exists, adds structural
 * signals, groups by the manifest's language, kind x format, area and traits, and writes
 * `score-report.json` and `score-report.md` to the output folder, and `<id>/comparison.md` (the
 * detected tree marked against the gold) for every document that ran.
 *
 *   node score.mjs [--min-f1 0.9] [--structures <dir>]
 *
 * `--structures <dir>` scores the `<id>/structure.json` files of another folder (a proposals
 * folder written by `apply`) against the same gold, with the run's `meta.json`, and writes the
 * reports and `<id>/comparison.md` into that folder instead.
 *
 * Exit code 0 when every gold document reached the F1 threshold (navigation, and units when its
 * gold flags them) with no invariant issue, 1
 * otherwise, 2 on a usage or input error.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { renderComparisonMarkdown } from "./comparison-report.ts";
import { parseLabManifest } from "./manifest.ts";
import { renderScoreMarkdown } from "./score-report.ts";
import {
  aggregateScores,
  goldFileSchema,
  scoreDocument,
  worstFirst,
  type DetectedDivision,
  type DocumentScore,
  type GoldFile
} from "./scoring.ts";

const lab = { manifest: "/lab/manifest.json", gold: "/lab/gold", out: "/lab/out" };

const args = process.argv.slice(2);
const minF1Index = args.indexOf("--min-f1");
const minF1 = minF1Index >= 0 ? Number(args[minF1Index + 1]) : 0.9;
if (!Number.isFinite(minF1) || minF1 < 0 || minF1 > 1) {
  console.error("--min-f1 takes a number between 0 and 1.");
  process.exit(2);
}

const structuresIndex = args.indexOf("--structures");
const structuresDir = structuresIndex >= 0 ? args[structuresIndex + 1] : lab.out;
if (!structuresDir) {
  console.error("--structures takes a folder.");
  process.exit(2);
}

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const runReport = (await readJson(join(lab.out, "run-report.json"))) as {
  rows?: Array<{ id: string; status: string }>;
  bundle?: unknown;
} | null;
const runStatus = new Map((runReport?.rows ?? []).map((row) => [row.id, row.status]));

const scores: DocumentScore[] = [];
for (const entry of manifest.entries) {
  const goldPath = join(lab.gold, `${entry.id}.json`);
  let gold: GoldFile | undefined;
  if (existsSync(goldPath)) {
    const parsed = goldFileSchema.safeParse(await readJson(goldPath));
    if (!parsed.success || parsed.data.id !== entry.id) {
      console.error(
        `gold/${entry.id}.json is invalid: ${parsed.success ? "its id differs" : parsed.error.message}`
      );
      process.exit(2);
    }
    gold = parsed.data;
  }
  const structure = (await readJson(join(structuresDir, entry.id, "structure.json"))) as {
    divisions: DetectedDivision[];
    issues: string[];
  } | null;
  const meta = (await readJson(join(lab.out, entry.id, "meta.json"))) as {
    status?: string;
    markdownLength?: number | null;
  } | null;
  const status = meta?.status ?? runStatus.get(entry.id) ?? "not-run";
  // A document that never ran is scored only when it has gold (as a failure) or was run before.
  if (!gold && !meta) continue;
  const score = scoreDocument(
    {
      id: entry.id,
      status,
      divisions: structure?.divisions ?? [],
      issues: structure?.issues ?? [],
      markdownLength: meta?.markdownLength ?? 0,
      gold
    },
    { minF1 }
  );
  scores.push(score);
  if (meta) {
    await mkdir(join(structuresDir, entry.id), { recursive: true });
    await writeFile(
      join(structuresDir, entry.id, "comparison.md"),
      renderComparisonMarkdown({
        id: entry.id,
        status,
        divisions: structure?.divisions ?? [],
        gold,
        comparison: score.gold
      })
    );
  }
}

const ordered = worstFirst(scores);
const aggregates = aggregateScores(ordered, manifest.entries);
const golden = ordered.filter((score) => score.gold);
const failed = golden.filter((score) => score.passed === false);
const report = {
  scoredAt: new Date().toISOString(),
  threshold: { minF1, invariantIssuesAllowed: 0 },
  bundle: runReport?.bundle ?? null,
  totals: {
    documents: ordered.length,
    goldDocuments: golden.length,
    passed: golden.length - failed.length,
    failed: failed.length,
    withInvariantIssues: ordered.filter((score) => score.issues.length > 0).length
  },
  documents: ordered.map((score) => {
    const entry = manifest.entries.find((candidate) => candidate.id === score.id)!;
    return {
      ...score,
      language: entry.language,
      kind: entry.kind,
      format: entry.format,
      area: entry.area,
      traits: entry.traits
    };
  }),
  aggregates
};
await writeFile(join(structuresDir, "score-report.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(join(structuresDir, "score-report.md"), renderScoreMarkdown(report));
console.log(
  `${ordered.length} document(s) scored, ${golden.length} with gold: ${report.totals.passed} passed, ` +
    `${failed.length} below F1 ${minF1} (navigation or units) or with invariant issues. ` +
    `Reports: ${structuresDir === lab.out ? "out" : structuresDir}/score-report.{json,md}, <id>/comparison.md`
);
process.exitCode = failed.length ? 1 : 0;

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
