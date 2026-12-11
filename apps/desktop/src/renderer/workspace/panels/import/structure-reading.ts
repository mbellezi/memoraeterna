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
 * alternativa"): on demand, the person asks the AI for its own reading of a book's or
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
  oversized: "import.structureEditor.aiReading.failed.oversized",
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

/** A unit's place in document order, for containment: its offset, else its page. */
const positionOf = (division: Division): number =>
  division.markdownStart ?? (division.startPage ?? 0) * 1e7;

export interface ReadingComparison {
  /** The units each reading makes (what an import creates). */
  autoCount: number;
  aiCount: number;
  /** Both make the same units at the same starts. */
  sameStarts: boolean;
  /** …and give each the same title: there is nothing to choose. */
  identical: boolean;
}

/** What a row's tag says it is: a unit one reading starts and the other does not, or another title. */
export type DifferenceTag = "onlyAi" | "onlyAuto" | "title";

/** The one difference said in words, when there is exactly one and it reads simply. */
export type SingleDifference =
  | { kind: "split"; title: string; page: number | undefined }
  | { kind: "join"; first: string; second: string }
  | { kind: "retitled"; auto: string; ai: string }
  | { kind: "added"; title: string; page: number | undefined }
  | { kind: "left"; title: string };

export interface ReadingDifferences {
  /** The tag of each differing unit, by id, in each reading's tree. */
  tags: Record<ReadingKey, ReadonlyMap<string, DifferenceTag>>;
  /**
   * The points where the readings differ, in document order: a unit split or joined, a unit only
   * one reading has, a title. Each names its row in each reading (null when that reading has none).
   */
  points: Array<Record<ReadingKey, string | null>>;
  single: SingleDifference | null;
}

/**
 * Where the two readings differ, from their units (the processable, kept divisions an import makes)
 * as they stand now, compared by where each starts in the document's Markdown. A unit one reading
 * starts and the other does not is tagged in its own tree; a shared start with another title is
 * tagged in both. Differences that touch the same units (an AI unit that splits an automatic one,
 * with the title of its first half changed) count as one point.
 */
export function readingDifferences(
  auto: readonly Division[],
  ai: readonly Division[]
): ReadingDifferences {
  const units = { auto: auto.filter(isImported), ai: ai.filter(isImported) };
  const firstAt = (list: readonly Division[]) => {
    const map = new Map<string, Division>();
    for (const unit of list) {
      const start = startOf(unit);
      if (start !== null && !map.has(start)) map.set(start, unit);
    }
    return map;
  };
  const starts = { auto: firstAt(units.auto), ai: firstAt(units.ai) };
  const tags = { auto: new Map<string, DifferenceTag>(), ai: new Map<string, DifferenceTag>() };
  // Union-find over the units of both readings ("auto:id", "ai:id").
  const parent = new Map<string, string>();
  const find = (node: string): string => {
    const up = parent.get(node) ?? node;
    if (up === node) return node;
    const root = find(up);
    parent.set(node, root);
    return root;
  };
  const join = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(rb, ra);
  };
  const node = (reading: ReadingKey, unit: Division) => `${reading}:${unit.id}`;
  const containing = (list: readonly Division[], unit: Division) => {
    let found: Division | null = null;
    for (const candidate of list) {
      if (positionOf(candidate) > positionOf(unit)) break;
      found = candidate;
    }
    return found;
  };
  const marked = new Set<string>();
  for (const [reading, other] of [
    ["ai", "auto"],
    ["auto", "ai"]
  ] as const)
    for (const unit of units[reading]) {
      const start = startOf(unit);
      if (start !== null && starts[reading].get(start) !== unit) continue;
      if (start !== null && starts[other].has(start)) continue;
      tags[reading].set(unit.id, reading === "ai" ? "onlyAi" : "onlyAuto");
      marked.add(node(reading, unit));
      parent.set(node(reading, unit), parent.get(node(reading, unit)) ?? node(reading, unit));
      // The unit it falls in on the other side, and that unit's twin on this side: a split (or a
      // join) is one point with the half that kept the start.
      const host = containing(units[other], unit);
      if (!host) continue;
      join(node(reading, unit), node(other, host));
      const hostStart = startOf(host);
      const twin = hostStart === null ? undefined : starts[reading].get(hostStart);
      if (twin && twin !== unit) join(node(reading, unit), node(reading, twin));
    }
  for (const [start, unit] of starts.auto) {
    const twin = starts.ai.get(start);
    if (!twin || twin.title.trim() === unit.title.trim()) continue;
    tags.auto.set(unit.id, "title");
    tags.ai.set(twin.id, "title");
    marked.add(node("auto", unit));
    marked.add(node("ai", twin));
    join(node("auto", unit), node("ai", twin));
  }
  // The points: each group of linked units holding at least one tag.
  const groups = new Map<string, { auto: Division[]; ai: Division[] }>();
  for (const reading of ["auto", "ai"] as const)
    for (const unit of units[reading]) {
      const key = node(reading, unit);
      if (!parent.has(key) && !marked.has(key)) continue;
      const root = find(key);
      const group = groups.get(root) ?? { auto: [], ai: [] };
      group[reading].push(unit);
      groups.set(root, group);
    }
  const ordered = [...groups.values()]
    .filter((group) =>
      [...group.auto.map((u) => node("auto", u)), ...group.ai.map((u) => node("ai", u))].some(
        (key) => marked.has(key)
      )
    )
    .sort(
      (a, b) =>
        Math.min(...[...a.auto, ...a.ai].map(positionOf)) -
        Math.min(...[...b.auto, ...b.ai].map(positionOf))
    );
  const rowOf = (reading: ReadingKey, list: Division[]) =>
    (list.find((unit) => tags[reading].has(unit.id)) ?? list[0])?.id ?? null;
  return {
    tags,
    points: ordered.map((group) => ({
      auto: rowOf("auto", group.auto),
      ai: rowOf("ai", group.ai)
    })),
    single: ordered.length === 1 ? describeGroup(ordered[0]!, tags) : null
  };
}

