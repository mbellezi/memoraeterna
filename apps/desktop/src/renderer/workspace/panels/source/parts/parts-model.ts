import type { ContentsPlanEntry } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { LibraryPart } from "../../../../../shared/ipc-library";
import {
  formatPartNumber,
  nextPartSlot,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  partUnitOf,
  type ContainerType,
  type PartKind,
  type PartUnit
} from "../../import/composer/part-rules";

/**
 * The workbench's list (D47 "The workbench", T240): a container's parts in their order, with the
 * planned parts derived on every read from the plan and never stored, the counts above the list,
 * the one target of "Escrever capítulo {number}" and N¹, a part's neighbours, and the words a row is
 * named by. Pure: the controller reads, these rules decide, the views draw.
 */

/** A written part's state, as a glyph and a word (frame 1a). */
export type PartState = "ready" | "generating" | "stored" | "queued" | "needsYou";

export interface WrittenRow {
  kind: "part";
  id: string;
  title: string;
  /** The number as written ("7", "IX", "Prefácio"), or null. */
  number: string | null;
  /** The number's value when it is one (arabic or roman), else null. */
  value: number | null;
  firstPage: string | null;
  noteCount: number;
  state: PartState;
  updatedAt: string;
}

export interface PlannedRow {
  kind: "planned";
  /** Stable within one read: the plan row's index, or `draft` for a draft with no plan row. */
  key: string;
  title: string;
  number: string | null;
  value: number | null;
  firstPage: string | null;
  lastPage: string | null;
  /** The row is the page's target: the one N¹ and the primary write. */
  next: boolean;
  /** The target's slot holds a draft: the row says "rascunho" and "Continuar". */
  draft: boolean;
}

export type WorkbenchRow = WrittenRow | PlannedRow;

