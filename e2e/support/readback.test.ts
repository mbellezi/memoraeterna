import { describe, expect, it } from "vitest";

import type { LabelsDocument } from "../../scripts/calibration/labels-format.js";
import { j5Readback } from "./readback.js";
import { seedDeciderKey } from "./seed-inbox.js";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-11-21T12:00:00.000000Z";

type ChangeSet = LabelsDocument["changeSets"][number];
const changeSet = (
  id: number,
  store: string,
  kind: string,
  verdict: ChangeSet["verdict"],
  ownerVerdict: boolean
): ChangeSet => ({ id: uid(id), store, kind, risk: "low", verdict, ownerVerdict, at });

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

/** A clone of BASE-J: one automatic change-set of its own build, no verdict. */
const baseline = (): LabelsDocument => ({
  schema: "memora-labels/v1",
  profile: "base",
  exportedAt: at,
  commit: "x",
  noteRelations: [],
  inbox: emptyInbox(),
  changeSets: [changeSet(1, "topic", "build", "applied", false)],
  findings: [],
  excluded: [],
  gaps: []
});

const keptRelation = uid(10);
const removedRelation = uid(11);

type InboxEntry = LabelsDocument["inbox"]["review"][number];
const entry = (
  key: string,
  verdict: string,
  source: InboxEntry["source"],
  detail: InboxEntry["detail"] = {}
): InboxEntry => ({ key, verdict, at, source, durable: true, detail });

/** What J5 leaves, as the export reads it, with the seed's own automatic pass beside it. */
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
    changeSet(2, "relation", "match", "applied", false),
    changeSet(3, "relation", "match", "declined", true),
    changeSet(4, "topic", "naming", "declined", true)
  );
  document.findings = [
    { id: uid(5), kind: "duplicate", risk: "low", verdict: "declined", by: "owner", at }
  ];
  document.inbox.suggestion = [
    entry(`suggestion:${keptRelation}`, "kept", "relation_events"),
    entry(`suggestion:${removedRelation}`, "removed", "relation_events")
  ];
  document.inbox.review = [
    entry(`review:relation:${uid(3)}`, "declined", "change_sets"),
    entry(`review:topic:${uid(4)}`, "declined", "change_sets")
  ];
  document.inbox.duplicate = [
    entry(`duplicate:${uid(5)}`, "declined", "gardener_findings", { by: "owner" })
  ];
  return document;
};

const events = (id: string) =>
  id === keptRelation
    ? ["suggested", "kept"]
    : id === removedRelation
      ? ["suggested", "removed"]
      : [];

const read = (document: LabelsDocument, eventKinds = events) =>
  j5Readback({ baseline: baseline(), document, eventKinds });
const problems = (document: LabelsDocument, eventKinds = events) =>
  read(document, eventKinds).problems;

describe("the J5 read-back check", () => {
  it("accepts exactly the owner's verdicts J5 gives, each once, and notes the automatic pass", () => {
    const result = read(afterJ5());
    expect(result.problems).toEqual([]);
    expect(result.notes).toEqual(["change-set added, not the owner's: relation:match:applied"]);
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

  it("reports another owner verdict, and only notes what is not the owner's", () => {
    const extraOwnerFinding = afterJ5();
    extraOwnerFinding.findings.push({
      id: uid(6),
      kind: "backlog",
      risk: "low",
      verdict: "declined",
      by: "owner",
      at
    });
    expect(problems(extraOwnerFinding).join("\n")).toMatch(/findings the owner closed/u);

    const extraQuarantine = afterJ5();
    extraQuarantine.inbox.quarantined.push(
      entry("place|note:x", "declined", "jobs", { taskKind: "place" })
    );
    expect(problems(extraQuarantine).join("\n")).toMatch(/quarantined entries J5 adds/u);

    const extraOwnerChangeSet = afterJ5();
    extraOwnerChangeSet.changeSets.push(changeSet(7, "topic", "place", "declined", true));
    expect(problems(extraOwnerChangeSet).join("\n")).toMatch(/owner change-set verdicts/u);

    // Not the owner's: a Gardener-resolved finding, an engine-rejected rebuild, an undo, a vault resolution.
    const automatic = afterJ5();
    automatic.changeSets.push(changeSet(8, "topic", "undo", "applied", false));
    automatic.findings.push({
      id: uid(9),
      kind: "duplicate",
      risk: "low",
      verdict: "resolved",
      by: null,
      at
    });
    automatic.inbox.duplicate.push(
      entry(`duplicate:${uid(9)}`, "resolved", "gardener_findings", { by: null })
    );
    automatic.inbox.obsidian_conflict.push(
      entry(`editorial:${uid(12)}`, "resolved", "obsidian_editorial_operations")
    );
    automatic.excluded.push({
      source: "change_sets",
      reason: "engine-rejected rebuild",
      count: 1
    });
    const result = read(automatic);
    expect(result.problems).toEqual([]);
    expect(result.notes).toEqual(
      [
        "change-set added, not the owner's: relation:match:applied",
        "change-set added, not the owner's: topic:undo:applied",
        "duplicate entry added, not the owner's: duplicate:" + uid(9) + "=resolved",
        "excluded, 1 more than the baseline: change_sets: engine-rejected rebuild",
        "finding closed, not by the owner: duplicate:resolved",
        "obsidian_conflict entry added: editorial:" + uid(12) + "=resolved"
      ].sort()
    );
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

  it("reports a pending_review row the clone leaves open", () => {
    const pending = afterJ5();
    pending.excluded.push({
      source: "change_sets",
      reason: "pending_review: open, not decided",
      count: 1
    });
    expect(problems(pending).join("\n")).toMatch(/pending_review rows left out/u);
  });

  it("reports a baseline entry that vanished and a section that could not be read", () => {
    const vanished = afterJ5();
    vanished.changeSets = vanished.changeSets.filter((candidate) => candidate.id !== uid(1));
    expect(problems(vanished).join("\n")).toMatch(/lost/u);

    const gap = afterJ5();
    gap.gaps = ["findings: missing table gardener_findings"];
    expect(problems(gap).join("\n")).toMatch(/J5's export has gaps/u);
  });
});
