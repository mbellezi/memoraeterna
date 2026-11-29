import {
  formatObjectAddress,
  type ObjectLocateInput,
  type ObjectLocateResult,
  type TopicNotes,
  type TopicNotesInput,
  type TopicPath,
  type TopicReembedInput,
  type TopicReembedResult,
  type TopicTree,
  type TopicsChangedEvent,
  type TopicsStatus
} from "@app/domain";
import type { AppEventOf } from "../../../shared/app-events";
import { subscribeAppEvent, type AppEventApi } from "../../lib/app-events";
import {
  appendNodes,
  ancestorsToOpen,
  branchDataFromTree,
  branchKeyOf,
  emptyBranch,
  hasChange,
  isStaleCursor,
  leafRowKey,
  leafWindow,
  mergeChange,
  navLimits,
  noChange,
  rootBranchKey,
  topicKey,
  touchedBranches,
  unreadOpenTopics,
  unsortedKey,
  visibleBranchKeys,
  withItemsPage,
  type Branch,
  type BranchData,
  type LeafFocus,
  type PendingChange,
  type PlaceEntry
} from "./topic-navigation";
import { loadPlaces, type PlacesApi, type ResolvedTopic } from "./topic-places";
import type { ReembedState } from "./topic-status";

/** What the navigator reads and does; the container binds it to `window.app`. */
export interface NavigatorApi extends PlacesApi {
  notes(input: TopicNotesInput): Promise<TopicNotes | null>;
  status(): Promise<TopicsStatus>;
  reembed(input: TopicReembedInput): Promise<TopicReembedResult>;
  /** Where an object is (`objects.locate`); absent, the tree follows topics only. */
  locate?(input: ObjectLocateInput): Promise<ObjectLocateResult | null>;
}

/** A note or source the tree can follow. */
export interface FollowedLeaf {
  kind: LeafFocus["kind"];
  id: string;
}

/**
 * The topic a located object is placed in: the deepest topic of its primary path. The path's first
 * topic is the tree's root, so an object placed only there (one that waits for a place) has none.
 */
export function placedTopicOf(located: ObjectLocateResult | null): string | null {
  if (!located) return null;
  let at = -1;
  located.primaryPath.forEach((entry, index) => {
    if (entry.kind === "topic") at = index;
  });
  return at > 0 ? (located.primaryPath[at]?.id ?? null) : null;
}

/**
 * The leaves that can stand for a followed object in its topic's list, the object itself first. A
 * source that is a part of another (a division of a paper: its sections, a passage's chunk) is
 * placed by its root source (`objects.locate`'s source chain after the topic), and the tree lists
 * the root: so the part, then each source above it, nearest first.
 */
export function leafCandidates(
  leaf: FollowedLeaf,
  located: ObjectLocateResult | null
): FollowedLeaf[] {
  const candidates: FollowedLeaf[] = [leaf];
  if (leaf.kind !== "source" || !located) return candidates;
  const chain = located.primaryPath.filter((entry) => entry.kind === "source");
  for (const entry of chain.reverse())
    if (entry.id !== leaf.id) candidates.push({ kind: "source", id: entry.id });
  return candidates;
}

export interface PlacesState {
  phase: "loading" | "ready" | "error";
  pinned: PlaceEntry[];
  recents: PlaceEntry[];
}

