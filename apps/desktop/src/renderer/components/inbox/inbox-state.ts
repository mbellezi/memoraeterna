import {
  inboxItemKey,
  type ChangeSetRisk,
  type ChangesDiff,
  type InboxCounts,
  type InboxItem,
  type InboxKind,
  type InboxObject,
  type InboxResolved,
  type InboxVerb
} from "@app/domain";
import type { MessageKey } from "@app/i18n";

/**
 * The state of the Inbox screen and every transition of it that needs no I/O (F4 D29), so the
 * keyboard flow, the selection, the paging and the undo are tested without a renderer. The
 * controller reads and writes through the IPC and feeds this reducer.
 */

export type InboxLoad = { status: "loading" } | { status: "error" } | { status: "ready" };

export interface InboxFilter {
  kind: InboxKind | null;
  risk: ChangeSetRisk | null;
}

/** What happened to the last verb on an item: asking, or refused with the sentence to show. */
export type InboxItemAction =
  | { status: "pending"; verb: InboxVerb | "undo" }
  | { status: "refused"; message: MessageKey; params?: Record<string, string | number> };

/** The verb the person can take back with `u` (or the banner's Undo), and where it stands. */
export interface InboxUndo {
  /** The item it was made on, as the list keyed it. */
  key: string;
  kind: InboxKind;
  id: string;
  verb: InboxVerb;
  /** What the banner says it did ("Applied"). */
  message: MessageKey;
  params: Readonly<Record<string, string | number>>;
  status: "ready" | "pending";
}

/** The before and after of a change-set that is selected. */
export type InboxDiffLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | { status: "ready"; diff: ChangesDiff };

/** What a note says, whole: its idea and its text (the cards of a connection show both). */
export interface InboxNoteText {
  ideaStatement: string;
  bodyMarkdown: string;
  /** The content language; null when it was stored as unknown. */
  language: string | null;
}

/** The whole text of a note a selected connection joins: being read, read, gone or failed. */
export type InboxNoteLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | ({ status: "ready" } & InboxNoteText);

/**
 * Why the AI connected the two notes of a selected connection: the explanation `relations.explain`
 * writes when the relation is opened and keeps with it. `writing` and `streaming` are the request
 * under way; `vetoed` is the writer finding the notes unrelated (the relation is withdrawn),
 * `unexplained` the same for a relation that stays, `unavailable` a relation that is gone.
 */
export type InboxWhy =
  | { status: "writing" }
  | { status: "streaming"; text: string }
  | { status: "ready"; text: string; writtenAt: string }
  | { status: "vetoed" }
  | { status: "unexplained" }
  | { status: "unavailable" }
  | { status: "failed"; kind: "noModel" | "failed" };

/**
 * What "Resolvidas hoje" holds: not asked yet, being read, read, or failed. A failed read never fails
 * the open list: the section says so by itself and offers its own retry.
 */
export type InboxResolvedLoad =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | ({ status: "ready" } & InboxResolved);

export interface InboxState {
  load: InboxLoad;
  items: readonly InboxItem[];
  nextCursor: string | null;
  loadingMore: boolean;
  moreFailed: boolean;
  /** Null until the first counts arrive. */
  counts: InboxCounts | null;
  filter: InboxFilter;
  selectedKey: string | null;
  /** Per item key: the verb being carried out, or why it was refused. */
  actions: Readonly<Record<string, InboxItemAction>>;
  undo: InboxUndo | null;
  /** Per change-set id: its diff, loaded when its item is selected. */
  diffs: Readonly<Record<string, InboxDiffLoad>>;
  /** Per note id: the whole text of a note of a connection, read when its item is selected. */
  notes: Readonly<Record<string, InboxNoteLoad>>;
  /** Per relation id: why the AI connected its notes, asked for when its item stays selected. */
  whys: Readonly<Record<string, InboxWhy>>;
  /** When the first page on screen was read: ages are measured to it (a render is not a clock). */
  readAt: number;
  helpOpen: boolean;
  /** What was decided today (`inbox.resolved`), for the foot of the list and the empty Inbox. */
  resolved: InboxResolvedLoad;
  /** The "Resolvidas hoje" section is open ("Ver resolvidas"). */
  resolvedOpen: boolean;
  /** Per resolved item key: an Undo under way, or why it was refused. */
  resolvedActions: Readonly<Record<string, InboxItemAction>>;
  /** Polite announcement of the last result, replaced as results arrive. */
  announcement: MessageKey | null;
  announcementParams: Readonly<Record<string, string | number>>;
}

