import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ObjectLocateResult } from "@app/domain";

import type { AppEvent } from "../../../../shared/app-events";
import type { LibrarySourceProgress } from "../../../../shared/ipc-library";
import { createFakeAppEvents } from "../../../lib/fake-app-events";
import {
  SourceController,
  type SourceApi,
  type SourceControllerDeps,
  type SourceSnapshot
} from "./source-controller";
import {
  doneProgress,
  noteIds,
  runningProgress,
  sourceFixture,
  sourcePart
} from "./source-panel-fixtures";

const now = Date.UTC(2026, 10, 12, 9, 17, 0);
const detail = sourceFixture(now);
const sourceId = detail.id;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const placed = (title: string): ObjectLocateResult => ({
  object: { kind: "note", id: noteIds[0] as string, title: "" },
  primaryPath: [
    { kind: "topic", id: uuid(100), title: "" },
    { kind: "topic", id: uuid(101), title },
    { kind: "note", id: noteIds[0] as string, title: "" }
  ],
  alsoIn: [],
  citedBy: [],
  counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 0, children: 0 }
});
const unplaced = (): ObjectLocateResult => ({ ...placed(""), primaryPath: [] });

interface Harness {
  controller: SourceController;
  api: {
    getSourceDetail: ReturnType<typeof vi.fn>;
    sourceProgress: ReturnType<typeof vi.fn>;
    rows: ReturnType<typeof vi.fn>;
    locate: ReturnType<typeof vi.fn>;
    resolveMany: ReturnType<typeof vi.fn>;
    estimateImport: ReturnType<typeof vi.fn>;
    process: ReturnType<typeof vi.fn>;
  };
  record: ReturnType<typeof vi.fn>;
  events: ReturnType<typeof createFakeAppEvents>;
  emit(event: AppEvent): void;
  snapshot(): SourceSnapshot;
}

function harness(
  progress: () => LibrarySourceProgress = () => runningProgress(now),
  extra: Partial<SourceControllerDeps> = {}
): Harness {
  const events = createFakeAppEvents();
  const api = {
    getSourceDetail: vi.fn(() => Promise.resolve(detail as typeof detail | null)),
    sourceProgress: vi.fn(() => Promise.resolve(progress())),
    rows: vi.fn(() => Promise.resolve({ rows: [], total: 48 })),
    locate: vi.fn(() => Promise.resolve(placed("Urban planning") as ObjectLocateResult | null)),
    resolveMany: vi.fn(({ addresses }: { addresses: string[] }) =>
      Promise.resolve({
        items: Object.fromEntries(
          addresses.map((address) => [address, { address, title: sourcePart.title }])
        ),
        missing: []
      })
    ),
    estimateImport: vi.fn(() => Promise.resolve({ billing: "local" as const })),
    process: vi.fn(() => Promise.resolve({}))
  };
  const record = vi.fn();
  const sourceApi = {
    knowledge: { getSourceDetail: api.getSourceDetail },
    library: { sourceProgress: api.sourceProgress, rows: api.rows },
    objects: { locate: api.locate, resolveMany: api.resolveMany },
    budget: { estimateImport: api.estimateImport },
    ingestion: { process: api.process }
  } as unknown as SourceApi;
  const deps: SourceControllerDeps = {
    api: () => sourceApi,
    subscribe: (type, handler) => events.api.onAppEvent(type, handler),
    record,
    now: () => now,
    refreshDelayMs: 300,
    ...extra
  };
  const controller = new SourceController(deps);
  return {
    controller,
    api,
    record,
    events,
    emit: (event) => events.emit(event),
    snapshot: () => controller.getSnapshot()
  };
}

