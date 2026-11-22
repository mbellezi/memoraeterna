import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fitIsotonic, frozenRelationCalibrations, renderRelationPairText } from "@app/domain";
import { describe, expect, it } from "vitest";

import {
  planReconcile,
  readCalibration,
  type StoredNote,
  type StoredRelation
} from "../relations/reconcile.ts";
import {
  assembleLabels,
  buildRecalibration,
  edgeRules,
  fitClass,
  parseInputDocument,
  proposeEdge,
  recalExclusionReasons,
  recalReadings,
  RefusedInput,
  reportedNote,
  routing,
  runRecalCli,
  typerPrecision,
  type ClassFit,
  type InputDocument,
  type ScoredRow,
  type TyperRow
} from "./dry-run.ts";
import { parseSeedDocument, type SeedRecord } from "./seed-labels.ts";
import { parseLabels } from "./labels-format.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const key = "k-mlx";
const frozenMlx = frozenRelationCalibrations.find((entry) => entry.identity.runtimeKind === "mlx")!;
const frozenEdge = frozenMlx.kind === "isotonic" ? frozenMlx.suggestFrom : null;

const decision = (score: number, deciderKey = key) => ({
  deciderKey,
  scoreScale: "log_odds" as const,
  scoreLoHi: score,
  scoreHiLo: score,
  loHash: "a".repeat(64),
  hiHash: "b".repeat(64)
});

type RecordInput = Partial<SeedRecord> & { n: number; score?: number | null };

function record(input: RecordInput): SeedRecord {
  const { n, score, ...rest } = input;
  const base: SeedRecord = {
    id: `pair-${n}`,
    class: "panel",
    scope: "note",
    library: "fixture",
    pair: [uuid(2 * n), uuid(2 * n + 1)],
    related: true,
    partition: "tuning",
    expectation: null,
    panel: {
      type: "supports",
      direction: "lo_to_hi",
      split: "fit",
      pool: "A",
      stratum: 1,
      sets: ["pool-A"],
      unanimous: true,
      votes: { yes: 3, no: 0 }
    },
    outcome: "joined_offline",
    reason: "no_relation_row",
    relationId: null,
    hashChecked: true,
    decisions: score === null || score === undefined ? [] : [decision(score)],
    stored: null,
    priorState: null,
    typeMismatch: false,
    directionMismatch: false
  };
  return { ...base, ...rest };
}

const synthetic = (n: number, score: number): SeedRecord =>
  record({
    n,
    score,
    id: `synthetic:forbidden:${uuid(2 * n)}:${uuid(2 * n + 1)}`,
    class: "synthetic",
    related: false,
    expectation: "forbidden",
    panel: null,
    hashChecked: false
  });

const emptySummary = {
  total: 0,
  applied: 0,
  joinedOffline: 0,
  joinedOfflineWithDecisions: 0,
  excluded: 0,
  typeMismatch: 0,
  directionMismatch: 0,
  removedFromApplied: 0,
  removedFromSuggested: 0,
  removedFromWithdrawn: 0
};

function seedDoc(profile: string, labels: SeedRecord[]): InputDocument {
  const value = parseSeedDocument({
    schema: "memora-labels-seed/v1",
    profile,
    generatedAt: "2026-11-21T00:00:00.000Z",
    commit: "abc",
    inputs: { panelLabelSetSha256: null, fixtureSha256: null, library: "fixture" },
    labels,
    summary: {
      panel: emptySummary,
      synthetic: emptySummary,
      promoteJobsWaiting: null,
      excluded: []
    }
  });
  return parseInputDocument(value, sha256(JSON.stringify(value)));
}

