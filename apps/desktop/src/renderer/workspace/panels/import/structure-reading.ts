import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentDivisionKind, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type {
  StructureReadingDescription,
  StructureReadingFailureReason,
  StructureReadingOrigin,
  StructureReadingResult,
  StructureReadingUnavailableReason
} from "../../../../shared/ipc";
import { cutoffLevels, currentCutoff, isImported, type Division } from "./structure-model";

/**
 * The structure reading in the review (F7; the owner's ruling of 2026-12-11, "Pode oferecer como
 * alternativa"): on demand, the person asks the Structure reader for its own reading of a book's or
 * a paper's divisions and chooses between it and the automatic one. Measured on 114 documents each
 * reader is right where the other is wrong and no automatic arbiter exists, so the person
 * arbitrates. This module holds the pure parts (what the two readings share, the words of each
 * reason, the size and cost figures) and the hook that talks to `window.app.ingestion`; the editor
 * keeps the two readings' edits (`StructureEditor`), the bar draws them (`StructureReading.tsx`).
 */

export type ReadingKey = "auto" | "ai";

/** The Settings route of the reading's own reader ("Leitura de estrutura"). */
export const structureReaderAddress = "memora://settings/ai#ai.route.structure";
/** Settings › Prompts, where the reading's prompt is edited. */
export const promptsAddress = "memora://settings/advanced#advanced.prompts";

/** Why a reading cannot be asked now, in the person's words; null hides the offer (a kind not read). */
export const unavailableKeys: Record<StructureReadingUnavailableReason, MessageKey | null> = {
  no_writer: "import.structureEditor.aiReading.unavailable.noWriter",
  plan_without_ai: "import.structureEditor.aiReading.unavailable.planWithoutAi",
  unsupported_kind: null,
  no_evidence: "import.structureEditor.aiReading.unavailable.noEvidence",
  oversized: "import.structureEditor.aiReading.unavailable.oversized",
  structure_not_editable: "import.structureEditor.aiReading.unavailable.notEditable"
};

/** Why an asked reading brought nothing, in the person's words; null says nothing (a cancel). */
export const failureKeys: Record<StructureReadingFailureReason, MessageKey | null> = {
  ...unavailableKeys,
  // A kind not read is never offered, so a request cannot answer it; said plainly if it does.
  unsupported_kind: "import.structureEditor.aiReading.failed.unsupported",
  cancelled: null,
  call_failed: "import.structureEditor.aiReading.failed.callFailed",
  invalid_answer: "import.structureEditor.aiReading.failed.invalidAnswer",
  prompt_invalid: "import.structureEditor.aiReading.failed.promptInvalid",
  no_units: "import.structureEditor.aiReading.failed.noUnits",
  invalid_tree: "import.structureEditor.aiReading.failed.noUnits"
};

/** Where a reason is fixed, when the person can fix it from here. */
export function fixOf(
  reason: StructureReadingFailureReason
): { address: string; label: MessageKey } | null {
  if (reason === "no_writer")
    return {
      address: structureReaderAddress,
      label: "import.structureEditor.aiReading.openReader"
    };
  if (reason === "prompt_invalid")
    return { address: promptsAddress, label: "import.structureEditor.aiReading.openPrompts" };
  return null;
}

export const confidenceKeys: Record<"high" | "medium" | "low", MessageKey> = {
  high: "import.structureEditor.aiReading.confidence.high",
  medium: "import.structureEditor.aiReading.confidence.medium",
  low: "import.structureEditor.aiReading.confidence.low"
};

/** The kind a reading's units are counted in: the kind of the level "Uma fonte por" shows. */
export function unitKindOf(divisions: readonly Division[]): DocumentDivisionKind {
  const cutoff = currentCutoff(divisions);
  return cutoffLevels(divisions).find((level) => level.level === cutoff)?.kind ?? "chapter";
}

/** Whether the divisions came from a model's reading (each one it placed says so). */
export const readByAi = (divisions: readonly Division[]): boolean =>
  divisions.some(
    (division) =>
      division.metadata?.derivedFrom === "ai-proposal" ||
      division.evidence.some((evidence) => evidence.kind === "ai-proposal")
  );

/** Where a unit starts in the Markdown (its page when the Markdown offset is unknown). */
const startOf = (division: Division): string | null =>
  division.markdownStart !== undefined
    ? `m${division.markdownStart}`
    : division.startPage !== undefined
      ? `p${division.startPage}`
      : null;

