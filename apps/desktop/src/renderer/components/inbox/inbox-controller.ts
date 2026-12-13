import {
  changeSetErrorKeys,
  inboxErrorKeys,
  inboxReadLimits,
  topicErrorKeys,
  type ChangeSetBlockerCode,
  type ChangeSetRisk,
  type InboxCounts,
  type InboxItem,
  type InboxKind,
  type InboxVerb
} from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { AppEventHandler } from "../../../shared/app-events";
import type { DesktopApi } from "../../../shared/ipc";
import { isSilentRefresh, type LoadOutcome } from "../../lib/hidden-view";
import { notePageTiming } from "../note-page/note-page-model";
import { verbForKey, type InboxCommand } from "./inbox-keys";
import {
  initialInboxState,
  keyOf,
  mergeItems,
  notePairOf,
  offers,
  reduceInbox,
  relationIdOf,
  selectedItem,
  type InboxEvent,
  type InboxFilter,
  type InboxState,
  type InboxWhy
} from "./inbox-state";

/** What the controller needs of `window.app`. */
export interface InboxApi {
  inbox: Pick<DesktopApi["inbox"], "list" | "counts" | "act" | "resolved">;
  changes: Pick<DesktopApi["changes"], "diff">;
  /** The whole text of the two notes of a connection. */
  notes: Pick<DesktopApi["notes"], "page">;
  /** Why the AI connected them: written when the connection is opened, kept with the relation. */
  relations: Pick<DesktopApi["relations"], "explain" | "cancelExplain">;
  onAppEvent: DesktopApi["onAppEvent"];
}

export interface InboxControllerDeps {
  api: () => InboxApi;
  /** Items one page asks for. */
  pageSize?: number;
  /** The clock ages are measured with (tests pass a fixed one). */
  now?: () => number;
  /**
   * How long a connection stays selected before its explanation is asked for, so moving through
   * the list by the keys asks for none (the Note page's own dwell by default).
   */
  whyDwellMs?: number;
  /** Names a request for an explanation on the delta channel (tests pass a fixed one). */
  requestId?: () => string;
}

/** The request for the explanation of the selected connection: waiting its dwell, asked, answered. */
interface WhyRun {
  relationId: string;
  timer: ReturnType<typeof setTimeout> | null;
  /** Set once the request is sent. */
  requestId: string | null;
  stopListening: (() => void) | null;
  settled: boolean;
}

/** What the detail holds once `relations.explain` answered. */
export function whyAfter(
  result: Awaited<ReturnType<DesktopApi["relations"]["explain"]>>
): InboxWhy {
  if (result === null) return { status: "unavailable" };
  if ("vetoed" in result) return { status: "vetoed" };
  if ("unrelated" in result) return { status: "unexplained" };
  return { status: "ready", text: result.text, writtenAt: result.writtenAt };
}

/** Pages a refresh reads again at most to keep what the person loaded (500 items at 50 a page). */
export const refreshPagesMax = 10;

/** The sentence of a verb that was carried out, per kind (a closed table, never a composed key). */
const doneMessages = {
  review: { apply: "inbox.result.applied", dismiss: "inbox.result.dismissed" },
  contradiction: { apply: "inbox.result.kept", dismiss: "inbox.result.removed" },
  suggestion: { apply: "inbox.result.kept", dismiss: "inbox.result.removed" },
  withdrawn: { apply: "inbox.result.kept", dismiss: "inbox.result.removed" },
  quarantined: { retry: "inbox.result.retried", dismiss: "inbox.result.dismissed" },
  duplicate: { dismiss: "inbox.result.dismissed" },
  obsidian_conflict: {},
  budget: { apply: "inbox.result.continued", dismiss: "inbox.result.dismissed" },
  backlog: { apply: "inbox.result.accepted", dismiss: "inbox.result.dismissed" }
} as const satisfies Record<InboxKind, Partial<Record<InboxVerb, MessageKey>>>;

