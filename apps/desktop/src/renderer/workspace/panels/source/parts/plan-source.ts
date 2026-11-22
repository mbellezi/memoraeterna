import { z } from "zod";
import { ContentsPlanEntrySchema, ContentsPlanSchema, type ContentsPlanEntry } from "@app/domain";

import { workbenchPlanStorageKey } from "../../import/composer/recents";

/**
 * The one plan reader of the workbench (D47, spec 3.13 and 3.14): a container's contents plan is its
 * descriptor's `tableOfContents` (T238); only when the descriptor holds none is the local fallback
 * key read (`memora.workbench.plan.v1`, written by the plan's card if T238 had not merged). Both are
 * read through their schemas: an invalid value reads as no plan. Pure but for the storage read.
 */

export interface ContainerPlan {
  entries: readonly ContentsPlanEntry[];
  /** The plan came from this Mac's window storage, not from the container's descriptor. */
  local: boolean;
}

const localPlansSchema = z.object({
  v: z.literal(1),
  plans: z.record(
    z.string(),
    z.object({
      entries: z.array(ContentsPlanEntrySchema).min(1).max(500),
      savedAt: z.string()
    })
  )
});

type PlanStorage = Pick<Storage, "getItem">;

function windowStorage(): PlanStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The local fallback plan of one container, or null (missing, unreadable or invalid). */
export function readLocalPlan(
  containerId: string,
  storage: PlanStorage | null = windowStorage()
): readonly ContentsPlanEntry[] | null {
  let raw: string | null;
  try {
    raw = storage?.getItem(workbenchPlanStorageKey) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const value = localPlansSchema.safeParse(parsed);
  return value.success ? (value.data.plans[containerId]?.entries ?? null) : null;
}

/**
 * The container's plan: the descriptor's field first, the local key only when the descriptor has
 * none. Null when neither holds a valid plan.
 */
export function readContainerPlan(
  containerId: string,
  descriptor: Record<string, unknown> | null | undefined,
  storage: PlanStorage | null = windowStorage()
): ContainerPlan | null {
  const own = ContentsPlanSchema.safeParse(descriptor?.tableOfContents);
  if (own.success) return { entries: own.data, local: false };
  const local = readLocalPlan(containerId, storage);
  return local ? { entries: local, local: true } : null;
}