export interface NavigatorSnapshot {
  branches: ReadonlyMap<string, Branch>;
  /** Open topics (by ID) and the Unsorted group. */
  expanded: ReadonlySet<string>;
  places: PlacesState;
  status: TopicsStatus | null;
  reembed: ReembedState;
  /** A row to scroll into view; `token` changes for every request, even for the same row. */
  reveal: { key: string; token: number } | null;
  /** The note or source open in the top panel and the topic it is placed in: the tree follows it. */
  focus: LeafFocus | null;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Pages looked through to find a topic that is being revealed. */
const revealPages = 6;
/** Page reads that may be needed to get past the leaves already shown. */
const itemPageReads = 4;
/**
 * How long `object.changed` events are gathered before the branches in view are read again: an
 * import sends hundreds a second and a note's autosave one at a time, and the counts only need to
 * agree with the strip's once the burst settles.
 */
export const objectChangeDebounceMs = 300;
/**
 * The longest the first event of a burst waits before the read: a burst whose gaps stay under the
 * debounce (an import's steady stream) would otherwise starve the refresh for as long as it lasts.
 */
export const objectChangeMaxWaitMs = 2000;

/**
 * The navigator's state and its loading, without React: branches of the tree read on demand, the
 * open topics, Pinned and Recents, and the engine's status. Nothing is read while the Wiki is
 * hidden, a pushed change touches only the branches that show the topics it names, and answers that
 * were overtaken by a newer read of the same branch are dropped. Views subscribe (`useSyncExternalStore`).
 */
export class TopicNavigatorStore {
  private snap: NavigatorSnapshot = {
    branches: new Map(),
    expanded: new Set(),
    places: { phase: "loading", pinned: [], recents: [] },
    status: null,
    reembed: "idle",
    reveal: null,
    focus: null
  };
  private readonly listeners = new Set<() => void>();
  private readonly counters = new Map<string, number>();
  private readonly loads = new Map<string, Promise<void>>();
  private readonly resolved = new Map<string, ResolvedTopic | null>();
  private active = false;
  private started = false;
  private pending: PendingChange = noChange;
  private historyDirty = false;
  private flushing = false;
  private flushAgain = false;
  private placesRequest = 0;
  private statusRequest = 0;
  private revealToken = 0;
  private followToken = 0;
  /** The note or source the tree follows, and whether the last follow found its place. */
  private followed: FollowedLeaf | null = null;
  private followedPlaced = false;
  /** The topic the last follow found for the followed object (null: placed nowhere yet). */
  private followedTopic: string | null = null;
  /** `object.changed` events were gathered and the branches in view are to be read again. */
  private objectsDirty = false;
  private objectsTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the first event of the burst now gathered arrived (`Date.now()`). */
  private objectsSince = 0;
  /**
   * Topics a follow opened, not the person: only these may a follow close again, whichever follow
   * opened them (a later one may land while an earlier one still reads the leaves).
   */
  private readonly followOpened = new Set<string>();
  /** The topic open in the top panel, as `reveal(…, { open })` last opened it. */
  private openTopic: string | null = null;
  /** The person closed the open topic's branch: it is not opened again while it stays the open one. */
  private openHeldClosed = false;

  constructor(private readonly api: NavigatorApi) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly getSnapshot = () => this.snap;

  // -------------------------------------------------------------------------
  // Visibility

  /** A hidden navigator reads nothing; shown again it reads what was pushed meanwhile. */
  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    if (!active) {
      this.clearObjectsTimer();
      return;
    }
    if (!this.started) {
      this.started = true;
      void this.loadBranch(null, "load");
      void this.loadPlaces();
      void this.loadStatus();
      return;
    }
    // A failed load stays visible and is read again; a good one is refreshed in place.
    const root = this.snap.branches.get(rootBranchKey);
    if (!root || root.phase === "error") void this.loadBranch(null, "load");
    if (this.snap.places.phase === "error") void this.loadPlaces();
    void this.loadStatus();
    if (hasChange(this.pending) || this.historyDirty || this.objectsDirty) void this.flush();
  }

  /** The tree changed (pushed after a change-set commits). */
  handleChanged(event: Pick<TopicsChangedEvent, "topicIds">) {
    if (!this.started) return;
    this.pending = mergeChange(this.pending, event);
    if (this.active) void this.flush();
  }

  /**
   * A note or a topic was made or removed (`object.changed`, the event the Source panel's strip reads
   * its placed count on): the branches in view are read again once the burst settles
   * ({@link objectChangeDebounceMs}), so the tree's counts and the strip's agree. Edits of a note's
   * own text change nothing the tree draws, and other kinds neither. This never moves the tree: it
   * does not follow, scroll or open anything (the tree's own pushes do that).
   */
  handleObjectChanged(event: AppEventOf<"object.changed">) {
    if (!this.started) return;
    const drawn =
      "overflow" in event
        ? event.kinds.some((kind) => kind === "note" || kind === "topic")
        : event.refs.some(
            (ref) => ref.kind === "topic" || (ref.kind === "note" && ref.change !== "updated")
          );
    if (!drawn) return;
    const now = Date.now();
    if (!this.objectsDirty) this.objectsSince = now;
    this.objectsDirty = true;
    // Trailing debounce, capped: the read comes `objectChangeDebounceMs` after the last event, and
    // never later than `objectChangeMaxWaitMs` after the first.
    const wait = Math.min(objectChangeDebounceMs, this.objectsSince + objectChangeMaxWaitMs - now);
    if (this.objectsTimer !== null) clearTimeout(this.objectsTimer);
    this.objectsTimer = setTimeout(
      () => {
        this.objectsTimer = null;
        if (this.active) void this.flush();
      },
      Math.max(0, wait)
    );
  }

