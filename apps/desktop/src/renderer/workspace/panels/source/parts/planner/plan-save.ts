import { SourceDescriptorSchema, type ContentsPlanEntry, type SourceDescriptor } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import { isMessageKey } from "../../../../../components/onboarding/onboarding-model";
import { errorMessageKey } from "../../../import/descriptor-values";
import { cleanDescriptor, lossesFor, lossKey, type StoredLoss } from "../../edit/edit-model";
import { orderStopOf } from "../parts-model";

/**
 * "Guardar plano" (D47 A1, T238's field): the plan goes into the container's descriptor through one
 * `editSource`, with the descriptor AS STORED and only its `tableOfContents` replaced, guarded by the
 * `updatedAt` the planner opened on (captured when it opened, never a later read of the page: C1).
 * A container that changed since (a plan saved from another panel, a rename) is never written over:
 * the save stops and says so, and the pasted text stays. The parts are never touched.
 * A container stored in an older form (a key or a value its kind's schema no longer takes) is saved
 * as its other saves are (T241): cleaned (`cleanDescriptor`), after the person accepted the losses the
 * page named (`lossKey`), never with the schema's defaults.
 */

export type PlanSaveOutcome =
  /**
   * Saved; `updatedAt` is the container's stamp after the save (read again), so a planner opened
   * again before the page re-reads guards on it, not on the stamp the save moved (K2). Null when
   * that read failed: the page's next read gives it.
   */
  | { status: "saved"; updatedAt?: string | null }
  /** The container changed after the planner opened (another panel saved): reload first. */
  | { status: "changed" }
  /** The container is being processed: main refuses an edit until the run ends. */
  | { status: "processing" }
  | { status: "gone" }
  /**
   * The container's stored data is in an older form, and the cleaning would drop or change these
   * stored values: nothing is written until the person accepts them ("Salvar mesmo assim").
   */
  | { status: "losses"; losses: StoredLoss[] }
  /**
   * The container's stored data is in an older form even the cleaning cannot save: nothing is
   * written, and the line says why, rather than repairing it with the schema's defaults.
   */
  | { status: "legacy" }
  /** Not saved: `reason` is main's own words when it gave a known one (G3). */
  | { status: "failed"; reason?: MessageKey };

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
  input: {
    containerId: string;
    seenUpdatedAt: string;
    entries: readonly ContentsPlanEntry[];
    /** The losses the person accepted, as `lossKey` names them. */
    accepted?: string;
  }
): Promise<PlanSaveOutcome> {
  try {
    const detail = await api.knowledge.getSourceDetail(input.containerId);
    if (!detail) return { status: "gone" };
    // The stored descriptor is the one written back; a container read again since the planner
    // opened is the person's to see first.
    if (instant(detail.updatedAt) !== instant(input.seenUpdatedAt)) return { status: "changed" };
    const stored = isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : null;
    if (!stored) return { status: "failed" };
    // Sent as stored: the schema's parse would add its defaults (a missing language becomes "und",
    // which main writes to the source, its documents and its work). The parse only says whether
    // main will take it. X4: with the source's own title (its column), as T241's saves send it:
    // main writes the column from the descriptor, so a stored title that differs would rename it.
    const tableOfContents = input.entries;
    let descriptor: Record<string, unknown> = { ...stored, title: detail.title, tableOfContents };
    // The stored values this save drops or changes, named as T241's saves name them ("Título
    // guardado … passa a …" first): as stored, only the title; an older form, all the cleaning's.
    let losses = lossesFor(detail, []).filter((loss) => loss.reason === "title");
    if (!SourceDescriptorSchema.safeParse(descriptor).success) {
      // An older form: the same cleaning and the same ask as the container's own saves (T241).
      descriptor = { ...cleanDescriptor(detail).descriptor, title: detail.title, tableOfContents };
      if (!SourceDescriptorSchema.safeParse(descriptor).success) return { status: "legacy" };
      losses = lossesFor(detail, []);
    }
    if (losses.length > 0 && input.accepted !== lossKey(losses))
      return { status: "losses", losses };
    await api.ingestion.editSource({
      sourceItemId: input.containerId,
      expectedUpdatedAt: new Date(input.seenUpdatedAt).toISOString(),
      descriptor: descriptor as unknown as SourceDescriptor
    });
    const after = await api.knowledge.getSourceDetail(input.containerId).catch(() => null);
    return { status: "saved", updatedAt: after?.updatedAt ?? null };
  } catch (error) {
    const stop = orderStopOf(error);
    if (stop !== "failed") return { status: stop };
    // Q6: a reason is shown only when the catalogue has it; any other text gets the generic line.
    const reason = errorMessageKey(error);
    return reason.startsWith("errors.") &&
      reason !== "errors.common.unknown" &&
      isMessageKey(reason)
      ? { status: "failed", reason }
      : { status: "failed" };
  }
}
