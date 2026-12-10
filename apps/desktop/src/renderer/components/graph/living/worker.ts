import { livingCommandSchema, type LivingCommand, type LivingEvent } from "./contract";
import { createLivingPhysics, type LivingPhysics } from "./physics";
import { livingPhysicsConfig } from "./physics-config";

/**
 * The living graph's layout worker (`rules/frontend.md`, Visualizations: layout physics runs in a
 * renderer Web Worker). It validates every command, ticks once per `tickMs` (never a catch-up
 * burst), posts a frame per tick with a transferred, recycled buffer, and stops at rest or while
 * paused. The host is written against a small scope so tests drive it without a real worker.
 */

export interface LivingWorkerScope {
  post(event: LivingEvent, transfer: Transferable[]): void;
  now(): number;
  schedule(callback: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "live" }
  | { kind: "opening"; then: "live" | "settled"; spent: number; ticks: number };

export function createLivingWorkerHost(scope: LivingWorkerScope) {
  const config = livingPhysicsConfig;
  let physics: LivingPhysics | null = null;
  let phase: Phase = { kind: "idle" };
  let timer: unknown = null;
  let paused = false;
  let sequence = 0;
  let lastTick = -Infinity;
  let pool: Float32Array<ArrayBuffer>[] = [];

  function stop() {
    if (timer !== null) scope.cancel(timer);
    timer = null;
  }

  function fail() {
    stop();
    physics = null;
    phase = { kind: "idle" };
    scope.post({ type: "error" }, []);
  }

  function emit(running: boolean) {
    if (!physics) return;
    const positions = pool.pop() ?? new Float32Array(physics.count * 3);
    physics.positions(positions);
    scope.post(
      {
        type: "frame",
        positions,
        alpha: physics.alpha(),
        running,
        sequence,
        pinned: physics.pinned()
      },
      [positions.buffer]
    );
  }

  function guarded(run: () => void) {
    return () => {
      timer = null;
      try {
        run();
      } catch {
        fail();
      }
    };
  }

  function schedule() {
    if (paused || timer !== null || !physics) return;
    if (phase.kind === "opening") timer = scope.schedule(guarded(open), 0);
    else if (phase.kind === "live")
      timer = scope.schedule(guarded(step), Math.max(0, lastTick + config.tickMs - scope.now()));
  }

  // The opening runs in slices so commands are read between them; no frame until it ends.
  function open() {
    if (!physics || phase.kind !== "opening") return;
    const caps = phase.then === "live" ? config.headStart : config.settled;
    const started = scope.now();
    let rest = false;
    while (
      phase.ticks < caps.maxTicks &&
      phase.spent + (scope.now() - started) < caps.budgetMs &&
      scope.now() - started < config.headStart.sliceMs
    ) {
      phase.ticks += 1;
      if ((rest = physics.tick())) break;
    }
    phase.spent += scope.now() - started;
    const done = rest || phase.ticks >= caps.maxTicks || phase.spent >= caps.budgetMs;
    if (!done) return schedule();
    const live = phase.then === "live" && !rest;
    phase = live ? { kind: "live" } : { kind: "idle" };
    lastTick = scope.now();
    emit(live);
    schedule();
  }

  function step() {
    if (!physics || phase.kind !== "live") return;
    lastTick = scope.now();
    const rest = physics.tick();
    if (rest) phase = { kind: "idle" };
    emit(!rest);
    schedule();
  }

  function wake() {
    if (phase.kind === "idle") phase = { kind: "live" };
    schedule();
  }

  function handle(command: LivingCommand) {
    switch (command.type) {
      case "init":
        stop();
        pool = [];
        sequence = 0;
        lastTick = -Infinity;
        physics = createLivingPhysics(command);
        if (command.start === "rest") {
          phase = { kind: "idle" };
          emit(false);
        } else phase = { kind: "opening", then: command.start, spent: 0, ticks: 0 };
        schedule();
        return;
      case "pause":
        paused = command.paused;
        if (paused) stop();
        else schedule();
        return;
      case "recycle":
        if (
          physics &&
          command.positions.length === physics.count * 3 &&
          pool.length < config.framePool
        )
          pool.push(command.positions);
        return;
    }
    if (!physics) throw new Error("living worker: no layout yet");
    switch (command.type) {
      case "forces":
        physics.setForces(command.forces);
        break;
      case "reheat":
        physics.reheat();
        break;
      case "grab":
        sequence = command.sequence;
        physics.grab(command.index, command.x, command.y, command.z);
        break;
      case "drag":
        sequence = command.sequence;
        physics.drag(command.index, command.x, command.y, command.z);
        break;
      case "release":
        sequence = command.sequence;
        physics.release(
          command.index,
          { x: command.vx, y: command.vy, z: command.vz },
          command.pin
        );
        break;
      case "unpin":
        physics.unpin(command.index);
        break;
    }
    wake();
  }

  return {
    receive(data: unknown) {
      const parsed = livingCommandSchema.safeParse(data);
      if (!parsed.success) return fail();
      try {
        handle(parsed.data);
      } catch {
        fail();
      }
    }
  };
}

// Inside a worker (no document), the host listens to the worker's own scope.
if (typeof self !== "undefined" && typeof document === "undefined" && "onmessage" in self) {
  const host = createLivingWorkerHost({
    post: (event, transfer) => self.postMessage(event, { transfer }),
    now: () => performance.now(),
    schedule: (callback, ms) => setTimeout(callback, ms),
    cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
  });
  self.onmessage = (event: MessageEvent<unknown>) => host.receive(event.data);
}