function describeGroup(
  group: { auto: Division[]; ai: Division[] },
  tags: Record<ReadingKey, ReadonlyMap<string, DifferenceTag>>
): SingleDifference | null {
  const [a, b] = [group.auto, group.ai];
  const onlyAi = b.filter((unit) => tags.ai.get(unit.id) === "onlyAi");
  const onlyAuto = a.filter((unit) => tags.auto.get(unit.id) === "onlyAuto");
  if (a.length === 1 && b.length === 2 && onlyAi.length === 1 && onlyAuto.length === 0)
    return { kind: "split", title: a[0]!.title.trim(), page: onlyAi[0]!.startPage };
  if (a.length === 2 && b.length === 1 && onlyAuto.length === 1 && onlyAi.length === 0)
    return { kind: "join", first: a[0]!.title.trim(), second: a[1]!.title.trim() };
  if (a.length === 1 && b.length === 1 && tags.auto.get(a[0]!.id) === "title")
    return { kind: "retitled", auto: a[0]!.title.trim(), ai: b[0]!.title.trim() };
  if (a.length === 0 && b.length === 1)
    return { kind: "added", title: b[0]!.title.trim(), page: b[0]!.startPage };
  if (b.length === 0 && a.length === 1) return { kind: "left", title: a[0]!.title.trim() };
  return null;
}

/** How many units each reading makes and whether they start, and are named, alike. */
export function compareReadings(
  auto: readonly Division[],
  ai: readonly Division[]
): ReadingComparison {
  const differences = readingDifferences(auto, ai);
  const tagged = [...differences.tags.auto.values(), ...differences.tags.ai.values()];
  const sameStarts = !tagged.some((tag) => tag !== "title");
  return {
    autoCount: auto.filter(isImported).length,
    aiCount: ai.filter(isImported).length,
    sameStarts,
    identical: sameStarts && tagged.length === 0
  };
}

type Translate = (
  key: MessageKey,
  options?: { values?: Record<string, string | number> }
) => string;

/** The one difference in a sentence, or how many points differ. */
function differenceSentence(t: Translate, differences: ReadingDifferences): string {
  const single = differences.single;
  if (!single)
    return differences.points.length === 1
      ? t("import.structureEditor.aiReading.compare.onePoint")
      : t("import.structureEditor.aiReading.compare.points", {
          values: { count: differences.points.length }
        });
  switch (single.kind) {
    case "split":
      return single.page !== undefined
        ? t("import.structureEditor.aiReading.compare.split", {
            values: { title: single.title, page: single.page }
          })
        : t("import.structureEditor.aiReading.compare.splitNoPage", {
            values: { title: single.title }
          });
    case "join":
      return t("import.structureEditor.aiReading.compare.join", {
        values: { first: single.first, second: single.second }
      });
    case "retitled":
      return t("import.structureEditor.aiReading.compare.retitled", {
        values: { auto: single.auto, ai: single.ai }
      });
    case "added":
      return single.page !== undefined
        ? t("import.structureEditor.aiReading.compare.added", {
            values: { title: single.title, page: single.page }
          })
        : t("import.structureEditor.aiReading.compare.addedNoPage", {
            values: { title: single.title }
          });
    case "left":
      return t("import.structureEditor.aiReading.compare.left", {
        values: { title: single.title }
      });
  }
}