/** Lets the promises that are already settled run. */
const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("reading the source", () => {
  it("reads the source and its strip once when shown, and records one open", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    expect(h.snapshot().load.status).toBe("loading");
    await settle();
    expect(h.snapshot().load).toMatchObject({ status: "ready" });
    expect(h.snapshot().strip).toMatchObject({ status: "ready" });
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(1);
    expect(h.api.sourceProgress).toHaveBeenCalledWith({ sourceId });
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith({ kind: "source", id: sourceId, title: detail.title });
  });

  it("loads nothing and listens to nothing while hidden", async () => {
    const h = harness();
    h.controller.show(sourceId, false);
    await settle();
    expect(h.api.getSourceDetail).not.toHaveBeenCalled();
    expect(h.events.listening("object.changed")).toBe(0);
    expect(h.events.listening("job.progress")).toBe(0);
    expect(h.record).not.toHaveBeenCalled();
  });

  it("says a missing source is missing, and a failed read can be tried again", async () => {
    const h = harness();
    h.api.getSourceDetail.mockResolvedValueOnce(null);
    h.controller.show(sourceId, true);
    await settle();
    expect(h.snapshot().load.status).toBe("missing");

    const failing = harness();
    failing.api.getSourceDetail.mockRejectedValueOnce(new Error("no"));
    failing.controller.show(sourceId, true);
    await settle();
    expect(failing.snapshot().load.status).toBe("error");
    failing.controller.retry();
    await settle();
    expect(failing.snapshot().load.status).toBe("ready");
  });

  it("keeps the strip's failure to the strip: the panel stays, and the strip can be tried again", async () => {
    const h = harness();
    h.api.sourceProgress.mockRejectedValueOnce(new Error("no"));
    h.controller.show(sourceId, true);
    await settle();
    expect(h.snapshot().load.status).toBe("ready");
    expect(h.snapshot().strip.status).toBe("error");
    h.controller.retryStrip();
    await settle();
    expect(h.snapshot().strip.status).toBe("ready");
  });

  it("reads again, in place, when shown again after being hidden", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.controller.show(sourceId, false);
    h.controller.show(sourceId, true);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
    expect(h.snapshot().load.status).toBe("ready");
  });
});

describe("following the bus", () => {
  it("reads again once for a burst of changes to the source or its notes", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.emit({
      type: "object.changed",
      refs: [{ kind: "note", id: noteIds[0] as string, change: "created" }]
    });
    h.emit({ type: "object.changed", refs: [{ kind: "source", id: sourceId, change: "updated" }] });
    h.emit({
      type: "object.changed",
      refs: [{ kind: "note", id: noteIds[1] as string, change: "created" }]
    });
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
  });

  it("names the parts the notes rest on once, in one read, and keeps them on a refresh", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    expect(h.api.resolveMany).toHaveBeenCalledTimes(1);
    expect(h.api.resolveMany).toHaveBeenCalledWith({
      addresses: [`memora://source/${sourcePart.id}`]
    });
    expect(h.snapshot().parts.get(sourcePart.id)).toBe(sourcePart.title);
    h.emit({ type: "object.changed", refs: [{ kind: "source", id: sourceId, change: "updated" }] });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
    expect(h.api.resolveMany).toHaveBeenCalledTimes(1);
  });

  it("ignores a change to an object it does not show", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.emit({
      type: "object.changed",
      refs: [{ kind: "source", id: uuid(999), change: "updated" }]
    });
    h.emit({
      type: "object.changed",
      refs: [{ kind: "question", id: uuid(998), change: "created" }]
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);
  });

  it("follows the jobs only while the strip is live, and then reads the strip alone", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    const job = {
      type: "job.progress",
      lanes: { heavy: zero(), light: zero() },
      changedIds: [],
      changedIdsTruncated: false
    } as AppEvent;
    h.emit(job);
    await settle();
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(2);
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);

    const finished = harness(() => doneProgress(now));
    finished.controller.show(sourceId, true);
    await settle();
    finished.emit(job);
    await settle();
    expect(finished.api.sourceProgress).toHaveBeenCalledTimes(1);
  });

  it("adds no timer that asks again: nothing is read without an event", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(1);
  });

  it("stops listening when hidden or disposed", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    expect(h.events.listening("object.changed")).toBe(1);
    h.controller.show(sourceId, false);
    expect(h.events.listening("object.changed")).toBe(0);
    h.controller.show(sourceId, true);
    h.controller.dispose();
    expect(h.events.listening("object.changed")).toBe(0);
    expect(h.events.listening("tree.changed")).toBe(0);
  });

  it("keeps what is shown when a refresh fails", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.api.getSourceDetail.mockRejectedValueOnce(new Error("no"));
    h.emit({ type: "object.changed", refs: [{ kind: "source", id: sourceId, change: "updated" }] });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.snapshot().load.status).toBe("ready");
  });
});

