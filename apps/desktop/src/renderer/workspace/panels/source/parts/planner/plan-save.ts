import { SourceDescriptorSchema, type ContentsPlanEntry } from "@app/domain";

import { orderStopOf } from "../parts-model";

/**
 * "Guardar plano" (D47 A1, T238's field): the plan goes into the container's descriptor through one
 * `editSource`, with the descriptor as stored and only its `tableOfContents` replaced, guarded by the
 * `updatedAt` the planner opened on. A container that changed since (a plan saved from another
 * panel, a rename) is never written over: the save stops and says so, and the pasted text stays.
 * The parts are never touched: a plan changes only the rows still to write.
 */

export type PlanSaveOutcome =
  | { status: "saved" }
  /** The container changed after the planner opened (another panel saved): reload first. */
  | { status: "changed" }
  /** The container is being processed: main refuses an edit until the run ends. */
  | { status: "processing" }
  | { status: "gone" }
  | { status: "failed" };

export type PlanSaveApi = {
  knowledge: Pick<Window["app"]["knowledge"], "getSourceDetail">;
  ingestion: Pick<Window["app"]["ingestion"], "editSource">;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An instant to the millisecond (a read may carry microseconds; the edit compares milliseconds). */
const instant = (value: string) => new Date(value).getTime();

export async function savePlan(
  api: PlanSaveApi,
  input: { containerId: string; seenUpdatedAt: string; entries: readonly ContentsPlanEntry[] }
): Promise<PlanSaveOutcome> {
  try {
    const detail = await api.knowledge.getSourceDetail(input.containerId);
    if (!detail) return { status: "gone" };
    // The stored descriptor is the one written back; a container read again since the planner
    // opened is the person's to see first.
    if (instant(detail.updatedAt) !== instant(input.seenUpdatedAt)) return { status: "changed" };
    const stored = isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : null;
    if (!stored) return { status: "failed" };
    const descriptor = SourceDescriptorSchema.safeParse({
      ...stored,
      tableOfContents: input.entries
    });
    if (!descriptor.success) return { status: "failed" };
    await api.ingestion.editSource({
      sourceItemId: input.containerId,
      expectedUpdatedAt: new Date(input.seenUpdatedAt).toISOString(),
      descriptor: descriptor.data
    });
    return { status: "saved" };
  } catch (error) {
    const stop = orderStopOf(error);
    return {
      status: stop === "changed" ? "changed" : stop === "processing" ? "processing" : "failed"
    };
  }
}