function exportDoc(
  profile: string,
  rows: Array<{ n: number; relationId: string | null; verdict: "kept" | "removed"; score: number }>
): InputDocument {
  const value = parseLabels({
    schema: "memora-labels/v1",
    profile,
    exportedAt: "2026-11-21T00:00:00.000Z",
    commit: "abc",
    noteRelations: rows.map((row) => ({
      pair: [uuid(2 * row.n), uuid(2 * row.n + 1)],
      relationId: row.relationId,
      verdict: row.verdict,
      at: "2026-11-21T00:00:00.000Z",
      inboxKind: null,
      before: { band: "suggest", probability: 0.5, type: "supports", deciderKey: key },
      decisions: [decision(row.score)]
    })),
    inbox: {
      review: [],
      quarantined: [],
      contradiction: [],
      suggestion: [],
      withdrawn: [],
      duplicate: [],
      obsidian_conflict: [],
      budget: [],
      backlog: []
    },
    changeSets: [],
    findings: [],
    excluded: [],
    gaps: []
  });
  return parseInputDocument(value, sha256(JSON.stringify(value)));
}

const negativeScore = (i: number) => -8 + i * 0.2;
const positiveScore = (i: number) => 0.5 + i * 0.2;

/**
 * 30 "not related" panel fit labels below 30 related ones: a perfectly separated set. F3's fit cuts
 * it in blocks of 15 (no merge of equal rates): two at 1/17 from -8 and from negativeScore(15), two at
 * 16/17 from 0.5 and from positiveScore(15).
 */
function panelFitSet(offset = 0): SeedRecord[] {
  const rows: SeedRecord[] = [];
  for (let i = 0; i < 30; i++)
    rows.push(record({ n: offset + i, score: negativeScore(i), related: false }));
  for (let i = 0; i < 30; i++) rows.push(record({ n: offset + 30 + i, score: positiveScore(i) }));
  return rows;
}

const now = new Date("2026-11-21T12:00:00.000Z");
const run = (
  documents: InputDocument[],
  extra: Partial<Parameters<typeof buildRecalibration>[0]> = {}
) =>
  buildRecalibration({
    documents,
    commit: "c0ffee",
    now,
    deciderRuntimes: { [key]: "mlx" },
    ...extra
  });

describe("the isotonic fit (F3's fitIsotonic, reused)", () => {
  it("fits a known monotone set to its blocks with the (k+1)/(n+2) smoothing", () => {
    const points = [
      ...Array.from({ length: 15 }, (_, i) => ({ score: i, positive: false })),
      ...Array.from({ length: 15 }, (_, i) => ({ score: 20 + i, positive: i < 5 })),
      ...Array.from({ length: 15 }, (_, i) => ({ score: 40 + i, positive: true }))
    ];
    expect(fitIsotonic(points, { minBlock: 15 })).toEqual([
      { fromScore: 0, probability: 1 / 17 },
      { fromScore: 20, probability: 6 / 17 },
      { fromScore: 40, probability: 16 / 17 }
    ]);
  });

  it("fits the panel class on its fit split only, with out-of-fold quality", () => {
    const rows: ScoredRow[] = panelFitSet().map((item) => ({
      key: item.id,
      profile: "p",
      class: "panel",
      role: "fit",
      related: item.related,
      cell: "A:1",
      score: item.decisions[0]!.scoreLoHi!
    }));
    const result = fitClass(rows, []);
    expect(result.fitted).toBe(true);
    if (!result.fitted) return;
    expect(result.fit.blocks).toEqual([
      { fromScore: -8, probability: 1 / 17 },
      { fromScore: negativeScore(15), probability: 1 / 17 },
      { fromScore: 0.5, probability: 16 / 17 },
      { fromScore: positiveScore(15), probability: 16 / 17 }
    ]);
    expect(result.fit).toMatchObject({ labels: 60, positives: 30, cv: { auc: 1 } });
    expect(result.fit.d18.pSuggest).not.toBeNull();
    expect(fitClass(rows.slice(0, 20), [])).toMatchObject({
      fitted: false,
      reason: "too_few_labels"
    });
    expect(fitClass(rows.slice(0, 30), [])).toMatchObject({
      fitted: false,
      reason: "single_outcome"
    });
  });
});