export function partStateOf(part: Pick<LibraryPart, "processingStatus" | "noteCount">): PartState {
  switch (part.processingStatus) {
    case "running":
      return "generating";
    case "pending":
      return "queued";
    case "failed":
    case "canceled":
      return "needsYou";
    case "succeeded":
      return part.noteCount > 0 ? "ready" : "stored";
  }
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .trim();

const pageValue = (page: string | null | undefined): number | null => {
  const match = page ? /^\s*(\d{1,6})/u.exec(page) : null;
  return match ? Number(match[1]) : null;
};

const byMissingLast = (left: number | null, right: number | null) =>
  left === null ? (right === null ? 0 : 1) : right === null ? -1 : left - right;

/** Parts in the container's order: by number value, then position, then creation (D47). */
export function orderParts(parts: readonly LibraryPart[], unit: PartUnit): LibraryPart[] {
  const created = (part: LibraryPart) => Date.parse(part.createdAt);
  const tail = (left: LibraryPart, right: LibraryPart) =>
    byMissingLast(left.structurePosition, right.structurePosition) ||
    created(left) - created(right) ||
    left.id.localeCompare(right.id);
  if (unit === "articles")
    return [...parts].sort(
      (left, right) =>
        byMissingLast(pageValue(left.firstPage), pageValue(right.firstPage)) ||
        created(left) - created(right) ||
        left.id.localeCompare(right.id)
    );
  return [...parts].sort((left, right) => {
    const a = parsePartNumber(left.number)?.value ?? null;
    const b = parsePartNumber(right.number)?.value ?? null;
    // A label that is not a number ("Prefácio") comes after the numbered parts.
    return byMissingLast(a, b) || tail(left, right);
  });
}

/** What the page knows of a container's draft (the part composer's, `memora.import.draft.v2`). */
export interface ContainerDraft {
  number: string | null;
  title: string;
  savedAt: string;
}

/**
 * The page's one target (D47 "Keys"): the lowest plan slot without a part, else the next number (the
 * part composer's own rule, `nextPartSlot`). When the container holds a part draft, the composer
 * restores it whatever opens it, so the target is the draft's slot and the control reads "Continuar".
 */
export interface PartTarget {
  /** "6", "IX"; null for an article, or when the read stopped before the end. */
  number: string | null;
  /** The plan's title for the slot, or the draft's title. */
  title: string | null;
  draft: ContainerDraft | null;
}

export function partTarget(input: {
  type: ContainerType;
  parts: readonly LibraryPart[];
  plan: readonly ContentsPlanEntry[] | null;
  draft: ContainerDraft | null;
  truncated?: boolean;
}): PartTarget {
  const kind = partKindOf(input.type) as PartKind;
  if (input.draft) {
    const title = input.draft.title.trim();
    return {
      number: numberFieldOf(kind) === null ? null : input.draft.number,
      title: title === "" ? null : title,
      draft: input.draft
    };
  }
  if (input.truncated) return { number: null, title: null, draft: null };
  const slot = nextPartSlot({
    kind,
    siblings: input.parts.map((part) => ({
      id: part.id,
      title: part.title,
      number: part.number,
      firstPage: part.firstPage
    })),
    plan: input.plan
  });
  return { number: slot.number, title: slot.plan?.title ?? null, draft: null };
}

/**
 * The list: written parts in their order and the plan's free rows beside them. A plan row is free
 * when no part holds its number and no part has its title (the part composer's rule, so the "a
 * seguir" row is the one N¹ writes); for articles, when no article has its title, compared without
 * case or accents. Derived on every read: a renumbered part frees its old slot. A draft with no plan
 * row of its own gets a row, so no draft is hidden (spec 3.13).
 */
export function workbenchRows(input: {
  type: ContainerType;
  parts: readonly LibraryPart[];
  plan: readonly ContentsPlanEntry[] | null;
  target: PartTarget;
}): WorkbenchRow[] {
  const unit = partUnitOf(input.type);
  const ordered = orderParts(input.parts, unit);
  const written: WrittenRow[] = ordered.map((part) => ({
    kind: "part",
    id: part.id,
    title: part.title,
    number: unit === "articles" ? null : part.number,
    value: unit === "articles" ? null : (parsePartNumber(part.number)?.value ?? null),
    firstPage: part.firstPage,
    noteCount: part.noteCount,
    state: partStateOf(part),
    updatedAt: part.updatedAt
  }));
  const titles = new Set(input.parts.map((part) => fold(part.title)));
  const taken = new Set(written.flatMap((row) => (row.value === null ? [] : [row.value])));
  const targetValue = parsePartNumber(input.target.number)?.value ?? null;
  const targetTitle = input.target.title ? fold(input.target.title) : null;
  const planned: PlannedRow[] = (input.plan ?? []).flatMap((entry, index): PlannedRow[] => {
    if (titles.has(fold(entry.title))) return [];
    if (unit === "articles") {
      const isTarget = targetTitle !== null && fold(entry.title) === targetTitle;
      return [
        {
          kind: "planned",
          key: `plan-${index}`,
          title: entry.title,
          number: null,
          value: null,
          firstPage: entry.pages?.start ?? null,
          lastPage: entry.pages?.end ?? null,
          next: isTarget,
          draft: isTarget && input.target.draft !== null
        }
      ];
    }
    const number = parsePartNumber(entry.number) ?? { value: index + 1, style: "arabic" as const };
    if (taken.has(number.value)) return [];
    const isTarget = targetValue !== null && number.value === targetValue;
    return [
      {
        kind: "planned",
        key: `plan-${index}`,
        title: entry.title,
        number: formatPartNumber(number),
        value: number.value,
        firstPage: entry.pages?.start ?? null,
        lastPage: entry.pages?.end ?? null,
        next: isTarget,
        draft: isTarget && input.target.draft !== null
      }
    ];
  });
  // Two plan rows on one slot: the first stands.
  const seen = new Set<number>();
  const free = planned.filter((row) => {
    if (row.value === null) return true;
    if (seen.has(row.value)) return false;
    seen.add(row.value);
    return true;
  });
  const draft = input.target.draft;
  if (draft && !free.some((row) => row.next)) {
    const value = parsePartNumber(draft.number)?.value ?? null;
    if (value === null || !taken.has(value))
      free.push({
        kind: "planned",
        key: "draft",
        title: draft.title.trim(),
        number: unit === "articles" ? null : draft.number,
        value: unit === "articles" ? null : value,
        firstPage: null,
        lastPage: null,
        next: true,
        draft: true
      });
  }
  return mergeRows(written, free, unit);
}

function mergeRows(
  written: readonly WrittenRow[],
  planned: readonly PlannedRow[],
  unit: PartUnit
): WorkbenchRow[] {
  const keyOf = (row: WorkbenchRow) => (unit === "articles" ? pageValue(row.firstPage) : row.value);
  // Written parts keep their own order (position and creation ties); a planned row goes before the
  // first written row whose key is greater than its own, and rows with no key go last.
  const out: WorkbenchRow[] = [];
  const waiting = [...planned].sort((left, right) => byMissingLast(keyOf(left), keyOf(right)));
  for (const row of written) {
    const key = keyOf(row);
    while (waiting.length > 0) {
      const head = keyOf(waiting[0]!);
      if (head === null || key === null || head >= key) break;
      out.push(waiting.shift()!);
    }
    out.push(row);
  }
  return [...out, ...waiting];
}

export interface WorkbenchCounts {
  written: number;
  /** Written plus planned: "7 de 12 escritos"; equal to `written` without a plan. */
  total: number;
  generating: number;
  hasPlan: boolean;
}

export function workbenchCounts(rows: readonly WorkbenchRow[], hasPlan: boolean): WorkbenchCounts {
  const written = rows.filter((row): row is WrittenRow => row.kind === "part");
  return {
    written: written.length,
    total: hasPlan
      ? rows.filter((row) => row.kind === "part" || row.key !== "draft").length
      : written.length,
    generating: written.filter((row) => row.state === "generating").length,
    hasPlan
  };
}

/** A part's place among the written parts, in the list's order (D47: "Anterior" and "Próximo"). */
export interface PartNeighbours {
  index: number;
  previous: WrittenRow | null;
  next: WrittenRow | null;
  /** The planned numbers between this part and the next written one ("o 8 ainda não foi escrito"). */
  skippedBeforeNext: string[];
}

export function partNeighbours(
  rows: readonly WorkbenchRow[],
  partId: string
): PartNeighbours | null {
  const index = rows.findIndex((row) => row.kind === "part" && row.id === partId);
  if (index < 0) return null;
  let previous: WrittenRow | null = null;
  for (let at = index - 1; at >= 0 && previous === null; at -= 1) {
    const row = rows[at]!;
    if (row.kind === "part") previous = row;
  }
  let next: WrittenRow | null = null;
  const skipped: string[] = [];
  for (let at = index + 1; at < rows.length && next === null; at += 1) {
    const row = rows[at]!;
    if (row.kind === "part") next = row;
    else if (row.number) skipped.push(row.number);
  }
  return { index, previous, next, skippedBeforeNext: next ? skipped : [] };
}

const stateKeys: Record<PartState, MessageKey> = {
  ready: "sourcePage.parts.state.ready",
  generating: "sourcePage.parts.state.generating",
  stored: "sourcePage.parts.state.stored",
  queued: "sourcePage.parts.state.queued",
  needsYou: "sourcePage.parts.state.needsYou"
};

/** A row's state as a word: "pronta", "gerando notas", "a escrever", "a seguir", "rascunho". */
export function rowStateWord(row: WorkbenchRow, t: Translator): string {
  if (row.kind === "part") return t(stateKeys[row.state]);
  if (row.draft) return t("sourcePage.parts.state.draft");
  return t(row.next ? "sourcePage.parts.state.next" : "sourcePage.parts.state.planned");
}

const nameKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.rowName.chapters",
  sections: "sourcePage.parts.rowName.sections",
  articles: "sourcePage.parts.rowName.articles"
};

