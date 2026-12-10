import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerLayout } from "./client";
import type { LivingEvent, LivingLayoutInit } from "./contract";
import { livingForceDefaults, livingPhysicsConfig } from "./physics-config";
import { createLivingWorkerHost } from "./worker";

function smallInit(start: LivingLayoutInit["start"], count = 30): LivingLayoutInit {
  const edges: number[] = [];
  for (let i = 1; i < count; i += 1) edges.push(i, Math.floor((i - 1) / 3));
  return {
    dims: 2,
    count,
    seeds: null,
    cluster: Int32Array.from({ length: count }, (_, i) => i % 3),
    clusterArea: Int32Array.from([0, 0, 1]),
    edges: Uint32Array.from(edges),
    weights: new Float32Array(edges.length / 2).fill(1),
    restLengths: null,
    pins: new Float32Array(0),
    forces: livingForceDefaults.flat,
    start
  };
}

/** A worker scope on a hand-driven clock: timers run only when the test says so. */
function fakeScope() {
  let clock = 0;
  let id = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const events: LivingEvent[] = [];
  const transfers: Transferable[][] = [];
  const host = createLivingWorkerHost({
    post(event, transfer) {
      events.push(event);
      transfers.push(transfer);
    },
    now: () => clock,
    schedule(callback, ms) {
      timers.set(++id, { at: clock + ms, callback });
      return id;
    },
    cancel: (handle) => void timers.delete(handle as number)
  });
  return {
    host,
    events,
    transfers,
    timers,
    frames: () => events.filter((event) => event.type === "frame"),
    /** Runs the earliest timer, moving the clock to it; false when none is due. */
    runNext() {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) return false;
      timers.delete(next[0]);
      clock = Math.max(clock, next[1].at);
      next[1].callback();
      return true;
    },
    advance(ms: number) {
      clock += ms;
    }
  };
}