  private clearObjectsTimer() {
    if (this.objectsTimer !== null) clearTimeout(this.objectsTimer);
    this.objectsTimer = null;
  }

  /** The navigator is gone: nothing is read after it, and no timer outlives it. */
  dispose() {
    this.clearObjectsTimer();
    this.objectsDirty = false;
    this.active = false;
  }

  /** The view history changed: Pinned and Recents are read again. */
  handleHistoryChanged() {
    if (!this.started) return;
    this.historyDirty = true;
    if (this.active) void this.flush();
  }

  // -------------------------------------------------------------------------
  // The tree

  /** The person opens a branch (a click, the arrow keys, a hoist): no follow closes it again. */
  expand(key: string) {
    this.followOpened.delete(key);
    if (key === this.openTopic) this.openHeldClosed = false;
    this.open(key);
  }

  /** The person closes a branch: the open topic's stays closed while it is the open one. */
  collapse(key: string) {
    this.followOpened.delete(key);
    if (key === this.openTopic) this.openHeldClosed = true;
    this.close(key);
  }

  toggle(key: string) {
    if (this.snap.expanded.has(key)) this.collapse(key);
    else this.expand(key);
  }

  collapseAll() {
    this.followOpened.clear();
    if (this.openTopic !== null && this.snap.expanded.has(this.openTopic))
      this.openHeldClosed = true;
    if (this.snap.expanded.size === 0) return;
    this.update({ expanded: new Set() });
  }

  /** Opens a branch for the navigator itself (a reveal, a follow), not for the person. */
  private open(key: string) {
    if (this.snap.expanded.has(key)) return;
    this.update({ expanded: new Set([...this.snap.expanded, key]) });
    if (key !== unsortedKey) this.loadMissing();
  }

  private close(key: string) {
    if (!this.snap.expanded.has(key)) return;
    const expanded = new Set(this.snap.expanded);
    expanded.delete(key);
    this.update({ expanded });
  }

  /** Reads a branch again after it failed. */
  retryBranch(parentId: string | null) {
    void this.loadBranch(parentId, "load");
  }

  retryPlaces() {
    void this.loadPlaces();
  }

  /** The next page of a topic's subtopics. */
  async loadMoreTopics(parentId: string | null): Promise<void> {
    const key = branchKeyOf(parentId);
    const branch = this.snap.branches.get(key);
    const cursor = branch?.data?.nextCursor;
    if (!branch || !cursor || branch.moreTopics === "loading") return;
    this.setBranch(key, { ...branch, moreTopics: "loading" });
    const request = this.begin(key);
    try {
      const tree = await this.api.tree({
        parentId,
        cursor,
        limit: navLimits.children,
        includeItems: false,
        itemLimit: 0
      });
      if (!this.current(key, request)) return;
      const latest = this.snap.branches.get(key);
      if (tree === null) return this.branchGone(parentId);
      if (!latest?.data) return;
      this.setBranch(key, { ...latest, data: appendNodes(latest.data, tree), moreTopics: "idle" });
      this.loadMissing();
    } catch (error) {
      if (!this.current(key, request)) return;
      // A cursor the tree has moved past is not retried: the branch is read again from the start.
      if (isStaleCursor(error)) return void this.loadBranch(parentId, "refresh");
      const latest = this.snap.branches.get(key);
      if (latest) this.setBranch(key, { ...latest, moreTopics: "error" });
    }
  }

