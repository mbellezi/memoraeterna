// (b) Global determinism (§3 (b)):
//  (b1) the same input laid out in two separate processes gives byte-identical coordinates and polygons
//       (equal SHA-256 of the serialised layout);
//  (b2) the same input with its topic and note rows shuffled (three seeded permutations) gives a maximum
//       absolute coordinate difference (note positions and territory vertices) <= 1e-9 D; disparity
//       reported;
//  (b3) the same stored layout and the same delta, applied twice, give a byte-identical result.
// (b4), the lens's worker against this instrument, is measured at M2 in the worktree.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

import { procrustesDisparity } from "../atlas/procrustes.js";

import { fullLayout, mapDiameter } from "./layout/atlas.js";
import type { AtlasLayout, AtlasNoteInput, AtlasTopicInput } from "./layout/atlas.js";
import type { VectorSource } from "./layout/centroids.js";
import { compareIds, seededPermutation } from "./layout/prng.js";
import { deserializeLayout, layoutSha256 } from "./layout/store.js";
import { applyDelta } from "./layout/update.js";
import type { DeltaEvent } from "./layout/update.js";
import { map3dCriterion } from "./criterion.js";

/** Lays out an input file in a child process (`run.ts --child-layout`) and returns its layout's SHA-256. */
export function childLayoutSha(inputPath: string): Promise<string> {
  const script = resolve(import.meta.dirname, "run.ts");
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [...process.execArgv, script, "--child-layout", inputPath],
      {
        stdio: ["ignore", "pipe", "inherit"]
      }
    );
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code !== 0) return reject(new Error(`The child layout process exited with ${code}.`));
      const match = /"sha256":"([0-9a-f]{64})"/u.exec(out);
      if (!match) return reject(new Error("The child layout process printed no SHA-256."));
      resolvePromise(match[1] as string);
    });
  });
}

export interface B1Result {
  shas: string[];
  inProcess: string;
  identical: boolean;
}

export async function b1(inputPath: string, inProcessSha: string): Promise<B1Result> {
  const first = await childLayoutSha(inputPath);
  const second = await childLayoutSha(inputPath);
  return {
    shas: [first, second],
    inProcess: inProcessSha,
    identical: first === second && first === inProcessSha
  };
}

/** max |a - b| over note positions and territory vertices, / D of `a`; Infinity if the shapes differ. */
export function maxCoordinateDifference(a: AtlasLayout, b: AtlasLayout): number {
  const diameter = mapDiameter(a);
  let worst = 0;
  for (const [id, note] of a.notes) {
    const other = b.notes.get(id);
    if (!other) return Infinity;
    worst = Math.max(worst, Math.abs(note.x - other.x), Math.abs(note.y - other.y));
  }
  for (const [id, topic] of a.topics) {
    const other = b.topics.get(id);
    if (!other || other.polygon.length !== topic.polygon.length) return Infinity;
    for (let i = 0; i < topic.polygon.length; i += 1)
      worst = Math.max(
        worst,
        Math.abs((topic.polygon[i] as number) - (other.polygon[i] as number))
      );
  }
  return worst / diameter;
}

export interface B2Result {
  seeds: { seed: number; maxDifference: number; disparity: number }[];
  worst: number;
}

export function b2(
  base: AtlasLayout,
  topics: readonly AtlasTopicInput[],
  notes: readonly AtlasNoteInput[],
  vectors: VectorSource
): B2Result {
  const seeds = map3dCriterion.seeds.slice(0, map3dCriterion.b.shuffles).map((seed) => {
    const tp = seededPermutation(topics.length, seed);
    const np = seededPermutation(notes.length, seed + 100);
    const shuffled = fullLayout(
      [...tp].map((i) => topics[i] as AtlasTopicInput),
      [...np].map((i) => notes[i] as AtlasNoteInput),
      vectors
    ).layout;
    const ids = [...base.notes.keys()].sort(compareIds);
    const a = Float64Array.from(
      ids.flatMap((id) => [base.notes.get(id)!.x, base.notes.get(id)!.y])
    );
    const b = Float64Array.from(
      ids.flatMap((id) => [shuffled.notes.get(id)!.x, shuffled.notes.get(id)!.y])
    );
    let disparity = Number.NaN;
    try {
      disparity = procrustesDisparity(a, b);
    } catch {
      // A map with every point in one place has no shape: the disparity stays NaN.
    }
    return { seed, maxDifference: maxCoordinateDifference(base, shuffled), disparity };
  });
  return { seeds, worst: Math.max(...seeds.map((s) => s.maxDifference)) };
}

export interface B3Result {
  shas: [string, string];
  identical: boolean;
  /** The in-memory trajectory step's SHA-256, when given, and whether the reloaded result equals it. */
  trajectorySha?: string;
  matchesTrajectory?: boolean;
  events: number;
  kinds: string[];
}

/** Applies the same delta twice to two copies decoded from the same stored bytes. */
export function b3(
  stored: Buffer,
  events: readonly DeltaEvent[],
  vectors: VectorSource,
  trajectorySha?: string
): B3Result {
  const once = deserializeLayout(stored).layout;
  const twice = deserializeLayout(stored).layout;
  applyDelta(once, events, vectors);
  applyDelta(twice, events, vectors);
  const shas: [string, string] = [layoutSha256(once), layoutSha256(twice)];
  return {
    shas,
    identical: shas[0] === shas[1],
    events: events.length,
    kinds: [...new Set(events.map((event) => event.kind))].sort(),
    ...(trajectorySha === undefined
      ? {}
      : { trajectorySha, matchesTrajectory: shas[0] === trajectorySha })
  };
}
