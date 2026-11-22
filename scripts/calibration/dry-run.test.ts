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
  ownerSampleCell,
  attributeVerdict,
  buildRecalibration,
  edgeRules,
  fitClass,
  frozenRuleNote,
  noteComponents,
  pairScore,
  parseInputDocument,
  probabilityScaleNote,
  proposalBlockers,
  proposeEdge,
  recalExclusionReasons,
  recalReadings,
  recalSettings,
  RefusedInput,
  reportedNote,
  routing,
  runRecalCli,
  typerPrecision,
  uncalibratedPassNote,
  type ClassFit,
  type InputDocument,
  type ScoredRow,
  type TyperRow
} from "./dry-run.ts";
import { parseLabels, type LabelDecision } from "./labels-format.ts";
import { parseSeedDocument, type SeedRecord } from "./seed-labels.ts";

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

const panelAnswer = (patch: Partial<NonNullable<SeedRecord["panel"]>> = {}) => ({
  type: "supports",
  direction: "lo_to_hi" as const,
  split: "fit",
  pool: "A",
  stratum: 1,
  sets: ["pool-A"],
  unanimous: true,
  votes: { yes: 3, no: 0 },
  ...patch
});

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
    panel: panelAnswer(),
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

/** `count` synthetic vetoes far below every panel score: they veto nothing D18 would pick. */
const lowVetoes = (offset: number, count = 5) =>
  Array.from({ length: count }, (_, i) => synthetic(offset + i, -9 - i * 0.1));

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
  rows: Array<{
    n: number;
    relationId: string | null;
    verdict: "kept" | "removed";
    score: number;
    /** The relation's decider key in the verdict's before-image (default: the log-odds key). */
    deciderKey?: string | null;
    /** The pair's decisions (default: one log-odds decision of `score`). */
    decisions?: LabelDecision[];
    /** A calibration sample's stored facts (CALSAMP). */
    sample?: Record<string, string | number | boolean | null>;
  }>,
  extra: {
    gaps?: string[];
    excluded?: Array<{ source: string; reason: string; count: number }>;
  } = {}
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
      before: {
        band: "suggest",
        probability: 0.5,
        type: "supports",
        deciderKey: row.deciderKey === undefined ? key : row.deciderKey
      },
      decisions: row.decisions ?? [decision(row.score)],
      ...(row.sample ? { sample: row.sample } : {})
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
    excluded: extra.excluded ?? [],
    gaps: extra.gaps ?? []
  });
  return parseInputDocument(value, sha256(JSON.stringify(value)));
}

const negativeScore = (i: number) => -8 + i * 0.2;
const positiveScore = (i: number) => 0.5 + i * 0.2;