describe("the places of the notes", () => {
  it("reads each wanted note once, as a chip's crumbs, and the unplaced one as unplaced", async () => {
    const h = harness();
    h.api.locate.mockImplementation(({ address }: { address: string }) =>
      Promise.resolve(
        address.endsWith(noteIds[0] as string) ? unplaced() : placed("Urban planning")
      )
    );
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want([noteIds[0] as string, noteIds[1] as string]);
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(2);
    const paths = h.snapshot().paths;
    expect(paths.get(noteIds[0] as string)).toEqual({ status: "unplaced" });
    expect(paths.get(noteIds[1] as string)).toEqual({
      status: "placed",
      crumbs: [{ id: uuid(101), title: "Urban planning" }]
    });
    // Asking again for notes already read asks nothing.
    h.controller.want([noteIds[0] as string, noteIds[1] as string]);
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(2);
  });

  it("reads a note held only by the tree's root as still waiting for a place, never an empty chip", async () => {
    const h = harness();
    const atRoot = placed("");
    // The root, then the note: the placement a note has while it waits (the navigator's Sem lugar).
    h.api.locate.mockResolvedValue({
      ...atRoot,
      primaryPath: [atRoot.primaryPath[0], atRoot.primaryPath[2]]
    });
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want([noteIds[0] as string]);
    await settle();
    expect(h.snapshot().paths.get(noteIds[0] as string)).toEqual({ status: "unplaced" });
  });

  it("reads only the notes the panel draws, a few at a time", async () => {
    const h = harness();
    let open = 0;
    let most = 0;
    h.api.locate.mockImplementation(async () => {
      open += 1;
      most = Math.max(most, open);
      await Promise.resolve();
      open -= 1;
      return placed("Urban planning");
    });
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want(noteIds.slice(0, 7));
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(7);
    expect(most).toBeLessThanOrEqual(3);
  });

  it("reads a note's place again, in place, after the tree changed, keeping the old one meanwhile", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want([noteIds[1] as string]);
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(1);
    let release: (value: ObjectLocateResult) => void = () => undefined;
    h.api.locate.mockImplementationOnce(
      () => new Promise<ObjectLocateResult>((resolve) => (release = resolve))
    );
    h.emit({
      type: "tree.changed",
      treeId: uuid(999),
      generation: 13,
      topicIds: null,
      changeSetId: null
    });
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(2);
    expect(h.snapshot().paths.get(noteIds[1] as string)?.status).toBe("placed");
    release(placed("Moved"));
    await settle();
    expect(h.snapshot().paths.get(noteIds[1] as string)).toEqual({
      status: "placed",
      crumbs: [{ id: uuid(101), title: "Moved" }]
    });
  });

  it("marks a note whose place could not be read, and keeps a place that was read", async () => {
    const h = harness();
    h.api.locate.mockRejectedValueOnce(new Error("no"));
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want([noteIds[1] as string]);
    await settle();
    expect(h.snapshot().paths.get(noteIds[1] as string)).toEqual({ status: "error" });
  });
});