describe("the band rule", () => {
  const fit = (acceptLevel: number | null): ClassFit => ({
    labels: 40,
    positives: 20,
    blocks: [
      { fromScore: -5, probability: 0.1 },
      { fromScore: 0, probability: 0.4 },
      { fromScore: 2, probability: 0.7 }
    ],
    cv: { ece: 0, brier: 0, auc: 1 },
    d18: {
      pApply: null,
      pSuggest: acceptLevel,
      acceptLevel,
      apply: null,
      suggest: null,
      bestPrecision: null,
      vetoAtAcceptLevel: 0
    }
  });
  const fitRows = [
    { score: 2, related: true },
    { score: 2.7, related: false },
    { score: 3, related: true },
    { score: 4, related: true }
  ].map((row, index) => ({
    ...row,
    key: `r${index}`,
    profile: "p",
    class: "panel" as const,
    role: "fit" as const,
    cell: "A:1"
  }));

  it("takes D18's accept level as the score where its block starts", () => {
    expect(
      proposeEdge({ fit: fit(0.6), fitRows, vetoScores: [], frozenSuggestFrom: 0.125 })
    ).toEqual({
      edge: 2,
      rule: "d18-accept-level"
    });
    // A level the first block meets suggests every fitted score: the lowest one, never -Infinity.
    expect(
      proposeEdge({ fit: fit(0.05), fitRows, vetoScores: [], frozenSuggestFrom: null })
    ).toEqual({
      edge: -5,
      rule: "d18-accept-level"
    });
  });

  it("falls back to the lowest related fit score above every veto, then to the frozen edge", () => {
    expect(
      proposeEdge({ fit: fit(null), fitRows, vetoScores: [1, 2.5], frozenSuggestFrom: 0.125 })
    ).toEqual({
      edge: 3,
      rule: "d29-label-analog"
    });
    expect(
      proposeEdge({ fit: fit(null), fitRows, vetoScores: [], frozenSuggestFrom: 0.125 })
    ).toEqual({
      edge: 0.125,
      rule: "frozen-kept"
    });
    expect(
      proposeEdge({ fit: fit(null), fitRows, vetoScores: [10], frozenSuggestFrom: null })
    ).toBeNull();
  });

  it("lets a synthetic veto in the top block cancel D18's level (as F3's forbidden pairs did)", () => {
    const clean = run([seedDoc("env-f", panelFitSet())]).report.deciders[0]!;
    expect(clean.proposed).toMatchObject({
      edgeRule: "d18-accept-level",
      edge: 0.5,
      applyFrom: null
    });
    // Score 3 sits in the 16/17 block: every level it reaches is vetoed, so the label analog decides.
    const vetoed = run([seedDoc("env-f", [...panelFitSet(), synthetic(500, 3)])]).report
      .deciders[0]!;
    expect(vetoed.proposed).toMatchObject({
      edgeRule: "d29-label-analog",
      edge: positiveScore(13)
    });
    expect(vetoed.veto).toEqual({ labels: 1, maxScore: 3 });
    // The veto is not a label of the panel fit.
    expect(vetoed.fits.panel).toMatchObject({
      fit: { labels: 60, blocks: clean.proposed!.blocks }
    });
  });
});