/** A Divergence is kept beside the text or its item dismissed; nothing is removed (D17). */
const divergenceDoneMessages = {
  apply: "inbox.result.kept",
  dismiss: "inbox.result.dismissed"
} as const satisfies Partial<Record<InboxVerb, MessageKey>>;

export function doneMessage(kind: InboxKind, verb: InboxVerb, variant?: string): MessageKey {
  const messages: Partial<Record<InboxVerb, MessageKey>> =
    kind === "contradiction" && variant === "divergence"
      ? divergenceDoneMessages
      : doneMessages[kind];
  return messages[verb] ?? "inbox.result.dismissed";
}

/** Why a change-set could not be applied or undone, per blocker code (`changes.blockers.*`). */
export const blockerMessages = {
  later_change: "changes.blockers.later_change",
  item_deleted: "changes.blockers.item_deleted",
  changed_since: "changes.blockers.changed_since",
  not_applied: "changes.blockers.not_applied",
  not_undoable: "changes.blockers.not_undoable",
  newer_version: "changes.blockers.newer_version",
  run_open: "changes.blockers.run_open",
  conflict: "changes.blockers.conflict"
} as const satisfies Record<ChangeSetBlockerCode, MessageKey>;

const knownErrors: readonly MessageKey[] = [
  ...inboxErrorKeys,
  ...changeSetErrorKeys,
  ...topicErrorKeys
];

/** The failure a handler reported (`new Error("inbox.errors.…")`), else the plain "could not" sentence. */
export function inboxErrorMessage(error: unknown): MessageKey {
  const text = String(error);
  return knownErrors.find((key) => text.includes(key)) ?? "inbox.result.failed";
}

/**
 * The state of the Inbox, outside React so every rule is tested without a renderer.
 *
 * Showing the view reads the first page and the counts; a hidden view loads nothing and listens to
 * nothing, and shown again with a good last load it refreshes in place. `inbox.changed` reads the
 * first page again, keeping the selection on its item. A verb goes through `inbox.act`, which uses
 * the store's own writer; what it answers decides what the list shows, and a verb that can be taken
 * back leaves an Undo that `u` and the banner reach until the next verb.
 *
 * A selected connection between two notes reads both notes whole, and, once it has stayed selected
 * for a dwell, asks why the AI connected them (`relations.explain`: written now when the relation
 * has no current explanation, and kept with it). Moving on, hiding the view or showing the list
 * alone stops waiting for the answer; nothing of it is asked for a calibration sample, which has no
 * relation yet.
 */
export class InboxController {
  private state = initialInboxState();
  private readonly listeners = new Set<() => void>();
  private active = false;
  private wasHidden = false;
  private outcome: LoadOutcome | null = null;
  private loadToken = 0;
  private resolvedToken = 0;
  private dayTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private readonly diffTokens = new Map<string, number>();
  private readonly noteTokens = new Map<string, number>();
  /** False while only the item list is on screen (the previous panel of a stack). */
  private detail = true;
  private why: WhyRun | null = null;

  constructor(private readonly deps: InboxControllerDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): InboxState => this.state;

  private dispatch(event: InboxEvent): void {
    const before = this.state;
    this.state = reduceInbox(before, event);
    if (this.state === before) return;
    for (const listener of [...this.listeners]) listener();
    const moved = this.state.selectedKey !== before.selectedKey;
    if (moved || event.type === "loaded") this.ensureDetail(moved);
  }

  /** What the selected item's detail reads beyond the item itself. */
  private ensureDetail(fresh: boolean): void {
    this.ensureDiff();
    this.ensureNotes(fresh);
    this.ensureWhy();
  }

  private key(): string {
    const { kind, risk } = this.state.filter;
    return `${kind ?? ""}|${risk ?? ""}`;
  }