export const initialInboxState = (): InboxState => ({
  load: { status: "loading" },
  items: [],
  nextCursor: null,
  loadingMore: false,
  moreFailed: false,
  counts: null,
  filter: { kind: null, risk: null },
  selectedKey: null,
  actions: {},
  undo: null,
  diffs: {},
  notes: {},
  whys: {},
  readAt: 0,
  helpOpen: false,
  resolved: { status: "idle" },
  resolvedOpen: false,
  resolvedActions: {},
  announcement: null,
  announcementParams: {}
});

export type InboxEvent =
  | { type: "loading" }
  | { type: "loaded"; items: readonly InboxItem[]; nextCursor: string | null; at: number }
  | { type: "loadFailed" }
  | { type: "moreLoading" }
  | { type: "moreLoaded"; items: readonly InboxItem[]; nextCursor: string | null }
  | { type: "moreFailed" }
  | { type: "counts"; counts: InboxCounts }
  | { type: "select"; key: string }
  | { type: "move"; delta: 1 | -1 }
  | { type: "edge"; to: "first" | "last" }
  | { type: "filter"; filter: Partial<InboxFilter> }
  | { type: "actionPending"; key: string; verb: InboxVerb | "undo" }
  | {
      type: "actionRefused";
      key: string;
      message: MessageKey;
      params?: Record<string, string | number>;
    }
  | {
      type: "actionDone";
      key: string;
      announcement: MessageKey;
      params?: Record<string, string | number>;
    }
  | { type: "itemGone"; key: string }
  | { type: "undoable"; undo: InboxUndo }
  | { type: "undoPending" }
  | { type: "undoFinished"; announcement: MessageKey }
  | { type: "undoRefused"; message: MessageKey }
  | { type: "clearUndo" }
  | { type: "diff"; changeSetId: string; load: InboxDiffLoad | null }
  | { type: "note"; noteId: string; load: InboxNoteLoad }
  | { type: "why"; relationId: string; why: InboxWhy | null }
  /** A piece of the explanation as it is written: the whole text so far ("" takes it back). */
  | { type: "whyText"; relationId: string; text: string }
  | { type: "help"; open?: boolean }
  | { type: "resolvedLoading" }
  | { type: "resolvedLoaded"; resolved: InboxResolved }
  | { type: "resolvedFailed" }
  | { type: "resolvedToggle"; open?: boolean }
  | { type: "resolvedActionPending"; key: string }
  | {
      type: "resolvedActionRefused";
      key: string;
      message: MessageKey;
      params?: Record<string, string | number>;
    }
  | { type: "resolvedActionDone"; key: string }
  | { type: "announce"; announcement: MessageKey; params?: Record<string, string | number> };

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

/** The key of an item in the list. */
export const keyOf = inboxItemKey;

/** Appends a page, dropping an item an earlier page already listed. */
export function mergeItems(
  items: readonly InboxItem[],
  page: readonly InboxItem[]
): readonly InboxItem[] {
  const seen = new Set(items.map(keyOf));
  return [...items, ...page.filter((item) => !seen.has(keyOf(item)))];
}

/** Where the selection goes when its item leaves the list: the next one, else the previous. */
export function selectionAfterRemoval(
  items: readonly InboxItem[],
  removedKey: string,
  selectedKey: string | null
): string | null {
  if (selectedKey !== removedKey) return selectedKey;
  const index = items.findIndex((item) => keyOf(item) === removedKey);
  if (index < 0) return selectedKey;
  const rest = items.filter((item) => keyOf(item) !== removedKey);
  const next = rest[Math.min(index, rest.length - 1)];
  return next ? keyOf(next) : null;
}

/**
 * The selection after a reload: the same item when it is still listed; else the same connection
 * under the kind it has now (a suggestion its explanation withdrew is listed as withdrawn, under
 * the same relation id); else its place.
 */
