// The Inbox (F4 D29, spec 3.10): the one place for human judgment. It reads the open items of every
// store as one list ordered by risk then age, counts them, and carries each verb out through the
// store's own writer, so a verdict persists where the calibration label F6 reads it. It adds no
// label store and calls no AI. Every request is validated here and every answer before it leaves.
import {
  createCalibrationSampleRepository,
  createChangeSetRepository,
  createGardenerFindingRepository,
  createGardenerOutcomeRepository,
  createInboxRepository,
  InboxCursorError,
  type InboxPageInput,
  type InboxRowKey,
  type InboxRowsPage,
  type PgPool
} from "@app/db";
import {
  InboxActInputSchema,
  InboxActResultSchema,
  InboxCountsSchema,
  InboxListInputSchema,
  InboxListSchema,
  InboxResolvedInputSchema,
  InboxResolvedSchema,
  compareInboxPositions,
  emptyInboxCounts,
  inboxCursor,
  inboxKinds,
  inboxReadLimits,
  inboxRiskRank,
  inboxSampleRank,
  inboxTime,
  parseInboxCursor,
  type BudgetSnapshot,
  type ChangesReviewResult,
  type ChangesUndoResult,
  type GardenerFindingKind,
  type InboxActInput,
  type InboxActResult,
  type InboxCounts,
  type InboxItem,
  type InboxList,
  type InboxPosition,
  type InboxResolved,
  type RelationReviewInput,
  type RelationReviewResult,
  type RelationsConfig
} from "@app/domain";

import type { AppEvent, AppEventHandler, AppEventType } from "../../../shared/app-events.js";
import type {
  CalibrationSampleDecider,
  CalibrationSampleListing,
  CalibrationSampleVerdictInput
} from "../relation-review-writer.js";
import type { MatchBacklogAcceptance } from "../relations/relation-match-backlog.js";
import {
  budgetVariant,
  inboxItems,
  inboxResolvedItems,
  isUuid,
  obsidianItem,
  parseChangeSetItemId,
  parseDivergenceItemId,
  parseQuarantineItemId,
  parseSampleItemId,
  sampleItem,
  type ObsidianConflictRecord
} from "./inbox-items.js";

/** The app setting that turns the calibration sample on (CALSAMP); off by default. */
export const calibrationSampleSettingKey = "relationCalibrationSample";

/**
 * The calibration sample's sources (CALSAMP): the setting, the generative decider it reads under
 * (peeked only while the setting is on), the verdict's writer and the sample's typed rule.
 */
export interface InboxCalibrationSampleOptions {
  /**
   * The setting's value. Never read at start: read on the first `list()` or verdict that needs it,
   * at once when a `settings.changed` names it, and after a `settings.changed` that names no key
   * again at once while it is on, else on the next `list()`.
   */
  enabled(): Promise<boolean>;
  decider(): Promise<CalibrationSampleDecider | null>;
  review(input: CalibrationSampleVerdictInput): Promise<RelationReviewResult | null>;
  config: RelationsConfig["calibrationSample"];
}

/** One listed sample: the item, its place in the list and how it was chosen (C1). */
interface SampleEntry {
  item: InboxItem;
  position: InboxPosition;
  listing: CalibrationSampleListing;
}

/** One read of the sample, which `list()` and `counts()` both answer from. */
interface SampleSnapshot {
  /** When it was read (the service's clock, ms). */
  readAt: number;
  decider: CalibrationSampleDecider | null;
  entries: SampleEntry[];
}

const errors = {
  invalidCursor: "inbox.errors.invalidCursor",
  invalidItem: "inbox.errors.invalidItem",
  unavailable: "inbox.errors.unavailable"
} as const;

/** The store handlers that carry the verbs out (tests pass fakes). */
export interface InboxServiceOptions {
  getPool: () => PgPool | null;
  /** `changes.review` and `changes.undo`: the change-sets of the three stores. */
  changes: {
    review(input: unknown): Promise<ChangesReviewResult>;
    undo(input: unknown): Promise<ChangesUndoResult>;
  };
  /** `relations.review`: keep or remove a suggested or withdrawn relation. */
  reviewRelation(input: RelationReviewInput): Promise<RelationReviewResult | null>;
  /**
   * The MATCH backlog (F4 D16): its offer is posted when the Inbox opens (a decider that changed
   * while the app ran), its acceptance carries the owner's yes out; null while the decider's
   * service is not running.
   */
  matchBacklog: () => {
    accept(findingId: string): Promise<MatchBacklogAcceptance>;
    offer?(): Promise<unknown>;
  } | null;
  /** The supervisor's manual retry of a job; resolves to null when the job is gone. */
  retryJob(jobId: string): Promise<unknown>;
  /** The RemoteBudget: its meters, and the continue past the pause share (D14). */
  budget?: { snapshot(): Promise<BudgetSnapshot>; continue(): Promise<BudgetSnapshot> };
  /** The vault's conflicts (editorial and projection); empty while Obsidian is not in use. */
  obsidianConflicts?: () => Promise<ObsidianConflictRecord[]>;
  /** The calibration sample (CALSAMP); absent, nothing is ever sampled. */
  calibrationSample?: InboxCalibrationSampleOptions;
  /** The bus: counts are published after any change, and the stores' events trigger a recount. */
  events?: {
    publish(event: AppEvent): void;
    subscribe<T extends AppEventType>(type: T, handler: AppEventHandler<T>): () => void;
  };
  /** Quiet time after an event before the counts are read again. */
  refreshDelayMs?: number;
  now?: () => number;
  logger?: Pick<Console, "warn">;
}

