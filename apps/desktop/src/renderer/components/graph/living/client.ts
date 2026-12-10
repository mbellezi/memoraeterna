import {
  livingCommandSchema,
  livingEventSchema,
  type LivingCommand,
  type LivingLayoutFactory,
  type LivingLayoutInit
} from "./contract";

/**
 * The living graph's layout in a Web Worker, as the scene sees it. Every event is validated; each
 * frame is copied into one array the client owns (the scene may keep it: it always holds the
 * newest picture) and the worker's buffer goes back to it for reuse. A frame computed before the
 * pointer's latest command shows the held note where that older target put it, so the client moves
 * it by how far the target has moved since: the note never falls back behind the pointer.
 */
export const createWorkerLayout: LivingLayoutFactory = (init, onFrame, onError) => {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const view = new Float32Array(init.count * 3);
  let disposed = false;
  let sequence = 0;
  /** The note in the pointer's hand, the targets it was sent by sequence, and its release. */
  let pointer: {
    index: number;
    targets: Map<number, readonly [number, number, number]>;
    latest: readonly [number, number, number];
    released: number | null;
  } | null = null;

  const kill = () => {
    if (disposed) return;
    disposed = true;
    worker.terminate();
  };
  const fail = () => {
    if (disposed) return;
    kill();
    onError();
  };
  const send = (
    command: LivingCommand | ({ type: "init" } & LivingLayoutInit),
    transfer: Transferable[] = []
  ) => {
    if (!disposed) worker.postMessage(livingCommandSchema.parse(command), transfer);
  };

  function follow(frameSequence: number) {
    if (!pointer) return;
    if (pointer.released !== null && frameSequence >= pointer.released) {
      pointer = null;
      return;
    }
    for (const key of pointer.targets.keys()) if (key < frameSequence) pointer.targets.delete(key);
    const known = pointer.targets.get(frameSequence);
    if (!known || frameSequence >= sequence) return;
    const at = pointer.index * 3;
    view[at] = view[at]! + pointer.latest[0] - known[0];
    view[at + 1] = view[at + 1]! + pointer.latest[1] - known[1];
    view[at + 2] = view[at + 2]! + pointer.latest[2] - known[2];
  }

  worker.onerror = fail;
  worker.onmessageerror = fail;
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (disposed) return;
    const parsed = livingEventSchema.safeParse(event.data);
    if (!parsed.success || parsed.data.type === "error") return fail();
    const frame = parsed.data;
    if (frame.positions.length !== view.length) return fail();
    view.set(frame.positions);
    send({ type: "recycle", positions: frame.positions }, [frame.positions.buffer]);
    follow(frame.sequence);
    onFrame({
      positions: view,
      alpha: frame.alpha,
      running: frame.running || pointer !== null,
      pinned: frame.pinned
    });
  };

  const aim = (type: "grab" | "drag", index: number, x: number, y: number, z: number) => {
    sequence += 1;
    const target = [x, y, z] as const;
    if (pointer?.index !== index || pointer.released !== null)
      pointer = { index, targets: new Map(), latest: target, released: null };
    pointer.targets.set(sequence, target);
    pointer.latest = target;
    send({ type, index, x, y, z, sequence });
  };

  send({ type: "init", ...init });

  return {
    setForces: (forces) => send({ type: "forces", forces }),
    reheat: () => send({ type: "reheat" }),
    grab: (index, x, y, z) => aim("grab", index, x, y, z),
    drag: (index, x, y, z) => aim("drag", index, x, y, z),
    release(index, velocity, pin) {
      sequence += 1;
      if (pointer?.index === index) {
        pointer.targets.set(sequence, pointer.latest);
        pointer.released = sequence;
      }
      send({
        type: "release",
        index,
        vx: velocity.x,
        vy: velocity.y,
        vz: velocity.z,
        pin,
        sequence
      });
    },
    unpin: (index) => send({ type: "unpin", index }),
    pause: (paused) => send({ type: "pause", paused }),
    kill
  };
};