describe("keeping up with a run", () => {
  const job = (): AppEvent =>
    ({
      type: "job.progress",
      lanes: { heavy: zero(), light: zero() },
      changedIds: [],
      changedIdsTruncated: false
    }) as AppEvent;
  const changed = (kind: "note" | "source", id: string, change: "created" | "updated") =>
    ({ type: "object.changed", refs: [{ kind, id, change }] }) as AppEvent;

  it("reads the strip again after a full read when a job moved while that read was in flight", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(1);
    let release: (value: typeof detail) => void = () => undefined;
    h.api.getSourceDetail.mockImplementationOnce(
      () => new Promise<typeof detail>((resolve) => (release = resolve))
    );
    h.emit(changed("source", sourceId, "updated"));
    await vi.advanceTimersByTimeAsync(300);
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(2);
    h.emit(job());
    release(detail);
    await settle();
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(3);
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
  });

  it("reads a note's place again after that note changed, though the rows on screen did not", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.controller.want([noteIds[1] as string]);
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(1);
    h.emit(changed("note", noteIds[1] as string, "updated"));
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.locate).toHaveBeenCalledTimes(2);
  });

  it("does not read the source again for a note of another source, but does for its own", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    h.emit(changed("note", uuid(990), "updated"));
    h.emit(changed("note", uuid(991), "created"));
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(1);
    h.emit(changed("note", noteIds[2] as string, "updated"));
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
  });

  it("reads again for a note created while the strip is live, which is how new notes arrive", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.emit(changed("note", uuid(992), "created"));
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
  });
});

describe("the source relations of the Connections tab", () => {
  const relationCreated = (noteId: string) =>
    ({ type: "relation.created", noteIds: [noteId] }) as AppEvent;

  it("moves its epoch once per burst of relations that concern the source's notes", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    expect(h.snapshot().relationsEpoch).toBe(0);
    h.emit(relationCreated(uuid(990)));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.snapshot().relationsEpoch).toBe(0);
    h.emit(relationCreated(noteIds[0] as string));
    h.emit(relationCreated(noteIds[1] as string));
    await vi.advanceTimersByTimeAsync(300);
    expect(h.snapshot().relationsEpoch).toBe(1);
  });

  it("moves its epoch for any relation while the source is being made", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    h.emit(relationCreated(uuid(990)));
    await vi.advanceTimersByTimeAsync(300);
    expect(h.snapshot().relationsEpoch).toBe(1);
  });

  it("moves its epoch when the run ends, since promoted source relations publish nothing", async () => {
    let progress: () => LibrarySourceProgress = () => runningProgress(now);
    const h = harness(() => progress());
    h.controller.show(sourceId, true);
    await settle();
    progress = () => doneProgress(now);
    h.emit({
      type: "job.progress",
      lanes: { heavy: zero(), light: zero() },
      changedIds: [],
      changedIdsTruncated: false
    });
    await settle();
    expect(h.snapshot().relationsEpoch).toBe(1);
  });

  it("listens to relations only while shown", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    expect(h.events.listening("relation.created")).toBe(1);
    h.controller.show(sourceId, false);
    expect(h.events.listening("relation.created")).toBe(0);
  });
});

describe("the strip's own reads", () => {
  it("asks the money line once, from the passages indexed, only while the strip is live", async () => {
    const h = harness();
    h.controller.show(sourceId, true);
    await settle();
    expect(h.api.estimateImport).toHaveBeenCalledTimes(1);
    expect(h.api.estimateImport).toHaveBeenCalledWith({ chunkCount: 142 });
    expect(h.snapshot().cost).toEqual({ status: "ready", estimate: { billing: "local" } });

    const finished = harness(() => doneProgress(now));
    finished.controller.show(sourceId, true);
    await settle();
    expect(finished.api.estimateImport).not.toHaveBeenCalled();
  });

  it("knows the only source of the library, for the first-source hint", async () => {
    const h = harness();
    h.api.rows.mockResolvedValueOnce({ rows: [], total: 1 });
    h.controller.show(sourceId, true);
    await settle();
    expect(h.snapshot().firstSource).toBe(true);
    const ordinary = await readyHarness();
    expect(ordinary.snapshot().firstSource).toBe(false);
  });
});

