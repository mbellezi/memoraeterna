import { z } from "zod";

/**
 * The living graph's layout protocol (F7, the owner's request of 2026-12-10: graphs that feel
 * physical, a whole-library view and a 3D globe). The simulation runs in a renderer Web Worker
 * (`rules/frontend.md`, Visualizations) and speaks in typed arrays, so a library of thousands of
 * notes crosses the boundary without a per-node object. Positions always carry three components
 * (`x, y, z`); in two dimensions `z` is 0. Layout is presentation state: nothing here is identity.
 */

export const livingDimsSchema = z.union([z.literal(2), z.literal(3)]);
export type LivingDims = z.infer<typeof livingDimsSchema>;

/** The forces of the simulation. Ranges are the sliders' ranges; `livingConfig` holds the defaults. */
export const livingForcesSchema = z
  .object({
    /** Many-body repulsion between notes (a positive number; the charge is its negative). */
    repulsion: z.number().finite().min(0).max(400),
    /** The rest length of a relation's spring, in layout units. */
    linkDistance: z.number().finite().min(4).max(240),
    /** How stiff a relation's spring is (scaled down by the endpoints' degrees). */
    linkStrength: z.number().finite().min(0).max(2),
    /** The pull of every note toward the middle. */
    gravity: z.number().finite().min(0).max(0.5),
    /** The pull of a note toward its cluster's centre (and, weaker, its area's). */
    cluster: z.number().finite().min(0).max(1),
    /** Three dimensions only: the pull of a note toward the globe's shell (0 fills the ball). */
    shell: z.number().finite().min(0).max(1),
    /** The radius two notes keep apart, in layout units (0 turns collisions off). */
    collide: z.number().finite().min(0).max(40),
    /** The pull of a note toward its home (the elastic net of a designed picture; 0 elsewhere). */
    anchor: z.number().finite().min(0).max(1),
    /** Velocity lost per tick (d3's `velocityDecay`): lower glides and swings more. */
    damping: z.number().finite().min(0.05).max(0.95)
  })
  .strict();
export type LivingForces = z.infer<typeof livingForcesSchema>;

const index = z.number().int().nonnegative();
const coordinate = z.number().finite();
const sequence = z.number().int().nonnegative();
const finiteFloats = z.instanceof(Float32Array).refine((values) => values.every(Number.isFinite));