/**
 * 30 "not related" panel fit labels below 30 related ones, every pair on its own notes. F3's fit
 * cuts it in blocks of 15 (no merge of equal rates): two at 1/17, two at 16/17.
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

const scoredRows = (records: SeedRecord[]): ScoredRow[] =>
  records.map((item) => ({
    key: item.id,
    profile: "p",
    class: "panel",
    role: "fit",
    related: item.related,
    cell: "A:1",
    pair: item.pair,
    score: item.decisions[0]!.scoreLoHi!
  }));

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

  it("fits a class with out-of-fold quality apart from the raw-score AUC", () => {
    const result = fitClass(scoredRows(panelFitSet()), []);
    expect(result.fitted).toBe(true);
    if (!result.fitted) return;
    expect(result.fit.blocks).toEqual([
      { fromScore: -8, probability: 1 / 17 },
      { fromScore: negativeScore(15), probability: 1 / 17 },
      { fromScore: 0.5, probability: 16 / 17 },
      { fromScore: positiveScore(15), probability: 16 / 17 }
    ]);
    expect(result.fit).toMatchObject({
      labels: 60,
      positives: 30,
      negatives: 30,
      rawScoreAuc: 1,
      grouping: { groups: 60, largestGroup: 1 },
      cvUnavailable: null
    });
    expect(result.fit.cv!.oofAuc).toBeGreaterThan(0.5);
    expect(result.fit.d18!.pSuggest).not.toBeNull();
    const rows = scoredRows(panelFitSet());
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

describe("folds grouped by shared notes", () => {
  it("joins pairs that share a note id into one group", () => {
    const rows = [
      { key: "a", pair: ["n1", "n2"] as [string, string] },
      { key: "b", pair: ["n2", "n3"] as [string, string] },
      { key: "c", pair: ["n4", "n5"] as [string, string] },
      { key: "d", pair: ["n3", "n6"] as [string, string] }
    ];
    expect(Object.fromEntries(noteComponents(rows))).toEqual({ a: "a", b: "a", c: "c", d: "a" });
  });

  it("gives no out-of-fold estimate (and no D18 level) when the groups cannot fill the folds", () => {
    // Every pair shares one hub note: one group.
    const rows = scoredRows(panelFitSet()).map((row, index) => ({
      ...row,
      pair: ["hub", `n${index}`] as [string, string]
    }));
    const result = fitClass(rows, []);
    expect(result).toMatchObject({
      fitted: true,
      fit: { grouping: { groups: 1, largestGroup: 60 }, cv: null, d18: null }
    });
    expect(result.fitted && result.fit.cvUnavailable).toMatch(/1 note groups cannot fill 5 folds/u);
  });
});

describe("the band rule", () => {
  const fit = (acceptLevel: number | null): ClassFit => ({
    labels: 40,
    positives: 20,
    negatives: 20,
    blocks: [
      { fromScore: -5, probability: 0.1 },
      { fromScore: 0, probability: 0.4 },
      { fromScore: 2, probability: 0.7 }
    ],
    rawScoreAuc: 1,
    grouping: { groups: 40, largestGroup: 1 },
    cv: { ece: 0, brier: 0, oofAuc: 1 },
    cvUnavailable: null,
    d18: {
      pApply: null,
      pSuggest: acceptLevel,
      acceptLevel,
      apply: null,
      suggest: null,
      bestPrecision: null,
      vetoes: 0
    }
  });
  const fitRows = [
    { score: 2, related: true },
    { score: 2.7, related: false },
    { score: 3, related: true },
    { score: 4, related: true }
  ];

  it("takes D18's accept level as the score where its block starts, with its evidence", () => {
    expect(proposeEdge({ fit: fit(0.6), fitRows, vetoScores: [-1] })).toEqual({
      edge: 2,
      rule: "d18-accept-level",
      evidence: {
        vetoes: 1,
        vetoCeiling: -1,
        vetoesAtOrAboveEdge: 0,
        positivesAtOrAboveEdge: 3,
        positivesAboveCeiling: 3,
        fitPositives: 3,
        fitNegatives: 1
      }
    });
    // A level the first block meets suggests every fitted score: the lowest one, never -Infinity.
    expect(proposeEdge({ fit: fit(0.05), fitRows, vetoScores: [] })).toMatchObject({
      edge: -5,
      rule: "d18-accept-level"
    });
  });

  it("falls back to lowest-positive-above-veto (a diagnostic), else no edge at all", () => {
    expect(proposeEdge({ fit: fit(null), fitRows, vetoScores: [1, 2.5] })).toMatchObject({
      edge: 3,
      rule: "lowest-positive-above-veto",
      evidence: { vetoes: 2, vetoCeiling: 2.5, positivesAboveCeiling: 2 }
    });
    expect(proposeEdge({ fit: fit(null), fitRows, vetoScores: [] })).toBeNull();
    expect(proposeEdge({ fit: fit(null), fitRows, vetoScores: [10] })).toBeNull();
    expect(edgeRules["lowest-positive-above-veto"]).toMatch(/not decision 29/u);
  });

  it("writes a file only for D18's level with the minimum vetoes, outcomes and a runtime", () => {
    const evidence = {
      vetoes: 5,
      vetoCeiling: -9,
      vetoesAtOrAboveEdge: 0,
      positivesAtOrAboveEdge: 20,
      positivesAboveCeiling: 30,
      fitPositives: 10,
      fitNegatives: 10
    };
    const base = {
      rule: "d18-accept-level" as const,
      evidence,
      runtime: "mlx" as const,
      scoreScale: "log_odds" as const
    };
    expect(recalSettings.proposalMinimums).toEqual({ vetoes: 5, positives: 10, negatives: 10 });
    expect(proposalBlockers(base)).toEqual([]);
    expect(proposalBlockers({ ...base, rule: "lowest-positive-above-veto" })).toHaveLength(1);
    expect(proposalBlockers({ ...base, evidence: { ...evidence, vetoes: 4 } })).toEqual([
      "4 synthetic vetoes (at least 5)"
    ]);
    expect(
      proposalBlockers({ ...base, evidence: { ...evidence, fitPositives: 9, fitNegatives: 1 } })
    ).toHaveLength(2);
    expect(proposalBlockers({ ...base, runtime: null })[0]).toMatch(/no runtime/u);
  });
});

describe("the reviewer's cases: an edge without evidence is a diagnostic, never a file", () => {
  it("writes a proposal for D18's level with five vetoes and enough of both outcomes", () => {
    const { report, proposals } = run([seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500)])]);
    const decider = report.deciders[0]!;
    expect(decider.candidate).toMatchObject({
      status: "proposal",
      edgeRule: "d18-accept-level",
      edge: 0.5,
      evidence: { vetoes: 5, fitPositives: 30, fitNegatives: 30, positivesAtOrAboveEdge: 30 }
    });
    expect(decider.proposed).toMatchObject({ edge: 0.5, applyFrom: null });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.proposal.deciders[0]!.threshold.evidence.vetoes).toBe(5);
  });

  it("keeps a two-veto edge a diagnostic: no file, no proposed routing", () => {
    const { report, proposals } = run([seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500, 2)])]);
    const decider = report.deciders[0]!;
    expect(proposals).toEqual([]);
    expect(decider.candidate).toMatchObject({ status: "diagnostic", evidence: { vetoes: 2 } });
    expect(decider.proposed).toBeNull();
    expect(decider.noProposal).toMatch(/2 synthetic vetoes \(at least 5\)/u);
    expect(decider.routing.every((route) => route.routing.candidate === null)).toBe(true);
    expect(report.proposals[0]).toMatchObject({ file: null });
  });

  it("writes nothing for 29 unrelated labels, one related and one veto", () => {
    const records = [
      ...Array.from({ length: 29 }, (_, i) =>
        record({ n: i, score: negativeScore(i), related: false })
      ),
      record({ n: 40, score: 3 }),
      synthetic(500, -9)
    ];
    const { report, proposals } = run([seedDoc("env-f", records)]);
    expect(proposals).toEqual([]);
    expect(report.deciders[0]!.noProposal).toMatch(/1 related fit labels \(at least 10\)/u);
  });

  it("writes nothing on a clone with no synthetic labels (an empty veto set)", () => {
    const { report, proposals } = run([seedDoc("env-g", panelFitSet())]);
    expect(proposals).toEqual([]);
    expect(report.deciders[0]!.candidate).toMatchObject({
      edgeRule: "d18-accept-level",
      status: "diagnostic",
      evidence: { vetoes: 0, vetoCeiling: null }
    });
  });

  it("labels the veto fallback lowest-positive-above-veto and never writes it", () => {
    // Score 3 sits in the 16/17 block: every D18 level it reaches is vetoed.
    const vetoes = [synthetic(500, 3), ...lowVetoes(510, 4)];
    const { report, proposals } = run([seedDoc("env-f", [...panelFitSet(), ...vetoes])]);
    expect(report.deciders[0]!.candidate).toMatchObject({
      edgeRule: "lowest-positive-above-veto",
      edge: positiveScore(13),
      status: "diagnostic",
      evidence: { vetoes: 5, vetoCeiling: 3, positivesAboveCeiling: 17 }
    });
    expect(proposals).toEqual([]);
    expect(report.readings.join(" ")).toMatch(/cannot be reproduced from label files/u);
    expect(report.deciders[0]!.current!.rule).toBe(frozenRuleNote);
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
    expect(result.current).toEqual({
      apply: 0,
      suggest: 4,
      none: 1,
      autoShare: 0,
      inboxShare: 0.8,
      hiddenShare: 0.2,
      shownPrecision: 0.75,
      recall: 1
    });
    expect(result.candidate).toEqual({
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

  it("splits an apply band from the Inbox share, and leaves out a missing side", () => {
    const result = routing(rows, null, { applyFrom: 2, suggestFrom: 0.8 });
    expect(result.current).toBeNull();
    expect(result.transitions).toEqual({});
    expect(result.candidate).toMatchObject({
      apply: 1,
      suggest: 1,
      none: 3,
      autoShare: 0.2,
      inboxShare: 0.2
    });
    expect(routing(rows, { applyFrom: null, suggestFrom: 0 }, null).candidate).toBeNull();
    expect(routing([], null, { applyFrom: null, suggestFrom: 0 }).candidate).toMatchObject({
      inboxShare: null,
      shownPrecision: null,
      recall: null
    });
  });

  it("leads with the evaluation role and marks the fit role's proposed side in sample", () => {
    const evalItem = record({ n: 300, score: 1, panel: panelAnswer({ split: "eval" }) });
    const { report } = run([seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500), evalItem])]);
    expect(
      report.deciders[0]!.routing.map((route) => `${route.class}/${route.role}:${route.inSample}`)
    ).toEqual(["panel/evaluation:false", "panel/fit:true", "synthetic/veto:false"]);
  });
});

describe("classes, splits and hold-outs stay apart", () => {
  it("never pools the synthetic class into the panel fit, and evaluates the eval split and R_v9 only", () => {
    const evalItem = record({ n: 300, score: 1, panel: panelAnswer({ split: "eval" }) });
    const rv9 = record({
      n: 301,
      score: 2,
      panel: panelAnswer({ split: null, sets: ["rv9-sample"] })
    });
    const rv9InFit = record({
      n: 302,
      score: 2.2,
      panel: panelAnswer({ sets: ["pool-A", "rv9-sample"] })
    });
    const { report } = run([
      seedDoc("env-f", [...panelFitSet(), ...lowVetoes(400), evalItem, rv9, rv9InFit])
    ]);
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
      { profile: "env-f", class: "synthetic", role: "veto", labels: 5, related: 0 }
    ]);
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
    const leaked = record({
      n: 601,
      score: 5,
      partition: "holdout",
      outcome: "applied",
      reason: null
    });
    expect(() => run([seedDoc("env-f", [...panelFitSet(), leaked])])).toThrow(RefusedInput);
  });

  it("M2(i): keeps a held-out pair out of the owner fit when an export brings it back", () => {
    const heldOut = record({
      n: 600,
      partition: "holdout",
      outcome: "excluded",
      reason: "holdout_partition"
    });
    const exported = exportDoc("env-f", [
      { n: 600, relationId: uuid(9600), verdict: "kept", score: 5 }
    ]);
    const { rows, excluded } = assembleLabels([seedDoc("env-f", [heldOut]), exported]);
    expect(rows).toEqual([]);
    expect(excluded).toEqual([
      { profile: "env-f", class: "owner", reason: "holdout_partition", count: 1 },
      { profile: "env-f", class: "panel", reason: "holdout_partition", count: 1 }
    ]);
  });

  it("M2(ii): refuses the same pair of one class in two profiles", () => {
    expect(() =>
      assembleLabels([seedDoc("env-f", panelFitSet()), seedDoc("env-f-sibling", panelFitSet())])
    ).toThrow(/labelled in the profiles "env-f" and "env-f-sibling"/u);
  });

  it("M2(iii): a seed record standing on a verdict claims its pair even without the export's relationId", () => {
    const keep = record({
      n: 700,
      score: 4,
      outcome: "applied",
      reason: null,
      relationId: uuid(9000)
    });
    for (const relationId of [null, uuid(9999)]) {
      const exported = exportDoc("env-f", [{ n: 700, relationId, verdict: "kept", score: 4 }]);
      const { rows } = assembleLabels([seedDoc("env-f", [keep]), exported]);
      expect(rows.map((row) => `${row.class}:${row.key}`)).toEqual(["panel:env-f:pair-700"]);
    }
  });

  it("joins the export, drops a disagreeing verdict, and reads unclaimed rows as the owner's", () => {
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
    expect(() => assembleLabels([seed, seed])).toThrow(RefusedInput);
  });

  it("reports the owner's calibration-sample verdicts apart, by slice cell, and never fits them (CALSAMP)", () => {
    const exported = exportDoc("env-j5", [
      { n: 900, relationId: uuid(20_000), verdict: "kept", score: 2 },
      {
        n: 901,
        relationId: uuid(20_001),
        verdict: "kept",
        score: 0.1,
        sample: { design: "calsamp-v2", slice: 3, listedSlice: 2, ord: 1, eligible: 9 }
      },
      {
        n: 902,
        relationId: uuid(20_002),
        verdict: "removed",
        score: 0.1,
        sample: { design: "calsamp-v2", slice: 2 }
      },
      { n: 903, relationId: uuid(20_003), verdict: "removed", score: 0.1, sample: { design: "x" } }
    ]);
    const assembled = assembleLabels([exported], { assumeOwner: ["env-j5"] });
    expect(assembled.rows.map((row) => row.key)).toEqual([`env-j5:export:${uuid(20_000)}`]);
    expect(assembled.ownerSamples).toEqual([
      { profile: "env-j5", cell: "owner-sample:2", kept: 1, removed: 1 },
      { profile: "env-j5", cell: "owner-sample:unknown", kept: 0, removed: 1 }
    ]);
    expect(ownerSampleCell({ slice: 4 })).toBe("owner-sample:4");
  });

  it("M3: an export with no seed is unattributed; --fit-class owner refuses it unless assumed", () => {
    const exportRows = Array.from({ length: 40 }, (_, i) => ({
      n: 800 + i,
      relationId: uuid(10_000 + i),
      verdict: (i % 2 ? "kept" : "removed") as "kept" | "removed",
      score: i % 2 ? 2 + i * 0.01 : -2 - i * 0.01
    }));
    const exported = exportDoc("env-j5", exportRows);
    const alone = assembleLabels([exported]);
    expect(alone.rows).toEqual([]);
    expect(alone.excluded).toEqual([
      { profile: "env-j5", class: "unattributed", reason: "unattributed_export", count: 40 }
    ]);
    expect(alone.unattributedProfiles).toEqual(["env-j5"]);
    expect(alone.warnings[0]).toMatch(/unattributed/u);
    expect(run([exported]).report.deciders).toEqual([]); // never fitted or routed
    expect(() => run([exported], { fitClass: "owner" })).toThrow(/--assume-owner/u);
    const assumed = run([exported], { fitClass: "owner", assumeOwner: ["env-j5"] });
    expect(assumed.report.fitClassAttested).toEqual({
      fitClass: "owner",
      assumedOwnerProfiles: ["env-j5"]
    });
    expect(assumed.report.deciders[0]!.fits.owner).toMatchObject({
      fitted: true,
      fit: { labels: 40 }
    });
    expect(() =>
      run([seedDoc("env-f", panelFitSet()), exported], { assumeOwner: ["env-f"] })
    ).toThrow(/has a seed document/u);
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

describe("M4: pooling and runtime are explicit", () => {
  const twoClones = () => [
    seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500)]),
    seedDoc(
      "env-g",
      [...panelFitSet(1000), ...lowVetoes(1500)].map((item) => ({ ...item, partition: null }))
    )
  ];

  it("fits each profile alone by default", () => {
    const { report, proposals } = run(twoClones());
    expect(
      report.deciders.map((decider) => `${decider.profiles.join("+")}:${decider.pooled}`)
    ).toEqual(["env-f:false", "env-g:false"]);
    expect(
      report.deciders.map((decider) => decider.fits.panel.fitted && decider.fits.panel.fit.labels)
    ).toEqual([60, 60]);
    expect(proposals.map((entry) => entry.proposal.deciders[0]!.pooledProfiles)).toEqual([[], []]);
  });

  it("pools with --pool, and each proposal lists the pooled profiles and their labels", () => {
    const { report, proposals } = run(twoClones(), { pool: true });
    expect(report.deciders).toHaveLength(1);
    expect(report.deciders[0]).toMatchObject({ pooled: true, profiles: ["env-f", "env-g"] });
    const entry = proposals[0]!.proposal.deciders[0]!;
    expect(entry).toMatchObject({
      pooled: true,
      pooledProfiles: ["env-f", "env-g"],
      labelsByProfile: [
        { profile: "env-f", fit: 60 },
        { profile: "env-g", fit: 60 }
      ]
    });
    expect(entry.threshold.basis).toMatch(/pooled/u);
  });

  it("assumes no runtime, and warns about a --decider key with no data", () => {
    const docs = [seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500)])];
    const none = run(docs, { deciderRuntimes: {} });
    expect(none.proposals).toEqual([]);
    expect(none.report.deciders[0]).toMatchObject({ runtime: null, current: null });
    expect(none.report.deciders[0]!.noProposal).toMatch(/no runtime for this decider key/u);
    const stray = run(docs, { deciderRuntimes: { [key]: "mlx", other: "gguf" } });
    expect(stray.report.warnings).toEqual([
      "--decider other=gguf matches no decision in the label documents."
    ]);
  });
});

describe("typer precision by tier (S1)", () => {
  it("is measured on Keeps only; Removes are their own count; direction only where the panel gave one", () => {
    const rows: TyperRow[] = (
      [
        {
          tier: "suggested",
          related: true,
          panelType: "supports",
          panelDirection: "lo_to_hi",
          typeMismatch: false,
          directionMismatch: false
        },
        {
          tier: "suggested",
          related: true,
          panelType: "supports",
          panelDirection: "lo_to_hi",
          typeMismatch: true,
          directionMismatch: true
        },
        {
          tier: "suggested",
          related: false,
          panelType: null,
          panelDirection: null,
          typeMismatch: false,
          directionMismatch: false
        },
        {
          tier: "suggested",
          related: true,
          panelType: null,
          panelDirection: null,
          typeMismatch: false,
          directionMismatch: false
        },
        {
          tier: "applied",
          related: true,
          panelType: "extends",
          panelDirection: null,
          typeMismatch: false,
          directionMismatch: false
        }
      ] as const
    ).map((row) => ({ profile: "p", storedType: "supports", ...row }));
    expect(typerPrecision(rows)).toEqual([
      {
        tier: "applied",
        keeps: 1,
        typeAgrees: 1,
        panelTypeMissing: 0,
        precision: 1,
        keepsWithPanelDirection: 0,
        directionAgrees: 0,
        removed: 0
      },
      {
        tier: "suggested",
        keeps: 3,
        typeAgrees: 1,
        panelTypeMissing: 1,
        precision: 0.5,
        keepsWithPanelDirection: 2,
        directionAgrees: 1,
        removed: 1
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

const proposalDocs = () => [seedDoc("env-f", [...panelFitSet(), ...lowVetoes(500)])];

describe("the proposal file", () => {
  it("is accepted by reconcile.ts's own parser and planner", async () => {
    const { proposals, report } = run(proposalDocs());
    expect(proposals.map((entry) => entry.fileName)).toEqual(["proposal-env-f.json"]);
    const dir = await mkdtemp(join(tmpdir(), "recal-"));
    const path = join(dir, proposals[0]!.fileName);
    await writeFile(path, JSON.stringify(proposals[0]!.proposal));
    const calibration = await readCalibration({ proposal: path, runtime: "mlx" });
    const proposed = report.deciders[0]!.proposed!;
    expect(calibration.frozen).toBe(false);
    expect(calibration.entry).toMatchObject({
      kind: "isotonic",
      applyFrom: null,
      suggestFrom: proposed.edge,
      blocks: proposed.blocks,
      identity: frozenMlx.identity
    });
    expect(proposals[0]!.proposal.fitClassAttested).toEqual({
      fitClass: "panel",
      assumedOwnerProfiles: []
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

  it("folds a matching reconcile output in, counts only, and refuses another proposal's", () => {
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
    expect(run(proposalDocs()).report.reconcile).toEqual([
      { profile: "env-f", runtime: "mlx", pending: true }
    ]);
    const folded = run(proposalDocs(), { reconcile: { "env-f": [plan(0.5)] } }).report.reconcile;
    expect(folded).toEqual([
      {
        profile: "env-f",
        runtime: "mlx",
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
    expect(JSON.stringify(folded)).not.toContain(uuid(2));
    expect(() => run(proposalDocs(), { reconcile: { "env-f": [plan(9)] } })).toThrow(RefusedInput);
    expect(() => run(proposalDocs(), { reconcile: { "env-x": [plan(0.5)] } })).toThrow(
      RefusedInput
    );
  });

  it("S3: copies the export's gaps and excluded into the report", () => {
    const exported = exportDoc("env-f", [], {
      gaps: ["findings"],
      excluded: [{ source: "change_sets", reason: "engine-rejected rebuild", count: 2 }]
    });
    expect(run([...proposalDocs(), exported]).report.exportNotes).toEqual([
      {
        profile: "env-f",
        gaps: ["findings"],
        excluded: [{ source: "change_sets", reason: "engine-rejected rebuild", count: 2 }]
      }
    ]);
  });

  it("S4: refuses two profiles that map to one file name", () => {
    expect(() =>
      run([seedDoc("env f", panelFitSet()), seedDoc("env-f", panelFitSet(1000))])
    ).toThrow(/map to one proposal file/u);
  });
});

describe("determinism and content", () => {
  const docs = () => [
    seedDoc("env-f", [...panelFitSet(), ...lowVetoes(400)]),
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
    expect(first.proposals).toHaveLength(1);
    expect(strip(JSON.stringify(second.report))).toBe(strip(JSON.stringify(first.report)));
    expect(strip(JSON.stringify(second.proposals))).toBe(strip(JSON.stringify(first.proposals)));
  });

  it("holds no user text: every string is an id, hash, enum, number word or the module's own phrase", () => {
    const { report, proposals } = run(docs());
    const known = new Set<string>([
      ...recalReadings,
      ...Object.keys(recalExclusionReasons),
      ...Object.keys(edgeRules),
      reportedNote,
      frozenRuleNote,
      recalSettings.foldGrouping,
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
    expect(strings.filter((text) => !token.test(text) && !known.has(text))).toEqual([]);
  });

  it("writes report.json and the proposals from the command line, refusing to overwrite without --force", async () => {
    const dir = await mkdtemp(join(tmpdir(), "recal-cli-"));
    const seedPath = join(dir, "seed.json");
    await writeFile(seedPath, JSON.stringify(docs()[0]!.document));
    const out = join(dir, "out");
    const argv = [
      "--seed",
      seedPath,
      "--decider",
      `${key}=mlx`,
      "--out-dir",
      out,
      "--commit",
      "c0ffee"
    ];
    expect(await runRecalCli(argv, () => now)).toBe(0);
    expect((await readdir(out)).sort()).toEqual(["proposal-env-f.json", "report.json"]);
    const report = JSON.parse(await readFile(join(out, "report.json"), "utf8"));
    expect(report).toMatchObject({ schema: "memora-recal/v2", task: "T227", commit: "c0ffee" });
    expect(report.deciders[0].current.suggestFrom).toBe(frozenEdge);
    await expect(runRecalCli(argv, () => now)).rejects.toThrow(
      /exists: pick another --out-dir or pass --force/u
    );
    expect(await runRecalCli([...argv, "--force"], () => now)).toBe(0);
    await expect(runRecalCli(["--decider", "x=mlx"])).rejects.toThrow(/--seed or --labels/u);
    await expect(runRecalCli(["--seed", seedPath, "--decider", "x=cuda"])).rejects.toThrow(
      /mlx\|gguf/u
    );
  });
});

// --- RECAL-HYBRID: one stored direction and a probability-scale decider ------------------------------

const hybridKey = "e78e23d9-hybrid";
const hybridDecision = (score: number, loHi: boolean) => ({
  deciderKey: hybridKey,
  scoreScale: "probability" as const,
  scoreLoHi: loHi ? score : null,
  scoreHiLo: loHi ? null : score,
  loHash: "a".repeat(64),
  hiHash: "b".repeat(64)
});

/**
 * 30 unrelated (0.00-0.29) and 30 related (0.66-0.95) Hybrid fit labels, one stored direction each,
 * alternating; 5 synthetic vetoes at 0; 4 eval labels (related 0.7 and 0.8, unrelated 0.64, 0.63).
 */