/** Events after which the open items may have changed. */
const recountEvents = [
  "job.progress",
  "changes.changed",
  "tree.changed",
  "relation.created",
  "overview.changed"
] as const satisfies readonly AppEventType[];

const defaultRefreshDelayMs = 3_000;
/** The longest quiet time the adaptive delay of `recountDelayMs` grows to. */
const recountDelayMaxMs = 60_000;

/**
 * The quiet time before a recount: at least `baseMs`, and ten times as long as the last read took,
 * so a library with tens of thousands of routed suggestions (D33: the visibility check is paid per
 * relation) never spends most of its time counting while a stream of events goes on.
 */
export function recountDelayMs(baseMs: number, lastReadMs: number): number {
  return Math.max(baseMs, Math.min(recountDelayMaxMs, Math.round(lastReadMs * 10)));
}
/** How long the vault's conflicts are reused by the recounts that follow a stream of events. */
const vaultCacheMs = 10_000;
/** How often opening the Inbox asks the MATCH backlog whether its decider changed. */
const offerEveryMs = 60_000;

const sameCounts = (a: InboxCounts | null, b: InboxCounts): boolean =>
  a !== null && JSON.stringify(a) === JSON.stringify(b);

/** The meters of a month's budget in the dollars the item shows. */
const dollars = (value: number): number => Math.round(value * 100) / 100;

export class InboxService {
  private lastCounts: InboxCounts | null = null;
  private unsubscribe: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<void> | null = null;
  private again = false;
  /** How long the database's last count took (the quiet time before the next recount follows it). */
  private lastReadMs = 0;
  private disposed = false;
  private vault: { at: number; records: ObsidianConflictRecord[] } | null = null;
  private offeredAt = Number.NEGATIVE_INFINITY;
  /** When this process first listed a vault conflict whose time is not stored. */
  private conflictSeen = new Map<string, Date>();
  /** Set when a published `inbox.changed` must go out although the counts did not move. */
  private forcePublish = false;
  /**
   * The calibration sample (CALSAMP). `sampleEnabled` is the setting as last read (null: not read
   * yet, or a save that named no key made it unknown); while it is off nothing else here is used: no
   * read, no snapshot, no decider peek. `list()` and `counts()` answer from the snapshot at once and
   * never wait on its read, which runs in the background, one at a time.
   */
  private sampleEnabled: boolean | null = null;
  private sampleSettingRead: Promise<void> | null = null;
  private sampleSnapshot: SampleSnapshot | null = null;
  /** An event since the last read may have moved the data: the next `list()` reads again. */
  private sampleStale = false;
  private sampleRefreshing: Promise<void> | null = null;
  private sampleAgain = false;
  private sampleVerdictTimer: ReturnType<typeof setTimeout> | null = null;
  /** Moves when the setting turns off: a read that began before then is discarded. */
  private sampleGeneration = 0;
  /** The failure keys already logged since the last good read (one line per key). */
  private sampleFailures = new Set<string>();
  /** The list version: one per read of the sample (C1). */
  private sampleVersion = 0;

  constructor(private readonly options: InboxServiceOptions) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private pool(): PgPool {
    const pool = this.options.getPool();
    if (!pool) throw new Error(errors.unavailable);
    return pool;
  }