describe("the living layout worker's protocol", () => {
  it("heads a live opening off unseen, then posts one frame per tick, 16 ms apart, until rest", () => {
    const scope = fakeScope();
    scope.host.receive({ type: "init", ...smallInit("live") });
    expect(scope.frames()).toHaveLength(0);
    // The head start runs in slices without a frame (the fake clock stands still: the tick cap ends it).
    while (scope.frames().length === 0) expect(scope.runNext()).toBe(true);
    const first = scope.frames()[0]!;
    expect(first).toMatchObject({ type: "frame", running: true, sequence: 0 });
    expect(first.type === "frame" && first.positions).toHaveLength(90);
    expect(scope.transfers[0]).toEqual([first.type === "frame" && first.positions.buffer]);
    const [timer] = [...scope.timers.values()];
    expect(timer!.at).toBe(livingPhysicsConfig.tickMs);
    // One frame per timer, never a burst.
    for (let tick = 0; tick < 5; tick += 1) {
      const before = scope.frames().length;
      scope.runNext();
      expect(scope.frames().length).toBe(before + 1);
    }
    let guard = 0;
    while (scope.runNext()) guard += 1;
    expect(guard).toBeLessThan(2000);
    expect(scope.frames().at(-1)).toMatchObject({ running: false });
    expect(scope.timers.size).toBe(0);
  });

  it("shows a settled opening as one frame at rest, and a rest opening at once without motion", () => {
    const settled = fakeScope();
    settled.host.receive({ type: "init", ...smallInit("settled") });
    while (settled.runNext());
    expect(settled.frames()).toHaveLength(1);
    expect(settled.frames()[0]).toMatchObject({ running: false });

    const seeds = new Float32Array(90).map((_, i) => (i % 3 === 2 ? 0 : i));
    const rest = fakeScope();
    rest.host.receive({ type: "init", ...smallInit("rest"), seeds });
    expect(rest.frames()).toHaveLength(1);
    const frame = rest.frames()[0]!;
    expect(frame.type === "frame" && Array.from(frame.positions)).toEqual(Array.from(seeds));
    expect(frame).toMatchObject({ running: false, alpha: 0 });
    expect(rest.timers.size).toBe(0);
  });

  it("carries the pointer's sequence in its frames and pins a released note", () => {
    const scope = fakeScope();
    scope.host.receive({ type: "init", ...smallInit("rest") });
    scope.host.receive({ type: "grab", index: 4, x: 0, y: 0, z: 0, sequence: 1 });
    scope.runNext();
    expect(scope.frames().at(-1)).toMatchObject({ sequence: 1, running: true });
    scope.advance(16);
    scope.host.receive({ type: "drag", index: 4, x: 40, y: 10, z: 0, sequence: 2 });
    scope.host.receive({ type: "drag", index: 4, x: 60, y: 10, z: 0, sequence: 3 });
    scope.runNext();
    expect(scope.frames().at(-1)).toMatchObject({ sequence: 3 });
    scope.host.receive({
      type: "release",
      index: 4,
      vx: 1,
      vy: 0,
      vz: 0,
      pin: true,
      sequence: 4
    });
    while (scope.runNext());
    const last = scope.frames().at(-1)!;
    expect(last).toMatchObject({ sequence: 4, running: false });
    expect(last.type === "frame" && Array.from(last.pinned)).toEqual([4]);
  });

  it("stops ticking while paused and goes on when shown again", () => {
    const scope = fakeScope();
    scope.host.receive({ type: "init", ...smallInit("live") });
    scope.host.receive({ type: "pause", paused: true });
    expect(scope.timers.size).toBe(0);
    scope.host.receive({ type: "reheat" });
    expect(scope.timers.size).toBe(0);
    scope.host.receive({ type: "pause", paused: false });
    expect(scope.timers.size).toBe(1);
    while (scope.frames().length < 3) scope.runNext();
    scope.host.receive({ type: "pause", paused: true });
    const count = scope.frames().length;
    expect(scope.runNext()).toBe(false);
    expect(scope.frames()).toHaveLength(count);
  });

  it("reuses a buffer handed back instead of allocating a new one", () => {
    const scope = fakeScope();
    scope.host.receive({ type: "init", ...smallInit("rest") });
    const first = scope.frames()[0]!;
    if (first.type !== "frame") throw new Error("expected a frame");
    scope.host.receive({ type: "recycle", positions: first.positions });
    scope.host.receive({ type: "reheat" });
    scope.runNext();
    const second = scope.frames()[1]!;
    expect(second.type === "frame" && second.positions).toBe(first.positions);
    // A buffer of the wrong size is dropped.
    scope.host.receive({ type: "recycle", positions: new Float32Array(3) });
    scope.runNext();
    const third = scope.frames()[2]!;
    expect(third.type === "frame" && third.positions.length).toBe(90);
  });

  it.each([
    { type: "warp" },
    { type: "grab", index: -1, x: 0, y: 0, z: 0, sequence: 1 },
    { type: "drag", index: 1, x: Number.NaN, y: 0, z: 0, sequence: 1 }
  ])("answers a bad command with an error: %j", (command) => {
    const scope = fakeScope();
    scope.host.receive({ type: "init", ...smallInit("rest") });
    scope.host.receive(command);
    expect(scope.events.at(-1)).toEqual({ type: "error" });
  });

  it("answers a pointer command before the opening, or an impossible opening, with an error", () => {
    const early = fakeScope();
    early.host.receive({ type: "grab", index: 0, x: 0, y: 0, z: 0, sequence: 1 });
    expect(early.events).toEqual([{ type: "error" }]);
    const broken = fakeScope();
    broken.host.receive({ type: "init", ...smallInit("live"), weights: new Float32Array(2) });
    expect(broken.events).toEqual([{ type: "error" }]);
    expect(broken.timers.size).toBe(0);
  });
});

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

const frame = (positions: number[], sequence: number, running = true) => ({
  type: "frame",
  positions: Float32Array.from(positions),
  alpha: 0.2,
  running,
  sequence,
  pinned: new Uint32Array(0)
});