function hybridSet(offset = 0): SeedRecord[] {
  const rows: SeedRecord[] = [];
  for (let i = 0; i < 30; i++)
    rows.push({
      ...record({ n: offset + i, related: false }),
      decisions: [hybridDecision(i / 100, i % 2 === 0)]
    });
  for (let i = 0; i < 30; i++)
    rows.push({
      ...record({ n: offset + 30 + i }),
      decisions: [hybridDecision((66 + i) / 100, i % 2 === 1)]
    });
  for (let i = 0; i < 5; i++)
    rows.push({ ...synthetic(offset + 500 + i, 0), decisions: [hybridDecision(0, i % 2 === 0)] });
  const evalScores = [0.7, 0.8, 0.64, 0.63];
  for (let i = 0; i < 4; i++)
    rows.push({
      ...record({ n: offset + 600 + i, related: i < 2, panel: panelAnswer({ split: "eval" }) }),
      decisions: [hybridDecision(evalScores[i]!, i % 2 === 0)]
    });
  return rows;
}

describe("RECAL-HYBRID: the pair score of a decider that stores one direction", () => {
  it("takes the one stored direction in either order, the rule over two, and nothing over none", () => {
    expect(pairScore({ scoreLoHi: 0.7, scoreHiLo: null }, "mean")).toEqual({
      score: 0.7,
      directions: 1
    });
    expect(pairScore({ scoreLoHi: null, scoreHiLo: 0.4 }, "mean")).toEqual({
      score: 0.4,
      directions: 1
    });
    expect(pairScore({ scoreLoHi: 0.7, scoreHiLo: 0.4 }, "mean")!.score).toBeCloseTo(0.55, 12);
    expect(pairScore({ scoreLoHi: 0.7, scoreHiLo: 0.4 }, "max")).toEqual({
      score: 0.7,
      directions: 2
    });
    expect(pairScore({ scoreLoHi: null, scoreHiLo: null }, "mean")).toBeNull();
    expect(pairScore({ scoreLoHi: Number.NaN, scoreHiLo: 0.2 }, "mean")).toEqual({
      score: 0.2,
      directions: 1
    });
  });

  it("counts pairs scored from one and from two directions; only pairs with none are unscored", () => {
    const mixed = [
      ...panelFitSet(),
      { ...record({ n: 900 }), decisions: [{ ...decision(1), scoreHiLo: null }] },
      { ...record({ n: 901, related: false }), decisions: [{ ...decision(-1), scoreLoHi: null }] },
      { ...record({ n: 902 }), decisions: [{ ...decision(1), scoreLoHi: null, scoreHiLo: null }] }
    ];
    const decider = run([seedDoc("env-f", mixed)]).report.deciders[0]!;
    expect(decider.scoredFrom).toEqual({ oneDirection: 2, twoDirections: 60 });
    expect(decider.noStoredDirection).toBe(1);
    expect(decider.fits.panel).toMatchObject({ fit: { labels: 62 } });
  });
});

