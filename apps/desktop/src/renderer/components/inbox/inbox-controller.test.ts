import { describe, expect, it, vi } from "vitest";

import {
  inboxKinds,
  type ChangesDiff,
  type InboxActInput,
  type InboxActResult,
  type InboxCounts,
  type InboxItem,
  type InboxList,
  type InboxListInput,
  type InboxResolved,
  type InboxResolvedInput,
  type NotePage,
  type RelationExplainOutcome
} from "@app/domain";
import { createTranslator } from "@app/i18n";

import type { AppEventHandler } from "../../../shared/app-events";
import {
  countsOf,
  emptyResolved,
  item,
  page,
  resolvedToday,
  topicDiff,
  uuid
} from "./inbox-fixtures";
import {
  blockerMessages,
  doneMessage,
  InboxController,
  inboxErrorMessage,
  whyAfter,
  type InboxApi
} from "./inbox-controller";
import { keyOf } from "./inbox-state";

type Listener = AppEventHandler<"inbox.changed">;
type DeltaListener = AppEventHandler<"explanation.delta">;
type ExplainInput = { relationId: string; requestId?: string };

/** The part of a note's page the Inbox reads: what the note says. */
const notePage = (noteId: string, text: { idea?: string; body?: string } = {}): NotePage =>
  ({
    note: {
      id: noteId,
      ideaStatement: text.idea ?? `Idea of ${noteId}`,
      bodyMarkdown: text.body ?? `Idea of ${noteId}\n\nThe whole text of ${noteId}.`,
      language: "en"
    }
  }) as NotePage;

const explanation = (relationId: string, text = "They rest on the same finding.") => ({
  relationId,
  text,
  writtenBy: "writer-model",
  writtenAt: "2026-10-24T07:00:00.000Z"
});

interface Harness {
  controller: InboxController;
  api: {
    list: ReturnType<typeof vi.fn<(input?: InboxListInput) => Promise<InboxList>>>;
    counts: ReturnType<typeof vi.fn<() => Promise<InboxCounts>>>;
    act: ReturnType<typeof vi.fn<(input: InboxActInput) => Promise<InboxActResult>>>;
    resolved: ReturnType<typeof vi.fn<(input: InboxResolvedInput) => Promise<InboxResolved>>>;
    diff: ReturnType<
      typeof vi.fn<(input: { kind: string; id: string }) => Promise<ChangesDiff | null>>
    >;
    notePage: ReturnType<typeof vi.fn<(input: { noteId: string }) => Promise<NotePage | null>>>;
    explain: ReturnType<
      typeof vi.fn<(input: ExplainInput) => Promise<RelationExplainOutcome | null>>
    >;
    cancelExplain: ReturnType<typeof vi.fn<(input: ExplainInput) => Promise<boolean>>>;
  };
  items: InboxItem[];
  emit(counts: InboxCounts): void;
  /** A piece of an explanation as it is written, on the bus. */
  delta(event: { requestId: string; relationId: string; text: string }): void;
  listening(): boolean;
  /** Whether the controller follows the explanation's pieces now. */
  followingDeltas(): boolean;
}