  /** Called whenever the view is shown or hidden. */
  show(active: boolean): void {
    if (!active) {
      this.active = false;
      this.wasHidden = true;
      this.stopListening();
      this.stopWhy();
      return;
    }
    const silent = isSilentRefresh(this.wasHidden, this.outcome, this.key());
    const shownAgain = !this.active;
    this.active = true;
    this.wasHidden = false;
    this.listen();
    // The selection survived while hidden: its notes are read again and its explanation asked for.
    if (shownAgain) {
      this.ensureNotes(true);
      this.ensureWhy();
    }
    // A good load of the same filter is left alone while the view stays shown.
    if (this.outcome?.key === this.key() && this.outcome.ok && !silent) return;
    void this.load(silent);
  }

  /** The person asked to try again after a failure. */
  retry(): void {
    if (this.active) void this.load(false);
  }

  /** Stops listening; `show` brings the view back. */
  dispose(): void {
    this.active = false;
    this.wasHidden = true;
    this.stopListening();
    this.stopWhy();
  }

  /**
   * Whether the selected item's detail is on screen: the previous panel of a stack shows the item
   * list alone, and reads nothing for a detail nobody sees.
   */
  showDetail(shown: boolean): void {
    if (this.detail === shown) return;
    this.detail = shown;
    if (shown) this.ensureNotes(true);
    this.ensureWhy();
  }

  private listen(): void {
    if (this.unsubscribe) return;
    const handler: AppEventHandler<"inbox.changed"> = (event) => {
      this.dispatch({
        type: "counts",
        counts: { total: event.total, byKind: event.byKind, byRisk: event.byRisk }
      });
      void this.load(true);
    };
    this.unsubscribe = this.deps.api().onAppEvent("inbox.changed", handler);
    this.scheduleDayChange();
  }

  /**
   * "Resolvidas hoje" counts from the start of the person's day: when the local day turns while the
   * Inbox stays shown, the list and the resolved items are read again, so yesterday's decisions
   * leave the section and the ages are measured to the new day.
   */
  private scheduleDayChange(): void {
    if (this.dayTimer !== null) clearTimeout(this.dayTimer);
    const now = new Date((this.deps.now ?? Date.now)());
    const next = new Date(now);
    next.setHours(24, 0, 1, 0);
    this.dayTimer = setTimeout(
      () => {
        this.dayTimer = null;
        if (!this.active) return;
        void this.load(true);
        this.scheduleDayChange();
      },
      Math.max(1_000, next.getTime() - now.getTime())
    );
  }