  /** More leaves of a topic (or of the Unsorted group, `parentId` null). */
  async loadMoreItems(parentId: string | null): Promise<void> {
    const key = branchKeyOf(parentId);
    const branch = this.snap.branches.get(key);
    const start = branch?.data;
    if (!branch || !start || start.moreItems <= 0 || branch.moreItems === "loading") return;
    this.setBranch(key, { ...branch, moreItems: "loading" });
    const request = this.begin(key);
    try {
      let data = start;
      let cursor = start.itemsCursor;
      let first = cursor === null;
      for (let read = 0; read < itemPageReads; read += 1) {
        const page = await this.api.notes({
          id: start.parent.id,
          scope: "direct",
          kind: "all",
          limit: navLimits.page,
          ...(cursor ? { cursor } : {})
        });
        if (!this.current(key, request)) return;
        if (page === null) return this.branchGone(parentId);
        const next = withItemsPage(data, page, first);
        const grew = next.items.length > data.items.length;
        data = next;
        cursor = page.nextCursor;
        first = false;
        if (grew || cursor === null) break;
      }
      const latest = this.snap.branches.get(key);
      if (latest) this.setBranch(key, { ...latest, data, moreItems: "idle" });
    } catch (error) {
      if (!this.current(key, request)) return;
      if (isStaleCursor(error)) return void this.loadBranch(parentId, "refresh");
      const latest = this.snap.branches.get(key);
      if (latest) this.setBranch(key, { ...latest, moreItems: "error" });
    }
  }

  /**
   * Opens the path to a topic so its row exists, then asks the view to scroll to it. Gives up
   * quietly when the topic is gone or sits beyond the pages looked through.
   */
  async reveal(topicId: string, options: { open?: boolean } = {}): Promise<void> {
    const resolvedId = await this.openPathTo(topicId);
    if (resolvedId === null) return;
    // The open topic's own branch opens too, as a click on its row opens it, unless the person
    // closed it while it was already the open one (the navigator shown again does not undo that).
    if (options.open) {
      if (resolvedId !== this.openTopic) {
        this.openTopic = resolvedId;
        this.openHeldClosed = false;
      }
      if (!this.openHeldClosed) this.open(resolvedId);
    }
    this.update({ reveal: { key: topicKey(resolvedId), token: (this.revealToken += 1) } });
  }

  /**
   * The tree follows the note or source open in the top panel (design record 5.3): it finds the
   * topic the object is placed in, opens the path to it and the topic itself, reads its leaves until
   * the object is among them, and asks the view to scroll to its row. The rows draw a window around
   * it (`focus`). Null, or an object placed nowhere yet, follows nothing.
   */
  async follow(leaf: FollowedLeaf | null, again = false): Promise<void> {
    const token = (this.followToken += 1);
    const locate = this.api.locate;
    const before = { placed: this.followedPlaced, topic: this.followedTopic };
    this.followed = leaf;
    this.followedPlaced = false;
    this.followedTopic = null;
    if (leaf === null || !this.started || !locate) {
      if (this.snap.focus !== null) this.update({ focus: null });
      return;
    }
    let located: ObjectLocateResult | null;
    try {
      located = await locate({ address: formatObjectAddress(leaf) });
    } catch {
      located = null;
    }
    const topicId = placedTopicOf(located);
    if (token !== this.followToken) return;
    this.followedTopic = topicId;
    // A follow again (a pushed change) that finds the object where it was changes nothing: the row
    // stays marked, and no scroll, no opened branch and no closed ancestor comes of it.
    if (again && before.placed && topicId !== null && topicId === before.topic) {
      this.followedPlaced = true;
      return;
    }
    const resolvedId = topicId === null ? null : await this.openPathTo(topicId);
    if (token !== this.followToken) return;
    this.followedPlaced = resolvedId !== null;
    if (resolvedId === null) {
      if (this.snap.focus !== null) this.update({ focus: null });
      return;
    }
    // What the topic's list shows once the mark moves: a list the person already sees stays as it is
    // (F7 finding 10); only a topic the follow opens itself shows the window around the object.
    const shownBefore = this.snap.expanded.has(resolvedId);
    const previous = this.snap.focus;
    const focusOn = (target: { kind: "note" | "source"; id: string }): LeafFocus => {
      const at: LeafFocus = { topicId: resolvedId, kind: target.kind, id: target.id };
      const around = keptWindow(previous, at, this.snap.branches.get(resolvedId)?.data ?? null);
      if (around !== undefined) return { ...at, around };
      return shownBefore && previous?.topicId !== resolvedId ? { ...at, around: null } : at;
    };
    this.update({ focus: focusOn(leaf) });
    if (!this.snap.expanded.has(resolvedId)) {
      this.followOpened.add(resolvedId);
      this.open(resolvedId);
    }
    const listed = await this.listLeaf(resolvedId, leafCandidates(leaf, located));
    if (token !== this.followToken) return;
    if (listed) {
      // The row that stands for the object: itself, or the source it is a part of.
      this.update({
        focus: focusOn(listed),
        reveal: { key: leafRowKey(resolvedId, listed), token: (this.revealToken += 1) }
      });
      return;
    }
    // Not among the topic's leaves: the topic is shown where it is, not opened on a list of leaves
    // in which nothing is marked (gate U2, 11-17).
    // Only a branch a follow opened is closed: never one the person opened meanwhile.
    if (this.followOpened.delete(resolvedId)) this.close(resolvedId);
    this.update({ reveal: { key: topicKey(resolvedId), token: (this.revealToken += 1) } });
  }