describe("the living layout's worker client", () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens the worker, copies each frame into one array it keeps and hands the buffer back", () => {
    const onFrame = vi.fn();
    const layout = createWorkerLayout(smallInit("live", 2), onFrame, vi.fn());
    const worker = FakeWorker.instances[0]!;
    expect(worker.postMessage.mock.calls[0]![0]).toMatchObject({ type: "init", count: 2, dims: 2 });
    const first = frame([1, 2, 0, 3, 4, 0], 0);
    worker.emit(first);
    expect(worker.postMessage.mock.calls[1]).toEqual([
      { type: "recycle", positions: first.positions },
      [first.positions.buffer]
    ]);
    worker.emit(frame([5, 6, 0, 7, 8, 0], 0, false));
    const [a, b] = onFrame.mock.calls.map((call) => call[0]);
    expect(a.positions).toBe(b.positions);
    expect(Array.from(b.positions)).toEqual([5, 6, 0, 7, 8, 0]);
    expect(b).toMatchObject({ alpha: 0.2, running: false });
    layout.setForces(livingForceDefaults.globe);
    layout.unpin(null);
    layout.pause(true);
    expect(worker.postMessage.mock.calls.slice(-3).map((call) => call[0].type)).toEqual([
      "forces",
      "unpin",
      "pause"
    ]);
  });

  it("moves the held note of a stale frame by how far the pointer went since, until the release lands", () => {
    const onFrame = vi.fn();
    const layout = createWorkerLayout(smallInit("live", 2), onFrame, vi.fn());
    const worker = FakeWorker.instances[0]!;
    layout.grab(1, 10, 0, 0);
    layout.drag(1, 20, 0, 0);
    layout.drag(1, 30, 5, 0);
    const sent = worker.postMessage.mock.calls.slice(1).map((call) => call[0]);
    expect(sent.map((command) => [command.type, command.sequence])).toEqual([
      ["grab", 1],
      ["drag", 2],
      ["drag", 3]
    ]);
    // Computed when the target was (10, 0): the note was 2 behind it; it stays 2 behind (30, 5).
    worker.emit(frame([0, 0, 0, 8, 0, 0], 1));
    expect(Array.from(onFrame.mock.lastCall![0].positions)).toEqual([0, 0, 0, 28, 5, 0]);
    // A frame that has taken in the latest command is shown as it is.
    worker.emit(frame([0, 0, 0, 27, 4, 0], 3));
    expect(Array.from(onFrame.mock.lastCall![0].positions)).toEqual([0, 0, 0, 27, 4, 0]);
    layout.release(1, { x: 2, y: 0, z: 0 }, true);
    expect(worker.postMessage.mock.lastCall![0]).toMatchObject({
      type: "release",
      vx: 2,
      pin: true,
      sequence: 4
    });
    // Until the release is taken in, the layout counts as running.
    worker.emit(frame([0, 0, 0, 29, 5, 0], 3, false));
    expect(onFrame.mock.lastCall![0].running).toBe(true);
    worker.emit(frame([0, 0, 0, 31, 5, 0], 4, false));
    expect(onFrame.mock.lastCall![0]).toMatchObject({ running: false });
    expect(Array.from(onFrame.mock.lastCall![0].positions)).toEqual([0, 0, 0, 31, 5, 0]);
  });

  it.each([
    frame([1, 2, 0], 0),
    frame([Number.POSITIVE_INFINITY, 0, 0, 0, 0, 0], 0),
    { type: "error" },
    { type: "frame" }
  ])("fails once, and stops the worker, on a bad event", (event) => {
    const onFrame = vi.fn();
    const onError = vi.fn();
    const layout = createWorkerLayout(smallInit("live", 2), onFrame, onError);
    const worker = FakeWorker.instances[0]!;
    worker.emit(event);
    worker.emit(frame([0, 0, 0, 0, 0, 0], 0));
    expect(onError).toHaveBeenCalledOnce();
    expect(onFrame).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    layout.kill();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("kills idempotently and goes quiet after", () => {
    const onFrame = vi.fn();
    const onError = vi.fn();
    const layout = createWorkerLayout(smallInit("live", 2), onFrame, onError);
    const worker = FakeWorker.instances[0]!;
    layout.kill();
    layout.kill();
    worker.emit(frame([0, 0, 0, 0, 0, 0], 0));
    worker.onerror?.();
    layout.reheat();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(onFrame).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(worker.postMessage).toHaveBeenCalledOnce();
  });
});