describe("routing share arithmetic", () => {
  const rows = [
    { score: -1, related: false },
    { score: 0.2, related: false },
    { score: 0.6, related: true },
    { score: 1, related: true },
    { score: 3, related: true }
  ];

  it("counts bands, shares, shown precision, recall and transitions under both bands", () => {
    const result = routing(
      rows,
      { applyFrom: null, suggestFrom: 0.125 },
      { applyFrom: null, suggestFrom: 0.8 }
    );
    expect(result.total).toBe(5);
    expect(result.related).toBe(3);
    expect(result.frozen).toEqual({
      apply: 0,
      suggest: 4,
      none: 1,
      autoShare: 0,
      inboxShare: 0.8,
      hiddenShare: 0.2,
      shownPrecision: 0.75,
      recall: 1
    });
    expect(result.proposed).toEqual({
      apply: 0,
      suggest: 2,
      none: 3,
      autoShare: 0,
      inboxShare: 0.4,
      hiddenShare: 0.6,
      shownPrecision: 1,
      recall: 2 / 3
    });
    expect(result.transitions).toEqual({
      "none->none": 1,
      "suggest->none": 2,
      "suggest->suggest": 2
    });
  });

  it("splits an apply band from the Inbox share and has no frozen side without a frozen entry", () => {
    const result = routing(rows, null, { applyFrom: 2, suggestFrom: 0.8 });
    expect(result.frozen).toBeNull();
    expect(result.transitions).toEqual({});
    expect(result.proposed).toMatchObject({
      apply: 1,
      suggest: 1,
      none: 3,
      autoShare: 0.2,
      inboxShare: 0.2
    });
    expect(routing([], null, { applyFrom: null, suggestFrom: 0 }).proposed).toMatchObject({
      inboxShare: null,
      shownPrecision: null,
      recall: null
    });
  });
});

describe("classes, splits and hold-outs stay apart", () => {
  it("never pools the synthetic class into the panel fit, and evaluates the eval split and R_v9 only", () => {
    const evalItem = record({
      n: 300,
      score: 1,
      panel: { ...record({ n: 0 }).panel!, split: "eval" }
    });
    const rv9 = record({
      n: 301,
      score: 2,
      panel: { ...record({ n: 0 }).panel!, split: null, sets: ["rv9-sample"] }
    });
    const rv9InFit = record({
      n: 302,
      score: 2.2,
      panel: { ...record({ n: 0 }).panel!, sets: ["pool-A", "rv9-sample"] }
    });
    const docs = [
      seedDoc("env-f", [
        ...panelFitSet(),
        synthetic(400, -9),
        synthetic(401, -9.5),
        evalItem,
        rv9,
        rv9InFit
      ])
    ];
    const { report } = run(docs);
    const decider = report.deciders[0]!;
    expect(decider.fits.panel).toMatchObject({ fitted: true, fit: { labels: 60, positives: 30 } });
    expect(decider.fits.synthetic).toMatchObject({
      fitted: false,
      reason: "too_few_labels",
      positives: 0
    });
    expect(report.labels).toEqual([
      { profile: "env-f", class: "panel", role: "evaluation", labels: 3, related: 3 },
      { profile: "env-f", class: "panel", role: "fit", labels: 60, related: 30 },
      { profile: "env-f", class: "synthetic", role: "veto", labels: 2, related: 0 }
    ]);
    expect(
      decider.routing.map((route) => `${route.class}/${route.role}:${route.routing.total}`)
    ).toEqual(["panel/fit:60", "panel/evaluation:3", "synthetic/veto:2"]);
  });

  it("counts an excluded hold-out pair and refuses one the writer did not exclude", () => {
    const heldOut = record({
      n: 600,
      score: 5,
      partition: "holdout",
      outcome: "excluded",
      reason: "holdout_partition"
    });
    const { report } = run([seedDoc("env-f", [...panelFitSet(), heldOut])]);
    expect(report.excluded).toEqual([
      { profile: "env-f", class: "panel", reason: "holdout_partition", count: 1 }
    ]);
    expect(report.deciders[0]!.fits.panel).toMatchObject({ fit: { labels: 60 } });
    const leaked = record({
      n: 601,
      score: 5,
      partition: "holdout",
      outcome: "applied",
      reason: null
    });
    expect(() => run([seedDoc("env-f", [...panelFitSet(), leaked])])).toThrow(RefusedInput);
  });

  it("joins the export by relationId, drops a disagreeing verdict, and reads the rest as the owner class", () => {
    const relation = uuid(9000);
    const keep = record({
      n: 700,
      score: 4,
      outcome: "applied",
      reason: null,
      relationId: relation
    });
    const seed = seedDoc("env-f", [...panelFitSet(), keep]);
    const agreeing = exportDoc("env-f", [
      { n: 700, relationId: relation, verdict: "kept", score: 4 },
      { n: 701, relationId: uuid(9001), verdict: "removed", score: -2 }
    ]);
    const joined = assembleLabels([seed, agreeing]);
    expect(joined.rows.filter((row) => row.class === "owner").map((row) => row.key)).toEqual([
      `env-f:export:${uuid(9001)}`
    ]);
    expect(joined.rows.filter((row) => row.class === "panel")).toHaveLength(61);
    const disagreeing = exportDoc("env-f", [
      { n: 700, relationId: relation, verdict: "removed", score: 4 }
    ]);
    expect(assembleLabels([seed, disagreeing]).excluded).toEqual([
      { profile: "env-f", class: "panel", reason: "verdict_disagrees_with_export", count: 1 }
    ]);
    // An export alone is the owner class, with a warning that panel and synthetic cannot be told apart.
    expect(assembleLabels([agreeing]).warnings).toHaveLength(1);
    expect(() => assembleLabels([seed, seed])).toThrow(RefusedInput);
  });

  it("leaves source and root pairs and pairs without decisions out, by reason", () => {
    const source = record({ n: 800, scope: "source", hashChecked: false });
    const root = record({
      n: 801,
      scope: "root",
      class: "synthetic",
      panel: null,
      related: true,
      expectation: "expected"
    });
    const noScore = record({ n: 802, score: null });
    const { excluded } = assembleLabels([seedDoc("env-g", [source, root, noScore])]);
    expect(excluded.map((row) => `${row.class}:${row.reason}`)).toEqual([
      "panel:no_decision",
      "panel:source_pair",
      "synthetic:root_pair"
    ]);
  });
});