  /**
   * Reads a topic's leaves, a page at a time, until one of the candidates is among them; the
   * listed leaf of the first candidate found, the deepest first.
   */
  private async listLeaf(topicId: string, candidates: readonly FollowedLeaf[]) {
    const find = () => {
      const items = this.snap.branches.get(topicId)?.data?.items ?? [];
      for (const candidate of candidates) {
        const item = items.find((leaf) => leaf.kind === candidate.kind && leaf.id === candidate.id);
        if (item) return item;
      }
      return null;
    };
    for (let page = 0; page < revealPages; page += 1) {
      await this.loads.get(topicId);
      const data = this.snap.branches.get(topicId)?.data;
      if (!data) return null;
      const found = find();
      if (found || data.moreItems <= 0) return found;
      await this.loadMoreItems(topicId);
    }
    return find();
  }

  /**
   * Opens the path to a topic so its row exists. Gives up quietly (null) when the topic is gone or
   * sits beyond the pages looked through; otherwise the live topic's ID.
   */
  private async openPathTo(topicId: string): Promise<string | null> {
    if (!this.started) return null;
    let path: TopicPath | null;
    try {
      path = await this.api.path({ id: topicId });
    } catch {
      return null;
    }
    if (!path) return null;
    await this.loads.get(rootBranchKey);
    const rootId =
      this.snap.branches.get(rootBranchKey)?.data?.parent.id ?? path.path[0]?.id ?? null;
    let parentKey = rootBranchKey;
    for (const id of [...ancestorsToOpen(path.path, rootId), path.resolvedId]) {
      if (!(await this.ensureListed(parentKey, id))) return null;
      if (id === path.resolvedId) break;
      this.open(id);
      await this.loads.get(id);
      parentKey = id;
    }
    return path.resolvedId;
  }

  // -------------------------------------------------------------------------
  // The status line

  askReembed() {
    if (this.snap.reembed === "idle" || this.snap.reembed === "failed") {
      this.update({ reembed: "confirming" });
    }
  }

  cancelReembed() {
    if (this.snap.reembed === "confirming") this.update({ reembed: "idle" });
  }

  async confirmReembed(): Promise<void> {
    if (this.snap.reembed !== "confirming") return;
    this.update({ reembed: "working" });
    try {
      await this.api.reembed({ confirm: true });
      this.update({ reembed: "queued" });
      void this.loadStatus();
    } catch {
      this.update({ reembed: "failed" });
    }
  }

  // -------------------------------------------------------------------------
  // Loading

  private loadBranch(parentId: string | null, how: "load" | "refresh"): Promise<void> {
    const promise = this.readBranch(parentId, how);
    this.loads.set(branchKeyOf(parentId), promise);
    return promise;
  }

