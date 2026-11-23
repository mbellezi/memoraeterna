// The 3D map spike's instrument (F6 T249, D49; the frozen gate is docs/spikes/map3d-f6.md and the
// thresholds are criterion.ts). Record only: no model, no embedding run, no Electron, no remote call.
//
// The M1 block (§5): export the input files from scratch clones, then the geometry and cost block:
//   npm run spike:map3d -- --stage atlas --run geometry \
//     --gs-profile "$PWD/.cache/f6/scratch/map3d/env-g" \
//     --profile "$PWD/.cache/f6/scratch/map3d/env-c" --profile "$PWD/.cache/f6/scratch/map3d/seed30k" \
//     --reference-profile "$PWD/.cache/f6/scratch/map3d/env-f" \
//     --out .cache/f6/map3d/runs/<yyyymmdd> --other-agents <n>
// It writes references.json (§3 (a)'s start count of rank-0 placements on every reference clone; a
// clone holding more than ENV-C joins the run as a further reference dataset), input-<dataset>.bin,
// metrics-<dataset>.json, a fresh cost.json, the stored layouts (layout-<dataset>-full.bin,
// layout-env-c-a4-end-s1.bin, one per (a4) step under layouts/) and stage1-m1.json with M1's verdict.
// `--other-agents` is required whenever timed parts run (the load rule needs the operator's count). A
// failure inside one seed or one dataset is recorded as not measured with its message; the run goes on.
// `--only <dataset>` runs one dataset with no verdict; `--timed-only` re-runs (d)'s timed parts from the
// input files (the load rule's second run); `--from-inputs` skips the export when the input files exist.
//
// The stage verdict (after M2 and M3, or at a time box; `--cuts` names the applied cuts of §7.2):
//   npm run spike:map3d -- --verdict .cache/f6/map3d/runs/<yyyymmdd> [--cuts 3,5]
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { fullLayout, mapDiameter } from "./layout/atlas.js";
import type { AtlasLayout } from "./layout/atlas.js";
import { atlasLayoutConfig } from "./layout/config.js";
import { heightVariable, reliefField } from "./layout/relief.js";
import { layoutSha256, serializeLayout } from "./layout/store.js";
import { cloneLayout } from "./layout/update.js";
import { map3dCriterion } from "./criterion.js";
import { measure } from "./cost.js";
import type { CostPart, CostSummary } from "./cost.js";
import { b1, b2, b3 } from "./determinism.js";
import type { B3Result } from "./determinism.js";
import { buildInput, layoutRows, readInputFile, writeInputFile } from "./export-input.js";
import type { InputFile } from "./export-input.js";
import { runTrajectory } from "./growth.js";
import {
  areaDrift,
  ceilingOverlap,
  mapPoints,
  noteSpacingP5,
  quality,
  twoDTable,
  vectorNeighbours
} from "./quality.js";
import { countScratchClone, readScratchClone } from "./sources.js";
import {
  compareFull,
  displacement,
  experimentA1,
  experimentA2,
  heldBackBatch,
  levelOneIds,
  localStats,
  nestedShare,
  neighbourChanges,
  neighbourSets,
  summariseLocal,
  touchedClosure
} from "./stability.js";
import type { LocalStat } from "./stability.js";
import { m1Verdict, stageVerdict } from "./verdict.js";