/**
 * The sentence under the tabs that helps the person choose: how many units each reading makes and
 * where they differ ("Automática: 10 capítulos. IA: 11. A IA separa “Capítulos IV e V” em dois
 * (p. 79)."). `name` is the first tab's name ("Automática", "Atual"); `unit` names a count in a
 * reading's own word; `inline` is the first reading's name inside a sentence ("automática").
 */
export function comparisonSentence(
  t: Translate,
  auto: readonly Division[],
  ai: readonly Division[],
  {
    name,
    inline,
    unit
  }: { name: string; inline: string; unit: (reading: ReadingKey, count: number) => string }
): string {
  const comparison = compareReadings(auto, ai);
  const { autoCount, aiCount } = comparison;
  if (comparison.identical)
    return t("import.structureEditor.aiReading.compare.identical", {
      values: { count: autoCount, unit: unit("auto", autoCount), name: inline }
    });
  const differences = readingDifferences(auto, ai);
  if (comparison.sameStarts && differences.points.length > 1)
    return t("import.structureEditor.aiReading.compare.sameStarts", {
      values: { count: autoCount, unit: unit("auto", autoCount) }
    });
  const autoUnit = unit("auto", autoCount);
  const aiUnit = unit("ai", aiCount);
  // "IA: 11." when both count in the same word; the AI's word otherwise ("IA: 9 seções.").
  const counts =
    aiUnit === unit("auto", aiCount)
      ? t("import.structureEditor.aiReading.compare.countsSameUnit", {
          values: { name, autoCount, autoUnit, aiCount }
        })
      : t("import.structureEditor.aiReading.compare.counts", {
          values: { name, autoCount, autoUnit, aiCount, aiUnit }
        });
  return `${counts} ${differenceSentence(t, differences)}`;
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
  /** The disclosure is open: who reads, what it receives and the cost, then ask. */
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
    onArrived,
    onFailed
  }: {
    active?: boolean;
    onArrived: (result: Extract<StructureReadingResult, { ok: true }>) => boolean;
    /** A request came back without a reading (never a cancel): the editor says why. */
    onFailed?: (reason: StructureReadingFailureReason) => void;
  }
) {
  const [offer, setOffer] = useState<Offer>(() =>
    source ? { status: "checking" } : { status: "hidden" }
  );
  const [run, setRun] = useState<ReadingRun>({ status: "idle" });
  // Where closing the disclosure or cancelling returns: nothing asked yet, or the last outcome.
  const settled = useRef<ReadingRun>({ status: "idle" });
  /** A reading came back (the same one or another): the offer then asks for another. */
  const [asked, setAsked] = useState(false);
  const running = useRef<string | null>(null);
  const describeToken = useRef(0);
  const sourceRef = useRef(source);
  const arrivedRef = useRef(onArrived);
  const failedRef = useRef(onFailed);
  useEffect(() => {
    sourceRef.current = source;
    arrivedRef.current = onArrived;
    failedRef.current = onFailed;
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
  const close = useCallback(() => setRun(settled.current), []);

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
      if (result.reason === "cancelled") setRun(settled.current);
      else {
        failedRef.current?.(result.reason);
        setRun({ status: "failed", reason: result.reason });
      }
      return;
    }
    const outcome: ReadingRun = arrivedRef.current(result)
      ? { status: "arrived", result }
      : { status: "same" };
    settled.current = outcome;
    setAsked(true);
    setRun(outcome);
  }, []);

  /** "Cancelar leitura": the request stops and the bar returns to where it was before the ask. */
  const cancel = useCallback(() => {
    cancelRunning();
    setRun(settled.current);
  }, [cancelRunning]);

  return { offer, run, asked, open, close, send, cancel, cancelRunning, recheck: describe };
}