export interface ReadingComparison {
  /** The units each reading makes (what an import creates). */
  autoCount: number;
  aiCount: number;
  /** The automatic units that start where one of the AI's starts. */
  shared: number;
  /** Both make the same units at the same starts. */
  sameStarts: boolean;
  /** …and give each the same title: there is nothing to choose. */
  identical: boolean;
}

/**
 * What the two readings share, from their units (the processable, kept divisions an import makes),
 * compared by where each starts in the document's Markdown.
 */
export function compareReadings(
  auto: readonly Division[],
  ai: readonly Division[]
): ReadingComparison {
  const autoUnits = auto.filter(isImported);
  const aiUnits = ai.filter(isImported);
  const aiTitles = new Map<string, string>();
  for (const unit of aiUnits) {
    const start = startOf(unit);
    if (start !== null && !aiTitles.has(start)) aiTitles.set(start, unit.title.trim());
  }
  const seen = new Set<string>();
  let shared = 0;
  let sameTitles = true;
  for (const unit of autoUnits) {
    const start = startOf(unit);
    if (start === null || seen.has(start) || !aiTitles.has(start)) continue;
    seen.add(start);
    shared += 1;
    if (aiTitles.get(start) !== unit.title.trim()) sameTitles = false;
  }
  const sameStarts =
    autoUnits.length === aiUnits.length &&
    shared === autoUnits.length &&
    aiTitles.size === aiUnits.length;
  return {
    autoCount: autoUnits.length,
    aiCount: aiUnits.length,
    shared,
    sameStarts,
    identical: sameStarts && sameTitles
  };
}

/**
 * The AI's units that differ from the automatic reading (a start it does not have, or another
 * title there): its tab opens with the parts that hold them unfolded and the first one chosen, so
 * the difference is in view at once.
 */
export function differingUnits(auto: readonly Division[], ai: readonly Division[]): string[] {
  const titles = new Map<string, string>();
  for (const unit of auto.filter(isImported)) {
    const start = startOf(unit);
    if (start !== null && !titles.has(start)) titles.set(start, unit.title.trim());
  }
  return ai
    .filter(isImported)
    .filter((unit) => {
      const start = startOf(unit);
      return start === null || titles.get(start) !== unit.title.trim();
    })
    .map((unit) => unit.id);
}

/**
 * The one sentence under the tabs that helps the person choose: how many units each reading has and
 * how many start at the same place. `unit` names a count in a reading's own word ("12 capítulos");
 * `name` is the first reading's name inside a sentence ("automática", "atual").
 */
export function comparisonSentence(
  t: (key: MessageKey, options?: { values?: Record<string, string | number> }) => string,
  comparison: ReadingComparison,
  name: string,
  unit: (reading: ReadingKey, count: number) => string
): string {
  const { autoCount, aiCount, shared } = comparison;
  if (comparison.identical)
    return t("import.structureEditor.aiReading.compare.identical", {
      values: { count: autoCount, unit: unit("auto", autoCount), name }
    });
  if (comparison.sameStarts)
    return t("import.structureEditor.aiReading.compare.sameStarts", {
      values: { count: autoCount, unit: unit("auto", autoCount) }
    });
  const counts = t("import.structureEditor.aiReading.compare.counts", {
    values: {
      name,
      autoCount,
      autoUnit: unit("auto", autoCount),
      aiCount,
      aiUnit: unit("ai", aiCount)
    }
  });
  const together = t(
    shared === 0
      ? "import.structureEditor.aiReading.compare.sharedNone"
      : shared === 1
        ? "import.structureEditor.aiReading.compare.sharedOne"
        : "import.structureEditor.aiReading.compare.shared",
    { values: { count: shared } }
  );
  return `${counts} ${together}`;
}

/** A planning bound rounded up to two significant figures, so "about" never reads low. */
export function roundUpTokens(tokens: number): number {
  if (tokens <= 0) return 0;
  if (tokens < 100) return Math.ceil(tokens / 10) * 10;
  const step = 10 ** (Math.floor(Math.log10(tokens)) - 1);
  return Math.ceil(tokens / step) * step;
}

/** "13 mil", "13K": the reading's size in the interface language, rounded up. */
export function formatTokens(locale: string, tokens: number): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumSignificantDigits: 2 }).format(
    roundUpTokens(tokens)
  );
}

export type Offer =
  /** Nothing to offer here: no origin, or a kind the reading does not read. */
  | { status: "hidden" }
  | { status: "checking" }
  | { status: "checkFailed" }
  | { status: "unavailable"; reason: StructureReadingUnavailableReason }
  | {
      status: "available";
      description: Extract<StructureReadingDescription, { available: true }>;
    };

