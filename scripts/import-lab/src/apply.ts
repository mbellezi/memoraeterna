/**
 * The import lab's apply step, inside the container (network none, pure JS). For every document
 * with a `proposal-evidence.json` and an answer file `<answers>/<id>.json` (a model's raw answer
 * text, a fenced JSON block, or the parsed object), applies the answer to the evidence and writes
 * `<output>/<id>/structure.json` in the snapshot shape `score` reads, then
 * `<output>/apply-report.json`. A parse or schema failure is recorded and gives an empty
 * structure; it never stops the step. `--mode propose|review` reads that mode's
 * `proposal-evidence.<mode>.json` instead of `proposal-evidence.json` (the last `propose` mode):
 * answers must be applied to the sheet they were written from.
 *
 *   node apply.mjs --answers <dir> --output <dir> [--model <label>] [--mode propose|review]
 *     [--only id,id | --filter text]
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { StructureEvidence } from "@app/conversion";

import { applyAnswer, type ApplyRow } from "./apply-core.ts";
import { parseLabManifest } from "./manifest.ts";
import { proposeModes, type ProposeMode } from "./propose-core.ts";

const lab = { manifest: "/lab/manifest.json", out: "/lab/out" };

const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const answers = value("--answers");
const output = value("--output");
if (!answers || !output) {
  console.error("apply needs --answers <dir> and --output <dir>.");
  process.exit(2);
}
const modelLabel = value("--model") ?? "lab-answers";
const only = value("--only") ? new Set(value("--only")!.split(",").filter(Boolean)) : null;
const filter = value("--filter")?.toLocaleLowerCase() ?? null;
const mode = value("--mode") as ProposeMode | undefined;
if (mode !== undefined && !proposeModes.includes(mode)) {
  console.error("--mode is propose or review.");
  process.exit(2);
}
const evidenceFile = mode ? `proposal-evidence.${mode}.json` : "proposal-evidence.json";

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const rows: ApplyRow[] = [];
let withoutAnswer = 0;
for (const entry of manifest.entries) {
  if (only && !only.has(entry.id)) continue;
  if (filter && !entry.id.toLocaleLowerCase().includes(filter)) continue;
  const dir = join(lab.out, entry.id);
  const evidenceText = await readFile(join(dir, evidenceFile), "utf8").catch(() => null);
  const markdown = await readFile(join(dir, "source.md"), "utf8").catch(() => null);
  if (evidenceText === null || markdown === null) continue;
  const answer = await readFile(join(answers, `${entry.id}.json`), "utf8").catch(() => null);
  if (answer === null) {
    withoutAnswer += 1;
    continue;
  }
  const evidence = JSON.parse(evidenceText) as StructureEvidence;
  const { row, snapshot } = applyAnswer(entry.id, answer, evidence, markdown, modelLabel);
  rows.push(row);
  await mkdir(join(output, entry.id), { recursive: true });
  await writeFile(
    join(output, entry.id, "structure.json"),
    `${JSON.stringify(snapshot, null, 2)}\n`
  );
  console.log(
    `${entry.id}: ${row.valid ? `${row.divisions} divisions, ${row.units} units` : `invalid answer (${row.error})`}` +
      `${row.rejected.length ? `, ${row.rejected.length} lines rejected` : ""}` +
      `${row.demoted.length ? `, ${row.demoted.length} units demoted` : ""}` +
      `${row.warnings.length ? ` [${row.warnings.join(", ")}]` : ""}`
  );
}
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "apply-report.json"),
  `${JSON.stringify({ appliedAt: new Date().toISOString(), modelLabel, evidence: evidenceFile, withoutAnswer, rows }, null, 2)}\n`
);
const invalid = rows.filter((row) => !row.valid).length;
const empty = rows.filter((row) => row.valid && row.divisions === 0).length;
console.log(
  `\n${rows.length} answer(s) applied (${invalid} invalid, ${empty} with no usable division); ` +
    `${withoutAnswer} document(s) without an answer. Report: apply-report.json in the output folder.`
);
