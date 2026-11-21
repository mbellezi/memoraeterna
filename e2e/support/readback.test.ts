import { describe, expect, it } from "vitest";

import type { LabelsDocument } from "../../scripts/calibration/labels-format.js";
import { j5ReadbackProblems } from "./readback.js";
import { seedDeciderKey } from "./seed-inbox.js";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-11-21T12:00:00.000000Z";

const emptyInbox = (): LabelsDocument["inbox"] => ({
  review: [],
  quarantined: [],
  contradiction: [],
  suggestion: [],
  withdrawn: [],
  duplicate: [],
  obsidian_conflict: [],
  budget: [],
  backlog: []
});

/** A clone of BASE-J: one applied change-set of its own build, no verdict. */
const baseline = (): LabelsDocument => ({
  schema: "memora-labels/v1",
  profile: "base",
  exportedAt: at,
  commit: "x",
  noteRelations: [],
  inbox: emptyInbox(),
  changeSets: [{ id: uid(1), store: "topic", kind: "build", risk: "low", verdict: "applied", at }],
  findings: [],
  excluded: [],
  gaps: []
});

const keptRelation = uid(10);
const removedRelation = uid(11);

/** What J5 leaves, as the export reads it. */
const afterJ5 = (): LabelsDocument => {
  const document = baseline();
  const before = (probability: number | null, type: string) => ({
    band: "suggest" as const,
    probability,
    type,
    deciderKey: seedDeciderKey
  });
  document.noteRelations = [
    {
      pair: [uid(21), uid(22)],
      relationId: keptRelation,
      verdict: "kept",
      at,
      inboxKind: "suggestion",
      before: before(0.64, "supports"),
      decisions: []
    },
    {
      pair: [uid(23), uid(24)],
      relationId: removedRelation,
      verdict: "removed",
      at,
      inboxKind: "suggestion",
      before: before(null, "extends"),
      decisions: []
    }
  ];
  document.changeSets.push(
    { id: uid(2), store: "relation", kind: "match", risk: "low", verdict: "applied", at },
    { id: uid(3), store: "relation", kind: "match", risk: "medium", verdict: "declined", at },
    { id: uid(4), store: "topic", kind: "naming", risk: "medium", verdict: "declined", at }
  );
  document.findings = [
    { id: uid(5), kind: "duplicate", risk: "low", verdict: "declined", by: "owner", at }
  ];
  const entry = (
    key: string,
    verdict: string,
    source: LabelsDocument["inbox"]["review"][0]["source"]
  ) => ({
    key,
    verdict,
    at,
    source,
    durable: true,
    detail: {}
  });
  document.inbox.suggestion = [
    entry(`suggestion:${keptRelation}`, "kept", "relation_events"),
    entry(`suggestion:${removedRelation}`, "removed", "relation_events")
  ];
  document.inbox.review = [
    entry(`review:relation:${uid(3)}`, "declined", "change_sets"),
    entry(`review:topic:${uid(4)}`, "declined", "change_sets")
  ];
  document.inbox.duplicate = [entry(`duplicate:${uid(5)}`, "declined", "gardener_findings")];
  return document;
};

const events = (id: string) =>
  id === keptRelation
    ? ["suggested", "kept"]
    : id === removedRelation
      ? ["suggested", "removed"]
      : [];

const problems = (document: LabelsDocument, eventKinds = events) =>
  j5ReadbackProblems({ baseline: baseline(), document, eventKinds });

describe("the J5 read-back check", () => {
  it("accepts exactly the verdicts J5 gives, each once", () => {
    expect(problems(afterJ5())).toEqual([]);
  });

  it("reports a verdict that is missing or has the wrong value", () => {
    const missing = afterJ5();
    missing.noteRelations = missing.noteRelations.slice(1);
    expect(problems(missing).join("\n")).toMatch(/J5 gave 2 relation verdicts/u);

    const flipped = afterJ5();
    flipped.noteRelations[0]!.verdict = "removed";
    expect(problems(flipped).join("\n")).toMatch(/no kept relation was exported/u);

    const wrongProbability = afterJ5();
    wrongProbability.noteRelations[0]!.before.probability = 0.9;
    expect(problems(wrongProbability).join("\n")).toMatch(/probability is 0.9, not 0.64/u);
  });

  it("reports anything else that appears", () => {
    const extraFinding = afterJ5();
    extraFinding.findings.push({
      id: uid(6),
      kind: "backlog",
      risk: "low",
      verdict: "declined",
      by: "owner",
      at
    });
    expect(problems(extraFinding).join("\n")).toMatch(/findings J5 closed/u);

    const extraQuarantine = afterJ5();
    extraQuarantine.inbox.quarantined.push({
      key: "place|note:x",
      verdict: "declined",
      at,
      source: "jobs",
      durable: false,
      detail: {}
    });
    expect(problems(extraQuarantine).join("\n")).toMatch(/quarantined entries J5 adds/u);

    const extraChangeSet = afterJ5();
    extraChangeSet.changeSets.push({
      id: uid(7),
      store: "topic",
      kind: "place",
      risk: "low",
      verdict: "applied",
      at
    });
    expect(problems(extraChangeSet).join("\n")).toMatch(/change-sets J5's clone adds/u);
  });

  it("reports a verdict filed twice and a relation the seed did not write", () => {
    const twice = afterJ5();
    twice.inbox.suggestion.push(twice.inbox.suggestion[0]!);
    expect(problems(twice).join("\n")).toMatch(/suggestion entries J5 adds/u);

    const foreign = afterJ5();
    foreign.noteRelations[1]!.before.deciderKey = "decider-x";
    expect(problems(foreign).join("\n")).toMatch(/the seed did not write/u);
  });

  it("reports an `x` that wrote something on the suggestion it was pressed on", () => {
    expect(
      problems(afterJ5(), (id) =>
        id === removedRelation ? ["suggested", "typed", "removed"] : events(id)
      ).join("\n")
    ).toMatch(/events of the suggestion `x` was pressed on/u);
  });

  it("reports a baseline entry that vanished and a section that could not be read", () => {
    const vanished = afterJ5();
    vanished.changeSets = vanished.changeSets.filter((entry) => entry.id !== uid(1));
    expect(problems(vanished).join("\n")).toMatch(/lost/u);

    const gap = afterJ5();
    gap.gaps = ["findings: missing table gardener_findings"];
    expect(problems(gap).join("\n")).toMatch(/J5's export has gaps/u);
  });
});
