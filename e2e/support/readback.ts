// What J5's clone must add to its baseline in the label export (F6 T225, D28), as a pure check: the
// read-back spec reads two clones and hands both documents here. "Nothing else appears" is a statement
// about the OWNER's verdicts (`changeSets[].ownerVerdict`, `findings[].by`, the relation verdicts): a
// problem is a sentence, and an empty list means every verdict J5 gave appears once with its value and no
// other owner verdict does. What the clone adds that is not the owner's (the seed's own automatic
// pass, a finding the Gardener resolved, an engine-rejected rebuild, a vault resolution) goes to `notes`,
// which the spec attaches to the report and which never fail it.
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

export interface ReadbackResult {
  problems: string[];
  notes: string[];
}

export function j5Readback({ baseline, document, eventKinds }: ReadbackInput): ReadbackResult {
  const problems: string[] = [];
  const notes: string[] = [];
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
  const changeSets = added(baseline.changeSets, document.changeSets, (entry) => entry.id);
  const describeChangeSet = (entry: (typeof changeSets)[number]) =>
    `${entry.store}:${entry.kind}:${entry.verdict}`;
  expectEqual(
    "owner change-set verdicts J5's clone adds",
    changeSets
      .filter((entry) => entry.ownerVerdict)
      .map(describeChangeSet)
      .sort(),
    ["relation:match:declined", "topic:naming:declined"]
  );
  for (const entry of changeSets.filter((candidate) => !candidate.ownerVerdict))
    notes.push(`change-set added, not the owner's: ${describeChangeSet(entry)}`);

  // The finding: the duplicate, dismissed by the owner.
  const findingsAdded = added(baseline.findings, document.findings, (entry) => entry.id);
  const findings = findingsAdded.filter((entry) => entry.by === "owner");
  expectEqual(
    "findings the owner closed in J5's clone",
    findings.map((entry) => `${entry.kind}:${entry.verdict}:${entry.by}`),
    ["duplicate:declined:owner"]
  );
  for (const entry of findingsAdded.filter((candidate) => candidate.by !== "owner"))
    notes.push(`finding closed, not by the owner: ${entry.kind}:${entry.verdict}`);

  // The Inbox sections: each verdict under its kind, once; every other kind unchanged.
  // A finding the Gardener closed (`detail.by` null) is not an owner verdict: a note, not a failure.
  const addedTo = (kind: (typeof labelInboxKinds)[number]) => {
    const entries = added(baseline.inbox[kind], document.inbox[kind], (entry) => entry.key);
    for (const entry of entries.filter((candidate) => candidate.detail.by === null))
      notes.push(`${kind} entry added, not the owner's: ${entry.key}=${entry.verdict}`);
    return entries.filter((candidate) => candidate.detail.by !== null);
  };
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
  for (const kind of ["quarantined", "contradiction", "withdrawn", "budget", "backlog"] as const)
    expectEqual(`${kind} entries J5 adds (it gave no such verdict)`, addedTo(kind), []);
  // A vault conflict the vault side closed is not a verdict J5 gives: a note.
  for (const entry of addedTo("obsidian_conflict"))
    notes.push(`obsidian_conflict entry added: ${entry.key}=${entry.verdict}`);

  // What J5 left undecided is not exported, and no pending row is left behind. Any other exclusion
  // the clone adds (an engine-rejected rebuild, a superseded dismissal) is a note.
  const pending = (side: LabelsDocument) =>
    side.excluded.filter((entry) => /pending_review/u.test(entry.reason));
  expectEqual("pending_review rows left out", pending(document), pending(baseline));
  const held = new Map(
    baseline.excluded.map((entry) => [`${entry.source}: ${entry.reason}`, entry.count])
  );
  for (const entry of document.excluded) {
    const label = `${entry.source}: ${entry.reason}`;
    const more = entry.count - (held.get(label) ?? 0);
    if (more > 0 && !/pending_review/u.test(entry.reason))
      notes.push(`excluded, ${more} more than the baseline: ${label}`);
  }
  return { problems, notes: notes.sort() };
}