export function selectionAfterReload(
  before: readonly InboxItem[],
  after: readonly InboxItem[],
  selectedKey: string | null
): string | null {
  if (after.length === 0) return null;
  if (selectedKey !== null && after.some((item) => keyOf(item) === selectedKey)) return selectedKey;
  const index = before.findIndex((item) => keyOf(item) === selectedKey);
  const relationId = index < 0 ? null : relationIdOf(before[index]!);
  const moved =
    relationId === null ? undefined : after.find((item) => relationIdOf(item) === relationId);
  if (moved) return keyOf(moved);
  const next = after[Math.max(0, Math.min(index < 0 ? 0 : index, after.length - 1))];
  return next ? keyOf(next) : null;
}

export function selectedItem(state: Pick<InboxState, "items" | "selectedKey">): InboxItem | null {
  return state.items.find((item) => keyOf(item) === state.selectedKey) ?? null;
}

/**
 * Whether the item is a verdict on a connection between two notes: its `dismiss` verb is the
 * `relations.review` remove verdict (status rejected), which changes something. A Divergence an
 * overview patch kept is a finding, not a connection, and dismissing it changes nothing.
 */
export function isConnection(item: Pick<InboxItem, "kind" | "variant">): boolean {
  return (
    item.kind === "suggestion" ||
    item.kind === "withdrawn" ||
    (item.kind === "contradiction" && item.variant !== "divergence")
  );
}