describe("starting work", () => {
  it("queues the missing stages of this source for its notes, and reads the panel again", async () => {
    const h = harness(() => ({ ...doneProgress(now), run: null }));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.run("notes");
    expect(h.api.process).toHaveBeenCalledTimes(1);
    const request = h.api.process.mock.calls[0]?.[0];
    expect(request.runKind).toBe("missing_stages");
    expect(request.plan.targetSourceItemIds).toEqual([sourceId]);
    expect(request.plan.preset).toBe("full_knowledge");
    expect(h.snapshot().action).toEqual({ status: "idle" });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.api.getSourceDetail).toHaveBeenCalledTimes(2);
  });

  it("asks for the parts' notes, never the whole text again, on a book that has chapters", async () => {
    const h = harness(() => ({ ...doneProgress(now), run: null }));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.run("notes", { parts: true });
    const request = h.api.process.mock.calls[0]?.[0];
    expect(request.plan.scope).toBe("children_only");
    expect(request.plan.targetSourceItemIds).toEqual([sourceId]);
    expect(request.runKind).toBe("missing_stages");
  });

  it("retries a searchable-only source without asking for notes", async () => {
    const searchOnly = (): LibrarySourceProgress => ({
      ...doneProgress(now),
      steps: {
        ...doneProgress(now).steps,
        notes: { state: "notApplicable", soFar: 0, estimate: null }
      }
    });
    const h = harness(searchOnly);
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.run("retry");
    expect(h.api.process.mock.calls[0]?.[0].plan.preset).toBe("search_ready");
  });

  it("says so when the work could not be queued, once, and starts no second request meanwhile", async () => {
    const h = harness();
    h.api.process.mockRejectedValueOnce(new Error("no"));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.run("notes");
    expect(h.snapshot().action).toEqual({ status: "failed" });
  });
});

function zero() {
  return { queued: 0, blocked: 0, scheduled: 0, running: 0, succeeded: 0, failed: 0, canceled: 0 };
}

async function readyHarness(): Promise<Harness> {
  const h = harness();
  h.controller.show(sourceId, true);
  await settle();
  return h;
}

describe("the summary's roll-up from the parts (A2)", () => {
  it("asks the container's summarization once, says it is pending, and reads again after", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    const reads = h.api.getSourceDetail.mock.calls.length;
    const asked = h.controller.refreshSummary();
    expect(h.snapshot().summaryRefresh).toEqual({ status: "pending" });
    // A second press while it is pending asks nothing more.
    void h.controller.refreshSummary();
    await asked;
    await settle();
    expect(h.api.process).toHaveBeenCalledTimes(1);
    expect(h.api.process).toHaveBeenCalledWith(
      expect.objectContaining({
        plan: expect.objectContaining({
          requestedStages: ["summarization"],
          scope: "source_only",
          targetSourceItemIds: [sourceId]
        })
      })
    );
    expect(h.snapshot().summaryRefresh).toEqual({ status: "idle" });
    await vi.advanceTimersByTimeAsync(400);
    expect(h.api.getSourceDetail.mock.calls.length).toBeGreaterThan(reads);
  });

  it("says when the request failed", async () => {
    const h = harness(() => doneProgress(now));
    h.api.process.mockImplementation(() => Promise.reject(new Error("busy")));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.refreshSummary();
    expect(h.snapshot().summaryRefresh).toEqual({ status: "failed" });
  });
});