function harness(
  initial: InboxItem[] = [item("review"), item("duplicate")],
  deps: { whyDwellMs?: number } = {}
): Harness {
  const state = { items: initial };
  let listener: Listener | null = null;
  let deltaListener: DeltaListener | null = null;
  let requests = 0;
  const api = {
    list: vi.fn<(input?: InboxListInput) => Promise<InboxList>>(async (input) =>
      page(state.items.filter((entry) => !input?.kinds || input.kinds.includes(entry.kind)))
    ),
    counts: vi.fn<() => Promise<InboxCounts>>(async () => countsOf(state.items)),
    act: vi.fn<(input: InboxActInput) => Promise<InboxActResult>>(async () => ({
      status: "done",
      undoable: false
    })),
    resolved: vi.fn<(input: InboxResolvedInput) => Promise<InboxResolved>>(async () =>
      emptyResolved()
    ),
    diff: vi.fn<
      (input: {
        kind: string;
        id: string;
        includeSiblings?: boolean;
      }) => Promise<ChangesDiff | null>
    >(async () => topicDiff()),
    notePage: vi.fn<(input: { noteId: string }) => Promise<NotePage | null>>(async ({ noteId }) =>
      notePage(noteId)
    ),
    explain: vi.fn<(input: ExplainInput) => Promise<RelationExplainOutcome | null>>(
      async ({ relationId }) => explanation(relationId)
    ),
    cancelExplain: vi.fn<(input: ExplainInput) => Promise<boolean>>(async () => true)
  };
  const fake: InboxApi = {
    inbox: { list: api.list, counts: api.counts, act: api.act, resolved: api.resolved },
    changes: { diff: api.diff as InboxApi["changes"]["diff"] },
    notes: { page: api.notePage as InboxApi["notes"]["page"] },
    relations: {
      explain: api.explain as InboxApi["relations"]["explain"],
      cancelExplain: api.cancelExplain as InboxApi["relations"]["cancelExplain"]
    },
    onAppEvent: ((type: string, handler: Listener | DeltaListener) => {
      if (type === "inbox.changed") {
        listener = handler as Listener;
        return () => {
          listener = null;
        };
      }
      deltaListener = handler as DeltaListener;
      return () => {
        if (deltaListener === handler) deltaListener = null;
      };
    }) as InboxApi["onAppEvent"]
  };
  const controller = new InboxController({
    api: () => fake,
    pageSize: 2,
    // No dwell unless a test asks for one: the explanation is asked for as the item is selected.
    whyDwellMs: deps.whyDwellMs ?? 0,
    requestId: () => uuid(7000 + ++requests)
  });
  return {
    controller,
    api,
    get items() {
      return state.items;
    },
    set items(next: InboxItem[]) {
      state.items = next;
    },
    emit: (counts) => listener?.({ type: "inbox.changed", ...counts }),
    delta: (event) => deltaListener?.({ type: "explanation.delta", ...event }),
    listening: () => listener !== null,
    followingDeltas: () => deltaListener !== null
  } as Harness;
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const t = createTranslator("en");

async function shown(h: Harness): Promise<void> {
  h.controller.show(true);
  await settle();
}

describe("showing the Inbox", () => {
  it("reads the first page and the counts once, and selects the first item", async () => {
    const h = harness();
    h.controller.show(true);
    expect(h.controller.getSnapshot().load).toEqual({ status: "loading" });
    await settle();
    const state = h.controller.getSnapshot();
    expect(state.load).toEqual({ status: "ready" });
    expect(state.items.map((entry) => entry.kind)).toEqual(["review", "duplicate"]);
    expect(state.selectedKey).toBe(keyOf(state.items[0]!));
    expect(state.counts?.total).toBe(2);
    expect(h.api.list).toHaveBeenCalledTimes(1);
    expect(h.api.list).toHaveBeenCalledWith({ limit: 2 });
    expect(h.api.counts).toHaveBeenCalledTimes(1);
    expect(h.api.act).not.toHaveBeenCalled();
    // Showing it again with the same state reads nothing more.
    h.controller.show(true);
    await settle();
    expect(h.api.list).toHaveBeenCalledTimes(1);
  });

  it("loads nothing and listens to nothing while hidden", async () => {
    const h = harness();
    h.controller.show(false);
    await settle();
    expect(h.api.list).not.toHaveBeenCalled();
    expect(h.listening()).toBe(false);
    await shown(h);
    expect(h.listening()).toBe(true);
    h.controller.show(false);
    expect(h.listening()).toBe(false);
  });

  it("refreshes in place when shown again after a good load", async () => {
    const h = harness();
    await shown(h);
    const before = h.controller.getSnapshot();
    h.controller.show(false);
    h.items = [...h.items, item("budget")];
    h.controller.show(true);
    // What is on screen stays while the new read is in flight.
    expect(h.controller.getSnapshot().load.status).toBe("ready");
    expect(h.controller.getSnapshot().items).toEqual(before.items);
    await settle();
    expect(h.controller.getSnapshot().items).toHaveLength(3);
    expect(h.api.list).toHaveBeenCalledTimes(2);
  });

  it("shows an empty Inbox", async () => {
    const h = harness([]);
    await shown(h);
    expect(h.controller.getSnapshot()).toMatchObject({
      load: { status: "ready" },
      items: [],
      selectedKey: null
    });
  });

  it("keeps a failed load visible and retryable, then loads", async () => {
    const h = harness();
    h.api.list.mockRejectedValueOnce(new Error("down"));
    await shown(h);
    expect(h.controller.getSnapshot().load).toEqual({ status: "error" });
    // Shown again, a failed key is a normal load with its loading state.
    h.controller.show(false);
    h.api.list.mockRejectedValueOnce(new Error("down"));
    h.controller.show(true);
    expect(h.controller.getSnapshot().load).toEqual({ status: "loading" });
    await settle();
    expect(h.controller.getSnapshot().load).toEqual({ status: "error" });
    h.controller.retry();
    await settle();
    expect(h.controller.getSnapshot().load).toEqual({ status: "ready" });
  });

  it("keeps the list a silent refresh could not read again", async () => {
    const h = harness();
    await shown(h);
    h.controller.show(false);
    h.api.list.mockRejectedValueOnce(new Error("down"));
    h.controller.show(true);
    await settle();
    expect(h.controller.getSnapshot().load).toEqual({ status: "ready" });
    expect(h.controller.getSnapshot().items).toHaveLength(2);
  });

  it("does not retry while hidden", async () => {
    const h = harness();
    h.controller.retry();
    await settle();
    expect(h.api.list).not.toHaveBeenCalled();
  });
});

describe("following the Inbox", () => {
  it("takes the pushed counts and reads the list again, keeping the selection", async () => {
    const h = harness([item("review"), item("duplicate"), item("backlog")]);
    await shown(h);
    h.controller.command({ type: "move", delta: 1 });
    const selected = h.controller.getSnapshot().selectedKey;
    h.items = [item("duplicate"), item("backlog"), item("withdrawn")];
    h.emit(countsOf(h.items));
    expect(h.controller.getSnapshot().counts?.total).toBe(3);
    await settle();
    expect(h.api.list).toHaveBeenCalledTimes(2);
    expect(h.controller.getSnapshot().selectedKey).toBe(selected);
    expect(h.controller.getSnapshot().items.map((entry) => entry.kind)).toContain("withdrawn");
  });

  it("narrows to a kind or a risk and reads that list", async () => {
    const h = harness([item("review"), item("duplicate"), item("budget")]);
    await shown(h);
    h.controller.setFilter({ kind: "duplicate" });
    expect(h.controller.getSnapshot().load).toEqual({ status: "loading" });
    await settle();
    expect(h.api.list).toHaveBeenLastCalledWith({ kinds: ["duplicate"], limit: 2 });
    expect(h.controller.getSnapshot().items.map((entry) => entry.kind)).toEqual(["duplicate"]);
    h.controller.setFilter({ risk: "high" });
    await settle();
    expect(h.api.list).toHaveBeenLastCalledWith({ kinds: ["duplicate"], risk: "high", limit: 2 });
    h.controller.setFilter({ kind: null, risk: null });
    await settle();
    expect(h.api.list).toHaveBeenLastCalledWith({ limit: 2 });
    expect(h.controller.getSnapshot().items).toHaveLength(3);
  });

  it("drops an answer for a list the person already left", async () => {
    const h = harness([item("review"), item("duplicate")]);
    let release: (value: InboxList) => void = () => undefined;
    h.api.list.mockImplementationOnce(
      () => new Promise<InboxList>((resolve) => (release = resolve))
    );
    h.controller.show(true);
    h.controller.setFilter({ kind: "duplicate" });
    await settle();
    release(page([item("review")]));
    await settle();
    expect(h.controller.getSnapshot().items.map((entry) => entry.kind)).toEqual(["duplicate"]);
  });
});

describe("paging", () => {
  const many = Array.from({ length: 5 }, (_, index) =>
    item("duplicate", { id: uuid(100 + index) })
  );

  function paged(): Harness {
    const h = harness(many);
    h.api.list.mockImplementation(async (input) => {
      const start = input?.cursor ? Number(input.cursor) : 0;
      const end = start + (input?.limit ?? 2);
      return page(many.slice(start, end), end < many.length ? String(end) : null);
    });
    return h;
  }

  it("reads the next page when the selection reaches the last item loaded", async () => {
    const h = paged();
    await shown(h);
    expect(h.controller.getSnapshot()).toMatchObject({ nextCursor: "2" });
    // Moving onto the last item loaded reads the next page ahead of the person.
    h.controller.command({ type: "move", delta: 1 });
    await settle();
    expect(h.api.list).toHaveBeenCalledTimes(2);
    expect(h.api.list).toHaveBeenLastCalledWith({ cursor: "2", limit: 2 });
    expect(h.controller.getSnapshot().items).toHaveLength(4);
    h.controller.command({ type: "edge", to: "last" });
    await h.controller.loadMore();
    expect(h.controller.getSnapshot().items).toHaveLength(5);
    expect(h.controller.getSnapshot().nextCursor).toBeNull();
    await h.controller.loadMore();
    expect(h.api.list).toHaveBeenCalledTimes(3);
  });

  it("keeps the pages the person loaded, and the selection on its item, when a change arrives", async () => {
    const h = paged();
    await shown(h);
    await h.controller.loadMore();
    h.controller.command({ type: "edge", to: "last" });
    const selected = h.controller.getSnapshot().selectedKey;
    expect(selected).toBe(keyOf(many[3]!));
    const before = h.api.list.mock.calls.length;
    h.emit(countsOf(many));
    await settle();
    // The refresh reads the first page and the one after it again, not the first page alone.
    expect(h.api.list.mock.calls.slice(before).map(([input]) => input)).toEqual([
      { limit: 2 },
      { cursor: "2", limit: 2 }
    ]);
    expect(h.controller.getSnapshot().items).toHaveLength(4);
    expect(h.controller.getSnapshot().selectedKey).toBe(selected);
    expect(h.controller.getSnapshot().nextCursor).toBe("4");
  });

  it("does not read a page twice at once, and keeps what a failed page left", async () => {
    const h = paged();
    await shown(h);
    const calls = h.api.list.mock.calls.length;
    h.api.list.mockRejectedValueOnce(new Error("down"));
    const first = h.controller.loadMore();
    void h.controller.loadMore();
    await first;
    expect(h.api.list.mock.calls.length).toBe(calls + 1);
    expect(h.controller.getSnapshot()).toMatchObject({ moreFailed: true, loadingMore: false });
    expect(h.controller.getSnapshot().items).toHaveLength(2);
    await h.controller.loadMore();
    expect(h.controller.getSnapshot()).toMatchObject({ moreFailed: false });
    expect(h.controller.getSnapshot().items).toHaveLength(4);
  });
});

describe("every verb goes through inbox.act", () => {
  const cases: Array<[kind: (typeof inboxKinds)[number], verb: "apply" | "dismiss" | "retry"]> = [
    ["review", "apply"],
    ["review", "dismiss"],
    ["contradiction", "apply"],
    ["contradiction", "dismiss"],
    ["suggestion", "apply"],
    ["suggestion", "dismiss"],
    ["withdrawn", "apply"],
    ["withdrawn", "dismiss"],
    ["quarantined", "retry"],
    ["quarantined", "dismiss"],
    ["duplicate", "dismiss"],
    ["backlog", "apply"],
    ["backlog", "dismiss"],
    ["budget", "apply"],
    ["budget", "dismiss"]
  ];

  it.each(cases)("%s: %s", async (kind, verb) => {
    const target = item(kind);
    const h = harness([target, item("duplicate", { id: uuid(500) })]);
    await shown(h);
    await h.controller.act(verb);
    expect(h.api.act).toHaveBeenCalledWith({ kind, id: target.id, action: verb });
    const state = h.controller.getSnapshot();
    // The finished item leaves the list and the next one is selected.
    expect(state.items.map(keyOf)).not.toContain(keyOf(target));
    expect(state.selectedKey).not.toBe(keyOf(target));
    expect(state.announcement).toBe(doneMessage(kind, verb));
  });

  it("offers nothing on an Obsidian conflict and ignores a verb the item does not list", async () => {
    const h = harness([item("obsidian_conflict"), item("duplicate")]);
    await shown(h);
    await h.controller.act("dismiss");
    await h.controller.act("apply");
    expect(h.api.act).not.toHaveBeenCalled();
    h.controller.command({ type: "move", delta: 1 });
    await h.controller.act("apply");
    await h.controller.act("retry");
    expect(h.api.act).not.toHaveBeenCalled();
  });

  it("carries a verb out from a key, but never the budget's continue", async () => {
    const h = harness([item("budget"), item("backlog")]);
    await shown(h);
    expect(h.controller.command({ type: "verb", verb: "apply" })).toBe(false);
    expect(h.api.act).not.toHaveBeenCalled();
    expect(h.controller.command({ type: "verb", verb: "dismiss" })).toBe(true);
    await settle();
    expect(h.api.act).toHaveBeenCalledWith({
      kind: "budget",
      id: item("budget").id,
      action: "dismiss"
    });
    // The next item takes the keys: apply is accepting the re-match.
    expect(h.controller.command({ type: "verb", verb: "retry" })).toBe(false);
    expect(h.controller.command({ type: "verb", verb: "apply" })).toBe(true);
    await settle();
    expect(h.api.act).toHaveBeenLastCalledWith({
      kind: "backlog",
      id: item("backlog").id,
      action: "apply"
    });
  });

  it("says how many notes an accepted backlog queued", async () => {
    const h = harness([item("backlog")]);
    await shown(h);
    h.api.act.mockResolvedValueOnce({ status: "done", undoable: false, queued: 12 });
    await h.controller.act("apply");
    expect(h.controller.getSnapshot()).toMatchObject({
      announcement: "inbox.result.accepted",
      announcementParams: { count: 12 }
    });
    expect(t("inbox.result.accepted", { values: { count: 12 } })).toContain("12");
  });

  it("ignores a second verb on an item that is working", async () => {
    const h = harness([item("duplicate")]);
    await shown(h);
    let release: (value: InboxActResult) => void = () => undefined;
    h.api.act.mockImplementationOnce(
      () => new Promise<InboxActResult>((resolve) => (release = resolve))
    );
    const first = h.controller.act("dismiss");
    await h.controller.act("dismiss");
    expect(h.api.act).toHaveBeenCalledTimes(1);
    expect(h.controller.getSnapshot().actions[keyOf(item("duplicate"))]).toEqual({
      status: "pending",
      verb: "dismiss"
    });
    release({ status: "done", undoable: false });
    await first;
    expect(h.controller.getSnapshot().items).toHaveLength(0);
  });
});

describe("what a verb answered", () => {
  async function actWith(result: InboxActResult | Error, target = item("review")) {
    const h = harness([target, item("duplicate")]);
    await shown(h);
    if (result instanceof Error) h.api.act.mockRejectedValueOnce(result);
    else h.api.act.mockResolvedValueOnce(result);
    await h.controller.act("apply");
    return h;
  }

  it("keeps an undo for a verb that can be taken back, and not for one that cannot", async () => {
    const h = await actWith({ status: "done", undoable: true });
    expect(h.controller.getSnapshot().undo).toMatchObject({
      kind: "review",
      verb: "apply",
      message: "inbox.result.applied",
      status: "ready"
    });
    const g = await actWith({ status: "done", undoable: false });
    expect(g.controller.getSnapshot().undo).toBeNull();
  });

  it("replaces the undo with the next verb's, and drops it when that one cannot be undone", async () => {
    const h = harness([item("review"), item("duplicate"), item("backlog")]);
    await shown(h);
    h.api.act.mockResolvedValueOnce({ status: "done", undoable: true });
    await h.controller.act("apply");
    expect(h.controller.getSnapshot().undo?.kind).toBe("review");
    h.api.act.mockResolvedValueOnce({ status: "done", undoable: true });
    await h.controller.act("dismiss");
    expect(h.controller.getSnapshot().undo?.kind).toBe("duplicate");
    h.api.act.mockResolvedValueOnce({ status: "done", undoable: false });
    await h.controller.act("dismiss");
    expect(h.controller.getSnapshot().undo).toBeNull();
  });

  it("names what blocks a verb with the writer's own sentence, and keeps the item", async () => {
    const h = await actWith({
      status: "blocked",
      blockers: [{ code: "later_change", changeSet: null }],
      more: 0
    });
    const key = keyOf(item("review"));
    expect(h.controller.getSnapshot().actions[key]).toEqual({
      status: "refused",
      message: blockerMessages.later_change
    });
    expect(h.controller.getSnapshot().items).toHaveLength(2);
    expect(t(blockerMessages.later_change)).not.toContain("changes.blockers");
  });

  it("reads the list again when the item changed, and says so", async () => {
    const h = await actWith({ status: "stale" });
    expect(h.controller.getSnapshot().actions[keyOf(item("review"))]).toEqual({
      status: "refused",
      message: "inbox.result.stale"
    });
    await settle();
    expect(h.api.list).toHaveBeenCalledTimes(2);
  });

  it("explains a verb that has to wait or does not apply", async () => {
    const waiting = await actWith({ status: "waiting" });
    expect(waiting.controller.getSnapshot().actions[keyOf(item("review"))]).toMatchObject({
      message: "inbox.result.waiting"
    });
    const unsupported = await actWith({ status: "unsupported" });
    expect(unsupported.controller.getSnapshot().actions[keyOf(item("review"))]).toMatchObject({
      message: "inbox.result.unsupported"
    });
  });

  it("drops an item that is already handled", async () => {
    const h = harness([item("review"), item("duplicate")]);
    await shown(h);
    // Someone else handled it: the stores no longer list it.
    h.items = [item("duplicate")];
    h.api.act.mockResolvedValueOnce({ status: "gone" });
    await h.controller.act("apply");
    expect(h.controller.getSnapshot().items.map((entry) => entry.kind)).toEqual(["duplicate"]);
    expect(h.controller.getSnapshot().announcement).toBe("inbox.result.gone");
    await settle();
    expect(h.api.list).toHaveBeenCalledTimes(2);
  });

  it("words a failure by the handler's own key, else plainly", async () => {
    const unavailable = await actWith(
      new Error("Error invoking remote method: inbox.errors.unavailable")
    );
    expect(unavailable.controller.getSnapshot().actions[keyOf(item("review"))]).toEqual({
      status: "refused",
      message: "inbox.errors.unavailable"
    });
    const topics = await actWith(new Error("topics.errors.notFound"));
    expect(topics.controller.getSnapshot().actions[keyOf(item("review"))]).toMatchObject({
      message: "topics.errors.notFound"
    });
    const unknown = await actWith(new Error("socket hang up"));
    expect(unknown.controller.getSnapshot().actions[keyOf(item("review"))]).toMatchObject({
      message: "inbox.result.failed"
    });
    expect(inboxErrorMessage("changes.errors.invalidCursor")).toBe("changes.errors.invalidCursor");
  });
});

describe("undo", () => {
  async function withUndo() {
    const h = harness([item("review"), item("duplicate")]);
    await shown(h);
    h.api.act.mockResolvedValueOnce({ status: "done", undoable: true });
    await h.controller.act("apply");
    h.api.act.mockClear();
    return h;
  }

  it("takes the last verb back through the same writer, then reads the list again", async () => {
    const h = await withUndo();
    expect(h.controller.command({ type: "undo" })).toBe(true);
    expect(h.controller.getSnapshot().undo?.status).toBe("pending");
    await settle();
    expect(h.api.act).toHaveBeenCalledWith({
      kind: "review",
      id: item("review").id,
      action: "undo"
    });
    expect(h.controller.getSnapshot()).toMatchObject({
      undo: null,
      announcement: "inbox.result.undone"
    });
    expect(h.api.list).toHaveBeenCalledTimes(2);
  });

  it("does not use the key when there is nothing to undo, or while an undo is working", async () => {
    const h = harness();
    await shown(h);
    expect(h.controller.command({ type: "undo" })).toBe(false);
    const g = await withUndo();
    g.api.act.mockImplementationOnce(() => new Promise<InboxActResult>(() => undefined));
    void g.controller.undo();
    expect(g.controller.command({ type: "undo" })).toBe(false);
    await g.controller.undo();
    expect(g.api.act).toHaveBeenCalledTimes(1);
  });

  it("explains a blocked undo and keeps it ready, and drops one that is no longer possible", async () => {
    const h = await withUndo();
    h.api.act.mockResolvedValueOnce({
      status: "blocked",
      blockers: [{ code: "newer_version", changeSet: null }],
      more: 0
    });
    await h.controller.undo();
    expect(h.controller.getSnapshot()).toMatchObject({
      undo: { status: "ready" },
      announcement: blockerMessages.newer_version
    });
    h.api.act.mockResolvedValueOnce({ status: "gone" });
    await h.controller.undo();
    expect(h.controller.getSnapshot()).toMatchObject({
      undo: null,
      announcement: "inbox.result.undoUnavailable"
    });
  });

  it("keeps the undo when it failed, and lets the person hide it", async () => {
    const h = await withUndo();
    h.api.act.mockRejectedValueOnce(new Error("socket hang up"));
    await h.controller.undo();
    expect(h.controller.getSnapshot()).toMatchObject({
      undo: { status: "ready" },
      announcement: "inbox.result.failed"
    });
    h.controller.dismissUndo();
    expect(h.controller.getSnapshot().undo).toBeNull();
  });
});

describe("the keys that move", () => {
  it("moves through the items, to the ends, and toggles the help", async () => {
    const h = harness([item("review"), item("duplicate"), item("backlog")]);
    await shown(h);
    const kinds = () => h.controller.selected()?.kind;
    expect(kinds()).toBe("review");
    expect(h.controller.command({ type: "move", delta: 1 })).toBe(true);
    expect(kinds()).toBe("duplicate");
    expect(h.controller.command({ type: "edge", to: "last" })).toBe(true);
    expect(kinds()).toBe("backlog");
    expect(h.controller.command({ type: "move", delta: 1 })).toBe(true);
    expect(kinds()).toBe("backlog");
    h.controller.command({ type: "edge", to: "first" });
    expect(kinds()).toBe("review");
    expect(h.controller.command({ type: "help" })).toBe(true);
    expect(h.controller.getSnapshot().helpOpen).toBe(true);
    h.controller.setHelp(false);
    expect(h.controller.getSnapshot().helpOpen).toBe(false);
    // Focus moves belong to the view.
    expect(h.controller.command({ type: "open" })).toBe(false);
    expect(h.controller.command({ type: "escape" })).toBe(false);
  });
});

describe("the change a review item would make", () => {
  it("reads its before and after once, when its item is selected", async () => {
    const h = harness([
      item("review"),
      item("duplicate"),
      item("review", { id: `topic:${uuid(901)}`, changeSet: topicDiff().summary })
    ]);
    await shown(h);
    expect(h.api.diff).toHaveBeenCalledTimes(1);
    expect(h.api.diff).toHaveBeenCalledWith({ kind: "overview", id: uuid(900) });
    expect(h.controller.getSnapshot().diffs[uuid(900)]?.status).toBe("ready");
    h.controller.command({ type: "move", delta: 1 });
    await settle();
    expect(h.api.diff).toHaveBeenCalledTimes(1);
    h.controller.command({ type: "move", delta: 1 });
    await settle();
    // A structure change-set asks for its unchanged siblings (the alluvial's stay blocks, T215).
    expect(h.api.diff).toHaveBeenLastCalledWith({
      kind: "topic",
      id: uuid(901),
      includeSiblings: true
    });
    // Back on the first one, its diff is kept.
    h.controller.command({ type: "edge", to: "first" });
    await settle();
    expect(h.api.diff).toHaveBeenCalledTimes(2);
  });

  it("shows a change that is gone, and a failure that can be tried again", async () => {
    const h = harness([item("review")]);
    h.api.diff.mockResolvedValueOnce(null);
    await shown(h);
    expect(h.controller.getSnapshot().diffs[uuid(900)]).toEqual({ status: "missing" });
    const g = harness([item("review")]);
    g.api.diff.mockRejectedValueOnce(new Error("down"));
    await shown(g);
    expect(g.controller.getSnapshot().diffs[uuid(900)]).toEqual({ status: "error" });
    g.controller.retryDiff();
    expect(g.controller.getSnapshot().diffs[uuid(900)]).toEqual({ status: "loading" });
    await settle();
    expect(g.controller.getSnapshot().diffs[uuid(900)]?.status).toBe("ready");
  });

  it("asks for no diff for an item that is not a change-set", async () => {
    const h = harness([item("duplicate"), item("budget")]);
    await shown(h);
    h.controller.command({ type: "move", delta: 1 });
    await settle();
    expect(h.api.diff).not.toHaveBeenCalled();
  });
});

describe("the tables", () => {
  it("has a sentence for every verb of every kind", () => {
    for (const kind of inboxKinds)
      for (const verb of ["apply", "dismiss", "retry"] as const)
        expect(t(doneMessage(kind, verb)), `${kind} ${verb}`).not.toMatch(/^\[\[missing/u);
    // A Divergence kept beside the text says so; nothing was removed.
    expect(doneMessage("contradiction", "apply", "divergence")).toBe("inbox.result.kept");
    expect(doneMessage("contradiction", "dismiss", "divergence")).toBe("inbox.result.dismissed");
    expect(doneMessage("contradiction", "dismiss", "relation")).toBe("inbox.result.removed");
    // A suggestion is kept or removed; it has no plain dismiss (D34).
    expect(doneMessage("suggestion", "apply")).toBe("inbox.result.kept");
    expect(doneMessage("suggestion", "dismiss")).toBe("inbox.result.removed");
  });

  it("has a sentence for every blocker", () => {
    for (const message of Object.values(blockerMessages))
      expect(t(message)).not.toMatch(/^\[\[missing/u);
  });
});

describe("Resolvidas hoje", () => {
  it("reads what was decided since the start of today, beside the list", async () => {
    const h = harness();
    h.api.resolved.mockResolvedValue(resolvedToday(Date.now()));
    await shown(h);
    const state = h.controller.getSnapshot();
    expect(state.resolved).toMatchObject({ status: "ready", total: 4, omitted: 0 });
    expect(h.api.resolved).toHaveBeenCalledTimes(1);
    const since = new Date(h.api.resolved.mock.calls[0]![0].since);
    expect([since.getHours(), since.getMinutes(), since.getSeconds()]).toEqual([0, 0, 0]);
    expect(Date.now() - since.getTime()).toBeLessThanOrEqual(25 * 3_600_000);
  });

  it("never fails the open list when the resolved ones cannot be read, and retries on request", async () => {
    const h = harness();
    h.api.resolved.mockRejectedValueOnce(new Error("offline"));
    await shown(h);
    expect(h.controller.getSnapshot().load).toEqual({ status: "ready" });
    expect(h.controller.getSnapshot().resolved).toEqual({ status: "error" });
    h.api.resolved.mockResolvedValue(resolvedToday(Date.now()));
    h.controller.retryResolved();
    await settle();
    expect(h.controller.getSnapshot().resolved.status).toBe("ready");
  });

  it("reads them again after a verb, so the item moves there in place", async () => {
    const h = harness();
    await shown(h);
    expect(h.api.resolved).toHaveBeenCalledTimes(1);
    h.api.resolved.mockResolvedValue(resolvedToday(Date.now()));
    await h.controller.act("dismiss");
    await settle();
    expect(h.api.resolved).toHaveBeenCalledTimes(2);
    expect(h.controller.getSnapshot().resolved).toMatchObject({ status: "ready", total: 4 });
  });

  it("keeps the rows it has when a later read fails", async () => {
    const h = harness();
    h.api.resolved.mockResolvedValue(resolvedToday(Date.now()));
    await shown(h);
    h.api.resolved.mockRejectedValue(new Error("offline"));
    h.controller.retryResolved();
    await settle();
    expect(h.controller.getSnapshot().resolved).toMatchObject({ status: "ready", total: 4 });
  });

  it("reads the list and the resolved items again when the local day turns while it is shown (W3)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 22, 23, 59, 0));
      const h = harness();
      h.controller.show(true);
      await vi.advanceTimersByTimeAsync(0);
      const before = h.api.resolved.mock.calls.length;
      const sinceBefore = new Date(h.api.resolved.mock.calls[0]![0].since);
      expect(sinceBefore.getDate()).toBe(22);
      // Midnight passes: today is the 23rd, and what was read for the 22nd is read again.
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(h.api.resolved.mock.calls.length).toBeGreaterThan(before);
      const sinceAfter = new Date(h.api.resolved.mock.calls.at(-1)![0].since);
      expect(sinceAfter.getDate()).toBe(23);
      // Hidden, it reads nothing and holds no timer.
      h.controller.show(false);
      const calls = h.api.resolved.mock.calls.length;
      await vi.advanceTimersByTimeAsync(26 * 3_600_000);
      expect(h.api.resolved.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens and closes the section", async () => {
    const h = harness();
    await shown(h);
    expect(h.controller.getSnapshot().resolvedOpen).toBe(false);
    h.controller.toggleResolved();
    expect(h.controller.getSnapshot().resolvedOpen).toBe(true);
    h.controller.toggleResolved(false);
    expect(h.controller.getSnapshot().resolvedOpen).toBe(false);
  });

  it("takes a resolved item back through the store's own undo and reads both lists again", async () => {
    const h = harness();
    await shown(h);
    await h.controller.undoResolved("duplicate", uuid(40));
    await settle();
    expect(h.api.act).toHaveBeenCalledWith({ kind: "duplicate", id: uuid(40), action: "undo" });
    expect(h.controller.getSnapshot().resolvedActions).toEqual({});
    // The open list and the resolved ones were read again.
    expect(h.api.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(h.api.resolved.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("says why an undo was refused, in the store's words, and offers it again", async () => {
    const h = harness();
    h.api.act.mockResolvedValueOnce({
      status: "blocked",
      blockers: [{ code: "later_change", subjectId: null }],
      more: 0
    } as unknown as InboxActResult);
    await shown(h);
    await h.controller.undoResolved("duplicate", uuid(40));
    expect(h.controller.getSnapshot().resolvedActions[`duplicate:${uuid(40)}`]).toEqual({
      status: "refused",
      message: "changes.blockers.later_change"
    });
    h.api.act.mockRejectedValueOnce(new Error("inbox.errors.unavailable"));
    await h.controller.undoResolved("duplicate", uuid(40));
    expect(h.controller.getSnapshot().resolvedActions[`duplicate:${uuid(40)}`]).toMatchObject({
      status: "refused",
      message: "inbox.errors.unavailable"
    });
  });
});

describe("a connection between two notes", () => {
  const suggestion = item("suggestion");
  const first = suggestion.objects[0]!;
  const second = suggestion.objects[1]!;
  const pending = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };

  it("reads both notes whole when it is selected: the idea and the text, never a cut", async () => {
    const h = harness([suggestion]);
    await shown(h);
    expect(h.api.notePage.mock.calls.map(([input]) => input)).toEqual([
      { noteId: first.id, relationLimit: 1 },
      { noteId: second.id, relationLimit: 1 }
    ]);
    expect(h.controller.getSnapshot().notes[first.id]).toEqual({
      status: "ready",
      ideaStatement: `Idea of ${first.id}`,
      bodyMarkdown: `Idea of ${first.id}\n\nThe whole text of ${first.id}.`,
      language: "en"
    });
    expect(h.controller.getSnapshot().notes[second.id]?.status).toBe("ready");
  });

  it("says a note is gone, and keeps a failed read retryable", async () => {
    const h = harness([suggestion]);
    h.api.notePage.mockImplementation(async ({ noteId }) => {
      if (noteId === first.id) return null;
      throw new Error("offline");
    });
    await shown(h);
    expect(h.controller.getSnapshot().notes[first.id]).toEqual({ status: "missing" });
    expect(h.controller.getSnapshot().notes[second.id]).toEqual({ status: "error" });
    h.api.notePage.mockImplementation(async ({ noteId }) => notePage(noteId));
    h.controller.retryNote(second.id);
    await settle();
    expect(h.controller.getSnapshot().notes[second.id]?.status).toBe("ready");
  });

  it("reads nothing for an item that is no connection between two notes", async () => {
    const h = harness([item("review"), item("budget")]);
    await shown(h);
    expect(h.api.notePage).not.toHaveBeenCalled();
    expect(h.api.explain).not.toHaveBeenCalled();
  });

  it("a refresh of the list reads no note again; a note read again keeps its text meanwhile", async () => {
    const h = harness([suggestion, item("review")]);
    await shown(h);
    expect(h.api.notePage).toHaveBeenCalledTimes(2);
    h.emit(countsOf(h.items));
    await settle();
    expect(h.api.notePage).toHaveBeenCalledTimes(2);
    expect(h.api.explain).toHaveBeenCalledTimes(1);
    // Coming back to the item reads its notes again, with the text on screen until the answer.
    h.controller.command({ type: "move", delta: 1 });
    const again = pending<NotePage | null>();
    h.api.notePage.mockImplementation(() => again.promise);
    h.controller.command({ type: "move", delta: -1 });
    expect(h.api.notePage).toHaveBeenCalledTimes(4);
    expect(h.controller.getSnapshot().notes[first.id]?.status).toBe("ready");
    again.reject(new Error("offline"));
    await settle();
    expect(h.controller.getSnapshot().notes[first.id]?.status).toBe("ready");
  });

  it("asks why the AI connected the notes and shows the text as it is written", async () => {
    const h = harness([suggestion]);
    const answer = pending<RelationExplainOutcome | null>();
    h.api.explain.mockImplementation(() => answer.promise);
    await shown(h);
    const requestId = uuid(7001);
    expect(h.api.explain).toHaveBeenCalledWith({ relationId: suggestion.id, requestId });
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({ status: "writing" });
    // Another request's pieces, or another relation's, are not this one's.
    h.delta({ requestId: uuid(9999), relationId: suggestion.id, text: "Not mine" });
    h.delta({ requestId, relationId: uuid(9998), text: "Not mine" });
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({ status: "writing" });
    h.delta({ requestId, relationId: suggestion.id, text: "They rest" });
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({
      status: "streaming",
      text: "They rest"
    });
    // A refused text is taken back while the writer repairs it.
    h.delta({ requestId, relationId: suggestion.id, text: "" });
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({ status: "writing" });
    answer.resolve(explanation(suggestion.id));
    await settle();
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({
      status: "ready",
      text: "They rest on the same finding.",
      writtenAt: "2026-10-24T07:00:00.000Z"
    });
    expect(h.followingDeltas()).toBe(false);
    expect(h.api.cancelExplain).not.toHaveBeenCalled();
  });

  it("asks only once the item has stayed selected: moving through the list asks for none", async () => {
    vi.useFakeTimers();
    try {
      const other = item("suggestion", {
        id: uuid(83),
        objects: [
          { kind: "note", id: uuid(84), title: "Magnesium" },
          { kind: "note", id: uuid(85), title: "Evening routines" }
        ]
      });
      const h = harness([suggestion, other], { whyDwellMs: 600 });
      h.controller.show(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.controller.getSnapshot().selectedKey).toBe(keyOf(suggestion));
      await vi.advanceTimersByTimeAsync(599);
      h.controller.command({ type: "move", delta: 1 });
      await vi.advanceTimersByTimeAsync(599);
      expect(h.api.explain).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(h.api.explain).toHaveBeenCalledTimes(1);
      expect(h.api.explain.mock.calls[0]![0].relationId).toBe(other.id);
      // Nothing was sent for the first one, so there is nothing to cancel.
      expect(h.api.cancelExplain).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moving on, or hiding the Inbox, stops waiting for the answer and drops the unfinished text", async () => {
    const h = harness([suggestion, item("review")]);
    h.api.explain.mockImplementation(() => new Promise(() => undefined));
    await shown(h);
    const requestId = uuid(7001);
    h.delta({ requestId, relationId: suggestion.id, text: "They rest" });
    h.controller.command({ type: "move", delta: 1 });
    await settle();
    expect(h.api.cancelExplain).toHaveBeenCalledWith({ relationId: suggestion.id, requestId });
    expect(h.controller.getSnapshot().whys[suggestion.id]).toBeUndefined();
    expect(h.followingDeltas()).toBe(false);
    // Back on it, it is asked for again; hidden, it stops again.
    h.controller.command({ type: "move", delta: -1 });
    expect(h.api.explain).toHaveBeenCalledTimes(2);
    h.controller.show(false);
    await settle();
    expect(h.api.cancelExplain).toHaveBeenLastCalledWith({
      relationId: suggestion.id,
      requestId: uuid(7002)
    });
    // Shown again, the selection is still there: its notes and its explanation are read again.
    h.controller.show(true);
    await settle();
    expect(h.api.explain).toHaveBeenCalledTimes(3);
  });

  it("keeps an explanation it has read on screen while it asks again", async () => {
    const h = harness([suggestion, item("review")]);
    await shown(h);
    expect(h.controller.getSnapshot().whys[suggestion.id]?.status).toBe("ready");
    h.controller.command({ type: "move", delta: 1 });
    h.api.explain.mockImplementation(() => new Promise(() => undefined));
    h.controller.command({ type: "move", delta: -1 });
    expect(h.api.explain).toHaveBeenCalledTimes(2);
    expect(h.controller.getSnapshot().whys[suggestion.id]?.status).toBe("ready");
    // Leaving again stops waiting and leaves the text it had.
    h.controller.command({ type: "move", delta: 1 });
    expect(h.controller.getSnapshot().whys[suggestion.id]?.status).toBe("ready");
  });

  it("asks nothing for a calibration sample, which has no relation yet, nor for the list alone", async () => {
    const sample = item("suggestion", {
      id: `${uuid(81)}:${uuid(82)}`,
      variant: "sample",
      params: { relationType: "related", probability: null }
    });
    const h = harness([sample]);
    await shown(h);
    // Its notes are read whole like any connection's.
    expect(h.api.notePage).toHaveBeenCalledTimes(2);
    expect(h.api.explain).not.toHaveBeenCalled();

    const compact = harness([suggestion]);
    compact.controller.showDetail(false);
    await shown(compact);
    expect(compact.api.notePage).not.toHaveBeenCalled();
    expect(compact.api.explain).not.toHaveBeenCalled();
    compact.controller.showDetail(true);
    await settle();
    expect(compact.api.notePage).toHaveBeenCalledTimes(2);
    expect(compact.api.explain).toHaveBeenCalledTimes(1);
  });

  it("a failed explanation says which failure it was and is asked again on Retry", async () => {
    const h = harness([suggestion]);
    h.api.explain.mockRejectedValueOnce(new Error("errors.ai.noCompatibleModel"));
    await shown(h);
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({
      status: "failed",
      kind: "noModel"
    });
    h.api.explain.mockRejectedValueOnce(new Error("timeout"));
    h.controller.retryWhy();
    await settle();
    expect(h.controller.getSnapshot().whys[suggestion.id]).toEqual({
      status: "failed",
      kind: "failed"
    });
    h.controller.retryWhy();
    await settle();
    expect(h.controller.getSnapshot().whys[suggestion.id]?.status).toBe("ready");
    expect(h.api.explain).toHaveBeenCalledTimes(3);
    // Nothing to retry once it is written.
    h.controller.retryWhy();
    expect(h.api.explain).toHaveBeenCalledTimes(3);
  });

  it("a writer that finds the notes unrelated withdraws the relation: the list is read again and the selection follows it", async () => {
    const h = harness([suggestion, item("review")]);
    h.api.explain.mockImplementation(async ({ relationId }) => {
      // The relation is listed as withdrawn from now on, under the same id.
      h.items = [
        item("review"),
        item("withdrawn", { id: suggestion.id, objects: suggestion.objects })
      ];
      return { relationId, vetoed: true };
    });
    await shown(h);
    await settle();
    const state = h.controller.getSnapshot();
    expect(state.whys[suggestion.id]).toEqual({ status: "vetoed" });
    expect(state.selectedKey).toBe(`withdrawn:${suggestion.id}`);
    // The verdict stands: the withdrawn item asks nobody again.
    expect(h.api.explain).toHaveBeenCalledTimes(1);
  });

  it("maps what relations.explain answers", () => {
    expect(whyAfter(null)).toEqual({ status: "unavailable" });
    expect(whyAfter({ relationId: uuid(1), vetoed: true })).toEqual({ status: "vetoed" });
    expect(whyAfter({ relationId: uuid(1), unrelated: true })).toEqual({ status: "unexplained" });
  });
});
