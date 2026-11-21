// The import plan's cost line (F4 D14, spec 3.3; drawn by the rebuilt import's `ImportEstimate`): what
// an import would cost on the route that writes. The price is the main process's
// (`budget.estimateImport` prices a chunk count on the route's price entry); this module turns the
// size of what the person is importing into that count, decides when the plan spends anything, and
// names the line that words the answer. A subscription route has no extra cost, a local one costs
// nothing, and a source whose size is not known yet never gets an invented number.
import {
  defaultChunkingConfig,
  defaultImportConfig,
  resolveProcessingPlan,
  type ImportEstimate,
  type ProcessingPlanRequest,
  type ProcessingStage
} from "@app/domain";

import type { MessageKey } from "@app/i18n";

import type { DesktopApi, FileMetadataExtractionResult } from "../../../shared/ipc";
import { formatUsd } from "./onboarding-model";

/**
 * The preview of a picked file stops here (`fileMetadataExtractionResultSchema`); the length is the
 * import config's, which the main process cuts the preview with.
 */
export const previewCharacterLimit = defaultImportConfig.previewCharacters;

/** How many chunks the import has, as far as it is known. */
export type ChunkBasis =
  | { kind: "known"; chunks: number }
  /** The preview ended before the file did: the import has at least this many. */
  | { kind: "atLeast"; chunks: number }
  | { kind: "unknown" };

export function chunksOfText(text: string): number {
  return text.trim() === "" ? 0 : Math.ceil(text.length / defaultChunkingConfig.targetCharacters);
}

/**
 * The basis of an import from what the form holds: pasted or written text is counted whole; a
 * picked file is counted from its preview, which is the whole file when it was not truncated.
 */
export function importChunkBasis(input: {
  origin: "manual" | "file";
  content: string;
  file: Pick<FileMetadataExtractionResult, "preview"> | null;
}): ChunkBasis {
  if (input.origin === "manual") return { kind: "known", chunks: chunksOfText(input.content) };
  const preview = input.file?.preview;
  if (!preview) return { kind: "unknown" };
  return preview.truncated
    ? { kind: "atLeast", chunks: Math.max(chunksOfText(preview.text), 1) }
    : { kind: "known", chunks: chunksOfText(preview.text) };
}

/** The stages whose calls a writing model makes (the others embed, rank or store). */
const writerStages: ReadonlySet<ProcessingStage> = new Set<ProcessingStage>([
  "summarization",
  "atomicNotes",
  "knowledgeGraph",
  "atomicNoteMatching",
  "sourceMatching"
]);

/** Whether a stage calls a writing model (the others embed, rank or store). */
export const isWriterStage = (stage: ProcessingStage): boolean => writerStages.has(stage);

/** Whether the plan calls a writing model at all: a plan without such a stage spends nothing. */
export function planUsesWriter(plan: ProcessingPlanRequest): boolean {
  return resolveProcessingPlan(plan).effectiveStages.some((stage) => writerStages.has(stage));
}

/** What the line says it is, which also picks its glyph. */
export type CostKind =
  "metered" | "subscription" | "local" | "noModel" | "searchable" | "storeOnly";

/** The line the import shows for a plan: one sentence, never two stacked hedges. */
export interface CostLine {
  kind: CostKind;
  key: MessageKey;
  values?: { model?: string };
  /**
   * The amount phrase ("Cerca de US$ 0,01"), kept apart so the line can set it heavier: the
   * sentence's `{figure}` is this phrase, translated from its own key.
   */
  figure?: { key: MessageKey; amount: string };
  /** Money can be spent with no number shown first: the one line that asks for attention. */
  attention?: boolean;
}

/**
 * What a read answers: the main process's estimate, or "unpriced" for a plan with a model that does
 * not write (searchable processing embeds and ranks, it never calls a writing model).
 */
export type Reading = ImportEstimate | { billing: "unpriced" };

/**
 * The line for an answer of `budget.estimateImport`. A priced route reads as an amount when the size
 * is known; when it is not (the options sheet opens before a file is read) the line says the route is
 * paid and whether the import will show the amount: `review` is "Revisar a estrutura antes de
 * importar" (the review shows it, an import without it starts straight away); left out, the size is
 * simply not known.
 */
export function costLine(
  reading: Reading,
  basis: ChunkBasis,
  locale: string,
  review?: boolean,
  model?: string | null
): CostLine {
  // The model's name where the line speaks of the model; "this model" when the route names none.
  const named = model ? { values: { model } } : {};
  switch (reading.billing) {
    case "subscription":
      return { kind: "subscription", key: "import.cost.subscription" };
    case "local":
      return { kind: "local", key: "import.cost.local" };
    case "none":
      return { kind: "noModel", key: "import.cost.noModel" };
    case "unpriced":
      return { kind: "searchable", key: "import.cost.searchable" };
    case "per_token": {
      if (basis.kind === "unknown") {
        if (review === undefined)
          return {
            kind: "metered",
            key: model ? "import.cost.unknownSizeNamed" : "import.cost.unknownSize",
            ...named
          };
        return review
          ? {
              kind: "metered",
              key: model ? "import.cost.meteredCheckedNamed" : "import.cost.meteredChecked",
              ...named
            }
          : {
              kind: "metered",
              key: model ? "import.cost.meteredUncheckedNamed" : "import.cost.meteredUnchecked",
              ...named,
              attention: true
            };
      }
      const estimated = !reading.known;
      // Under a cent the amount would read "$0.00": say so instead of a number that looks free.
      if (Math.round(reading.usd * 100) === 0)
        return {
          kind: "metered",
          key: estimated
            ? model
              ? "import.cost.underCentEstimatedNamed"
              : "import.cost.underCentEstimated"
            : "import.cost.underCent",
          ...(model && estimated ? { values: { model } } : {}),
          figure: { key: "import.cost.figureUnder", amount: formatUsd(locale, 0.01) }
        };
      const amount = formatUsd(locale, reading.usd);
      const atLeast = basis.kind === "atLeast";
      const key: MessageKey = atLeast
        ? estimated
          ? model
            ? "import.cost.atLeastAmountEstimatedNamed"
            : "import.cost.atLeastAmountEstimated"
          : "import.cost.atLeastAmount"
        : estimated
          ? model
            ? "import.cost.aboutAmountEstimatedNamed"
            : "import.cost.aboutAmountEstimated"
          : "import.cost.aboutAmount";
      return {
        kind: "metered",
        key,
        ...(model && estimated ? { values: { model } } : {}),
        figure: {
          key: atLeast ? "import.cost.figureAtLeast" : "import.cost.figureAbout",
          amount
        }
      };
    }
  }
}

export type ChipState =
  { status: "loading" } | { status: "error" } | { status: "ready"; reading: Reading };

export type EstimateApi = Pick<DesktopApi["budget"], "estimateImport">;

/** The reading for a plan and a basis: no call when the plan writes nothing, one call otherwise. */
export async function loadImportEstimate(
  api: EstimateApi,
  plan: ProcessingPlanRequest,
  basis: ChunkBasis
): Promise<ChipState> {
  if (!planUsesWriter(plan)) return { status: "ready", reading: { billing: "unpriced" } };
  try {
    const estimate = await api.estimateImport({
      chunkCount: basis.kind === "unknown" ? 0 : basis.chunks
    });
    return { status: "ready", reading: estimate };
  } catch {
    return { status: "error" };
  }
}
