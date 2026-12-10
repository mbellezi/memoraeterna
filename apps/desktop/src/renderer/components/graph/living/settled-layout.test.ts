import { describe, expect, it, vi } from "vitest";
import type { LivingLayoutFrame, LivingLayoutInit } from "./contract";
import { livingForceDefaults, livingPhysicsConfig } from "./physics-config";
import { createSettledLayout } from "./settled-layout";

function init(start: LivingLayoutInit["start"], dims: 2 | 3 = 3): LivingLayoutInit {
  const count = 60;
  const edges: number[] = [];
  for (let i = 1; i < count; i += 1) edges.push(i, Math.floor((i - 1) / 4));
  return {
    dims,
    count,
    seeds: null,
    cluster: Int32Array.from({ length: count }, (_, i) => i % 6),
    clusterArea: Int32Array.from([0, 0, 1, 1, 2, -1]),
    edges: Uint32Array.from(edges),
    weights: new Float32Array(edges.length / 2).fill(1),
    restLengths: null,
    pins: new Float32Array(0),
    forces: dims === 2 ? livingForceDefaults.flat : livingForceDefaults.globe,
    start
  };
}

const copies = (onFrame: ReturnType<typeof vi.fn>) =>
  onFrame.mock.calls.map((call) => {
    const frame = call[0] as LivingLayoutFrame;
    return { ...frame, positions: Array.from(frame.positions) };
  });

describe("the living graph's settled layout (captures and tests)", () => {
  it("settles to rest before its one frame, in a microtask, the same every time", async () => {
    const first = vi.fn();
    const second = vi.fn();
    createSettledLayout(init("live"), first, vi.fn());
    createSettledLayout(init("live"), second, vi.fn());
    expect(first).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(first).toHaveBeenCalledOnce();
    const [frame] = copies(first);
    expect(frame).toMatchObject({ running: false });
    expect(frame!.alpha).toBeLessThan(livingPhysicsConfig.heat.floor);
    expect(frame!.positions).toEqual(copies(second)[0]!.positions);
  });

  it("shows a rest opening exactly as given", async () => {
    const seeds = Float32Array.from({ length: 180 }, (_, i) => (i * 7) % 50);
    const onFrame = vi.fn();
    createSettledLayout({ ...init("rest"), seeds }, onFrame, vi.fn());
    await Promise.resolve();
    expect(copies(onFrame)[0]!.positions).toEqual(Array.from(seeds));
  });

  it("follows the pointer a tick per call and settles around a pinned release", async () => {
    const onFrame = vi.fn();
    const layout = createSettledLayout(init("live", 2), onFrame, vi.fn());
    await Promise.resolve();
    const start = copies(onFrame)[0]!.positions;
    layout.grab(5, start[15]!, start[16]!, 0);
    for (let step = 1; step <= 10; step += 1) layout.drag(5, start[15]! + step * 8, start[16]!, 0);
    const moving = copies(onFrame);
    expect(moving).toHaveLength(12);
    expect(moving.slice(1).every((frame) => frame.running)).toBe(true);
    expect(moving.at(-1)!.positions[15]).toBeGreaterThan(start[15]! + 40);
    layout.release(5, { x: 0, y: 0, z: 0 }, true);
    const released = copies(onFrame).at(-1)!;
    expect(released.running).toBe(false);
    expect(Array.from(released.pinned)).toEqual([5]);
    layout.unpin(5);
    expect(Array.from(copies(onFrame).at(-1)!.pinned)).toEqual([]);
  });

  it("fails once on an impossible opening, and goes quiet once killed", async () => {
    const onFrame = vi.fn();
    const onError = vi.fn();
    createSettledLayout({ ...init("live"), weights: new Float32Array(1) }, onFrame, onError);
    await Promise.resolve();
    expect(onError).toHaveBeenCalledOnce();
    expect(onFrame).not.toHaveBeenCalled();

    const quiet = vi.fn();
    const layout = createSettledLayout(init("live"), quiet, vi.fn());
    layout.kill();
    layout.kill();
    layout.reheat();
    await Promise.resolve();
    expect(quiet).not.toHaveBeenCalled();
  });

  it("fails once when a pointer command names a note that is not there", async () => {
    const onError = vi.fn();
    const layout = createSettledLayout(init("live"), vi.fn(), onError);
    await Promise.resolve();
    layout.grab(999, 0, 0, 0);
    layout.grab(999, 0, 0, 0);
    expect(onError).toHaveBeenCalledOnce();
  });
});