describe("RECAL-HYBRID: a probability-scale decider end to end", () => {
  const hybridRun = (
    documents: InputDocument[],
    extra: Partial<Parameters<typeof buildRecalibration>[0]> = {}
  ) => buildRecalibration({ documents, commit: "c0ffee", now, deciderRuntimes: {}, ...extra });

  it("is fitted, read by D18 and routed against the uncalibrated pass, with no proposal file", () => {
    const { report, proposals } = hybridRun([seedDoc("env-f", hybridSet())]);
    expect(report.deciders).toHaveLength(1);
    const decider = report.deciders[0]!;
    expect(decider).toMatchObject({
      deciderKey: hybridKey,
      scoreScale: "probability",
      runtime: null,
      noStoredDirection: 0,
      scoredFrom: { oneDirection: 69, twoDirections: 0 },
      current: { kind: "uncalibrated-pass", applyFrom: null, suggestFrom: 0.65, blocks: [] },
      proposed: null,
      noProposal: probabilityScaleNote
    });
    expect(decider.current!.rule).toBe(uncalibratedPassNote);
    expect(decider.fits.panel).toMatchObject({ fitted: true, fit: { labels: 60, positives: 30 } });
    expect(decider.candidate).toMatchObject({
      status: "probability-scale-routed",
      edgeRule: "d18-accept-level",
      edge: 0.66,
      evidence: { vetoes: 5, fitPositives: 30, fitNegatives: 30 }
    });
    expect(proposals).toEqual([]);
    expect(report.proposals).toEqual([
      {
        profile: "env-f",
        file: null,
        deciders: [],
        reason: "no unit of this clone meets the proposal conditions (see deciders[].noProposal)"
      }
    ]);
    const evaluation = decider.routing.find((route) => route.role === "evaluation")!;
    expect(decider.routing[0]).toBe(evaluation);
    // 0.7 and 0.8 (related) are above both edges, 0.64 and 0.63 (unrelated) below both.
    expect(evaluation.routing.current).toMatchObject({
      suggest: 2,
      none: 2,
      inboxShare: 0.5,
      shownPrecision: 1
    });
    expect(evaluation.routing.candidate).toMatchObject({
      suggest: 2,
      none: 2,
      inboxShare: 0.5,
      shownPrecision: 1
    });
    expect(evaluation.routing.transitions).toEqual({ "none->none": 2, "suggest->suggest": 2 });
  });

  it("does not route a probability edge without sufficient evidence, and gives both reasons", () => {
    const thin = hybridSet().filter((row) => row.class !== "synthetic");
    const decider = hybridRun([seedDoc("env-f", thin)]).report.deciders[0]!;
    expect(decider.candidate).toMatchObject({
      status: "probability-scale-diagnostic",
      evidence: { vetoes: 0 }
    });
    expect(decider.noProposal).toBe(
      `${probabilityScaleNote}; the edge is also a diagnostic: 0 synthetic vetoes (at least 5)`
    );
    expect(decider.routing.every((route) => route.routing.candidate === null)).toBe(true);
    expect(decider.routing.every((route) => route.routing.current !== null)).toBe(true);
  });

  it("pools only with --pool, and ignores a --decider flag it does not need, with a warning", () => {
    const docs = [
      seedDoc("env-f", hybridSet()),
      seedDoc(
        "env-g",
        hybridSet(2000).map((row) => ({ ...row, partition: null }))
      )
    ];
    expect(hybridRun(docs).report.deciders.map((d) => d.profiles.join("+"))).toEqual([
      "env-f",
      "env-g"
    ]);
    const pooled = hybridRun(docs, { pool: true });
    expect(pooled.report.deciders).toHaveLength(1);
    expect(pooled.report.deciders[0]).toMatchObject({
      pooled: true,
      scoredFrom: { oneDirection: 138, twoDirections: 0 }
    });
    expect(pooled.proposals).toEqual([]);
    const flagged = hybridRun([seedDoc("env-f", hybridSet())], {
      deciderRuntimes: { [hybridKey]: "mlx" }
    });
    expect(flagged.report.warnings).toEqual([
      `--decider ${hybridKey}=mlx is ignored: that decider stores probabilities and needs no runtime.`
    ]);
    expect(flagged.report.deciders[0]).toMatchObject({
      runtime: null,
      candidate: { status: "probability-scale-routed" }
    });
    expect(flagged.proposals).toEqual([]);
  });

  it("K4: settings do not echo a --decider runtime that was ignored, and list it with its warning", () => {
    const docs = [seedDoc("env-f", [...hybridSet(), ...panelFitSet(3000)])];
    const flagged = hybridRun(docs, { deciderRuntimes: { [hybridKey]: "mlx", [key]: "mlx" } });
    expect(flagged.report.settings.deciderRuntimes).toEqual({ [key]: "mlx" });
    expect(flagged.report.settings.ignoredDeciderRuntimes).toEqual([
      {
        deciderKey: hybridKey,
        runtime: "mlx",
        warning: `--decider ${hybridKey}=mlx is ignored: that decider stores probabilities and needs no runtime.`
      }
    ]);
    const mlx = flagged.report.deciders.find((d) => d.deciderKey === key)!;
    expect(mlx.runtime).toBe("mlx");
    expect(hybridRun(docs).report.settings.ignoredDeciderRuntimes).toEqual([]);
  });

  it("K5: counts no stored direction per unit, and keeps the log-odds note on every probability path", () => {
    const unscored = {
      ...record({ n: 2900 }),
      decisions: [{ ...hybridDecision(0.5, true), scoreLoHi: null }]
    };
    const docs = [
      seedDoc("env-f", hybridSet()),
      seedDoc(
        "env-g",
        [...hybridSet(2000), unscored].map((row) => ({ ...row, partition: null }))
      )
    ];
    const units = hybridRun(docs).report.deciders;
    expect(units.map((d) => [d.profiles.join("+"), d.noStoredDirection])).toEqual([
      ["env-f", 0],
      ["env-g", 1]
    ]);
    expect(hybridRun(docs, { pool: true }).report.deciders[0]!.noStoredDirection).toBe(1);
    const tiny = hybridRun([seedDoc("env-f", hybridSet().slice(0, 10))]).report.deciders[0]!;
    expect(tiny.candidate).toBeNull();
    expect(tiny.noProposal).toBe(
      `${probabilityScaleNote}; the panel class is not fitted (too_few_labels)`
    );
  });

  describe("K3: an exported verdict joins only its relation's decider", () => {
    it("filters by the named key, falls back to the pair for a null key, else excludes", () => {
      const both = [hybridDecision(0.8, true), decision(1)];
      expect(attributeVerdict(hybridKey, both)).toEqual({
        decisions: [both[0]],
        attribution: "decider-key"
      });
      expect(attributeVerdict(null, both)).toEqual({ decisions: both, attribution: "pair-only" });
      expect(attributeVerdict("k-other", both)).toBeNull();
    });

    it("never fits a verdict against another decider's score, and counts pair-only joins per unit", () => {
      const exported = exportDoc("env-j5", [
        // The Hybrid made this relation: the ranker's score on the pair is not what was shown.
        {
          n: 4000,
          relationId: uuid(40_000),
          verdict: "kept",
          score: 0,
          deciderKey: hybridKey,
          decisions: [hybridDecision(0.7, true), decision(2)]
        },
        // A relation older than migration 0056: no key, joined by the pair.
        {
          n: 4001,
          relationId: uuid(40_001),
          verdict: "removed",
          score: 0,
          deciderKey: null,
          decisions: [hybridDecision(0.8, false), decision(1)]
        },
        // A relation of a decider with no decision on the pair: excluded, never fitted.
        {
          n: 4002,
          relationId: uuid(40_002),
          verdict: "kept",
          score: 0,
          deciderKey: "k-other",
          decisions: [hybridDecision(0.9, true)]
        }
      ]);
      const { report } = hybridRun([exported], { fitClass: "owner", assumeOwner: ["env-j5"] });
      expect(report.excluded).toEqual([
        { profile: "env-j5", class: "owner", reason: "decision_of_other_decider", count: 1 }
      ]);
      const hybrid = report.deciders.find((d) => d.deciderKey === hybridKey)!;
      const mlx = report.deciders.find((d) => d.deciderKey === key)!;
      expect(hybrid.labelsByProfile).toEqual([
        { profile: "env-j5", fit: 2, evaluation: 0, veto: 0 }
      ]);
      expect(hybrid.attributedByPairOnly).toBe(1);
      expect(mlx.labelsByProfile).toEqual([{ profile: "env-j5", fit: 1, evaluation: 0, veto: 0 }]);
      expect(mlx.attributedByPairOnly).toBe(1);
      expect(hybrid.noProposal).toBe(
        `${probabilityScaleNote}; the owner class is not fitted (too_few_labels)`
      );
    });
  });

  it("keeps the hold-out and attribution rules for a probability decider", () => {
    const heldOut = {
      ...record({ n: 700, partition: "holdout", outcome: "applied", reason: null }),
      decisions: [hybridDecision(0.9, true)]
    };
    expect(() => hybridRun([seedDoc("env-f", [...hybridSet(), heldOut])])).toThrow(RefusedInput);
    const exported = exportDoc("env-j5", [
      { n: 3000, relationId: uuid(30_000), verdict: "kept", score: 2 }
    ]);
    expect(() =>
      hybridRun([seedDoc("env-f", hybridSet()), exported], { fitClass: "owner" })
    ).toThrow(/--assume-owner/u);
  });
});
