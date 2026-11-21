// What J5's clone must add to its baseline in the label export (F6 T225, D28), as a pure check: the
// read-back spec reads two clones and hands both documents here; a problem is a sentence, and an empty
// list means every verdict J5 gave appears once with its value and nothing else appears.
import { labelInboxKinds, type LabelsDocument } from "../../scripts/calibration/labels-format.js";
import { seedDeciderKey } from "./seed-inbox.js";

export interface ReadbackInput {
  /** The export of a clone of J5's BASE-J, read before J5's own clone. */
  baseline: LabelsDocument;
  /** The export of J5's clone, after J5. */
  document: LabelsDocument;
  /** A relation's event kinds in append order, read from `relation_events` of J5's clone. */
  eventKinds: (relationId: string) => readonly string[];
}

/** What `after` holds that `before` does not, by the identity each entry carries. */
function added<T>(before: readonly T[], after: readonly T[], identity: (entry: T) => string): T[] {
  const held = new Set(before.map(identity));
  return after.filter((entry) => !held.has(identity(entry)));
}

const lost = <T>(before: readonly T[], after: readonly T[], identity: (entry: T) => string): T[] =>
  added(after, before, identity);

const same = (actual: unknown, wanted: unknown) =>
  JSON.stringify(actual) === JSON.stringify(wanted);

type Relation = LabelsDocument["noteRelations"][number];
const relationKey = (entry: Relation) => entry.relationId ?? `pair:${entry.pair.join(":")}`;

export function j5ReadbackProblems({ baseline, document, eventKinds }: ReadbackInput): string[] {
  const problems: string[] = [];
  const expectEqual = (what: string, actual: unknown, wanted: unknown) => {
    if (!same(actual, wanted))
      problems.push(`${what}: ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
  };

  if (baseline.gaps.length > 0) problems.push(`the baseline export has gaps: ${baseline.gaps}`);
  if (document.gaps.length > 0) problems.push(`J5's export has gaps: ${document.gaps}`);

  // Nothing the baseline held is gone.
  expectEqual(
    "relation verdicts the baseline held and J5's clone lost",
    lost(baseline.noteRelations, document.noteRelations, relationKey).map(relationKey),
    []
  );
  expectEqual(
    "change-sets the baseline held and J5's clone lost",
    lost(baseline.changeSets, document.changeSets, (entry) => entry.id).map((entry) => entry.id),
    []
  );
  expectEqual(
    "findings the baseline held and J5's clone lost",
    lost(baseline.findings, document.findings, (entry) => entry.id).map((entry) => entry.id),
    []
  );
  for (const kind of labelInboxKinds)
    expectEqual(
      `${kind} entries the baseline held and J5's clone lost`,
      lost(baseline.inbox[kind], document.inbox[kind], (entry) => entry.key).map(
        (entry) => entry.key
      ),
      []
    );

  // The relations: Keep on the suggestion at 0.64, Remove on the one with no probability.
  const relations = added(baseline.noteRelations, document.noteRelations, relationKey);
  if (relations.length !== 2)
    problems.push(`J5 gave 2 relation verdicts, the export adds ${relations.length}`);
  const kept = relations.find((entry) => entry.verdict === "kept");
  const removed = relations.find((entry) => entry.verdict === "removed");
  if (!kept) problems.push("no kept relation was exported");
  if (!removed) problems.push("no removed relation was exported");
  for (const entry of relations) {
    if (entry.before.deciderKey !== seedDeciderKey)
      problems.push(`a verdict on a relation the seed did not write (${relationKey(entry)})`);
    if (entry.inboxKind !== "suggestion")
      problems.push(`${relationKey(entry)} was an Inbox suggestion, filed as ${entry.inboxKind}`);
    if (entry.before.band !== "suggest")
      problems.push(`${relationKey(entry)} was a suggest-band relation, band ${entry.before.band}`);
  }
  const seeded = document.noteRelations.filter(
    (entry) => entry.before.deciderKey === seedDeciderKey
  );
  if (seeded.length !== 2)
    problems.push(`2 verdicts on seeded relations, the export holds ${seeded.length}`);
  if (kept) {
    if (kept.before.type !== "supports")
      problems.push(`the kept suggestion's type is ${kept.before.type}, not supports`);
    if (kept.before.probability === null || Math.abs(kept.before.probability - 0.64) > 0.005)
      problems.push(`the kept suggestion's probability is ${kept.before.probability}, not 0.64`);
    if (kept.relationId && eventKinds(kept.relationId).at(-1) !== "kept")
      problems.push("the kept suggestion's last relation event is not `kept`");
  }
  if (removed) {
    if (removed.before.type !== "extends")
      problems.push(`the removed suggestion's type is ${removed.before.type}, not extends`);
    if (removed.before.probability !== null)
      problems.push(`the removed suggestion has probability ${removed.before.probability}`);
    // `x` on it wrote nothing: its seed event, then its one verdict.
    if (removed.relationId)
      expectEqual("events of the suggestion `x` was pressed on", eventKinds(removed.relationId), [
        "suggested",
        "removed"
      ]);
  }

  // The change-sets: the topic proposal and the relation pass dismissed, plus the seed's own
  // finished match pass (an applied change-set of the view, not a verdict of J5's).
  expectEqual(
    "change-sets J5's clone adds",
    added(baseline.changeSets, document.changeSets, (entry) => entry.id)
      .map((entry) => `${entry.store}:${entry.kind}:${entry.verdict}`)
      .sort(),
    ["relation:match:applied", "relation:match:declined", "topic:naming:declined"]
  );

  // The finding: the duplicate, dismissed by the owner.
  const findings = added(baseline.findings, document.findings, (entry) => entry.id);
  expectEqual(
    "findings J5 closed",
    findings.map((entry) => `${entry.kind}:${entry.verdict}:${entry.by}`),
    ["duplicate:declined:owner"]
  );

  // The Inbox sections: each verdict under its kind, once; every other kind unchanged.
  const addedTo = (kind: (typeof labelInboxKinds)[number]) =>
    added(baseline.inbox[kind], document.inbox[kind], (entry) => entry.key);
  expectEqual(
    "suggestion entries J5 adds",
    addedTo("suggestion")
      .map((entry) => `${entry.key}=${entry.verdict}`)
      .sort(),
    kept && removed
      ? [`suggestion:${kept.relationId}=kept`, `suggestion:${removed.relationId}=removed`].sort()
      : "a kept and a removed suggestion"
  );
  expectEqual(
    "review entries J5 adds",
    addedTo("review")
      .map((entry) => `${entry.key.split(":")[1]}=${entry.verdict}`)
      .sort(),
    ["relation=declined", "topic=declined"]
  );
  expectEqual(
    "duplicate entries J5 adds",
    addedTo("duplicate").map((entry) => `${entry.key}=${entry.verdict}`),
    findings.map((entry) => `duplicate:${entry.id}=declined`)
  );
  for (const kind of [
    "quarantined",
    "contradiction",
    "withdrawn",
    "obsidian_conflict",
    "budget",
    "backlog"
  ] as const)
    expectEqual(`${kind} entries J5 adds (it gave no such verdict)`, addedTo(kind), []);

  // What J5 left undecided is not exported, and no pending row is left behind.
  const pending = (side: LabelsDocument) =>
    side.excluded.filter((entry) => /pending_review/u.test(entry.reason));
  expectEqual("pending_review rows left out", pending(document), pending(baseline));
  return problems;
}
