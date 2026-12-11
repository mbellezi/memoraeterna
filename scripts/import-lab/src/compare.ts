/**
 * The import lab's hybrid comparison, inside the container (network none, pure JS). Scores two
 * structures folders against the same gold (the heuristics' `out` and a proposals folder written
 * by `apply`) and the hybrid of the two (the proposal where `<id>/proposal-prompt.json` says the
 * trigger called the heuristics weak and the proposal holds a unit), and writes
 * `out/hybrid-report.{json,md}`.
 *
 *   node compare.mjs --heuristics <dir> --proposals <dir> [--names <a>,<b>] [--min-f1 0.9]
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { hybridGroups, hybridRow, renderHybridMarkdown, type HybridRow } from "./hybrid-core.ts";
import { parseLabManifest } from "./manifest.ts";
import { goldFileSchema, scoreDocument, type DetectedDivision } from "./scoring.ts";

const lab = { manifest: "/lab/manifest.json", gold: "/lab/gold", out: "/lab/out" };

const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const heuristicsDir = value("--heuristics") ?? lab.out;
const proposalsDir = value("--proposals");
const [heuristicsName, proposalsName] = (value("--names") ?? "").split(",");
const minF1 = value("--min-f1") ? Number(value("--min-f1")) : 0.9;
if (!proposalsDir || !Number.isFinite(minF1) || minF1 < 0 || minF1 > 1) {
  console.error("compare needs --proposals <dir> (and --min-f1 between 0 and 1).");
  process.exit(2);
}

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const rows: HybridRow[] = [];
for (const entry of manifest.entries) {
  const goldPath = join(lab.gold, `${entry.id}.json`);
  if (!existsSync(goldPath)) continue;
  const gold = goldFileSchema.parse(await readJson(goldPath));
  const meta = (await readJson(join(lab.out, entry.id, "meta.json"))) as {
    status?: string;
    markdownLength?: number | null;
  } | null;
  const status = meta?.status ?? "not-run";
  const markdownLength = meta?.markdownLength ?? 0;
  const score = (structure: { divisions: DetectedDivision[]; issues: string[] } | null) =>
    scoreDocument(
      {
        id: entry.id,
        status,
        divisions: structure?.divisions ?? [],
        issues: structure?.issues ?? [],
        markdownLength,
        gold
      },
      { minF1 }
    );
  const heuristics = (await readJson(join(heuristicsDir, entry.id, "structure.json"))) as {
    divisions: DetectedDivision[];
    issues: string[];
  } | null;
  const proposal = (await readJson(join(proposalsDir, entry.id, "structure.json"))) as {
    divisions: DetectedDivision[];
    issues: string[];
  } | null;
  const prompt = (await readJson(join(lab.out, entry.id, "proposal-prompt.json"))) as {
    trigger?: { weak: boolean; reasons: string[] };
  } | null;
  rows.push(
    hybridRow({
      id: entry.id,
      kind: entry.kind,
      format: entry.format,
      language: entry.language,
      traits: entry.traits,
      trigger: prompt?.trigger ?? null,
      heuristics: score(heuristics),
      proposal: proposal ? score(proposal) : null,
      proposalUnits: proposal?.divisions.filter((division) => division.processable).length ?? 0
    })
  );
}
const groups = hybridGroups(rows);
const report = {
  comparedAt: new Date().toISOString(),
  heuristicsFolder: heuristicsName || heuristicsDir,
  proposalFolder: proposalsName || proposalsDir,
  threshold: { minF1 },
  groups,
  rows
};
await writeFile(join(lab.out, "hybrid-report.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(join(lab.out, "hybrid-report.md"), renderHybridMarkdown(report));
const all = groups.find((group) => group.dimension === "all");
console.log(
  `${rows.length} gold document(s): heuristics ${all?.heuristicsPassed ?? 0} pass, proposal ` +
    `${all?.proposalPassed ?? 0}, hybrid ${all?.hybridPassed ?? 0} (${rows.filter((row) => row.weak).length} weak, ` +
    `${rows.filter((row) => row.usedProposal).length} took the proposal). Report: out/hybrid-report.{json,md}`
);

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