const usage = `Usage:
  npm run spike:map3d -- --stage atlas --run geometry --gs-profile <abs dir> --profile <abs dir> [--profile <abs dir> ...]
      [--reference-profile <abs dir> ...] --out <dir> --other-agents <n>
      [--only <dataset>] [--timed-only] [--from-inputs] [--now <iso time>]
  npm run spike:map3d -- --verdict <run dir> [--cuts <list>]

  --gs-profile <abs dir>  golden-small: a scratch clone of env-g under <repo>/.cache/f<N>/scratch/.
  --profile <abs dir>     a scratch clone under <repo>/.cache/f<N>/scratch/; its folder name is the dataset
                          (env-c is judged; a name with "seed" is the 30k seed; any other is a further
                          reference dataset that must pass (a1) and (a2)).
  --reference-profile <abs dir>
                          a further reference clone to count (§3 (a)): if it holds more rank-0
                          placements than env-c, it joins the run as a reference dataset.
  --out <dir>             the run folder (.cache/f6/map3d/runs/<yyyymmdd>).
  --other-agents <n>      other agents running commands during the block (the load rule); required
                          whenever timed parts run.
  --only <dataset>        run one dataset (export, geometry, its cost parts); no verdict.
  --timed-only            re-run only (d)'s timed parts from the run folder's input files.
  --from-inputs           reuse input-<dataset>.bin files already in the run folder.
  --inputs-from <dir>     read input-<dataset>.bin and references.json from another run folder (no
                          export, no PostgreSQL, no count); used by the diagnostic below.
  MAP3D_MOVING_SITE_STOP=literal (environment): the declared DIAGNOSTIC of the moving-site stop. The run
                          needs --inputs-from, re-times nothing (no cost.json) and writes
                          diagnostic-m1.json, labelled DIAGNOSTIC, never stage1-m1.json.
  --now <iso time>        the reference "now" (default: the latest placed note's creation time).
  --wait-minutes <n>      the load rule's wait before a second run (default 10; smoke runs only: a
                          verdict refuses timings taken with another wait).
  --seeds <list>          seeds to run (default 1,2,3; smoke runs only: a verdict needs all three).
  --skip-ceiling          skip the reported 10-NN vector-space ceiling (smoke runs only).
  --verdict <dir>         read a run folder and write verdict.json.
  --cuts <list>           with --verdict: the applied cuts of §7.2 (3, 5), else the folder's cuts.json.`;

const { values } = parseArgs({
  options: {
    stage: { type: "string" },
    run: { type: "string" },
    "gs-profile": { type: "string" },
    profile: { type: "string", multiple: true },
    "reference-profile": { type: "string", multiple: true },
    out: { type: "string" },
    only: { type: "string" },
    "timed-only": { type: "boolean" },
    "from-inputs": { type: "boolean" },
    "inputs-from": { type: "string" },
    now: { type: "string" },
    "other-agents": { type: "string" },
    "wait-minutes": { type: "string" },
    seeds: { type: "string" },
    "skip-ceiling": { type: "boolean" },
    verdict: { type: "string" },
    cuts: { type: "string" },
    "child-layout": { type: "string" },
    help: { type: "boolean", short: "h" }
  },
  strict: true,
  allowPositionals: false
});

const repoRoot = resolve(import.meta.dirname, "../../..");
const log = (message: string) =>
  console.error(`[map3d ${new Date().toISOString().slice(11, 19)}] ${message}`);