describe("typer precision by tier", () => {
  it("counts agreeing Keeps over judged typed relations, Removes as misses", () => {
    const rows: TyperRow[] = (
      [
        { tier: "suggested", related: true, panelType: "supports", typeMismatch: false },
        { tier: "suggested", related: true, panelType: "supports", typeMismatch: true },
        { tier: "suggested", related: false, panelType: null, typeMismatch: false },
        { tier: "suggested", related: true, panelType: null, typeMismatch: false },
        { tier: "applied", related: true, panelType: "extends", typeMismatch: false }
      ] as const
    ).map((row) => ({ profile: "p", storedType: "supports", directionMismatch: false, ...row }));
    expect(typerPrecision(rows)).toEqual([
      {
        tier: "applied",
        typed: 1,
        typeAgrees: 1,
        panelTypeMissing: 0,
        removed: 0,
        precision: 1,
        directionAgrees: 1
      },
      {
        tier: "suggested",
        typed: 4,
        typeAgrees: 1,
        panelTypeMissing: 1,
        removed: 1,
        precision: 1 / 3,
        directionAgrees: 3
      }
    ]);
  });
});

// --- The proposal file and reconcile ---------------------------------------------------------------

const note = (id: string): StoredNote => ({
  id,
  title: `T ${id}`,
  ideaStatement: `I ${id}`,
  bodyMarkdown: "Body."
});

function storedRelation(
  id: string,
  band: "apply" | "suggest",
  score: number,
  notes: Map<string, StoredNote>
): StoredRelation {
  const lo = `${id}-lo`,
    hi = `${id}-hi`;
  notes.set(lo, note(lo));
  notes.set(hi, note(hi));
  const hash = (value: StoredNote) => sha256(renderRelationPairText(value, 600));
  return {
    id,
    lo,
    hi,
    band,
    probability: null,
    deciderKey: key,
    direction: "lo_to_hi",
    directionSource: "typer",
    relationType: "supports",
    typerKey: null,
    vectorScore: null,
    graphScore: null,
    rerankScore: null,
    finalScore: 0.5,
    explanation: "x",
    matchingProfileId: null,
    matchingModel: null,
    metadata: {},
    decision: {
      scoreScale: "log_odds",
      loToHi: score,
      hiToLo: score,
      loHash: hash(notes.get(lo)!),
      hiHash: hash(notes.get(hi)!)
    }
  };
}