  /** Follows the stores' events and the budget; the counts are read once to start. */
  start(): void {
    const events = this.options.events;
    if (!events || this.unsubscribe.length > 0) return;
    for (const type of recountEvents)
      this.unsubscribe.push(
        events.subscribe(type, () => {
          // The sample is only marked: the next read of the list starts its read (CALSAMP).
          this.sampleStale = true;
          this.schedule();
        })
      );
    this.unsubscribe.push(
      events.subscribe("budget.changed", (event) => {
        this.syncBudget(event.budget)
          .catch((error: unknown) =>
            this.options.logger?.warn("The budget's Inbox items could not be synced", error)
          )
          .finally(() => this.schedule());
      })
    );
    if (this.options.calibrationSample) {
      // Not read at start: a save that names the setting reads it at once; one that names no key
      // reads it at once only while it is on, else leaves it to the next `list()`.
      this.unsubscribe.push(
        events.subscribe("settings.changed", (event) => {
          if (!event.stores.includes("app")) return;
          if (event.keys) {
            if (event.keys.includes(calibrationSampleSettingKey)) void this.reloadSampleSetting();
          } else if (this.sampleEnabled === true) void this.reloadSampleSetting();
          else this.sampleEnabled = null;
        })
      );
    }
    void this.syncBudgetNow().then(() => this.schedule());
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.sampleVerdictTimer) clearTimeout(this.sampleVerdictTimer);
    this.sampleVerdictTimer = null;
    for (const stop of this.unsubscribe) stop();
    this.unsubscribe = [];
  }

  // -------------------------------------------------------------------------
  // inbox.list and inbox.counts

  /**
   * A page of open items by risk (high first) and age (oldest first). `offer: false` makes it a
   * pure read: the MATCH backlog is not offered (the offer writes a finding), which is how Home
   * reads the top rows.
   */
  async list(input: unknown, options: { offer?: boolean } = {}): Promise<InboxList> {
    const parsed = InboxListInputSchema.parse(input ?? {});
    const pool = this.pool();
    const after = parsed.cursor ? parseInboxCursor(parsed.cursor) : null;
    if (parsed.cursor && !after) throw new Error(errors.invalidCursor);
    // Opening the Inbox is when a decider that changed while the app ran offers its re-match.
    if (
      options.offer !== false &&
      !parsed.cursor &&
      (!parsed.kinds || parsed.kinds.includes("backlog"))
    )
      await this.offerBacklog();
    const wantsObsidian = !parsed.kinds || parsed.kinds.includes("obsidian_conflict");
    const obsidian =
      wantsObsidian && (!parsed.risk || parsed.risk === "medium")
        ? await this.conflictTimes(pool, await this.obsidian())
        : [];
    const page = await this.readPage(pool, {
      kinds: parsed.kinds,
      risk: parsed.risk,
      after: parsed.cursor ?? null,
      limit: parsed.limit
    });
    // The calibration sample's snapshot (CALSAMP), only while the setting is on; never waits on
    // the sample's own read.
    const samples = await this.samplesForList();

    // The database rows, the vault's conflicts and the sample, merged by the one order of the list.
    type Entry =
      | { position: InboxPosition; row: InboxRowKey }
      | { position: InboxPosition; conflict: InboxItem };
    const entries: Entry[] = page.rows.map((row) => ({
      position: { rank: row.rank, at: row.at, key: row.key },
      row
    }));
    for (const record of obsidian) {
      const item = obsidianItem(record, inboxTime(record.at));
      const position = {
        rank: inboxRiskRank(item.risk),
        at: item.at,
        key: `${item.kind}:${item.id}`
      };
      if (!after || compareInboxPositions(position, after) > 0)
        entries.push({ position, conflict: item });
    }
    for (const sample of samples?.entries ?? []) {
      if (parsed.kinds && !parsed.kinds.includes(sample.item.kind)) continue;
      if (parsed.risk && parsed.risk !== sample.item.risk) continue;
      if (!after || compareInboxPositions(sample.position, after) > 0)
        entries.push({ position: sample.position, conflict: sample.item });
    }
    entries.sort((a, b) => compareInboxPositions(a.position, b.position));
    const taken = entries.slice(0, parsed.limit);
    const hasMore = entries.length > parsed.limit || page.hasMore;
    const last = taken.at(-1);

    const rows = taken.flatMap((entry) => ("row" in entry ? [entry.row] : []));
    const hydrated = new Map(
      (await inboxItems(pool, rows)).map((item) => [`${item.kind}:${item.id}`, item])
    );
    const items = taken.flatMap((entry) => {
      const item = "conflict" in entry ? entry.conflict : hydrated.get(entry.position.key);
      return item ? [item] : [];
    });
    return InboxListSchema.parse({
      items,
      nextCursor: hasMore && last ? inboxCursor(last.position) : null
    });
  }

  /**
   * The open items by kind and by risk. `cached` lets the vault's conflicts (the one count that
   * costs a read of the sync tables) come from the last read within a few seconds: the recount
   * that follows a stream of events uses it, a person's request never does.
   */
  async counts(options: { cached?: boolean } = {}): Promise<InboxCounts> {
    // Only the database's count is timed: the vault's conflicts have their own cache.
    const startedAt = this.now();
    const rows = await createInboxRepository(this.pool()).counts();
    this.lastReadMs = Math.max(0, this.now() - startedAt);
    const counts = emptyInboxCounts();
    for (const kind of inboxKinds) counts.byKind[kind] = rows.byKind[kind] ?? 0;
    counts.byRisk = { ...rows.byRisk };
    const conflicts = (await this.obsidian(options.cached === true)).length;
    counts.byKind.obsidian_conflict = conflicts;
    counts.byRisk.medium += conflicts;
    // The calibration sample counts from the snapshot `list()` answers from: never read here.
    for (const sample of this.sampleEnabled ? (this.sampleSnapshot?.entries ?? []) : []) {
      counts.byKind[sample.item.kind] += 1;
      counts.byRisk[sample.item.risk] += 1;
    }
    counts.total = inboxKinds.reduce((sum, kind) => sum + counts.byKind[kind], 0);
    return InboxCountsSchema.parse(counts);
  }

  /**
   * What was decided since `since` (the start of the person's day, as an instant), newest first, for
   * "Resolvidas hoje" and "Ver resolvidas" (FU-10). A pure read of the stores' own records of the
   * verdict; it offers nothing and writes nothing.
   */
  async resolved(input: unknown): Promise<InboxResolved> {
    const parsed = InboxResolvedInputSchema.parse(input ?? {});
    const pool = this.pool();
    const { rows, total } = await createInboxRepository(pool).resolved({
      since: new Date(parsed.since),
      limit: parsed.limit
    });
    const items = await inboxResolvedItems(pool, rows);
    return InboxResolvedSchema.parse({ items, total, omitted: rows.length - items.length });
  }

  /** Posts the MATCH backlog's offer for the decider of now, at most once a minute; never throws. */
  private async offerBacklog(): Promise<void> {
    const backlog = this.options.matchBacklog();
    if (!backlog?.offer) return;
    const now = (this.options.now ?? Date.now)();
    if (now - this.offeredAt < offerEveryMs) return;
    this.offeredAt = now;
    try {
      const offer = await backlog.offer();
      // A new offer changes the counts: the badge and the Activity follow at once.
      if (offer && typeof offer === "object" && "status" in offer && offer.status === "offered")
        void this.refreshNow();
    } catch (error) {
      this.options.logger?.warn("The MATCH backlog could not be offered", error);
    }
  }

  private async readPage(pool: PgPool, input: InboxPageInput): Promise<InboxRowsPage> {
    try {
      return await createInboxRepository(pool).page(input);
    } catch (error) {
      if (error instanceof InboxCursorError)
        throw new Error(errors.invalidCursor, { cause: error });
      throw error;
    }
  }

  private async obsidian(cached = false): Promise<ObsidianConflictRecord[]> {
    const now = (this.options.now ?? Date.now)();
    if (cached && this.vault && now - this.vault.at < vaultCacheMs) return this.vault.records;
    try {
      const records = ((await this.options.obsidianConflicts?.()) ?? []).slice(
        0,
        inboxReadLimits.obsidianMax
      );
      this.vault = { at: now, records };
      return records;
    } catch (error) {
      // The vault being unreadable must not hide the rest of the Inbox.
      this.options.logger?.warn("The Obsidian conflicts could not be listed", error);
      return [];
    }
  }

  /**
   * When each conflict arose, for its age and its place in the list: the stored time of its
   * operation or revision, else the first time this process listed it (never a made-up date, which
   * would read as decades old and sort first).
   */
  private async conflictTimes(
    pool: PgPool,
    records: readonly ObsidianConflictRecord[]
  ): Promise<Array<ObsidianConflictRecord & { at: Date }>> {
    const keyOf = (record: ObsidianConflictRecord) =>
      `${record.variant === "projection" ? "projection" : "editorial"}:${record.id}`;
    const unknown = records.filter((record) => record.at === null);
    let stored = new Map<string, Date>();
    if (unknown.length > 0) {
      try {
        stored = await createInboxRepository(pool).obsidianConflictTimes({
          editorial: unknown.filter((r) => r.variant !== "projection").map((r) => r.id),
          projection: unknown.filter((r) => r.variant === "projection").map((r) => r.id)
        });
      } catch (error) {
        this.options.logger?.warn("The Obsidian conflicts' times could not be read", error);
      }
    }
    const now = new Date((this.options.now ?? Date.now)());
    const seen = new Map<string, Date>();
    const timed = records.map((record) => {
      if (record.at) return { ...record, at: record.at };
      const key = keyOf(record);
      const at = stored.get(key) ?? this.conflictSeen.get(key) ?? now;
      if (!stored.has(key)) seen.set(key, at);
      return { ...record, at };
    });
    // Every read lists all of the vault's conflicts, so one that is not listed is solved.
    this.conflictSeen = seen;
    return timed;
  }

  // -------------------------------------------------------------------------
  // inbox.act

  /** Carries one verb out through the store's own writer. */
  async act(input: unknown): Promise<InboxActResult> {
    const parsed = InboxActInputSchema.parse(input);
    const result = await this.run(parsed);
    // A verdict changes what is open: the counts follow at once, not after the quiet period.
    if (result.status === "done" || result.status === "gone" || result.status === "stale")
      void this.refreshNow();
    return InboxActResultSchema.parse(result);
  }

  private async run(input: InboxActInput): Promise<InboxActResult> {
    switch (input.kind) {
      case "review":
        return this.changeSet(input);
      case "contradiction":
        if (parseSampleItemId(input.id)) return this.sample(input);
        return parseDivergenceItemId(input.id) === null
          ? this.relation(input)
          : this.divergence(input);
      case "suggestion":
        return parseSampleItemId(input.id) ? this.sample(input) : this.relation(input);
      case "withdrawn":
        return this.relation(input);
      case "quarantined":
        return this.quarantine(input);
      case "duplicate":
      case "backlog":
      case "budget":
        return this.finding(input);
      case "obsidian_conflict":
        return { status: "unsupported" };
    }
  }

  private async changeSet(input: InboxActInput): Promise<InboxActResult> {
    const ref = parseChangeSetItemId(input.id);
    if (!ref) throw new Error(errors.invalidItem);
    try {
      if (input.action === "undo") {
        const undone = await this.options.changes.undo(ref);
        return undone.status === "undone"
          ? { status: "done", undoable: false }
          : { status: "blocked", blockers: undone.blockers, more: undone.more };
      }
      if (input.action !== "apply" && input.action !== "dismiss") return { status: "unsupported" };
      const verdict = await this.options.changes.review({ ...ref, verdict: input.action });
      if (verdict.status === "blocked")
        return { status: "blocked", blockers: verdict.blockers, more: verdict.more };
      // The status that stands answers the verdict: another one (a verdict given elsewhere, an
      // undo since) is not this one, and the list is read again.
      if (verdict.status !== (input.action === "apply" ? "applied" : "dismissed"))
        return { status: "stale" };
      // Applied stays undoable while its store says the undo is available.
      const undoable =
        input.action === "apply" &&
        (await createChangeSetRepository(this.pool()).get(ref.kind, ref.id))?.undo === "available";
      return { status: "done", undoable };
    } catch (error) {
      if (error instanceof Error && error.message === "changes.errors.notFound")
        return { status: "gone" };
      throw error;
    }
  }

  private async relation(input: InboxActInput): Promise<InboxActResult> {
    if (!isUuid(input.id)) throw new Error(errors.invalidItem);
    if (input.action !== "apply" && input.action !== "dismiss") return { status: "unsupported" };
    const wanted = input.action === "apply" ? "kept" : "removed";
    const reviewed = await this.options.reviewRelation({
      relationId: input.id,
      verdict: input.action === "apply" ? "keep" : "remove"
    });
    if (!reviewed) return { status: "gone" };
    // A verdict is final in both directions (I-R2, I-R3): another one that stands is not ours.
    return reviewed.outcome === wanted ? { status: "done", undoable: false } : { status: "stale" };
  }

  /**
   * The owner's verdict on a calibration sample (CALSAMP): only one this service listed, while the
   * setting is on and under the same decider; the writer creates the relation and decides it in one
   * review run, carrying how the sample was listed (C1); a pair whose decision moved since answers
   * gone. The decided entry leaves the snapshot at once, so the list and the counts that follow no
   * longer hold it; one read of the sample follows a burst of verdicts, in the background.
   */
  private async sample(input: InboxActInput): Promise<InboxActResult> {
    if (input.action !== "apply" && input.action !== "dismiss") return { status: "unsupported" };
    const options = this.options.calibrationSample;
    if (!options || !(await this.samplesEnabled())) return { status: "gone" };
    const snapshot = this.sampleSnapshot;
    const entry = snapshot?.entries.find(
      (candidate) => candidate.item.kind === input.kind && candidate.item.id === input.id
    );
    if (!snapshot?.decider || !entry) return { status: "gone" };
    let decider: CalibrationSampleDecider | null;
    try {
      decider = await options.decider();
    } catch {
      this.sampleFailed("deciderFailed");
      decider = null;
    }
    if (!decider || decider.deciderKey !== snapshot.decider.deciderKey) {
      this.sampleStale = true;
      this.requestSampleRefresh();
      return { status: "gone" };
    }
    const wanted = input.action === "apply" ? "kept" : "removed";
    try {
      const reviewed = await options.review({
        pairKey: entry.item.id,
        verdict: input.action === "apply" ? "keep" : "remove",
        decider,
        rule: { lowerScore: options.config.lowerScore, sliceWidth: options.config.sliceWidth },
        listing: entry.listing
      });
      if (!reviewed) return { status: "gone" };
      return reviewed.outcome === wanted
        ? { status: "done", undoable: false }
        : { status: "stale" };
    } finally {
      this.dropSample(entry.position.key);
      this.scheduleSampleReread();
    }
  }

  /**
   * The owner's verdict on the Divergences an automatic overview patch kept (D17, D29): keeping
   * them beside the text resolves the finding, dismissing it can be taken back. Either way the
   * overview stays as it is; undoing the patch itself is Activity's (and closes the item).
   */
  private async divergence(input: InboxActInput): Promise<InboxActResult> {
    const findingId = parseDivergenceItemId(input.id);
    if (!findingId) throw new Error(errors.invalidItem);
    const findings = createGardenerFindingRepository(this.pool());
    const finding = await findings.get(findingId);
    if (!finding || finding.kind !== "divergence") return { status: "gone" };
    if (input.action === "undo") {
      if (finding.status !== "dismissed") return { status: "gone" };
      return (await findings.reopen(finding.id))
        ? { status: "done", undoable: false }
        : { status: "gone" };
    }
    if (finding.status !== "open") return { status: "gone" };
    if (input.action === "dismiss")
      return (await findings.dismiss(finding.id))
        ? { status: "done", undoable: true }
        : { status: "gone" };
    if (input.action !== "apply") return { status: "unsupported" };
    return (await findings.resolve("divergence", [finding.fingerprint])) > 0
      ? { status: "done", undoable: false }
      : { status: "gone" };
  }

  private async quarantine(input: InboxActInput): Promise<InboxActResult> {
    const subject = parseQuarantineItemId(input.id);
    if (!subject) throw new Error(errors.invalidItem);
    const pool = this.pool();
    const inbox = createInboxRepository(pool);
    if (input.action === "undo") {
      return (await inbox.undismissQuarantine(subject.kind, subject.subjectKey))
        ? { status: "done", undoable: false }
        : { status: "gone" };
    }
    if (input.action === "dismiss") {
      const dismissed = await inbox.dismissQuarantine(subject.kind, subject.subjectKey);
      return dismissed ? { status: "done", undoable: dismissed === "stamped" } : { status: "gone" };
    }
    if (input.action !== "retry") return { status: "unsupported" };
    const outcome = await createGardenerOutcomeRepository(pool).get(
      subject.kind,
      subject.subjectKey
    );
    if (!outcome?.quarantinedAt) return { status: "gone" };
    if (!outcome.lastJobId) return { status: "stale" };
    // The retry releases the quarantine in the statement that queues the job again.
    return (await this.options.retryJob(outcome.lastJobId))
      ? { status: "done", undoable: false }
      : { status: "stale" };
  }

  private async finding(input: InboxActInput): Promise<InboxActResult> {
    if (!isUuid(input.id)) throw new Error(errors.invalidItem);
    const findings = createGardenerFindingRepository(this.pool());
    const finding = await findings.get(input.id);
    const kind = input.kind as GardenerFindingKind;
    if (!finding || finding.kind !== kind) return { status: "gone" };
    if (input.action === "undo") {
      if (finding.status !== "dismissed") return { status: "gone" };
      return (await findings.reopen(finding.id))
        ? { status: "done", undoable: false }
        : { status: "gone" };
    }
    if (finding.status !== "open") return { status: "gone" };
    if (input.action === "dismiss")
      return (await findings.dismiss(finding.id))
        ? { status: "done", undoable: true }
        : { status: "gone" };
    if (input.action !== "apply") return { status: "unsupported" };
    if (kind === "backlog") return this.acceptBacklog(finding.id, finding.params.task);
    if (kind === "budget") return this.continueBudget(finding.fingerprint);
    return { status: "unsupported" };
  }

  /** The owner accepted the optional re-match: the affected notes are queued at the lowest priority. */
  private async acceptBacklog(findingId: string, task: unknown): Promise<InboxActResult> {
    if (task !== "match") return { status: "unsupported" };
    const backlog = this.options.matchBacklog();
    if (!backlog) throw new Error(errors.unavailable);
    const accepted = await backlog.accept(findingId);
    switch (accepted.status) {
      case "queued":
        return { status: "done", undoable: false, queued: accepted.queued };
      case "waiting":
        return { status: "waiting" };
      case "stale":
        return { status: "stale" };
      case "closed":
        return { status: "gone" };
    }
  }

  /** The owner continues remote background work past the pause share (D14). */
  private async continueBudget(fingerprint: string): Promise<InboxActResult> {
    const budget = this.options.budget;
    if (!budget) throw new Error(errors.unavailable);
    if (budgetVariant(fingerprint) !== "money_80") return { status: "unsupported" };
    const snapshot = await budget.continue();
    await this.syncBudget(snapshot);
    return snapshot.money.state === "paused"
      ? { status: "waiting" }
      : { status: "done", undoable: false };
  }

  // -------------------------------------------------------------------------
  // The budget's items

  private async syncBudgetNow(): Promise<void> {
    try {
      if (this.options.budget) await this.syncBudget(await this.options.budget.snapshot());
    } catch (error) {
      this.options.logger?.warn("The budget's Inbox items could not be synced", error);
    }
  }

  /**
   * The budget's meters as Inbox items (D14, D29): one open item for the month's money while it is
   * paused at the warning share (`money_80`) or used up (`money_100`), closed when the person
   * continues or the cap rises, and never reopened once the person dismissed it. A subscription
   * lane's daily allowance clears by itself and has no item.
   */
  async syncBudget(snapshot: BudgetSnapshot): Promise<void> {
    const pool = this.options.getPool();
    if (!pool) return;
    const findings = createGardenerFindingRepository(pool);
    const { money, month } = snapshot;
    const wanted =
      money.state === "paused" && !money.continued
        ? { fingerprint: `money_80:${month}`, risk: "medium" as const }
        : money.state === "exhausted"
          ? { fingerprint: `money_100:${month}`, risk: "high" as const }
          : null;
    if (wanted)
      await findings.record([
        {
          kind: "budget",
          fingerprint: wanted.fingerprint,
          objectRefs: [],
          params: { month, spentUsd: dollars(money.spentUsd), capUsd: dollars(money.capUsd) },
          risk: wanted.risk
        }
      ]);
    await findings.resolveMissing("budget", wanted ? [wanted.fingerprint] : []);
  }

  // -------------------------------------------------------------------------
  // The calibration sample (CALSAMP)

  /** The setting as last read; read once when nothing has read it since it became unknown. */
  private async samplesEnabled(): Promise<boolean> {
    if (!this.options.calibrationSample) return false;
    if (this.sampleEnabled === null) {
      await this.readSampleSetting();
      // Found on (the first read after a start or a reset): the sample's first read begins.
      if (this.sampleEnabled && !this.sampleSnapshot) this.requestSampleRefresh(false);
    }
    return this.sampleEnabled === true;
  }

  /** One read of the setting at a time; a failed read counts as off. */
  private readSampleSetting(): Promise<void> {
    this.sampleSettingRead ??= (async () => {
      try {
        this.sampleEnabled = (await this.options.calibrationSample?.enabled()) === true;
      } catch {
        this.sampleFailed("settingFailed");
        this.sampleEnabled = false;
      }
    })().finally(() => {
      this.sampleSettingRead = null;
    });
    return this.sampleSettingRead;
  }

  /**
   * A save named the setting (or named no key while it was on): on starts a read of the sample in
   * the background; off drops the snapshot, discards a read that is running and recounts.
   */
  private async reloadSampleSetting(): Promise<void> {
    const wasOn = this.sampleEnabled === true;
    await this.readSampleSetting();
    if (this.sampleEnabled) {
      if (!wasOn || !this.sampleSnapshot) {
        this.sampleStale = true;
        this.requestSampleRefresh();
      }
      return;
    }
    this.sampleGeneration += 1;
    if (this.sampleVerdictTimer) clearTimeout(this.sampleVerdictTimer);
    this.sampleVerdictTimer = null;
    const listed = this.sampleSnapshot !== null;
    this.sampleSnapshot = null;
    this.sampleStale = false;
    if (wasOn || listed) void this.refreshNow();
  }

  /**
   * The snapshot `list()` merges, as it is: a missing one, or a stale one read at least the period
   * ago, starts a read in the background (stale-while-revalidate); the list never waits on it.
   */
  private async samplesForList(): Promise<SampleSnapshot | null> {
    if (!(await this.samplesEnabled())) return null;
    const snapshot = this.sampleSnapshot;
    const period = this.options.calibrationSample!.config.refreshMinIntervalMs;
    if (!snapshot) this.requestSampleRefresh(false);
    else if (this.sampleStale && this.now() - snapshot.readAt >= period)
      this.requestSampleRefresh();
    return snapshot;
  }

  /** The decided entry leaves the snapshot at once (the read that follows confirms it). */
  private dropSample(key: string): void {
    const snapshot = this.sampleSnapshot;
    if (!snapshot) return;
    this.sampleSnapshot = {
      ...snapshot,
      entries: snapshot.entries.filter((entry) => entry.position.key !== key)
    };
  }

  /** After a verdict: one read once the verdicts stop for `rereadAfterVerdictMs`. */
  private scheduleSampleReread(): void {
    const options = this.options.calibrationSample;
    if (this.disposed || !options) return;
    if (this.sampleVerdictTimer) clearTimeout(this.sampleVerdictTimer);
    this.sampleVerdictTimer = setTimeout(() => {
      this.sampleVerdictTimer = null;
      this.sampleStale = true;
      this.requestSampleRefresh();
    }, options.config.rereadAfterVerdictMs);
    this.sampleVerdictTimer.unref?.();
  }

  /**
   * Starts a read of the sample; during one, asks it to read once more when it ends, unless the
   * running read answers the request (`again: false`: only a snapshot was missing).
   */
  private requestSampleRefresh(again = true): void {
    if (this.disposed || this.sampleEnabled !== true) return;
    if (this.sampleRefreshing) {
      if (again) this.sampleAgain = true;
      return;
    }
    this.sampleRefreshing = (async () => {
      do {
        this.sampleAgain = false;
        await this.readSamples();
      } while (this.sampleAgain && !this.disposed && this.sampleEnabled === true);
    })().finally(() => {
      this.sampleRefreshing = null;
    });
  }

  /** Resolves when no read of the sample runs (tests, and a clean stop). */
  async samplesIdle(): Promise<void> {
    while (this.sampleRefreshing) await this.sampleRefreshing;
  }

  /** One line per failure key (never the content), until a read succeeds again. */
  private sampleFailed(key: "settingFailed" | "deciderFailed" | "readFailed"): void {
    if (this.sampleFailures.has(key)) return;
    this.sampleFailures.add(key);
    this.options.logger?.warn(`The calibration sample was not read (${key})`);
  }

  /**
   * Reads the sample once: the generative decider, peeked only now that the setting is on (C6),
   * then the eligible pairs. A failed read leaves no samples (the rest of the Inbox is untouched)
   * and stays stale, so a later read can recover; a read the setting turned off during, or the
   * decider key changed during, is discarded. When the listed entries changed the Inbox is told, even with the same counts.
   */
  private async readSamples(): Promise<void> {
    const options = this.options.calibrationSample;
    if (!options) return;
    const generation = this.sampleGeneration;
    const readAt = this.now();
    // Events from here on mark the read that follows, not this one.
    this.sampleStale = false;
    let decider: CalibrationSampleDecider | null = null;
    let entries: SampleEntry[] = [];
    let failed = false;
    try {
      decider = await options.decider();
    } catch {
      this.sampleFailed("deciderFailed");
      failed = true;
    }
    if (!failed && decider) {
      try {
        const rows = await createCalibrationSampleRepository(this.pool()).list({
          deciderKey: decider.deciderKey,
          lower: options.config.lowerScore,
          pass: decider.pass,
          width: options.config.sliceWidth,
          perSlice: options.config.perSliceListed,
          limit: options.config.maxListed
        });
        const version = this.sampleVersion + 1;
        const listedAt = new Date(readAt).toISOString();
        entries = rows.map((row): SampleEntry => {
          const item = sampleItem(row);
          return {
            item,
            // After every risk: the samples close the list in a group of their own.
            position: { rank: inboxSampleRank, at: item.at, key: `${item.kind}:${item.id}` },
            listing: {
              slice: row.slice,
              ord: row.ord,
              eligible: row.eligible,
              listedAt,
              listVersion: version,
              loToHiScore: row.loToHiScore,
              hiToLoScore: row.hiToLoScore,
              loToHiType: row.loToHiType,
              hiToLoType: row.hiToLoType,
              subjectEnd: row.subjectEnd
            }
          };
        });
      } catch {
        this.sampleFailed("readFailed");
        failed = true;
      }
    }
    // The decider key changed while the read ran (another profile, another model): its pairs are
    // not the key's that a verdict now checks, so nothing of it is listed; the read starts over,
    // and a snapshot of another key leaves the list meanwhile.
    if (!failed && decider) {
      const current = await options.decider().catch(() => null);
      if (current?.deciderKey !== decider.deciderKey) {
        if (generation !== this.sampleGeneration || this.sampleEnabled !== true) return;
        this.sampleStale = true;
        this.sampleAgain = true;
        const shown = this.sampleSnapshot;
        if (shown?.entries.length && shown.decider?.deciderKey !== current?.deciderKey) {
          this.sampleSnapshot = { readAt: shown.readAt, decider: null, entries: [] };
          void this.refreshNow({ force: true });
        }
        return;
      }
    }
    // The setting turned off while the read ran: nothing of it is kept.
    if (generation !== this.sampleGeneration || this.sampleEnabled !== true) return;
    if (failed) {
      this.sampleStale = true;
      decider = null;
      entries = [];
    } else {
      this.sampleFailures.clear();
      this.sampleVersion += 1;
    }
    const before = this.sampleSnapshot?.entries.map((entry) => entry.position.key).join("|");
    this.sampleSnapshot = { readAt, decider, entries };
    if (before !== entries.map((entry) => entry.position.key).join("|"))
      void this.refreshNow({ force: true });
  }

  // -------------------------------------------------------------------------
  // inbox.changed

  private schedule(): void {
    if (this.disposed || this.timer) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.refreshNow();
      },
      recountDelayMs(this.options.refreshDelayMs ?? defaultRefreshDelayMs, this.lastReadMs)
    );
    this.timer.unref?.();
  }

  /**
   * Reads the counts and publishes them when they differ from the last ones published, or with
   * `force` when the list changed under the same counts (a new read of the calibration sample).
   */
  async refreshNow(options: { force?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    if (options.force) this.forcePublish = true;
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        try {
          const force = this.forcePublish;
          this.forcePublish = false;
          const counts = await this.counts({ cached: true });
          if (force || !sameCounts(this.lastCounts, counts)) {
            this.lastCounts = counts;
            this.options.events?.publish({ type: "inbox.changed", ...counts });
          }
        } catch (error) {
          this.options.logger?.warn("The Inbox counts could not be read", error);
        }
      } while (this.again && !this.disposed);
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }
}
