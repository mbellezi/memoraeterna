import type { LivingLayoutFactory, LivingLayoutFrame } from "./contract";
import { createLivingPhysics, type LivingPhysics } from "./physics";
import { livingPhysicsConfig } from "./physics-config";

/**
 * The living graph's layout on the main thread, settled before it shows anything: the screens
 * tool, tests and deterministic captures use it instead of the worker. It runs the same physics
 * to rest (within `settled.maxTicks`, counted in ticks, never in time, so a capture is the same on
 * every machine) and emits one frame; the pointer still works, a tick per call, and a release, a
 * slider or "Reorganizar" settle again before their frame. The first frame comes in a microtask, so
 * the scene holds the layout before it hears from it.
 */
export const createSettledLayout: LivingLayoutFactory = (init, onFrame, onError) => {
  let physics: LivingPhysics | null = null;
  let disposed = false;
  const positions = new Float32Array(init.count * 3);

  const fail = () => {
    if (disposed) return;
    disposed = true;
    physics = null;
    onError();
  };

  function emit(running: boolean) {
    if (disposed || !physics) return;
    physics.positions(positions);
    const frame: LivingLayoutFrame = {
      positions,
      alpha: physics.alpha(),
      running,
      pinned: physics.pinned()
    };
    onFrame(frame);
  }

  function settle() {
    if (!physics) return;
    for (let tick = 0; tick < livingPhysicsConfig.settled.maxTicks; tick += 1)
      if (physics.tick()) break;
  }

  /** Runs `change` on the physics, then settles (or takes one step) and emits; errors fail once. */
  function act(change: (physics: LivingPhysics) => void, then: "settle" | "step") {
    if (disposed || !physics) return;
    try {
      change(physics);
      if (then === "settle") settle();
      else physics.tick();
      emit(then === "step");
    } catch {
      fail();
    }
  }

  try {
    physics = createLivingPhysics(init);
    if (init.start !== "rest") settle();
  } catch {
    physics = null;
  }
  queueMicrotask(() => {
    if (disposed) return;
    if (!physics) fail();
    else emit(false);
  });

  return {
    setForces: (forces) => act((p) => p.setForces(forces), "settle"),
    reheat: () => act((p) => p.reheat(), "settle"),
    grab: (index, x, y, z) => act((p) => p.grab(index, x, y, z), "step"),
    drag: (index, x, y, z) => act((p) => p.drag(index, x, y, z), "step"),
    release: (index, velocity, pin) => act((p) => p.release(index, velocity, pin), "settle"),
    unpin: (index) => act((p) => p.unpin(index), "settle"),
    pause: () => {},
    kill() {
      disposed = true;
      physics = null;
    }
  };
};
