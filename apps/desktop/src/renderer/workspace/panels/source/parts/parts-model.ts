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
  mixedSequences,
  slotKey,
  slotOf,
  sortValue,
  twoSequences,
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
  /** Why a part needs the person, as the read says it: its run failed, or it was stopped. */
  stop: "failed" | "canceled" | null;
  updatedAt: string;
}

export interface PlannedRow {
  kind: "planned";
  /** Stable within one read: the plan row's index, or `draft` for a draft with no plan row. */
  key: string;
  /** The plan row's index (the slot the composer opens on, D4); null for a draft with no plan row. */
  planIndex: number | null;
  title: string;
  number: string | null;
  value: number | null;
  /** Where a plan row without a number stands among the numbered ones (it has no slot of its own). */
  order?: number;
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
export function orderParts(
  parts: readonly LibraryPart[],
  unit: PartUnit,
  mixed: boolean = mixedSequences(parts.map((part) => part.number))
): LibraryPart[] {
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
    const a = sortValue(parsePartNumber(left.number), mixed);
    const b = sortValue(parsePartNumber(right.number), mixed);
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
  /**
   * A draft whose slot is written already (its number holds a part): the target is the next free
   * slot, and the page offers the old draft on a line of its own (the composer restores it).
   */
  staleDraft?: ContainerDraft | null;
}

export function partTarget(input: {
  type: ContainerType;
  parts: readonly LibraryPart[];
  plan: readonly ContentsPlanEntry[] | null;
  draft: ContainerDraft | null;
  truncated?: boolean;
}): PartTarget {
  const kind = partKindOf(input.type) as PartKind;
  const numbered = numberFieldOf(kind) !== null;
  const mixed = twoSequences(
    (input.plan ?? []).map((entry) => entry.number),
    input.parts.map((part) => part.number)
  );
  const draftSlot = input.draft ? slotOf(input.draft.number, mixed) : null;
  const draftWritten =
    numbered &&
    draftSlot !== null &&
    input.parts.some((part) => slotOf(part.number, mixed) === draftSlot);
  if (input.draft && !draftWritten) {
    const title = input.draft.title.trim();
    return {
      number: numbered ? input.draft.number : null,
      title: title === "" ? null : title,
      draft: input.draft
    };
  }
  const staleDraft = draftWritten ? input.draft : null;
  if (input.truncated) return { number: null, title: null, draft: null, staleDraft };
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
  return { number: slot.number, title: slot.plan?.title ?? null, draft: null, staleDraft };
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
  // Roman and digits are two sequences only in a list that holds both (T242 K5, L4c).
  const mixed = twoSequences(
    (input.plan ?? []).map((entry) => entry.number),
    input.parts.map((part) => part.number)
  );
  const ordered = orderParts(input.parts, unit, mixed);
  const written: WrittenRow[] = ordered.map((part) => ({
    kind: "part",
    id: part.id,
    title: part.title,
    number: unit === "articles" ? null : part.number,
    value: unit === "articles" ? null : (parsePartNumber(part.number)?.value ?? null),
    firstPage: part.firstPage,
    noteCount: part.noteCount,
    state: partStateOf(part),
    stop:
      part.processingStatus === "failed"
        ? "failed"
        : part.processingStatus === "canceled"
          ? "canceled"
          : null,
    updatedAt: part.updatedAt
  }));
  const titles = new Set(input.parts.map((part) => fold(part.title)));
  const taken = new Set(
    unit === "articles" ? [] : input.parts.flatMap((part) => slotOf(part.number, mixed) ?? [])
  );
  const targetSlot = slotOf(input.target.number, mixed);
  const targetTitle = input.target.title ? fold(input.target.title) : null;
  const planned: PlannedRow[] = (input.plan ?? []).flatMap((entry, index): PlannedRow[] => {
    // An article, or a plan row with no number of its own, is written when a part has its title; a
    // numbered row only when a part holds its number (two plan rows may share a title).
    const byTitle = unit === "articles" || !entry.number;
    if (byTitle && titles.has(fold(entry.title))) return [];
    if (unit === "articles") {
      const isTarget = targetTitle !== null && fold(entry.title) === targetTitle;
      return [
        {
          kind: "planned",
          key: `plan-${index}`,
          planIndex: index,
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
    // A row kept "sem número" stays without one (T242 G2): never a slot, placed before the next
    // numbered plan row (`order`), last when none follows.
    if (!entry.number && (input.plan ?? []).some((row) => Boolean(row.number))) {
      const following = (input.plan ?? [])
        .slice(index + 1)
        .map((later) => sortValue(parsePartNumber(later.number), mixed))
        .find((value) => value !== null);
      return [
        {
          kind: "planned",
          key: `plan-${index}`,
          planIndex: index,
          title: entry.title,
          number: null,
          value: null,
          ...(following === undefined || following === null
            ? {}
            : { order: following - 1 + (index + 1) / ((input.plan?.length ?? 0) + 2) }),
          firstPage: entry.pages?.start ?? null,
          lastPage: entry.pages?.end ?? null,
          next: false,
          draft: false
        }
      ];
    }
    const number = parsePartNumber(entry.number) ?? { value: index + 1, style: "arabic" as const };
    if (taken.has(slotKey(number, mixed))) return [];
    const isTarget = targetSlot !== null && slotKey(number, mixed) === targetSlot;
    return [
      {
        kind: "planned",
        key: `plan-${index}`,
        planIndex: index,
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
  const seen = new Set<string>();
  const free = planned.filter((row) => {
    const slot = slotOf(row.number, mixed);
    if (slot === null) return true;
    if (seen.has(slot)) return false;
    seen.add(slot);
    return true;
  });
  const draft = input.target.draft;
  if (draft && !free.some((row) => row.next)) {
    const value = parsePartNumber(draft.number)?.value ?? null;
    const slot = slotOf(draft.number, mixed);
    if (slot === null || !taken.has(slot))
      free.push({
        kind: "planned",
        key: "draft",
        planIndex: null,
        title: draft.title.trim(),
        number: unit === "articles" ? null : draft.number,
        value: unit === "articles" ? null : value,
        firstPage: null,
        lastPage: null,
        next: true,
        draft: true
      });
  }
  return mergeRows(written, free, unit, mixed);
}

function mergeRows(
  written: readonly WrittenRow[],
  planned: readonly PlannedRow[],
  unit: PartUnit,
  mixed = false
): WorkbenchRow[] {
  const keyOf = (row: WorkbenchRow) =>
    unit === "articles"
      ? pageValue(row.firstPage)
      : row.kind === "planned" && row.order !== undefined
        ? row.order
        : sortValue(parsePartNumber(row.number), mixed);
  // Written parts keep their own order (position and creation ties); a planned row goes before the
  // first written row whose key is greater than its own, and rows with no key go last.
  const out: WorkbenchRow[] = [];
  const waiting = [...planned].sort((left, right) => byMissingLast(keyOf(left), keyOf(right)));
  for (const row of written) {
    const key = keyOf(row);
    while (waiting.length > 0) {
      const head = keyOf(waiting[0]!);
      // A written row with no key ("Prefácio", an article with no first page) goes after every
      // planned row that has one: the numbered plan is never split by a label.
      if (head === null || (key !== null && head >= key)) break;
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
  /** Rows holding a draft ("· 1 rascunho"): the strip's third box style, named once. */
  drafts: number;
  hasPlan: boolean;
  /** The read stopped at its limit (1,000 parts): the counts say "ou mais". */
  truncated: boolean;
}

export function workbenchCounts(
  rows: readonly WorkbenchRow[],
  hasPlan: boolean,
  truncated = false
): WorkbenchCounts {
  const written = rows.filter((row): row is WrittenRow => row.kind === "part");
  return {
    written: written.length,
    total: hasPlan
      ? rows.filter((row) => row.kind === "part" || row.key !== "draft").length
      : written.length,
    generating: written.filter((row) => row.state === "generating").length,
    drafts: rows.filter((row) => row.kind === "planned" && row.draft).length,
    hasPlan: hasPlan && !truncated,
    truncated
  };
}

/**
 * Whether a container's page shows its workbench (T241 round 2, D1): the parts tab with its count,
 * the margin's plan line and the parts' count strip. A container shows them when it has at least
 * one part, a contents plan, or no text of its own (a book made by hand, whose parts are its
 * text). One imported whole, with its own text, no plan and no part, shows none of them: "Seções 0"
 * and "Sem plano ainda" would say nothing to it. Its way to a first part is the page's "…" menu.
 * While its parts are still being read (`partCount` null) it shows them only for a plan or no text.
 */
export function showsPartsWorkbench(input: {
  partCount: number | null;
  hasPlan: boolean;
  hasOwnText: boolean;
}): boolean {
  return !input.hasOwnText || input.hasPlan || (input.partCount ?? 0) > 0;
}

/** A part's place among the written parts, in the list's order (D47: "Anterior" and "Próximo"). */
export interface PartNeighbours {
  index: number;
  previous: WrittenRow | null;
  next: WrittenRow | null;
  /** The planned numbers between this part and the next written one ("o 8 ainda não foi escrito"). */
  skippedBeforeNext: string[];
  /** With no written part after this one, the first planned row after it: why "Próximo" is off. */
  plannedAfter: PlannedRow | null;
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
  let plannedAfter: PlannedRow | null = null;
  const skipped: string[] = [];
  for (let at = index + 1; at < rows.length && next === null; at += 1) {
    const row = rows[at]!;
    if (row.kind === "part") next = row;
    else {
      plannedAfter ??= row;
      if (row.number) skipped.push(row.number);
    }
  }
  return {
    index,
    previous,
    next,
    skippedBeforeNext: next ? skipped : [],
    plannedAfter: next ? null : plannedAfter
  };
}

const stateKeys: Record<PartState, MessageKey> = {
  ready: "sourcePage.parts.state.ready",
  generating: "sourcePage.parts.state.generating",
  stored: "sourcePage.parts.state.stored",
  queued: "sourcePage.parts.state.queued",
  needsYou: "sourcePage.parts.state.needsYou"
};

const stopKeysOfRow: Record<"failed" | "canceled", MessageKey> = {
  failed: "sourcePage.parts.state.stop.failed",
  canceled: "sourcePage.parts.state.stop.canceled"
};

/**
 * A row's state as a word: "pronta", "guardada · sem notas", "gerando notas", "precisa de você ·
 * parou", "a escrever", "a seguir", "rascunho". A part that needs the person says why when the read
 * says it (its run failed, or it was stopped).
 */
export function rowStateWord(row: WorkbenchRow, t: Translator): string {
  if (row.kind === "part") {
    const word = t(stateKeys[row.state]);
    return row.state === "needsYou" && row.stop ? `${word} · ${t(stopKeysOfRow[row.stop])}` : word;
  }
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

/**
 * The typed fields that still mean a change (the order editor's state): a field whose value is the
 * row's number as read is dropped, whether the person typed the number back or a re-read brought
 * the row to it. A field kept would turn into a change the person no longer means once another
 * panel moves that row (3, typed 5, typed 3; moved elsewhere to 6: the next save would write 3 over
 * it). The same object when nothing is dropped.
 */
export function typedChanges(
  rows: readonly WorkbenchRow[],
  fields: Readonly<Record<string, string>>
): Readonly<Record<string, string>> {
  const read = new Map<string, string>();
  for (const row of rows) if (row.kind === "part") read.set(row.id, (row.number ?? "").trim());
  let kept: Record<string, string> | null = null;
  for (const [id, value] of Object.entries(fields)) {
    if (read.get(id) !== value.trim()) continue;
    kept ??= { ...fields };
    delete kept[id];
  }
  return kept ?? fields;
}

/** Why a field cannot be saved: left empty, not a part number, or a number another row has. */
export type OrderProblem = "empty" | "invalid" | "duplicate";

export function changedOrder(
  rows: readonly WorkbenchRow[],
  fields: Readonly<Record<string, string>>
): { changes: OrderEdit[]; problems: Record<string, OrderProblem> } {
  const written = rows.filter((row): row is WrittenRow => row.kind === "part");
  // A row with no field yet (a part that arrived while ordering) keeps its own number.
  const finalOf = (row: WrittenRow) => (fields[row.id] ?? row.number ?? "").trim();
  const values = new Map<number, string[]>();
  for (const row of written) {
    const value = parsePartNumber(finalOf(row))?.value;
    if (value !== undefined) values.set(value, [...(values.get(value) ?? []), row.id]);
  }
  const changes: OrderEdit[] = [];
  const problems: Record<string, OrderProblem> = {};
  for (const row of written) {
    const after = finalOf(row);
    const changed = after !== (row.number ?? "").trim();
    if (!changed) {
      // An unchanged row only matters when a changed one now collides with it.
      const value = parsePartNumber(after)?.value;
      if (value !== undefined && (values.get(value)?.length ?? 0) > 1)
        problems[row.id] = "duplicate";
      continue;
    }
    if (after === "") {
      problems[row.id] = "empty";
      continue;
    }
    const parsed = parsePartNumber(after);
    if (!parsed) {
      problems[row.id] = "invalid";
      continue;
    }
    if ((values.get(parsed.value)?.length ?? 0) > 1) {
      problems[row.id] = "duplicate";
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
  return { changes, problems: Object.keys(problems).length > 0 ? problems : {} };
}

/**
 * The order the changed rows are saved in: a row moves first when no part still holds the number
 * it takes, so a chain (7 to 8, 8 to 9) saved to its end never shows two parts on one number. A
 * cycle (a swap, 1 → 2 → 3 → 1) has no such row: it is broken at its first row, so while it saves,
 * and after a save stopped inside it, two parts can hold one number. There is no parking number:
 * a stopped save says which rows moved and, when two parts now share a number, names them
 * (`sharedNumbers`), and the editor outlines them.
 */
export function saveSequence(
  rows: readonly WorkbenchRow[],
  changes: readonly OrderEdit[]
): OrderEdit[] {
  const held = new Map<number, string>();
  for (const row of rows)
    if (row.kind === "part" && row.value !== null) held.set(row.value, row.id);
  const pending = [...changes];
  const out: OrderEdit[] = [];
  while (pending.length > 0) {
    const free = pending.findIndex((edit) => {
      const value = parsePartNumber(edit.after)?.value;
      const holder = value === undefined ? undefined : held.get(value);
      return holder === undefined || holder === edit.id;
    });
    const [next] = pending.splice(free < 0 ? 0 : free, 1);
    const before = parsePartNumber(next!.before)?.value;
    if (before !== undefined && held.get(before) === next!.id) held.delete(before);
    const after = parsePartNumber(next!.after)?.value;
    if (after !== undefined) held.set(after, next!.id);
    out.push(next!);
  }
  return out;
}

/** Written rows that hold one number between them, as read: each group is the number and its rows. */
export interface SharedNumber {
  number: string;
  rows: WrittenRow[];
}

export function sharedNumbers(rows: readonly WorkbenchRow[]): SharedNumber[] {
  const groups = new Map<number, WrittenRow[]>();
  for (const row of rows)
    if (row.kind === "part" && row.value !== null)
      groups.set(row.value, [...(groups.get(row.value) ?? []), row]);
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({ number: group[0]!.number ?? "", rows: group }));
}

const sharedKeys: Record<
  "now" | "open",
  Record<"two" | "many", Record<"chapters" | "sections", MessageKey>>
> = {
  now: {
    two: {
      chapters: "sourcePage.parts.order.shared.now.two.chapters",
      sections: "sourcePage.parts.order.shared.now.two.sections"
    },
    many: {
      chapters: "sourcePage.parts.order.shared.now.many.chapters",
      sections: "sourcePage.parts.order.shared.now.many.sections"
    }
  },
  open: {
    two: {
      chapters: "sourcePage.parts.order.shared.open.two.chapters",
      sections: "sourcePage.parts.order.shared.open.two.sections"
    },
    many: {
      chapters: "sourcePage.parts.order.shared.open.many.chapters",
      sections: "sourcePage.parts.order.shared.open.many.sections"
    }
  }
};

/**
 * Two parts on one number, by name: after a stopped save, "Agora há dois capítulos 2: “O começo” e
 * “O meio”."; in an editor that opens on them, "Dois capítulos com o número 3: “A” e “B”. Mude um
 * deles."
 */
export function sharedText(
  t: Translator,
  unit: PartUnit,
  group: SharedNumber,
  when: "now" | "open"
): string {
  const kind = unit === "sections" ? "sections" : "chapters";
  const titles = listText(
    group.rows.map((row) => `“${row.title}”`),
    t.locale
  );
  return t(sharedKeys[when][group.rows.length === 2 ? "two" : "many"][kind], {
    values: { number: group.number, titles, count: group.rows.length }
  });
}

/** Why "Salvar ordem" stopped at a row: it changed meanwhile, it is generating, or the save failed. */
export type OrderStop = "changed" | "processing" | "failed";

export function orderStopOf(error: unknown): OrderStop {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("sourceWorkspace.conflict")) return "changed";
  if (message.includes("sourceWorkspace.processing")) return "processing";
  return "failed";
}

type HelpState = PartState | "draft" | "planned" | "next";

const helpKeys: Record<HelpState, Record<PartUnit, MessageKey>> = {
  ready: {
    chapters: "sourcePage.parts.stateHelp.ready.chapters",
    sections: "sourcePage.parts.stateHelp.ready.sections",
    articles: "sourcePage.parts.stateHelp.ready.articles"
  },
  generating: {
    chapters: "sourcePage.parts.stateHelp.generating.chapters",
    sections: "sourcePage.parts.stateHelp.generating.sections",
    articles: "sourcePage.parts.stateHelp.generating.articles"
  },
  stored: {
    chapters: "sourcePage.parts.stateHelp.stored.chapters",
    sections: "sourcePage.parts.stateHelp.stored.sections",
    articles: "sourcePage.parts.stateHelp.stored.articles"
  },
  queued: {
    chapters: "sourcePage.parts.stateHelp.queued.chapters",
    sections: "sourcePage.parts.stateHelp.queued.sections",
    articles: "sourcePage.parts.stateHelp.queued.articles"
  },
  needsYou: {
    chapters: "sourcePage.parts.stateHelp.needsYou.chapters",
    sections: "sourcePage.parts.stateHelp.needsYou.sections",
    articles: "sourcePage.parts.stateHelp.needsYou.articles"
  },
  draft: {
    chapters: "sourcePage.parts.stateHelp.draft.chapters",
    sections: "sourcePage.parts.stateHelp.draft.sections",
    articles: "sourcePage.parts.stateHelp.draft.articles"
  },
  planned: {
    chapters: "sourcePage.parts.stateHelp.planned.chapters",
    sections: "sourcePage.parts.stateHelp.planned.sections",
    articles: "sourcePage.parts.stateHelp.planned.articles"
  },
  next: {
    chapters: "sourcePage.parts.stateHelp.next.chapters",
    sections: "sourcePage.parts.stateHelp.next.sections",
    articles: "sourcePage.parts.stateHelp.next.articles"
  }
};

/** The sentence a state word carries on hover and as its description ("Capítulo lido: …"). */
export function stateHelp(row: WorkbenchRow, unit: PartUnit, t: Translator): string {
  const state: HelpState =
    row.kind === "part" ? row.state : row.draft ? "draft" : row.next ? "next" : "planned";
  return t(helpKeys[state][unit]);
}

/** "7, 9" in the person's language. */
export function listText(items: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

export const stopKeys: Record<OrderStop, MessageKey> = {
  changed: "sourcePage.parts.order.stopped.changed",
  processing: "sourcePage.parts.order.stopped.processing",
  failed: "sourcePage.parts.order.stopped.failed"
};

/** The renumbered rows as "7 → 8", in the order they were saved. */
export function movesText(saved: readonly OrderEdit[], locale: string): string {
  return listText(
    saved.map((edit) => `${edit.before ?? "—"} → ${edit.after}`),
    locale
  );
}

/**
 * What a "Salvar ordem" did: "Ordem salva.", or where it stopped and which rows were renumbered
 * before it ("A ordem parou em “O terror”: esta parte mudou. Já renumerados: 7 → 8 e 8 → 9.").
 */
export function orderOutcomeText(
  t: Translator,
  result: {
    saved: readonly OrderEdit[];
    stopped: { edit: OrderEdit; reason: OrderStop } | null;
  }
): string {
  if (!result.stopped) return t("sourcePage.parts.order.done");
  const stop = t(stopKeys[result.stopped.reason], {
    values: { title: result.stopped.edit.title }
  });
  if (result.saved.length === 0) return stop;
  const moves = movesText(result.saved, t.locale);
  return `${stop} ${t(
    result.saved.length === 1
      ? "sourcePage.parts.order.savedOne"
      : "sourcePage.parts.order.savedMany",
    { values: { moves } }
  )}`;
}
