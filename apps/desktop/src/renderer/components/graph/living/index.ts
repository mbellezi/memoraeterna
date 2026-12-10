import { createWorkerLayout } from "./client";
import { createLivingScene } from "./scene";
import type { LivingGraphFactory } from "./types";

export { livingAreaColours } from "./area-colours";
export type * from "./contract";
export type * from "./types";

/**
 * The living graph's scene (`scene.ts`): the layout runs in the worker (`client.ts`) unless the
 * host hands another engine (a capture or a test settles it on the main thread).
 */
export const createLivingGraph: LivingGraphFactory = (options) =>
  createLivingScene({ ...options, createLayout: options.createLayout ?? createWorkerLayout });