/** JSON with NaN and Infinity as null, Sets as sorted arrays and typed arrays left out. */
function toJson(value: unknown): string {
  return `${JSON.stringify(
    value,
    (_key, v: unknown) => {
      if (typeof v === "number" && !Number.isFinite(v)) return null;
      if (v instanceof Set) return [...v].sort();
      if (v instanceof Map) return Object.fromEntries(v);
      if (ArrayBuffer.isView(v)) return undefined;
      return v;
    },
    2
  )}\n`;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

if (values["child-layout"]) {
  // (b1)'s second process: lay out an input file and print the layout's SHA-256.
  const input = await readInputFile(resolve(values["child-layout"]));
  const rows = layoutRows(input);
  const { layout } = fullLayout(rows.topics, rows.notes, rows.source);
  process.stdout.write(`${JSON.stringify({ sha256: layoutSha256(layout) })}\n`);
  process.exit(0);
}

if (values.help) {
  console.info(usage);
  process.exit(0);
}

if (values.verdict) {
  const verdict = await stageVerdict(
    resolve(values.verdict),
    values.cuts === undefined ? undefined : values.cuts.split(",").map((c) => Number(c.trim()))
  );
  console.info(
    `verdict: ${String(verdict.verdict)} (milestone ${String(verdict.milestone)}); missed: ${(verdict.missed as string[]).length}, not measured: ${(verdict.notMeasured as string[]).length}`
  );
  process.exit(0);
}

if (values.stage !== "atlas" || values.run !== "geometry" || !values.out) {
  console.error(`The M1 block needs --stage atlas --run geometry --out <dir>.\n\n${usage}`);
  process.exit(2);
}

interface Dataset {
  name: string;
  role: "golden-small" | "reference" | "seed";
  judged: boolean;
  profile: string | null;
}

const outDir = resolve(values.out);
const seeds = values.seeds
  ? values.seeds.split(",").map((s) => Number(s.trim()))
  : [...map3dCriterion.seeds];
const otherAgentsStated = values["other-agents"] !== undefined;
const otherAgents = Number(values["other-agents"] ?? 0);
const waitMinutes =
  values["wait-minutes"] === undefined ? undefined : Number(values["wait-minutes"]);
const datasets: Dataset[] = [];
if (values["gs-profile"])
  datasets.push({
    name: "golden-small",
    role: "golden-small",
    judged: false,
    profile: resolve(values["gs-profile"])
  });
for (const profile of values.profile ?? []) {
  const name = basename(resolve(profile));
  datasets.push({
    name,
    role: /seed/u.test(name) ? "seed" : "reference",
    judged: name === "env-c",
    profile: resolve(profile)
  });
}
if (values.only && !datasets.some((d) => d.name === values.only)) {
  console.error(`--only names no dataset given: ${values.only}`);
  process.exit(2);
}
const selected = values.only ? datasets.filter((d) => d.name === values.only) : [...datasets];
// The declared diagnostic (the moving-site stop "literal"): geometry only, from a run's input files.
const diagnostic =
  atlasLayoutConfig.movingSiteStop === "literal"
    ? 'DIAGNOSTIC: the moving-site stop "literal" (the record\'s "until within 1 %" loop) on the measured run\'s input files; (d) not re-timed; not a verdict and not a re-registration'
    : null;
const inputsFrom = values["inputs-from"] ? resolve(values["inputs-from"]) : null;
if (diagnostic !== null && (inputsFrom === null || values["timed-only"])) {
  console.error(`The diagnostic runs geometry only, from --inputs-from <run dir>.\n\n${usage}`);
  process.exit(2);
}
if (
  diagnostic === null &&
  selected.some((d) => d.judged || d.role === "seed") &&
  (!otherAgentsStated || !Number.isInteger(otherAgents) || otherAgents < 0)
) {
  console.error(
    `--other-agents <n> is required when timed parts run (the load rule needs the operator's count).\n\n${usage}`
  );
  process.exit(2);
}
await mkdir(join(outDir, "layouts"), { recursive: true });
const inputPath = (name: string) => join(inputsFrom ?? outDir, `input-${name}.bin`);
if (inputsFrom !== null && (await exists(join(inputsFrom, "references.json"))))
  await writeFile(
    join(outDir, "references.json"),
    await readFile(join(inputsFrom, "references.json"), "utf8")
  );

// ---- 1. The export (the only step that starts PostgreSQL) ----
const inputWriteMs: Record<string, number> = {};
const placedCounts: Record<string, number> = {};
async function exportDataset(dataset: Dataset): Promise<void> {
  const path = inputPath(dataset.name);
  if (values["from-inputs"] && (await exists(path))) {
    log(`${dataset.name}: reusing ${path}`);
    placedCounts[dataset.name] = (await readInputFile(path)).header.counts.placedNotes;
    return;
  }
  log(`${dataset.name}: reading the clone ${dataset.profile}`);
  const read = await readScratchClone(
    dataset.profile!,
    dataset.name,
    repoRoot,
    values.now ? { now: values.now } : {}
  );
  const input = buildInput(read);
  inputWriteMs[dataset.name] = await writeInputFile(path, input);
  placedCounts[dataset.name] = input.header.counts.placedNotes;
  log(
    `${dataset.name}: ${input.header.counts.placedNotes} placed notes (${input.header.counts.unplacedNotes} unplaced), ` +
      `${input.header.counts.liveTopics} live topics, vectors stored ${input.header.counts.storedVectors} / synthetic ${input.header.counts.syntheticVectors}, ` +
      `dim ${input.header.dimensions}, now ${input.header.now}; written in ${inputWriteMs[dataset.name]!.toFixed(0)} ms`
  );
  if (dataset.judged && input.header.counts.syntheticVectors > 0)
    log(
      `${dataset.name}: WARNING ${input.header.counts.syntheticVectors} placed notes have no stored vector and carry a synthetic one; (c) is flagged in the verdict`
    );
}
// A dataset whose export failed (no active tree, a server failure, …): its metrics file records the
// error, its geometry is skipped and the verdict reads it as not completed.
const exportFailed = new Map<string, string>();
async function exportOrRecord(dataset: Dataset): Promise<void> {
  try {
    await exportDataset(dataset);
  } catch (error) {
    log(`${dataset.name}: the export FAILED (not measured): ${message(error)}`);
    exportFailed.set(dataset.name, `export failed: ${message(error)}`);
    await writeFile(
      join(outDir, `metrics-${dataset.name}.json`),
      toJson({
        dataset: dataset.name,
        role: dataset.role,
        judged: dataset.judged,
        seeds,
        error: `export failed: ${message(error)}`
      })
    );
  }
}
if (values["timed-only"]) {
  // The verdict after the timed parts reads every dataset's metrics file: check them before cost.json.
  const previous = (await exists(join(outDir, "references.json")))
    ? (JSON.parse(await readFile(join(outDir, "references.json"), "utf8")) as { added?: string[] })
    : {};
  const needed = [...selected.map((d) => d.name), ...(values.only ? [] : (previous.added ?? []))];
  const missing: string[] = [];
  for (const name of needed)
    if (!(await exists(join(outDir, `metrics-${name}.json`)))) missing.push(name);
  if (missing.length > 0) {
    console.error(
      `--timed-only needs the geometry block's metrics files in ${outDir}; missing: ${missing
        .map((name) => `metrics-${name}.json`)
        .join(", ")}. Nothing was written.`
    );
    process.exit(2);
  }
  for (const name of previous.added ?? [])
    if (!values.only && !datasets.some((d) => d.name === name))
      datasets.push({ name, role: "reference", judged: false, profile: null });
}
if (!values["timed-only"] && inputsFrom !== null)
  log(`reading the input files and references.json of ${inputsFrom} (no export, no count)`);
if (!values["timed-only"] && inputsFrom === null) {
  for (const dataset of selected) await exportOrRecord(dataset);
  // §3 (a): count rank-0 placements on each reference clone; one holding more than ENV-C joins the run
  // as a further reference dataset that must pass (a1) and (a2).
  const counts: {
    dataset: string;
    profile: string | null;
    placedNotes: number;
    from: string;
    failed?: string;
  }[] = selected
    .filter((d) => d.role !== "seed")
    .map((d) => ({
      dataset: d.name,
      profile: d.profile,
      placedNotes: placedCounts[d.name] ?? Number.NaN,
      from: "export",
      ...(exportFailed.has(d.name) ? { failed: exportFailed.get(d.name)! } : {})
    }));
  for (const profile of values["reference-profile"] ?? []) {
    const name = basename(resolve(profile));
    if (counts.some((c) => c.dataset === name)) continue;
    log(`${name}: counting rank-0 placements on the reference clone ${resolve(profile)}`);
    try {
      const placedNotes = await countScratchClone(resolve(profile), repoRoot);
      counts.push({ dataset: name, profile: resolve(profile), placedNotes, from: "count" });
      log(`${name}: ${placedNotes} rank-0 placements`);
    } catch (error) {
      // A failed count is recorded as failed: the verdict reads it as not measured, never as "not added".
      log(`${name}: the count FAILED (not measured): ${message(error)}`);
      counts.push({
        dataset: name,
        profile: resolve(profile),
        placedNotes: Number.NaN,
        from: "count",
        failed: message(error)
      });
    }
  }
  const envCCount = placedCounts["env-c"] ?? null;
  const added =
    envCCount === null
      ? []
      : counts
          .filter((c) => c.from === "count" && c.placedNotes > envCCount)
          .map((c) => c.dataset)
          .sort();
  for (const name of added) {
    const dataset: Dataset = {
      name,
      role: "reference",
      judged: false,
      profile: counts.find((c) => c.dataset === name)!.profile
    };
    log(
      `${name}: holds more placed notes than env-c (${envCCount}); it joins the run as a reference dataset`
    );
    datasets.push(dataset);
    if (!values.only) {
      selected.push(dataset);
      await exportOrRecord(dataset);
    }
  }
  await writeFile(
    join(outDir, "references.json"),
    toJson({
      countedAt: new Date().toISOString(),
      rule: "§3 (a): rank-0 note placements on live topics of the active tree, at the block's start",
      only: values.only ?? null,
      envC: envCCount,
      complete:
        envCCount !== null &&
        counts.every((c) => c.failed === undefined && Number.isFinite(c.placedNotes)),
      counts,
      added
    })
  );
}

// ---- 2. Geometry ----
async function storeLayout(
  name: string,
  layout: AtlasLayout,
  meta: Record<string, unknown>
): Promise<void> {
  await writeFile(join(outDir, name), serializeLayout(layout, meta));
}

async function geometry(dataset: Dataset): Promise<Record<string, unknown>> {
  const path = inputPath(dataset.name);
  const input: InputFile = await readInputFile(path);
  const rows = layoutRows(input);
  const metrics: Record<string, unknown> = {
    dataset: dataset.name,
    role: dataset.role,
    judged: dataset.judged,
    layoutVersion: atlasLayoutConfig.version,
    config: atlasLayoutConfig,
    ...(diagnostic === null ? {} : { diagnostic, inputsFrom }),
    seeds,
    input: {
      file: basename(path),
      treeId: input.header.treeId,
      treeGeneration: input.header.treeGeneration,
      spaceKey: input.header.spaceKey,
      dimensions: input.header.dimensions,
      now: input.header.now,
      nowSource: input.header.nowSource,
      weekStart: input.header.weekStart,
      counts: input.header.counts,
      newThisWeekNotes: input.header.topics.find((t) => t.parentId === null)?.newThisWeek ?? null,
      placedAfterBootstrap: input.header.placedAfterBootstrap.map((g) => ({
        generation: g.generation,
        notes: g.noteIds.length
      })),
      changeSets: input.header.changeSets,
      writeMs: inputWriteMs[dataset.name] ?? null
    }
  };
  log(`${dataset.name}: full layout`);
  const started = performance.now();
  const { layout: full, stats } = fullLayout(rows.topics, rows.notes, rows.source);
  const fullMs = performance.now() - started;
  const sha = layoutSha256(full);
  await storeLayout(`layout-${dataset.name}-full.bin`, full, {
    dataset: dataset.name,
    step: "full"
  });
  const points = mapPoints(full);
  const table = twoDTable(points);
  const fullQuality = quality(full, rows.source, table);
  const relief = reliefField(full, heightVariable(full, rows.source));
  let ceiling: number | null = null;
  if (!values["skip-ceiling"]) {
    log(`${dataset.name}: exact 10-NN in the vector space (reported ceiling)`);
    const vec = await vectorNeighbours(points.ids, rows.source, map3dCriterion.c.neighbours);
    ceiling = ceilingOverlap(table, vec, map3dCriterion.c.neighbours);
  }
  metrics.full = {
    ms: fullMs,
    stats,
    sha256: sha,
    diameter: mapDiameter(full),
    quality: fullQuality,
    relief: {
      fieldCv: relief.fieldCv,
      countDensityCv: relief.countDensityCv,
      bandwidth: relief.bandwidth
    },
    ceiling
  };
  log(`${dataset.name}: (b1) two processes`);
  metrics.b1 = await b1(path, sha);
  log(`${dataset.name}: (b2) three shuffles`);
  metrics.b2 = b2(full, rows.topics, rows.notes, rows.source);
  if (dataset.role !== "golden-small") {
    const a1: unknown[] = [];
    const a2: unknown[] = [];
    const a3: unknown[] = [];
    for (const seed of seeds) {
      // A failure inside one seed is recorded as not measured with its message; the run goes on.
      log(`${dataset.name}: (a1) seed ${seed}`);
      try {
        const one = experimentA1(rows, seed);
        a1.push(one.stats);
        a3.push({ seed, ...compareFull(one.l95, full) });
      } catch (error) {
        log(`${dataset.name}: (a1) seed ${seed} FAILED (not measured): ${message(error)}`);
        a1.push({ seed, error: message(error) });
        a3.push({ seed, error: message(error) });
      }
      log(`${dataset.name}: (a2) seed ${seed}`);
      try {
        const two = experimentA2(rows, seed);
        a2.push({ ...two.stats, quality: dataset.judged ? quality(two.l100, rows.source) : null });
      } catch (error) {
        log(`${dataset.name}: (a2) seed ${seed} FAILED (not measured): ${message(error)}`);
        a2.push({ seed, error: message(error) });
      }
    }
    metrics.a1 = a1;
    metrics.a2 = a2;
    metrics.a3 = a3;
  }
  if (dataset.role === "seed") {
    const held = input.header.placedAfterBootstrap.flatMap((group) => group.noteIds);
    log(`${dataset.name}: the ${held.length} held-back notes as one batch`);
    try {
      metrics.heldBack = held.length > 0 ? heldBackBatch(rows, held) : null;
    } catch (error) {
      log(`${dataset.name}: the held-back batch FAILED (not measured): ${message(error)}`);
      metrics.heldBack = { error: message(error) };
    }
  }
  if (dataset.judged) {
    const a4Seeds: unknown[] = [];
    const b3Results: B3Result[] = [];
    for (const seed of seeds) {
      log(`${dataset.name}: (a4) seed ${seed}`);
      try {
        const batches: unknown[] = [];
        const pooled: LocalStat[] = [];
        const pooledAll: LocalStat[] = [];
        const steps: { name: string; bytes: Buffer }[] = [];
        const trajectory = runTrajectory(
          input.header,
          rows.vectors,
          input.header.dimensions,
          seed,
          (step) => {
            const diameter = mapDiameter(step.before);
            const excluded =
              step.operation?.kind === "area-change" && step.operation.applied
                ? step.report.log.reparented
                : new Set<string>();
            // The judged pool is the record's: each operation's touched topics and each rebalanced topic
            // (with their subtrees); every touched topic's pool is reported beside it.
            const closure = touchedClosure(step.after, step.report.log.touched);
            const localAll = localStats(
              step.before,
              step.after,
              closure,
              step.report.log.reparented
            );
            pooledAll.push(...localAll);
            const operationClosure = touchedClosure(
              step.after,
              new Set([...step.report.log.operationTouched, ...step.report.log.rebalanced])
            );
            const local = localStats(
              step.before,
              step.after,
              operationClosure,
              step.report.log.reparented
            );
            pooled.push(...local);
            const depths = step.report.operationDepths;
            batches.push({
              batch: step.batch,
              events: step.events.length,
              kinds: [...new Set(step.events.map((e) => e.kind))].sort(),
              operation: step.operation,
              operationDepths: depths,
              levelOneJudged: depths.every(
                (d) => d > map3dCriterion.a4.levelOneJudgedMaxOperationDepth
              ),
              notesBefore: step.before.notes.size,
              notesAfter: step.after.notes.size,
              topicsAfter: step.after.topics.size,
              displacement: displacement(
                step.before,
                step.after,
                step.report.log.touched,
                excluded
              ),
              neighbours: neighbourChanges(
                neighbourSets(step.before, diameter),
                neighbourSets(step.after, diameter),
                levelOneIds(step.before)
              ),
              polygonsNested: nestedShare(step.after).share,
              local: summariseLocal(local),
              localAllTouched: summariseLocal(localAll),
              respread: step.report.respread.length,
              rebalancedDiagrams: step.report.rebalancedDiagrams.length,
              created: step.report.log.created.size,
              ms: step.ms
            });
            steps.push({
              name: `layout-${dataset.name}-a4-s${seed}-b${String(step.batch).padStart(2, "0")}.bin`,
              bytes: serializeLayout(step.after, { dataset: dataset.name, seed, batch: step.batch })
            });
            if (seed === seeds[0])
              b3Results.push({
                ...b3(
                  serializeLayout(step.before),
                  step.events,
                  step.source,
                  layoutSha256(step.after)
                ),
                batch: step.batch
              } as B3Result & { batch: number });
          },
          cloneLayout
        );
        for (const stored of steps)
          await writeFile(join(outDir, "layouts", stored.name), stored.bytes);
        await storeLayout(`layout-${dataset.name}-a4-start-s${seed}.bin`, trajectory.start, {
          dataset: dataset.name,
          seed,
          step: "S0"
        });
        await storeLayout(`layout-${dataset.name}-a4-end-s${seed}.bin`, trajectory.end, {
          dataset: dataset.name,
          seed,
          step: "end"
        });
        const end = trajectory.end;
        const source = {
          dim: input.header.dimensions,
          get: (id: string) => trajectory.vectors.get(id)
        };
        const sameNotes = fullLayout(
          [...end.topics.values()].map((t) => ({ id: t.id, parentId: t.parentId, title: t.title })),
          [...end.notes.values()].map((n) => ({ id: n.id, topicId: n.topicId })),
          source
        ).layout;
        const spacingEnd = noteSpacingP5(end);
        const spacingFull = noteSpacingP5(sameNotes);
        const endRelief = reliefField(end, heightVariable(end, source));
        a4Seeds.push({
          seed,
          plan: {
            totalNotes: trajectory.plan.totalNotes,
            startNotes: trajectory.plan.startNotes,
            batches: trajectory.plan.batches.map((b) => ({
              index: b.index,
              sources: b.sources,
              notes: b.noteIds.length
            }))
          },
          operations: trajectory.operations,
          batches,
          localPooled: summariseLocal(pooled),
          localAllTouched: summariseLocal(pooledAll),
          end: {
            notes: end.notes.size,
            topics: end.topics.size,
            quality: quality(end, source),
            areaDrift: areaDrift(end),
            spacingP5Px: spacingEnd,
            spacingFullP5Px: spacingFull,
            spacingRatio: spacingEnd / spacingFull,
            vsFullLayout: compareFull(end, sameNotes),
            cumulativeFromS0: displacement(trajectory.start, end, new Set(end.topics.keys())),
            relief: { fieldCv: endRelief.fieldCv, countDensityCv: endRelief.countDensityCv }
          },
          routeR:
            "not run (first on the cut list); stability under real history is not shown, only under the registered mix"
        });
      } catch (error) {
        log(`${dataset.name}: (a4) seed ${seed} FAILED (not measured): ${message(error)}`);
        a4Seeds.push({ seed, error: message(error) });
      }
    }
    metrics.a4 = { seeds: a4Seeds };
    metrics.b3 = b3Results;
  }
  await writeFile(join(outDir, `metrics-${dataset.name}.json`), toJson(metrics));
  log(`${dataset.name}: metrics written`);
  return metrics;
}

const allMetrics: Record<string, unknown>[] = [];
if (!values["timed-only"]) {
  for (const dataset of selected) {
    if (exportFailed.has(dataset.name)) {
      allMetrics.push({
        dataset: dataset.name,
        role: dataset.role,
        judged: dataset.judged,
        seeds,
        error: exportFailed.get(dataset.name)
      });
      continue;
    }
    try {
      allMetrics.push(await geometry(dataset));
    } catch (error) {
      // A failure inside one dataset is recorded as not measured with its message; the run goes on.
      log(`${dataset.name}: FAILED (not measured): ${message(error)}`);
      const failed = {
        dataset: dataset.name,
        role: dataset.role,
        judged: dataset.judged,
        seeds,
        error: message(error)
      };
      await writeFile(join(outDir, `metrics-${dataset.name}.json`), toJson(failed));
      allMetrics.push(failed);
    }
  }
}

// ---- 3. (d) The timed parts, each under the load rule ----
// Each run writes a fresh cost.json (no part of an earlier run in the folder is kept).
const costPath = join(outDir, "cost.json");
const parts: Record<string, CostSummary> = {};
const envC = datasets.find((d) => d.judged);
const seedSet = datasets.find((d) => d.role === "seed");
const plannedParts: [string, Dataset | undefined, CostPart | null][] = [
  [
    "layout-3k",
    envC,
    envC
      ? {
          part: "layout",
          input: inputPath(envC.name),
          sample: map3dCriterion.d.sample3k,
          repeats: map3dCriterion.d.repeats
        }
      : null
  ],
  [
    "layout-30k",
    seedSet,
    seedSet
      ? { part: "layout", input: inputPath(seedSet.name), repeats: map3dCriterion.d.repeats }
      : null
  ],
  [
    "note-insert-30k",
    seedSet,
    seedSet
      ? {
          part: "note-insert",
          input: inputPath(seedSet.name),
          count: map3dCriterion.d.noteInsertions
        }
      : null
  ],
  [
    "topic-insert-30k",
    seedSet,
    seedSet
      ? {
          part: "topic-insert",
          input: inputPath(seedSet.name),
          count: map3dCriterion.d.topicInsertions
        }
      : null
  ],
  [
    "relief-30k",
    seedSet,
    seedSet
      ? { part: "relief", input: inputPath(seedSet.name), repeats: map3dCriterion.d.repeats }
      : null
  ],
  [
    "reported-events-30k",
    seedSet,
    seedSet
      ? {
          part: "reported-events",
          input: inputPath(seedSet.name),
          count: map3dCriterion.d.reportedEvents
        }
      : null
  ],
  [
    "layout-env-c",
    envC,
    envC ? { part: "layout", input: inputPath(envC.name), repeats: map3dCriterion.d.repeats } : null
  ],
  [
    "note-insert-env-c",
    envC,
    envC
      ? { part: "note-insert", input: inputPath(envC.name), count: map3dCriterion.d.noteInsertions }
      : null
  ],
  [
    "relief-env-c",
    envC,
    envC ? { part: "relief", input: inputPath(envC.name), repeats: map3dCriterion.d.repeats } : null
  ]
];
for (const [name, dataset, task] of plannedParts) {
  if (diagnostic !== null) break;
  if (!task || !dataset) continue;
  if (values.only && dataset.name !== values.only) continue;
  if (!(await exists(task.input))) {
    log(`(d) ${name}: no input file, skipped`);
    continue;
  }
  log(`(d) ${name}`);
  try {
    parts[name] = await measure(name, task, {
      otherAgents,
      ...(waitMinutes === undefined ? {} : { waitMinutes }),
      log
    });
  } catch (error) {
    log(`(d) ${name} FAILED (not measured): ${message(error)}`);
    continue;
  }
  const d = parts[name]!.distribution;
  log(
    `(d) ${name}: median ${d.median.toFixed(1)} ms, p95 ${d.p95.toFixed(1)} ms over ${d.count}${parts[name]!.counted === 1 ? " (second run counts)" : ""}`
  );
}
const cost = {
  recordedAt: new Date().toISOString(),
  otherAgents,
  otherAgentsStated,
  waitMinutes: waitMinutes ?? map3dCriterion.d.loadRule.rerunAfterMinutes,
  parts,
  inputWriteMs
};
if (diagnostic === null) await writeFile(costPath, toJson(cost));

// ---- 4. M1's verdict ----
if (!values.only) {
  const metrics =
    allMetrics.length > 0
      ? allMetrics
      : await Promise.all(
          datasets.map(
            async (d) =>
              JSON.parse(await readFile(join(outDir, `metrics-${d.name}.json`), "utf8")) as Record<
                string,
                unknown
              >
          )
        );
  const references = (await exists(join(outDir, "references.json")))
    ? (JSON.parse(await readFile(join(outDir, "references.json"), "utf8")) as Record<
        string,
        unknown
      >)
    : null;
  const verdict = m1Verdict(
    JSON.parse(toJson(metrics)) as Record<string, unknown>[],
    diagnostic === null ? (JSON.parse(toJson(cost)) as Record<string, unknown>) : null,
    references
  );
  const summary = {
    ...(diagnostic === null ? {} : { diagnostic, inputsFrom }),
    spike: "map3d-f6",
    stage: 1,
    decision: map3dCriterion.decision,
    recordSha256: map3dCriterion.recordSha256,
    seeds,
    completeSeeds: seeds.length === map3dCriterion.seeds.length,
    ...verdict
  };
  const summaryFile = diagnostic === null ? "stage1-m1.json" : "diagnostic-m1.json";
  await writeFile(join(outDir, summaryFile), toJson(summary));
  console.info(
    diagnostic === null
      ? `M1: ${verdict.passed ? "PASSED (the stage continues to M2)" : "MISSED: NO-GO at M1 (T250 NOT RUN)"}; ` +
          `${verdict.missed.length} missed, ${verdict.notMeasured.length} not measured; written to ${join(outDir, summaryFile)}`
      : `${diagnostic}: ${verdict.missed.length} missed, ${verdict.notMeasured.length} not measured; written to ${join(outDir, summaryFile)}`
  );
  if (!summary.completeSeeds)
    console.info("Not every registered seed ran: this run cannot carry a verdict.");
}