/**
 * A row named in full (D47): "Capítulo 7, O terror, gerando notas"; a planned row "Capítulo 8, O
 * boticário, a escrever"; an article "Artigo, Machado em tradução, pronta"; a label that is not a
 * number "Prefácio, Antes de tudo, pronta".
 */
export function rowName(row: WorkbenchRow, unit: PartUnit, t: Translator): string {
  const state = rowStateWord(row, t);
  const title = row.title.trim() || (row.number ?? "");
  if (unit !== "articles" && row.number && row.value === null)
    return t("sourcePage.parts.rowName.label", { values: { label: row.number, title, state } });
  if (unit !== "articles" && !row.number)
    return t("sourcePage.parts.rowName.unnumbered", { values: { title, state } });
  return t(nameKeys[unit], { values: { number: row.number ?? "", title, state } });
}

/** A part's pages as the row shows them: "p. 75–92", "p. 93", or nothing. */
export function pagesText(row: WorkbenchRow, t: Translator): string {
  const first = row.firstPage?.trim();
  if (!first) return "";
  const last = row.kind === "planned" ? row.lastPage?.trim() : undefined;
  const pages = last && last !== first ? `${first}–${last}` : first;
  return t("sourcePage.parts.pages", { values: { pages } });
}

export const tabKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.tab.chapters",
  sections: "sourcePage.parts.tab.sections",
  articles: "sourcePage.parts.tab.articles"
};

const writeKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.write.chapters",
  sections: "sourcePage.parts.write.sections",
  articles: "sourcePage.parts.write.articles"
};
const continueKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.continue.chapters",
  sections: "sourcePage.parts.continue.sections",
  articles: "sourcePage.parts.continue.articles"
};
const writeNextKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.writeNext.chapters",
  sections: "sourcePage.parts.writeNext.sections",
  articles: "sourcePage.parts.write.articles"
};
const continueNextKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.continueNext.chapters",
  sections: "sourcePage.parts.continueNext.sections",
  articles: "sourcePage.parts.continue.articles"
};

/**
 * The page's action (D47): "Escrever capítulo 6", "Continuar capítulo 6" when the slot holds a
 * draft, "Escrever artigo"; with no number known (a read cut short), "Escrever o próximo capítulo".
 */
export function targetLabel(target: PartTarget, unit: PartUnit, t: Translator): string {
  if (unit !== "articles" && !target.number)
    return t(target.draft ? continueNextKeys[unit] : writeNextKeys[unit]);
  return t(target.draft ? continueKeys[unit] : writeKeys[unit], {
    values: { number: target.number ?? "" }
  });
}

/** The N¹ key as `aria-keyshortcuts` names it and as its keycap prints it. */
export const writeKey = { aria: "N", keycap: "N" } as const;

/** The tab's name per container type: "Capítulos", "Seções", "Artigos". */
export function partsTabLabel(type: ContainerType, t: Translator): string {
  return t(tabKeys[partUnitOf(type)]);
}

/**
 * "Ordenar capítulos" (D47): each written row's number becomes a field. The rows to save are the
 * ones whose field differs from the number read; a field left empty cannot be saved.
 */
export interface OrderEdit {
  id: string;
  title: string;
  before: string | null;
  after: string;
  updatedAt: string;
}

export function changedOrder(
  rows: readonly WorkbenchRow[],
  fields: Readonly<Record<string, string>>
): { changes: OrderEdit[]; empty: string[] } {
  const changes: OrderEdit[] = [];
  const empty: string[] = [];
  for (const row of rows) {
    if (row.kind !== "part") continue;
    const value = fields[row.id];
    if (value === undefined) continue;
    const after = value.trim();
    if (after === (row.number ?? "").trim()) continue;
    if (after === "") {
      empty.push(row.id);
      continue;
    }
    changes.push({
      id: row.id,
      title: row.title,
      before: row.number,
      after,
      updatedAt: row.updatedAt
    });
  }
  return { changes, empty };
}

/** Why "Salvar ordem" stopped at a row: it changed meanwhile, it is generating, or the save failed. */
export type OrderStop = "changed" | "processing" | "failed";

export function orderStopOf(error: unknown): OrderStop {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("sourceWorkspace.conflict")) return "changed";
  if (message.includes("sourceWorkspace.processing")) return "processing";
  return "failed";
}
