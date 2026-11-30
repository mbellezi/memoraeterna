import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PgPool } from "@app/db";
import { noteFlowKinds, relationsConfig, type RelationsConfig } from "@app/domain";

import { relationMatchSweepDedupeKey } from "./relation-match.js";
import { RelationMatchSweep } from "./relation-match-sweep.js";

const mocks = vi.hoisted(() => ({
  jobs: { enqueueDeduped: vi.fn() },
  backlog: { activeTreeSpaceKey: vi.fn(), listUnmatched: vi.fn() }
}));
vi.mock("@app/db", async (original) => ({
  ...(await original<typeof import("@app/db")>()),
  createJobRepository: () => mocks.jobs,
  createRelationMatchBacklogRepository: () => mocks.backlog
}));

// The unmatched sweep (F7) with its repository faked: it waits for a decider, a tree and the
// route's space, pages through the notes and queues each one's MATCH as a flagged backlog job. The
// query itself runs on a real database in `relationMatchBacklogRepository.test.ts`.
const pool = {} as PgPool;
const space = "space-1";
const note = (n: number) => ({
  noteId: `0000000${n}-0000-4000-8000-000000000000`,
  rootId: "33333333-3333-4333-8333-333333333333"
});

const config = (pageSize = 200): RelationsConfig => ({
  ...relationsConfig,
  match: {
    ...relationsConfig.match,
    unmatchedSweep: { ...relationsConfig.match.unmatchedSweep, pageSize }
  }
});

const sweepWith = (
  options: {
    decider?: () => Promise<boolean>;
    routeSpace?: string | null;
    pageSize?: number;
    now?: () => number;
  } = {}
) => {
  const wake = vi.fn();
  const sweep = new RelationMatchSweep({
    getPool: () => pool,
    deciderAvailable: options.decider ?? (async () => true),
    spaceKey: async () => (options.routeSpace === undefined ? space : options.routeSpace),
    config: config(options.pageSize),
    wake,
    ...(options.now ? { now: options.now } : {})
  });
  return { sweep, wake };
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.backlog.activeTreeSpaceKey.mockResolvedValue(space);
  mocks.backlog.listUnmatched.mockResolvedValue([]);
  mocks.jobs.enqueueDeduped.mockImplementation(async (input: { dedupeKey: string }) => ({
    job: { id: `job:${input.dedupeKey}` },
    created: true
  }));
});

describe("the unmatched sweep", () => {
  it("queues each unmatched note's MATCH as a backlog job flagged as a sweep attempt", async () => {
    mocks.backlog.listUnmatched.mockResolvedValueOnce([note(1), note(2)]);
    const { sweep, wake } = sweepWith();

    await expect(sweep.sweep()).resolves.toEqual({ status: "swept", queued: 2 });

    expect(mocks.backlog.listUnmatched).toHaveBeenCalledWith({
      flowTypes: noteFlowKinds,
      matchType: "relation-match",
      maxAttempts: 3,
      retryBaseMs: 3_600_000,
      afterNoteId: null,
      limit: 200
    });
    expect(mocks.jobs.enqueueDeduped).toHaveBeenCalledTimes(2);
    expect(mocks.jobs.enqueueDeduped).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "relation-match",
        lane: "light",
        dedupeKey: relationMatchSweepDedupeKey(note(1).noteId),
        payload: { ...note(1), backlog: true, sweep: true },
        priority: -1,
        debounce: { delayMs: 0, maxDelayMs: 0 }
      })
    );
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("pages after the last note of a full page and stops at a short one", async () => {
    mocks.backlog.listUnmatched
      .mockResolvedValueOnce([note(1), note(2)])
      .mockResolvedValueOnce([note(3)]);
    const { sweep } = sweepWith({ pageSize: 2 });

    await expect(sweep.sweep()).resolves.toEqual({ status: "swept", queued: 3 });

    expect(mocks.backlog.listUnmatched).toHaveBeenCalledTimes(2);
    expect(mocks.backlog.listUnmatched.mock.calls[1]![0]).toMatchObject({
      afterNoteId: note(2).noteId,
      limit: 2
    });
  });

  it("queues nothing and wakes nothing when every note has its state", async () => {
    const { sweep, wake } = sweepWith();
    await expect(sweep.sweep()).resolves.toEqual({ status: "swept", queued: 0 });
    expect(mocks.jobs.enqueueDeduped).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it("waits while no decider can decide, also when asking fails", async () => {
    for (const decider of [async () => false, async () => Promise.reject(new Error("no route"))]) {
      const { sweep } = sweepWith({ decider });
      await expect(sweep.sweep()).resolves.toEqual({ status: "waiting", reason: "no_decider" });
    }
    expect(mocks.backlog.listUnmatched).not.toHaveBeenCalled();
    expect(mocks.jobs.enqueueDeduped).not.toHaveBeenCalled();
  });

  it("waits with no active tree, and while the route embeds into another space", async () => {
    mocks.backlog.activeTreeSpaceKey.mockResolvedValueOnce(null);
    await expect(sweepWith().sweep.sweep()).resolves.toEqual({
      status: "waiting",
      reason: "no_tree"
    });
    await expect(sweepWith({ routeSpace: "space-2" }).sweep.sweep()).resolves.toEqual({
      status: "waiting",
      reason: "space_changed"
    });
    expect(mocks.backlog.listUnmatched).not.toHaveBeenCalled();
  });

  it("sweeps at the first offer, then only once the interval has passed", async () => {
    let now = 1_000_000;
    const { sweep } = sweepWith({ now: () => now });
    const interval = relationsConfig.match.unmatchedSweep.intervalMs;

    await expect(sweep.maybeSweep()).resolves.toEqual({ status: "swept", queued: 0 });
    now += interval - 1;
    await expect(sweep.maybeSweep()).resolves.toEqual({ status: "not_due" });
    now += 1;
    await expect(sweep.maybeSweep()).resolves.toEqual({ status: "swept", queued: 0 });
    expect(mocks.backlog.listUnmatched).toHaveBeenCalledTimes(2);
  });

  it("runs one sweep at a time", async () => {
    let release: (value: boolean) => void = () => undefined;
    const decider = () => new Promise<boolean>((resolve) => (release = resolve));
    const { sweep } = sweepWith({ decider });

    const first = sweep.maybeSweep();
    const second = sweep.maybeSweep();
    release(true);

    expect(await second).toEqual(await first);
    expect(mocks.backlog.activeTreeSpaceKey).toHaveBeenCalledTimes(1);
  });
});