describe("editing where the source is shown (T241)", () => {
  const job = (): AppEvent =>
    ({
      type: "job.progress",
      lanes: { heavy: zero(), light: zero() },
      changedIds: [],
      changedIdsTruncated: false
    }) as AppEvent;

  it("shows the read a save made at once, and drops an older read still in flight", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    let answer: (value: typeof detail) => void = () => undefined;
    h.api.getSourceDetail.mockImplementationOnce(
      () => new Promise<typeof detail>((resolve) => (answer = resolve))
    );
    h.controller.retry();
    const saved = { ...detail, title: "Saved title" };
    h.controller.accept(saved);
    expect(h.snapshot().load).toMatchObject({ status: "ready", detail: { title: "Saved title" } });
    answer(detail);
    await settle();
    expect(h.snapshot().load).toMatchObject({ detail: { title: "Saved title" } });
    h.controller.accept({ ...detail, id: uuid(999), title: "Another source" });
    expect(h.snapshot().load).toMatchObject({ detail: { title: "Saved title" } });
  });

  it("follows the jobs while an edit is open, though the strip is finished, one read at a time", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    h.emit(job());
    await settle();
    expect(h.api.sourceProgress, "a finished strip follows nothing").toHaveBeenCalledTimes(1);
    h.controller.watchRuns(true);
    h.emit(job());
    h.emit(job());
    h.emit(job());
    await settle();
    expect(h.api.sourceProgress, "one read, and at most one more after it").toHaveBeenCalledTimes(
      3
    );
    h.controller.watchRuns(false);
    h.emit(job());
    await settle();
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(3);
  });

  it("reads the strip once when a save was refused because a run started", async () => {
    const h = harness(() => doneProgress(now));
    h.controller.show(sourceId, true);
    await settle();
    h.controller.probeRuns();
    await settle();
    expect(h.api.sourceProgress).toHaveBeenCalledTimes(2);
  });

  const queued = () =>
    Promise.resolve({
      batchId: uuid(500),
      queued: [
        { sourceItemId: sourceId, documentId: uuid(501), ingestionRunId: uuid(502), jobId: null }
      ]
    });
  const writer = (ready: boolean, modelId: string | null = null) => ({
    writerRoute: () => Promise.resolve({ ready, modelId })
  });

  it("reads the route the update would use once, before the click (M3)", async () => {
    const h = harness(() => doneProgress(now), writer(true, "gpt-test"));
    h.api.estimateImport.mockImplementation(() =>
      Promise.resolve({ billing: "per_token", usd: 0, known: true, priceTableVersion: "t" })
    );
    h.controller.show(sourceId, true);
    await settle();
    expect(
      h.snapshot().notesRoute,
      "nothing is read before the button is on screen"
    ).toBeUndefined();
    void h.controller.readNotesRoute();
    expect(h.snapshot().notesRoute).toEqual({ status: "loading" });
    void h.controller.readNotesRoute();
    await settle();
    expect(h.snapshot().notesRoute).toEqual({
      status: "ready",
      writer: true,
      billing: "per_token",
      model: "gpt-test"
    });
    // One estimate read for the billing only (no chunk count is known for a text not divided yet).
    const estimates = h.api.estimateImport.mock.calls.filter(
      (call) => (call[0] as { chunkCount: number }).chunkCount === 0
    );
    expect(estimates).toHaveLength(1);
  });

  it("reads the route again when the panel is shown again, on an AI setting or a local model change, and says a failed read (N3)", async () => {
    let ready = false;
    let fail = false;
    const writerRoute = vi.fn(() =>
      fail ? Promise.reject(new Error("ipc")) : Promise.resolve({ ready, modelId: null })
    );
    const h = harness(() => doneProgress(now), { writerRoute });
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: false });
    // Back from Ajustes › IA: the panel is shown again.
    ready = true;
    h.controller.show(sourceId, false);
    h.controller.show(sourceId, true);
    await settle();
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: true });
    ready = false;
    h.emit({ type: "settings.changed", stores: ["ai"] });
    await settle();
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: false });
    h.emit({ type: "settings.changed", stores: ["storage"] });
    await settle();
    const reads = writerRoute.mock.calls.length;
    ready = true;
    h.emit({
      type: "model.download",
      localModelId: uuid(900),
      catalogId: "writer",
      status: "ready",
      currentFile: null,
      downloadedBytes: 0,
      totalBytes: 0,
      bytesPerSecond: 0,
      etaSeconds: null,
      error: null
    });
    await settle();
    expect(writerRoute.mock.calls.length, "another store reads nothing").toBe(reads + 1);
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: true });
    // A read that fails is "could not check", never "no writer"; the retry reads again.
    fail = true;
    h.emit({ type: "settings.changed", stores: ["ai"] });
    await settle();
    expect(h.snapshot().notesRoute).toEqual({ status: "error" });
    fail = false;
    await h.controller.readNotesRoute(true);
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: true });
  });

  it("a click on the unavailable update checks the route again first: a writer chosen meanwhile is used (N3)", async () => {
    let ready = false;
    const h = harness(() => doneProgress(now), {
      writerRoute: () => Promise.resolve({ ready, modelId: null })
    });
    h.api.process.mockImplementation(queued);
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    ready = true;
    await h.controller.updateNotes();
    await settle();
    expect(h.api.process).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", { status: "unfinished" }],
    ["canceled", { status: "unfinished" }],
    ["succeeded", { status: "idle" }]
  ] as const)(
    "tells how the update's run ended: %s (MNOTES outcomes)",
    async (ending, expected) => {
      let progress = doneProgress(now);
      const h = harness(() => progress, writer(true));
      h.api.process.mockImplementation(queued);
      h.controller.show(sourceId, true);
      await settle();
      await h.controller.readNotesRoute();
      progress = runningProgress(now + 2_000);
      await h.controller.updateNotes();
      await settle();
      expect(h.snapshot().notesUpdate, "the run is on the strip").toEqual({ status: "idle" });
      const done = doneProgress(now + 60_000);
      progress = {
        ...done,
        run: { ...(done.run as NonNullable<typeof done.run>), status: ending }
      };
      h.emit({
        type: "object.changed",
        refs: [{ kind: "source", id: sourceId, change: "updated" }]
      });
      await vi.advanceTimersByTimeAsync(300);
      await settle();
      expect(h.snapshot().notesUpdate).toEqual(expected);
      if (ending === "succeeded") return;
      // The button is back: a click asks again.
      await h.controller.updateNotes();
      expect(h.api.process).toHaveBeenCalledTimes(2);
    }
  );

  it("does nothing before the route is known", async () => {
    const h = harness(() => doneProgress(now), writer(true));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.updateNotes();
    expect(h.api.process).not.toHaveBeenCalled();
  });

  it("with a writing route, makes the notes again on this source alone, pending until the strip shows the run", async () => {
    let progress = doneProgress(now);
    const h = harness(() => progress, writer(true));
    h.api.process.mockImplementation(queued);
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    const asked = h.controller.updateNotes();
    expect(h.snapshot().notesUpdate).toEqual({ status: "pending" });
    void h.controller.updateNotes();
    await asked;
    await settle();
    expect(h.api.process, "a second click while pending queues nothing").toHaveBeenCalledTimes(1);
    expect(h.api.process.mock.calls[0]?.[0]).toMatchObject({
      runKind: "reingestion",
      trigger: "library_action",
      plan: {
        preset: "full_knowledge",
        scope: "source_only",
        targetSourceItemIds: [sourceId],
        previousArtifactPolicy: "preserve_reviewed_archive_pending"
      }
    });
    expect(
      h.snapshot().notesUpdate,
      "the strip read after the queue still shows the earlier run: the button waits"
    ).toEqual({ status: "pending" });
    void h.controller.updateNotes();
    expect(h.api.process).toHaveBeenCalledTimes(1);
    progress = runningProgress(now);
    h.emit({ type: "object.changed", refs: [{ kind: "source", id: sourceId, change: "updated" }] });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
  });

  it("without a writing route, asks nothing: the update would write nothing (MNOTES)", async () => {
    const h = harness(() => doneProgress(now), writer(false));
    h.api.process.mockImplementation(queued);
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    expect(h.snapshot().notesRoute).toMatchObject({ status: "ready", writer: false });
    await h.controller.updateNotes();
    await settle();
    expect(h.api.process).not.toHaveBeenCalled();
    expect(h.snapshot().notesUpdate ?? { status: "idle" }).toEqual({ status: "idle" });
  });

  it("a run already active (main's sourceWorkspace.processing) keeps the update pending, with its own line, until the strip shows the run", async () => {
    const h = harness(() => doneProgress(now), writer(true));
    h.api.process.mockImplementation(() => Promise.reject(new Error("sourceWorkspace.processing")));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    // The strip read after the refusal is still on its way.
    let release: (progress: LibrarySourceProgress) => void = () => undefined;
    h.api.sourceProgress.mockImplementation(
      () =>
        new Promise<LibrarySourceProgress>((resolve) => {
          release = resolve;
        })
    );
    await h.controller.updateNotes();
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "already" });
    await h.controller.updateNotes();
    expect(h.api.process, "a click meanwhile asks nothing").toHaveBeenCalledTimes(1);
    release(runningProgress(now));
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
  });

  it("a run main named on 'already' that then fails is not said as this page's (minor 2)", async () => {
    let progress: LibrarySourceProgress = runningProgress(now);
    const h = harness(() => progress, writer(true));
    h.api.process.mockImplementation(() => Promise.reject(new Error("sourceWorkspace.processing")));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    await h.controller.updateNotes();
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
    const done = doneProgress(now + 60_000);
    progress = {
      ...done,
      run: { ...(done.run as NonNullable<typeof done.run>), status: "failed" }
    };
    h.emit({ type: "object.changed", refs: [{ kind: "source", id: sourceId, change: "updated" }] });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
  });

  it("'unfinished' clears when a later run of the source succeeds (minor 1)", async () => {
    let progress: LibrarySourceProgress = doneProgress(now);
    const h = harness(() => progress, writer(true));
    h.api.process.mockImplementation(queued);
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    progress = runningProgress(now + 2_000);
    await h.controller.updateNotes();
    await settle();
    const ended = (status: "failed" | "succeeded", at: number) => {
      const done = doneProgress(at);
      return { ...done, run: { ...(done.run as NonNullable<typeof done.run>), status } };
    };
    const changed = async () => {
      h.emit({
        type: "object.changed",
        refs: [{ kind: "source", id: sourceId, change: "updated" }]
      });
      await vi.advanceTimersByTimeAsync(300);
      await settle();
    };
    progress = ended("failed", now + 60_000);
    await changed();
    expect(h.snapshot().notesUpdate).toEqual({ status: "unfinished" });
    // Another window's run of this source made the notes.
    progress = ended("succeeded", now + 120_000);
    await changed();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
  });

  it("the 'already' state clears on a strip read with no unfinished run: the run main named ended (N5)", async () => {
    const h = harness(() => doneProgress(now), writer(true));
    h.api.process.mockImplementation(() => Promise.reject(new Error("sourceWorkspace.processing")));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    let release: (progress: LibrarySourceProgress) => void = () => undefined;
    h.api.sourceProgress.mockImplementation(
      () =>
        new Promise<LibrarySourceProgress>((resolve) => {
          release = resolve;
        })
    );
    await h.controller.updateNotes();
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "already" });
    // The run ended before the read: an older finished run, nothing queued or running.
    release({ ...doneProgress(now), run: null });
    await settle();
    expect(h.snapshot().notesUpdate).toEqual({ status: "idle" });
    await h.controller.updateNotes();
    expect(h.api.process, "the button works again").toHaveBeenCalledTimes(2);
  });

  it("says when the notes could not be asked, or nothing was queued for the source", async () => {
    const h = harness(() => doneProgress(now), writer(true));
    h.api.process.mockImplementation(() => Promise.reject(new Error("busy")));
    h.controller.show(sourceId, true);
    await settle();
    await h.controller.readNotesRoute();
    await h.controller.updateNotes();
    expect(h.snapshot().notesUpdate).toEqual({ status: "failed" });
    h.api.process.mockImplementation(() => Promise.resolve({ batchId: uuid(500), queued: [] }));
    await h.controller.updateNotes();
    expect(h.snapshot().notesUpdate).toEqual({ status: "failed" });
  });
});