export const livingCommandSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("init"),
      dims: livingDimsSchema,
      /** How many notes there are. */
      count: index,
      /**
       * Where the notes start, `count * 3` numbers, or null for the worker's own deterministic seeds
       * (areas spread on a disc or a Fibonacci sphere, clusters around their area, notes around
       * their cluster).
       */
      seeds: finiteFloats.nullable(),
      /** Each note's cluster (an index into `clusterArea`), or -1 for a note with none. */
      cluster: z.instanceof(Int32Array),
      /** Each cluster's area (an index, 0-based and dense), or -1. */
      clusterArea: z.instanceof(Int32Array),
      /** The relations as pairs of note indices, `2 * m` numbers. */
      edges: z.instanceof(Uint32Array),
      /** A weight per relation, `m` numbers (a suggestion pulls less than a connection). */
      weights: finiteFloats,
      /**
       * A rest length per relation, `m` numbers, or null for `forces.linkDistance`. With rest
       * lengths and `forces.anchor`, the picture given in `seeds` is already at rest (the elastic
       * net): nothing moves until a note is pulled.
       */
      restLengths: finiteFloats.nullable(),
      /** The notes the person left in place: `[index, x, y, z]` for each, `4 * k` numbers. */
      pins: finiteFloats,
      forces: livingForcesSchema,
      /**
       * `live`: the first frames show the graph settling (after a short head start). `settled`: the
       * simulation runs to rest before the first frame (someone who prefers less motion). `rest`:
       * `seeds` are a layout that had settled; nothing moves until something is pulled.
       */
      start: z.enum(["live", "settled", "rest"])
    })
    .strict(),
  z.object({ type: z.literal("forces"), forces: livingForcesSchema }).strict(),
  /** Warms the simulation up again ("Reorganizar"). */
  z.object({ type: z.literal("reheat") }).strict(),
  /** The pointer took a note: it follows `drag` targets on a spring until `release`. */
  z
    .object({
      type: z.literal("grab"),
      index,
      x: coordinate,
      y: coordinate,
      z: coordinate,
      sequence
    })
    .strict(),
  z
    .object({
      type: z.literal("drag"),
      index,
      x: coordinate,
      y: coordinate,
      z: coordinate,
      sequence
    })
    .strict(),
  /**
   * The pointer let go with this velocity (layout units per tick): the note glides on, and with
   * `pin` it stays where it comes to rest (the person's place for it).
   */
  z
    .object({
      type: z.literal("release"),
      index,
      vx: coordinate,
      vy: coordinate,
      vz: coordinate,
      pin: z.boolean(),
      sequence
    })
    .strict(),
  /** Frees one pinned note (`index`), or every one (`index: null`). */
  z.object({ type: z.literal("unpin"), index: index.nullable() }).strict(),
  /** A hidden view stops ticking; shown again it goes on from where it was. */
  z.object({ type: z.literal("pause"), paused: z.boolean() }).strict(),
  /**
   * A frame's positions buffer handed back (transferred) once read, so the worker reuses it
   * instead of allocating one per tick. Any length is accepted; one of the wrong size is dropped.
   */
  z.object({ type: z.literal("recycle"), positions: z.instanceof(Float32Array) }).strict()
]);
export type LivingCommand = z.infer<typeof livingCommandSchema>;

export const livingEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("frame"),
      /** `count * 3` numbers. */
      positions: finiteFloats,
      /** The simulation's heat, 0 at rest. */
      alpha: z.number().finite().min(0),
      /** More frames follow without a new command. */
      running: z.boolean(),
      /** The last pointer command this frame has taken in. */
      sequence,
      /** The indices of the pinned notes, ascending. */
      pinned: z.instanceof(Uint32Array)
    })
    .strict(),
  z.object({ type: z.literal("error") }).strict()
]);
export type LivingEvent = z.infer<typeof livingEventSchema>;

/** What a scene needs of a layout: the worker's client in the app, a settled stand-in in a capture. */
export interface LivingLayoutInit {
  dims: LivingDims;
  count: number;
  seeds: Float32Array | null;
  cluster: Int32Array;
  clusterArea: Int32Array;
  edges: Uint32Array;
  weights: Float32Array;
  restLengths: Float32Array | null;
  pins: Float32Array;
  forces: LivingForces;
  start: "live" | "settled" | "rest";
}

/**
 * One picture of the layout. Its arrays belong to the layout: `positions` is the same array every
 * frame, overwritten in place (keep the reference and it always holds the newest picture); copy
 * what must outlive the next frame.
 */
export interface LivingLayoutFrame {
  /** `count * 3` numbers, layout units. */
  positions: Float32Array;
  alpha: number;
  running: boolean;
  pinned: Uint32Array;
}

export interface LivingLayout {
  setForces(forces: LivingForces): void;
  reheat(): void;
  grab(index: number, x: number, y: number, z: number): void;
  drag(index: number, x: number, y: number, z: number): void;
  release(index: number, velocity: { x: number; y: number; z: number }, pin: boolean): void;
  unpin(index: number | null): void;
  pause(paused: boolean): void;
  /** Stops the worker; idempotent. */
  kill(): void;
}

/** Builds a layout; `onFrame` is called with each frame, `onError` once when the layout failed. */
export type LivingLayoutFactory = (
  init: LivingLayoutInit,
  onFrame: (frame: LivingLayoutFrame) => void,
  onError: () => void
) => LivingLayout;