  private stopListening(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.dayTimer !== null) clearTimeout(this.dayTimer);
    this.dayTimer = null;
  }

  // -------------------------------------------------------------------------
  // Reading

  private query(cursor?: string) {
    const { kind, risk } = this.state.filter;
    return {
      ...(kind ? { kinds: [kind] } : {}),
      ...(risk ? { risk } : {}),
      ...(cursor ? { cursor } : {}),
      limit: this.deps.pageSize ?? inboxReadLimits.pageDefault
    };
  }

  /**
   * Reads the first page and the counts; `silent` keeps what is on screen while it reads, and reads
   * as many pages as were loaded (up to `refreshPagesMax`), so a refresh after a change elsewhere
   * neither drops the pages the person moved into nor moves the selection off its item.
   */
  private async load(silent: boolean): Promise<void> {
    const token = ++this.loadToken;
    const key = this.key();
    const covered = silent && this.state.load.status === "ready" ? this.state.items.length : 0;
    if (!silent) this.dispatch({ type: "loading" });
    try {
      const { inbox } = this.deps.api();
      const [page, counts] = await Promise.all([inbox.list(this.query()), inbox.counts()]);
      if (token !== this.loadToken) return;
      let items: readonly InboxItem[] = page.items;
      let nextCursor = page.nextCursor;
      let pages = 1;
      while (nextCursor && items.length < covered && pages < refreshPagesMax) {
        const more = await inbox.list(this.query(nextCursor));
        if (token !== this.loadToken) return;
        items = mergeItems(items, more.items);
        nextCursor = more.nextCursor;
        pages += 1;
      }
      this.outcome = { key, ok: true, hasData: items.length > 0 };
      this.dispatch({
        type: "loaded",
        items,
        nextCursor,
        at: (this.deps.now ?? Date.now)()
      });
      this.dispatch({ type: "counts", counts });
      // What was decided today reads beside the list: its failure is the section's, never the list's.
      void this.loadResolved();
    } catch {
      if (token !== this.loadToken) return;
      const keeping = silent && this.state.load.status === "ready";
      this.outcome = { key, ok: keeping, hasData: this.state.items.length > 0 };
      // A silent refresh that failed keeps the list the person is working in.
      if (!keeping) this.dispatch({ type: "loadFailed" });
    }
  }

  /** The start of today in the person's own zone, as the instant `inbox.resolved` counts from. */
  private resolvedSince(): string {
    const start = new Date((this.deps.now ?? Date.now)());
    start.setHours(0, 0, 0, 0);
    return start.toISOString();
  }

  /**
   * "Resolvidas hoje": what was decided since the start of today. A read that fails leaves the open
   * list alone; the section shows its own failure (or keeps what it had) and offers a retry.
   */
  private async loadResolved(): Promise<void> {
    const token = ++this.resolvedToken;
    this.dispatch({ type: "resolvedLoading" });
    try {
      const resolved = await this.deps.api().inbox.resolved({ since: this.resolvedSince() });
      if (token === this.resolvedToken) this.dispatch({ type: "resolvedLoaded", resolved });
    } catch {
      if (token === this.resolvedToken) this.dispatch({ type: "resolvedFailed" });
    }
  }

  /** The person asked to read the resolved items again after a failure. */
  retryResolved(): void {
    if (this.active) void this.loadResolved();
  }

  /** Opens or closes the "Resolvidas hoje" section ("Ver resolvidas"). */
  toggleResolved(open?: boolean): void {
    this.dispatch(
      open === undefined ? { type: "resolvedToggle" } : { type: "resolvedToggle", open }
    );
  }

  /** Takes a resolved item back through the store's own `undo`; only an item that offers it. */
  async undoResolved(kind: InboxKind, id: string): Promise<void> {
    const key = keyOf({ kind, id });
    if (this.state.resolvedActions[key]?.status === "pending") return;
    this.dispatch({ type: "resolvedActionPending", key });
    try {
      const result = await this.deps.api().inbox.act({ kind, id, action: "undo" });
      if (result.status === "done") {
        this.dispatch({ type: "resolvedActionDone", key });
        this.dispatch({ type: "announce", announcement: "inbox.result.undone" });
        void this.load(true);
        return;
      }
      const code = result.status === "blocked" ? result.blockers[0]?.code : undefined;
      this.dispatch({
        type: "resolvedActionRefused",
        key,
        message: code ? blockerMessages[code] : "inbox.result.undoUnavailable"
      });
    } catch (error) {
      this.dispatch({ type: "resolvedActionRefused", key, message: inboxErrorMessage(error) });
    }
  }

  /** The next page, when there is one. */
  async loadMore(): Promise<void> {
    const { nextCursor, loadingMore } = this.state;
    if (!nextCursor || loadingMore) return;
    const token = this.loadToken;
    this.dispatch({ type: "moreLoading" });
    try {
      const page = await this.deps.api().inbox.list(this.query(nextCursor));
      if (token !== this.loadToken) return;
      this.dispatch({ type: "moreLoaded", items: page.items, nextCursor: page.nextCursor });
    } catch {
      if (token === this.loadToken) this.dispatch({ type: "moreFailed" });
    }
  }

  /** Narrows the list to a kind or a risk; null clears one. */
  setFilter(filter: { kind?: InboxKind | null; risk?: ChangeSetRisk | null }): void {
    const next: Partial<InboxFilter> = {};
    if (filter.kind !== undefined) next.kind = filter.kind;
    if (filter.risk !== undefined) next.risk = filter.risk;
    this.dispatch({ type: "filter", filter: next });
    if (this.active) void this.load(false);
  }

  select(key: string): void {
    this.dispatch({ type: "select", key });
  }

  /** The counts alone, for a badge that is shown while the list is not. */
  counts(): InboxCounts | null {
    return this.state.counts;
  }

  // -------------------------------------------------------------------------
  // The change-set's before and after

  private ensureDiff(): void {
    const item = selectedItem(this.state);
    const changeSet = item?.changeSet;
    if (!changeSet) return;
    const existing = this.state.diffs[changeSet.id];
    if (existing && existing.status !== "error") return;
    void this.loadDiff(changeSet.kind, changeSet.id);
  }

  /** Reads a change-set's diff again, after it failed. */
  retryDiff(): void {
    const changeSet = selectedItem(this.state)?.changeSet;
    if (changeSet) void this.loadDiff(changeSet.kind, changeSet.id);
  }

  private async loadDiff(kind: "topic" | "relation" | "overview", id: string): Promise<void> {
    const token = (this.diffTokens.get(id) ?? 0) + 1;
    this.diffTokens.set(id, token);
    this.dispatch({ type: "diff", changeSetId: id, load: { status: "loading" } });
    try {
      // A structure change-set is read with its unchanged siblings: the alluvial's stay blocks and
      // its fold (spec §3.2, F6 T215). The other kinds keep the plain reference.
      const diff = await this.deps
        .api()
        .changes.diff(kind === "topic" ? { kind, id, includeSiblings: true } : { kind, id });
      if (this.diffTokens.get(id) !== token) return;
      this.dispatch({
        type: "diff",
        changeSetId: id,
        load: diff ? { status: "ready", diff } : { status: "missing" }
      });
    } catch {
      if (this.diffTokens.get(id) === token)
        this.dispatch({ type: "diff", changeSetId: id, load: { status: "error" } });
    }
  }

  // -------------------------------------------------------------------------
  // The two notes of a connection, whole, and why the AI connected them

  /**
   * Reads the notes of the selected connection. `fresh` reads again a note already read (the
   * selection came to it, the view is shown again), keeping its text on screen meanwhile; a refresh
   * of the list reads only what is missing or failed.
   */
  private ensureNotes(fresh: boolean): void {
    if (!this.active || !this.detail) return;
    const item = selectedItem(this.state);
    const pair = item ? notePairOf(item) : null;
    if (!pair) return;
    for (const note of pair) {
      const status = this.state.notes[note.id]?.status;
      if (status === "loading" || (!fresh && status !== undefined && status !== "error")) continue;
      void this.loadNote(note.id);
    }
  }

  /** Reads a note's text again, after it failed. */
  retryNote(noteId: string): void {
    if (this.active && this.detail) void this.loadNote(noteId);
  }

  private async loadNote(noteId: string): Promise<void> {
    const token = (this.noteTokens.get(noteId) ?? 0) + 1;
    this.noteTokens.set(noteId, token);
    const known = () => this.state.notes[noteId]?.status === "ready";
    if (!known()) this.dispatch({ type: "note", noteId, load: { status: "loading" } });
    try {
      // The page's relations are not shown here: the smallest page is asked for.
      const page = await this.deps.api().notes.page({ noteId, relationLimit: 1 });
      if (this.noteTokens.get(noteId) !== token) return;
      this.dispatch({
        type: "note",
        noteId,
        load: page
          ? {
              status: "ready",
              ideaStatement: page.note.ideaStatement,
              bodyMarkdown: page.note.bodyMarkdown,
              language: page.note.language
            }
          : { status: "missing" }
      });
    } catch {
      // A read again that failed keeps the text already on screen.
      if (this.noteTokens.get(noteId) === token && !known())
        this.dispatch({ type: "note", noteId, load: { status: "error" } });
    }
  }

  /**
   * Follows the selection: the explanation of the connection that is selected, with its detail on
   * screen, is asked for once it has stayed selected for the dwell; the request of the one the
   * selection left stops waiting. A refresh of the list asks for nothing again.
   */
  private ensureWhy(): void {
    const item = this.active && this.detail ? selectedItem(this.state) : null;
    const relationId = item ? relationIdOf(item) : null;
    if ((this.why?.relationId ?? null) === relationId) return;
    this.stopWhy();
    if (relationId === null) return;
    const status = this.state.whys[relationId]?.status;
    // The writer's verdict, or a relation that is gone, is not asked for again.
    const final = status === "vetoed" || status === "unexplained" || status === "unavailable";
    this.startWhy(
      relationId,
      final ? null : (this.deps.whyDwellMs ?? notePageTiming.explainDwellMs)
    );
  }

  /** `delayMs` null: nothing is asked (the answer is known); 0 asks at once. */
  private startWhy(relationId: string, delayMs: number | null): void {
    const run: WhyRun = {
      relationId,
      timer: null,
      requestId: null,
      stopListening: null,
      settled: delayMs === null
    };
    this.why = run;
    if (delayMs === null) return;
    if (delayMs <= 0) void this.askWhy(run);
    else
      run.timer = setTimeout(() => {
        run.timer = null;
        void this.askWhy(run);
      }, delayMs);
  }

  /** The person asked for the explanation again after it failed: asked at once. */
  retryWhy(): void {
    const run = this.why;
    if (!run || !run.settled || this.state.whys[run.relationId]?.status !== "failed") return;
    this.startWhy(run.relationId, 0);
  }

  /** Stops waiting for the explanation under way; a text that was not finished is dropped. */
  private stopWhy(): void {
    const run = this.why;
    this.why = null;
    if (!run) return;
    if (run.timer !== null) clearTimeout(run.timer);
    run.stopListening?.();
    if (run.requestId === null || run.settled) return;
    const { relationId, requestId } = run;
    run.settled = true;
    // Only this request stops waiting: a card of the same relation elsewhere goes on.
    void Promise.resolve()
      .then(() => this.deps.api().relations.cancelExplain({ relationId, requestId }))
      .catch(() => undefined);
    const status = this.state.whys[relationId]?.status;
    if (status === "writing" || status === "streaming")
      this.dispatch({ type: "why", relationId, why: null });
  }

  private async askWhy(run: WhyRun): Promise<void> {
    if (this.why !== run || run.settled) return;
    const { relationId } = run;
    const requestId = (this.deps.requestId ?? (() => crypto.randomUUID()))();
    run.requestId = requestId;
    const api = this.deps.api();
    // The text arrives as it is written, for this request only.
    const onDelta: AppEventHandler<"explanation.delta"> = (event) => {
      if (event.requestId !== requestId || event.relationId !== relationId || run.settled) return;
      this.dispatch({ type: "whyText", relationId, text: event.text });
    };
    run.stopListening = api.onAppEvent("explanation.delta", onDelta);
    // An explanation read before stays on screen while it is asked for again (it is answered from
    // the relation with no call while its inputs stand).
    if (this.state.whys[relationId]?.status !== "ready")
      this.dispatch({ type: "why", relationId, why: { status: "writing" } });
    const settle = (why: InboxWhy): boolean => {
      if (this.why !== run || run.settled) return false;
      run.settled = true;
      run.stopListening?.();
      run.stopListening = null;
      this.dispatch({ type: "why", relationId, why });
      return true;
    };
    try {
      const result = await api.relations.explain({ relationId, requestId });
      // The writer withdrew the relation: the list reads it again, under the kind it has now.
      if (settle(whyAfter(result)) && result !== null && "vetoed" in result) void this.load(true);
    } catch (error) {
      settle({
        status: "failed",
        kind: String(error).includes("errors.ai.noCompatibleModel") ? "noModel" : "failed"
      });
    }
  }

  // -------------------------------------------------------------------------
  // Keys and verbs

  /**
   * Carries out a command of the keyboard. True when the Inbox used the key (the caller then stops
   * the event); the commands that only move focus (`open`, `escape`) are the view's.
   */
  command(command: InboxCommand): boolean {
    switch (command.type) {
      case "move":
        this.dispatch({ type: "move", delta: command.delta });
        // Reaching the last loaded item reads the next page ahead of the person.
        if (
          command.delta > 0 &&
          this.state.items.at(-1) &&
          keyOf(this.state.items.at(-1)!) === this.state.selectedKey
        )
          void this.loadMore();
        return true;
      case "edge":
        this.dispatch({ type: "edge", to: command.to });
        return true;
      case "help":
        this.dispatch({ type: "help" });
        return true;
      case "undo":
        if (!this.state.undo || this.state.undo.status === "pending") return false;
        void this.undo();
        return true;
      case "verb": {
        const item = selectedItem(this.state);
        // A key carries a verb only where it is offered: `x` never removes a connection and Backspace
        // never dismisses anything else (D34).
        const verb = item ? verbForKey(item, command.verb) : null;
        if (!item || verb === null) return false;
        void this.act(verb);
        return true;
      }
      case "open":
      case "escape":
        return false;
    }
  }

  setHelp(open: boolean): void {
    this.dispatch({ type: "help", open });
  }

  /** Carries a verb out on the selected item through the store's own writer. */
  async act(verb: InboxVerb): Promise<void> {
    const item = selectedItem(this.state);
    if (!item || !offers(item, verb)) return;
    const key = keyOf(item);
    if (this.state.actions[key]?.status === "pending") return;
    this.dispatch({ type: "actionPending", key, verb });
    try {
      const result = await this.deps
        .api()
        .inbox.act({ kind: item.kind, id: item.id, action: verb });
      switch (result.status) {
        case "done": {
          const message = doneMessage(item.kind, verb, item.variant);
          const params = result.queued === undefined ? {} : { count: result.queued };
          this.dispatch({ type: "actionDone", key, announcement: message, params });
          // The item moves to "Resolvidas hoje" in place.
          void this.loadResolved();
          if (result.undoable)
            this.dispatch({
              type: "undoable",
              undo: { key, kind: item.kind, id: item.id, verb, message, params, status: "ready" }
            });
          else this.dispatch({ type: "clearUndo" });
          return;
        }
        case "blocked": {
          const code = result.blockers[0]?.code;
          this.dispatch({
            type: "actionRefused",
            key,
            message: code ? blockerMessages[code] : "inbox.result.blocked"
          });
          return;
        }
        case "stale":
          this.dispatch({ type: "actionRefused", key, message: "inbox.result.stale" });
          void this.load(true);
          return;
        case "waiting":
          this.dispatch({ type: "actionRefused", key, message: "inbox.result.waiting" });
          return;
        case "gone":
          this.dispatch({ type: "itemGone", key });
          this.dispatch({ type: "announce", announcement: "inbox.result.gone" });
          void this.load(true);
          return;
        case "unsupported":
          this.dispatch({ type: "actionRefused", key, message: "inbox.result.unsupported" });
          return;
      }
    } catch (error) {
      this.dispatch({ type: "actionRefused", key, message: inboxErrorMessage(error) });
    }
  }

  /** Takes the last verb back (`u`, or the banner's Undo). */
  async undo(): Promise<void> {
    const undo = this.state.undo;
    if (!undo || undo.status === "pending") return;
    this.dispatch({ type: "undoPending" });
    try {
      const result = await this.deps
        .api()
        .inbox.act({ kind: undo.kind, id: undo.id, action: "undo" });
      if (result.status === "done") {
        this.dispatch({ type: "undoFinished", announcement: "inbox.result.undone" });
        void this.load(true);
      } else if (result.status === "blocked") {
        const code = result.blockers[0]?.code;
        this.dispatch({
          type: "undoRefused",
          message: code ? blockerMessages[code] : "inbox.result.undoUnavailable"
        });
      } else {
        this.dispatch({ type: "undoFinished", announcement: "inbox.result.undoUnavailable" });
      }
    } catch (error) {
      this.dispatch({ type: "undoRefused", message: inboxErrorMessage(error) });
    }
  }

  /** The person left the banner alone: it goes. */
  dismissUndo(): void {
    this.dispatch({ type: "clearUndo" });
  }

  /** The selected item, for the view. */
  selected(): InboxItem | null {
    return selectedItem(this.state);
  }
}