describe("the proposal file", () => {
  it("is accepted by reconcile.ts's own parser and planner, one per clone", async () => {
    const { proposals, report } = run([
      seedDoc("env-f", panelFitSet()),
      seedDoc(
        "env-g",
        panelFitSet(1000).map((item) => ({ ...item, library: "golden", partition: null }))
      )
    ]);
    expect(proposals.map((entry) => entry.fileName)).toEqual([
      "proposal-env-f.json",
      "proposal-env-g.json"
    ]);
    expect(report.proposals.map((row) => row.file)).toEqual([
      "proposal-env-f.json",
      "proposal-env-g.json"
    ]);
    const dir = await mkdtemp(join(tmpdir(), "recal-"));
    const path = join(dir, proposals[0]!.fileName);
    await writeFile(path, JSON.stringify(proposals[0]!.proposal));
    const calibration = await readCalibration({ proposal: path, runtime: "mlx" });
    const proposed = report.deciders[0]!.proposed!;
    // The fit pools both clones (one decider key); each clone gets its own file.
    expect(report.deciders[0]!.fits.panel).toMatchObject({ fit: { labels: 120 } });
    expect(calibration.frozen).toBe(false);
    expect(calibration.entry).toMatchObject({
      kind: "isotonic",
      applyFrom: null,
      suggestFrom: proposed.edge,
      blocks: proposed.blocks,
      identity: frozenMlx.identity
    });
    await expect(readCalibration({ proposal: path, runtime: "gguf" })).rejects.toThrow(
      /no gguf decider/u
    );
    const notes = new Map<string, StoredNote>();
    const plan = planReconcile({
      relations: [
        storedRelation("a", "suggest", proposed.edge - 1, notes),
        storedRelation("b", "suggest", proposed.edge + 1, notes)
      ],
      notes,
      entry: calibration.entry,
      source: calibration.source
    });
    expect(plan.calibration.suggestFrom).toBe(proposed.edge);
    expect(plan.byKind["suggest->none"]).toBe(1); // below the proposal's edge: leaves the accept band
    expect(plan.kept).toBe(1);
  });

  it("is not written for a decider with no runtime, and folds a matching reconcile output in", () => {
    const docs = [seedDoc("env-f", panelFitSet())];
    const unmapped = run(docs, { deciderRuntimes: { other: "gguf" } });
    expect(unmapped.proposals).toEqual([]);
    expect(unmapped.report.deciders[0]!.noProposal).toMatch(/no runtime/u);
    // With no mapping at all, the only log-odds decider is taken as MLX and says so.
    const assumed = run(docs, { deciderRuntimes: {} });
    expect(assumed.report.deciders[0]).toMatchObject({ runtime: "mlx", runtimeAssumed: true });
    const plan = (suggestFrom: number) => ({
      plan: {
        calibration: { applyFrom: null, suggestFrom },
        considered: 10,
        legacy: 1,
        noScore: 2,
        inputChanged: 1,
        kept: 4,
        heldByHysteresis: 0,
        byKind: { "suggest->none": 2, "apply->suggest": 0, "apply->none": 0, "suggest->apply": 0 },
        entering: { apply: 0, suggest: 3, inputChanged: 0 },
        transitions: [{ id: uuid(1), lo: uuid(2), hi: uuid(3) }]
      },
      applied: null
    });
    const folded = run(docs, { reconcile: { "env-f": plan(0.5) } }).report.reconcile;
    expect(folded).toEqual([
      {
        profile: "env-f",
        pending: false,
        suggestFrom: 0.5,
        considered: 10,
        legacy: 1,
        noScore: 2,
        inputChanged: 1,
        kept: 4,
        heldByHysteresis: 0,
        byKind: { "apply->none": 0, "apply->suggest": 0, "suggest->apply": 0, "suggest->none": 2 },
        entering: { apply: 0, suggest: 3, inputChanged: 0 }
      }
    ]);
    expect(JSON.stringify(folded)).not.toContain(uuid(2)); // counts only, never the relation ids
    expect(() => run(docs, { reconcile: { "env-f": plan(9) } })).toThrow(RefusedInput);
  });
});