/** The two notes a connection joins; null for any other item (or a connection of other objects). */
export function notePairOf(
  item: Pick<InboxItem, "kind" | "variant" | "objects">
): readonly [InboxObject, InboxObject] | null {
  const [first, second] = item.objects;
  return isConnection(item) &&
    item.objects.length === 2 &&
    first?.kind === "note" &&
    second?.kind === "note"
    ? [first, second]
    : null;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * The relation a connection between two notes is stored as: the one its explanation is written for
 * and kept with. Null for a calibration sample, which has no relation until the owner's verdict
 * (its id is the pair's key), and for every item that is not a connection between two notes.
 */
export function relationIdOf(
  item: Pick<InboxItem, "kind" | "variant" | "objects" | "id">
): string | null {
  return notePairOf(item) !== null && item.variant !== "sample" && uuidPattern.test(item.id)
    ? item.id
    : null;
}

/** Whether a verb is on offer for an item right now. */
export function offers(item: InboxItem, verb: InboxVerb): boolean {
  return item.actions.includes(verb);
}

/**
 * Whether a key may carry the verb out. Continuing past the budget's pause share spends money, so it
 * is a deliberate click, never one key press.
 */
export function keyCarries(item: InboxItem, verb: InboxVerb): boolean {
  // A suggestion's `dismiss` is the removal, which D34 gives to Backspace and never to x (x only
  // leaves an item without deciding), so no X key or keycap stands on it.
  if (item.kind === "suggestion" && verb === "dismiss") return false;
  return offers(item, verb) && !(item.kind === "budget" && verb === "apply");
}

function withSelection(state: InboxState, items: readonly InboxItem[]): InboxState {
  return {
    ...state,
    items,
    selectedKey: selectionAfterReload(state.items, items, state.selectedKey)
  };
}

export function reduceInbox(state: InboxState, event: InboxEvent): InboxState {
  switch (event.type) {
    case "loading":
      return { ...state, load: { status: "loading" } };
    case "loaded":
      return {
        ...withSelection({ ...state, nextCursor: event.nextCursor, readAt: event.at }, event.items),
        load: { status: "ready" },
        loadingMore: false,
        moreFailed: false
      };
    case "loadFailed":
      return { ...state, load: { status: "error" } };
    case "moreLoading":
      return { ...state, loadingMore: true, moreFailed: false };
    case "moreLoaded":
      return {
        ...state,
        items: mergeItems(state.items, event.items),
        nextCursor: event.nextCursor,
        loadingMore: false
      };
    case "moreFailed":
      return { ...state, loadingMore: false, moreFailed: true };
    case "counts":
      return { ...state, counts: event.counts };
    case "select":
      return state.items.some((item) => keyOf(item) === event.key)
        ? { ...state, selectedKey: event.key }
        : state;
    case "move": {
      if (state.items.length === 0) return state;
      const index = state.items.findIndex((item) => keyOf(item) === state.selectedKey);
      const target = Math.max(
        0,
        Math.min(state.items.length - 1, (index < 0 ? -1 : index) + event.delta)
      );
      return { ...state, selectedKey: keyOf(state.items[target]!) };
    }
    case "edge": {
      const item = event.to === "first" ? state.items[0] : state.items.at(-1);
      return item ? { ...state, selectedKey: keyOf(item) } : state;
    }
    case "filter":
      return {
        ...state,
        filter: { ...state.filter, ...event.filter },
        load: { status: "loading" },
        items: [],
        nextCursor: null,
        selectedKey: null,
        undo: null
      };
    case "actionPending":
      return {
        ...state,
        actions: { ...state.actions, [event.key]: { status: "pending", verb: event.verb } }
      };
    case "actionRefused":
      return {
        ...state,
        actions: {
          ...state.actions,
          [event.key]: {
            status: "refused",
            message: event.message,
            ...(event.params ? { params: event.params } : {})
          }
        },
        announcement: event.message,
        announcementParams: event.params ?? {}
      };
    case "actionDone":
    case "itemGone": {
      const items = state.items.filter((item) => keyOf(item) !== event.key);
      const done: InboxState = {
        ...state,
        items,
        selectedKey: selectionAfterRemoval(state.items, event.key, state.selectedKey),
        actions: without(state.actions, event.key)
      };
      return event.type === "actionDone"
        ? { ...done, announcement: event.announcement, announcementParams: event.params ?? {} }
        : done;
    }
    case "undoable":
      return { ...state, undo: event.undo };
    case "undoPending":
      return state.undo ? { ...state, undo: { ...state.undo, status: "pending" } } : state;
    case "undoFinished":
      return { ...state, undo: null, announcement: event.announcement, announcementParams: {} };
    case "undoRefused":
      return {
        ...state,
        undo: state.undo ? { ...state.undo, status: "ready" } : null,
        announcement: event.message,
        announcementParams: {}
      };
    case "clearUndo":
      return state.undo ? { ...state, undo: null } : state;
    case "diff": {
      const diffs = without(state.diffs, event.changeSetId);
      return {
        ...state,
        diffs: event.load ? { ...diffs, [event.changeSetId]: event.load } : diffs
      };
    }
    case "note":
      return { ...state, notes: { ...state.notes, [event.noteId]: event.load } };
    case "why": {
      const whys = without(state.whys, event.relationId);
      return { ...state, whys: event.why ? { ...whys, [event.relationId]: event.why } : whys };
    }
    case "whyText": {
      const current = state.whys[event.relationId];
      // An empty piece takes the streamed text back (the writer's answer is being repaired).
      const next: InboxWhy =
        event.text === "" ? { status: "writing" } : { status: "streaming", text: event.text };
      if (event.text === "" && current?.status !== "streaming") return state;
      if (current?.status === "streaming" && current.text === event.text) return state;
      return { ...state, whys: { ...state.whys, [event.relationId]: next } };
    }
    case "help":
      return { ...state, helpOpen: event.open ?? !state.helpOpen };
    case "resolvedLoading":
      // A read that was ready keeps its rows while it reads again (the list moves, the section stays).
      return state.resolved.status === "ready"
        ? state
        : { ...state, resolved: { status: "loading" } };
    case "resolvedLoaded":
      return { ...state, resolved: { status: "ready", ...event.resolved } };
    case "resolvedFailed":
      // A failed refresh keeps what the section already shows.
      return state.resolved.status === "ready"
        ? state
        : { ...state, resolved: { status: "error" } };
    case "resolvedToggle":
      return { ...state, resolvedOpen: event.open ?? !state.resolvedOpen };
    case "resolvedActionPending":
      return {
        ...state,
        resolvedActions: {
          ...state.resolvedActions,
          [event.key]: { status: "pending", verb: "undo" }
        }
      };
    case "resolvedActionRefused":
      return {
        ...state,
        resolvedActions: {
          ...state.resolvedActions,
          [event.key]: {
            status: "refused",
            message: event.message,
            ...(event.params ? { params: event.params } : {})
          }
        }
      };
    case "resolvedActionDone":
      return { ...state, resolvedActions: without(state.resolvedActions, event.key) };
    case "announce":
      return { ...state, announcement: event.announcement, announcementParams: event.params ?? {} };
  }
}