  private async readBranch(parentId: string | null, how: "load" | "refresh"): Promise<void> {
    const key = branchKeyOf(parentId);
    const request = this.begin(key);
    const previous = this.snap.branches.get(key);
    const kept = previous?.data ?? null;
    // A refresh keeps what is shown, the root's "being prepared" line or empty box included.
    const shown = previous !== undefined && (kept !== null || previous.phase === "ready");
    if (how === "load" || !shown) this.setBranch(key, emptyBranch("loading", kept));
    // A refresh asks for as much as is shown, so open pages and peeked leaves do not shrink.
    const limit = kept
      ? clamp(kept.nodes.length, navLimits.children, navLimits.childrenMax)
      : navLimits.children;
    const itemLimit = kept
      ? clamp(kept.items.length, navLimits.peek, navLimits.peekMax)
      : navLimits.peek;
    let tree: TopicTree | null;
    try {
      tree = await this.api.tree({ parentId, limit, includeItems: true, itemLimit });
    } catch {
      if (!this.current(key, request)) return;
      // A refresh that failed keeps showing what is there; a load that failed says so.
      this.setBranch(
        key,
        how === "refresh" && previous && shown
          ? { ...previous, phase: "ready" }
          : emptyBranch("error", kept)
      );
      return;
    }
    if (!this.current(key, request)) return;
    if (tree === null) return this.branchGone(parentId);
    if (kept && tree.generation < kept.generation) {
      // Older than what is shown: a later read already landed.
      this.setBranch(key, { ...(previous ?? emptyBranch("ready")), phase: "ready", data: kept });
      return;
    }
    this.setBranch(key, emptyBranch("ready", branchDataFromTree(tree)));
    this.loadMissing();
  }

  /** The tree answered "nothing here": the root has no tree yet; a topic left the tree. */
  private branchGone(parentId: string | null) {
    if (parentId === null) {
      this.setBranch(rootBranchKey, emptyBranch("ready"));
      return;
    }
    const branches = new Map(this.snap.branches);
    branches.delete(parentId);
    const expanded = new Set(this.snap.expanded);
    expanded.delete(parentId);
    this.update({ branches, expanded });
    this.pending = mergeChange(this.pending, { topicIds: null });
    if (this.active) void this.flush();
  }

  /** Open topics that are on screen but not read yet are read now. */
  private loadMissing() {
    for (const id of unreadOpenTopics(this.snap.branches, this.snap.expanded)) {
      void this.loadBranch(id, "load");
    }
  }

  private async ensureListed(parentKey: string, id: string): Promise<boolean> {
    for (let page = 0; page < revealPages; page += 1) {
      await this.loads.get(parentKey);
      const data = this.snap.branches.get(parentKey)?.data;
      if (!data) return false;
      if (data.nodes.some((node) => node.id === id)) return true;
      if (!data.nextCursor) return false;
      await this.loadMoreTopics(parentKey === rootBranchKey ? null : parentKey);
    }
    return false;
  }

