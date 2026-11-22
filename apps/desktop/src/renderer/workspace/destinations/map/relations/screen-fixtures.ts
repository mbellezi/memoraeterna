import { createGraphPhysics } from "../../../../components/graph/physics";
import { screenLocale } from "../../../screen-locale";
import { screenVariant } from "../../../screen-variant";
import type { BranchLayoutFactory } from "./RelationsCanvas";
import { densityScopeId, toBranchResult, type DensityInput } from "./__fixtures__/density-fixtures";
import type { RelationsBranchResult } from "../../../../../shared/ipc-relations-branch";

/**
 * What the screen modules of the Grafo's branch scope share (F6 T214): the layout that settles in the
 * page (the capture's bundle carries no Web Worker) and the run's `density-10|100|1000` variant as
 * the `relations.branch` answer. Read at render and answer time, never at import.
 */

/**
 * The same physics the worker runs settles here, before the shot, and hands the canvas its final
 * positions (the app lays out in the worker). Deterministic: the seeds and the ticks are fixed.
 */
export const settledLayout: BranchLayoutFactory = (nodes, edges, forces, onPositions) => {
  const physics = createGraphPhysics(nodes, edges, forces, false);
  for (let tick = 0; tick < 800 && !physics.tick(); tick += 1);
  queueMicrotask(() => onPositions(physics.positions(), false));
  return { kill: () => undefined };
};

const built = new Map<string, { scopeId: string; result: RelationsBranchResult }>();

/** The run's density variant as a branch answer, or null when the run names none. */
export function densityBranch(): { scopeId: string; result: RelationsBranchResult } | null {
  const variant = screenVariant<DensityInput>("density");
  if (!variant) return null;
  const language = variant.language ?? (screenLocale() === "pt-BR" ? "pt-BR" : "en");
  const key = `${variant.name}:${language}`;
  let value = built.get(key);
  if (!value) {
    value = toBranchResult(variant.data, language);
    built.set(key, value);
  }
  return value;
}

export { densityScopeId };