export type ReadingRun =
  | { status: "idle" }
  /** The disclosure is open: who reads, what it receives, the size and the cost, then ask. */
  | { status: "disclosure" }
  | { status: "reading"; requestId: string }
  | { status: "failed"; reason: StructureReadingFailureReason }
  /** The AI read the same units with the same titles: nothing to choose, the first reading stays. */
  | { status: "same" }
  | { status: "arrived"; result: Extract<StructureReadingResult, { ok: true }> };

export interface StructureReadingSource {
  origin: StructureReadingOrigin;
  plan: ProcessingPlanRequest;
}

const describeOf = (source: StructureReadingSource) =>
  window.app.ingestion.describeStructureReading({ origin: source.origin, plan: source.plan });

/**
 * The reading's life in the review: `describe` when the review opens (and again when the offer is
 * opened, or the panel is shown again: a reader chosen in Settings meanwhile counts), the request
 * the person sends, its cancel, and a cancel when the review goes away with a request out.
 * `onArrived` decides, from the editor's own state, whether the answer is worth a choice: it
 * returns false when the two readings are identical.
 */
export function useStructureReading(
  source: StructureReadingSource | null,
  {
    active = true,
    onArrived
  }: {
    active?: boolean;
    onArrived: (result: Extract<StructureReadingResult, { ok: true }>) => boolean;
  }
) {
  const [offer, setOffer] = useState<Offer>(() =>
    source ? { status: "checking" } : { status: "hidden" }
  );
  const [run, setRun] = useState<ReadingRun>({ status: "idle" });
  const running = useRef<string | null>(null);
  const describeToken = useRef(0);
  const sourceRef = useRef(source);
  const arrivedRef = useRef(onArrived);
  useEffect(() => {
    sourceRef.current = source;
    arrivedRef.current = onArrived;
  });
  const key = source ? JSON.stringify(source) : null;

  const describe = useCallback(async () => {
    const current = sourceRef.current;
    if (!current) return;
    const token = ++describeToken.current;
    // A recheck keeps what was said on screen until its answer lands.
    setOffer((previous) =>
      previous.status === "available" || previous.status === "unavailable"
        ? previous
        : { status: "checking" }
    );
    try {
      const description = await describeOf(current);
      if (token !== describeToken.current) return;
      setOffer(
        description.available
          ? { status: "available", description }
          : description.reason === "unsupported_kind"
            ? { status: "hidden" }
            : { status: "unavailable", reason: description.reason }
      );
    } catch {
      if (token === describeToken.current) setOffer({ status: "checkFailed" });
    }
  }, []);

  useEffect(() => {
    if (!key || !active) return;
    void describe();
  }, [key, active, describe]);

  const cancelRunning = useCallback(() => {
    const requestId = running.current;
    if (!requestId) return;
    running.current = null;
    void window.app.ingestion.cancelStructureReading({ requestId }).catch(() => false);
  }, []);

  // A request still out when the review goes away (back, import, later, the panel closed) stops.
  useEffect(() => cancelRunning, [cancelRunning]);

  const open = useCallback(() => {
    setRun({ status: "disclosure" });
    void describe();
  }, [describe]);
  const close = useCallback(() => setRun({ status: "idle" }), []);

  const send = useCallback(async () => {
    const current = sourceRef.current;
    if (!current || running.current) return;
    const requestId = window.crypto.randomUUID();
    running.current = requestId;
    setRun({ status: "reading", requestId });
    let result: StructureReadingResult;
    try {
      result = await window.app.ingestion.requestStructureReading({
        origin: current.origin,
        plan: current.plan,
        requestId
      });
    } catch {
      result = { ok: false, reason: "call_failed", usage: null };
    }
    // A cancelled or superseded request says nothing: the person already moved on.
    if (running.current !== requestId) return;
    running.current = null;
    if (!result.ok) {
      setRun(
        result.reason === "cancelled"
          ? { status: "idle" }
          : { status: "failed", reason: result.reason }
      );
      return;
    }
    setRun(arrivedRef.current(result) ? { status: "arrived", result } : { status: "same" });
  }, []);

  /** "Cancelar leitura": the request stops and the offer comes back, with nothing said. */
  const cancel = useCallback(() => {
    cancelRunning();
    setRun({ status: "idle" });
  }, [cancelRunning]);

  return { offer, run, open, close, send, cancel, cancelRunning, recheck: describe };
}