describe("determinism and content", () => {
  const docs = () => [
    seedDoc("env-f", [...panelFitSet(), synthetic(400, -9), synthetic(401, -9.5)]),
    exportDoc("env-f", [{ n: 701, relationId: uuid(9001), verdict: "removed", score: -2 }])
  ];

  it("gives the same bytes for the same inputs apart from the timestamp", () => {
    const first = run(docs());
    const second = buildRecalibration({
      documents: [...docs()].reverse(),
      commit: "c0ffee",
      now: new Date("2027-01-01T00:00:00.000Z"),
      deciderRuntimes: { [key]: "mlx" }
    });
    const strip = (text: string) =>
      text.replaceAll(now.toISOString(), "T").replaceAll("2027-01-01T00:00:00.000Z", "T");
    expect(strip(JSON.stringify(second.report))).toBe(strip(JSON.stringify(first.report)));
    expect(strip(JSON.stringify(second.proposals))).toBe(strip(JSON.stringify(first.proposals)));
  });

  it("holds no user text: every string is an id, hash, enum, number word or one of the module's own phrases", () => {
    const { report, proposals } = run(docs());
    const known = new Set<string>([
      ...recalReadings,
      ...Object.keys(recalExclusionReasons),
      ...Object.keys(edgeRules),
      reportedNote,
      ...proposals.flatMap((entry) =>
        entry.proposal.deciders.map((decider) => decider.threshold.basis)
      )
    ]);
    const token = /^[A-Za-z0-9_:./>-]+$/u;
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === "string") strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object")
        for (const [field, inner] of Object.entries(value)) {
          strings.push(field);
          walk(inner);
        }
    };
    walk(report);
    walk(proposals);
    const prose = strings.filter((text) => !token.test(text) && !known.has(text));
    // The only free text left is a warning or a no-proposal reason the module itself writes.
    expect(prose.filter((text) => !/^(the |no |a probability|Profile ")/u.test(text))).toEqual([]);
  });

  it("writes report.json and the proposals from the command line, reading files only", async () => {
    const dir = await mkdtemp(join(tmpdir(), "recal-cli-"));
    const seed = docs()[0]!;
    const seedPath = join(dir, "seed.json");
    await writeFile(seedPath, JSON.stringify(seed.document));
    const out = join(dir, "out");
    const code = await runRecalCli(
      ["--seed", seedPath, "--decider", `${key}=mlx`, "--out-dir", out, "--commit", "c0ffee"],
      () => now
    );
    expect(code).toBe(0);
    expect((await readdir(out)).sort()).toEqual(["proposal-env-f.json", "report.json"]);
    const report = JSON.parse(await readFile(join(out, "report.json"), "utf8"));
    expect(report).toMatchObject({ schema: "memora-recal/v1", task: "T227", commit: "c0ffee" });
    expect(report.deciders[0].frozen.suggestFrom).toBe(frozenEdge);
    await expect(runRecalCli(["--decider", "x=mlx"])).rejects.toThrow(/--seed or --labels/u);
    await expect(runRecalCli(["--seed", seedPath, "--decider", "x=cuda"])).rejects.toThrow(
      /mlx\|gguf/u
    );
  });
});