  /**
   * Applies what was pushed: visible branches that show a changed topic are read again, hidden
   * ones are dropped (read when opened), and the places and the status follow. One run at a time;
   * a change that arrives meanwhile makes one more.
   */
  private async flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.flushAgain = false;
        const change = this.pending;
        const historyDirty = this.historyDirty;
        const objectsDirty = this.objectsDirty;
        this.pending = noChange;
        this.historyDirty = false;
        this.objectsDirty = false;
        // The branches in view are read again for a tree push and for a settled burst of object
        // changes; only the tree's own push may move the followed row.
        const refresh = objectsDirty ? mergeChange(change, { topicIds: null }) : change;
        const work: Promise<unknown>[] = [];
        if (hasChange(refresh)) {
          work.push(this.refreshBranches(refresh));
          work.push(this.loadStatus());
        }
        if (this.invalidatePlaces(change) || historyDirty) work.push(this.loadPlaces());
        await Promise.all(work);
        // The followed object's place changed (a first import places its source while the person
        // reads it): the tree follows it again, so the open source is current in the tree.
        if (this.followed !== null && hasChange(change) && this.followedMoved(change))
          await this.follow(this.followed, true);
      } while (this.flushAgain && this.active);
    } finally {
      this.flushing = false;
    }
  }

  /**
   * Whether a tree change may have moved the followed object: it was placed nowhere yet, or the
   * change names the topic that holds it. A broad change (`all`) moves only an object that has no
   * place yet.
   */
  private followedMoved(change: PendingChange): boolean {
    if (!this.followedPlaced) return true;
    const held = this.snap.focus?.topicId;
    return !change.all && held !== undefined && change.ids.has(held);
  }

  private async refreshBranches(change: PendingChange): Promise<void> {
    const touched = touchedBranches(this.snap.branches, change);
    if (touched.length === 0) return;
    const visible = visibleBranchKeys(this.snap.branches, this.snap.expanded);
    const hidden = touched.filter((key) => !visible.has(key));
    if (hidden.length > 0) {
      const branches = new Map(this.snap.branches);
      for (const key of hidden) branches.delete(key);
      this.update({ branches });
    }
    await Promise.all(
      touched
        .filter((key) => visible.has(key))
        .map((key) => this.loadBranch(key === rootBranchKey ? null : key, "refresh"))
    );
  }

  /** Forgets the cached topics a change touches; true when a list shown has to be built again. */
  private invalidatePlaces(change: PendingChange): boolean {
    let stale = false;
    for (const [id, topic] of this.resolved) {
      if (change.all || change.ids.has(id) || (topic !== null && change.ids.has(topic.id))) {
        this.resolved.delete(id);
        stale = true;
      }
    }
    return stale;
  }

  private async loadPlaces(): Promise<void> {
    const request = (this.placesRequest += 1);
    if (this.snap.places.phase !== "ready") {
      this.update({ places: { phase: "loading", pinned: [], recents: [] } });
    }
    try {
      const places = await loadPlaces(this.api, this.resolved);
      if (request !== this.placesRequest) return;
      this.update({ places: { phase: "ready", ...places } });
    } catch {
      if (request !== this.placesRequest) return;
      // A list that was shown stays; a first load that failed says so.
      if (this.snap.places.phase !== "ready") {
        this.update({ places: { phase: "error", pinned: [], recents: [] } });
      }
    }
  }

  private async loadStatus(): Promise<void> {
    const request = (this.statusRequest += 1);
    try {
      const status = await this.api.status();
      if (request !== this.statusRequest) return;
      // Once the model is no longer a problem, the re-embedding offer starts over.
      const settled = status.blocked !== "space_changed" ? "idle" : this.snap.reembed;
      this.update({ status, reembed: settled });
    } catch {
      // The status line is informative only; the last one stays.
    }
  }

  // -------------------------------------------------------------------------
  // State

  private begin(key: string): number {
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }

  private current(key: string, request: number): boolean {
    return this.counters.get(key) === request;
  }

  private setBranch(key: string, branch: Branch) {
    const branches = new Map(this.snap.branches);
    branches.set(key, branch);
    this.update({ branches });
  }

  private update(patch: Partial<NavigatorSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * The pushes the navigator keeps: the tree's commits and the view history's changes. The store
 * holds them while the Wiki is hidden and applies them when it is shown again.
 */
export function followNavigatorEvents(
  api: () => AppEventApi | undefined,
  store: Pick<TopicNavigatorStore, "handleChanged" | "handleHistoryChanged" | "handleObjectChanged">
): () => void {
  const offTopics = subscribeAppEvent(true, api, "tree.changed", (event) =>
    store.handleChanged(event)
  );
  // The event that moves the Source panel's strip ("Na árvore 51 colocadas") moves the tree's counts
  // too, so the two read one placed count (eighth reading).
  const offObjects = subscribeAppEvent(true, api, "object.changed", (event) =>
    store.handleObjectChanged(event)
  );
  const offHistory = subscribeAppEvent(true, api, "view.changed", () =>
    store.handleHistoryChanged()
  );
  return () => {
    offTopics();
    offObjects();
    offHistory();
  };
}

/**
 * The window a switch of the open object keeps in the same topic (F7 finding 10): no window stays
 * none; a window stays where it is while the new object is one of its leaves. Undefined when the
 * switch keeps nothing (another topic, or the object outside the window): the window is cut anew.
 */
export function keptWindow(
  previous: LeafFocus | null,
  next: LeafFocus,
  data: BranchData | null
): LeafFocus["around"] | undefined {
  if (previous === null || previous.topicId !== next.topicId) return undefined;
  if (previous.around === null) return null;
  const anchor = previous.around ?? { kind: previous.kind, id: previous.id };
  if (!data) return undefined;
  const shown = leafWindow(
    data.items,
    next.topicId,
    { ...previous, around: anchor },
    data.parent.directItems
  );
  if (!shown.windowed) return undefined;
  const inside = shown.items.some((leaf) => leaf.kind === next.kind && leaf.id === next.id);
  if (!inside) return undefined;
  return anchor.kind === next.kind && anchor.id === next.id ? undefined : anchor;
}
