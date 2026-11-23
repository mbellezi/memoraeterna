import type { ContentsPlanEntry, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { IngestionResult } from "../../../../../shared/ipc";
import { planOfMode, type ImportMode } from "../../../add/add-model";
import { parseContents } from "../../source/parts/planner/contents-parser";
import { buildPartContext, type PartContainer } from "../composer/part-context";
import {
  nextPartSlot,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  slotOf,
  twoSequences,
  type PartKind,
  type SiblingPart
} from "../composer/part-rules";
import { buildDescriptor, errorMessageKey, type FormValues } from "../descriptor-values";
import { joinLead, type HeadingSplit } from "./heading-split";

/**
 * "Colar vários capítulos" as data (D47 A3, A4; frames 6a, 6b): the split's parts as the rows that
 * will be created under the container, each with its number, title, pages and the text saved; the
 * save scheme A4 kept; and the resume after a partial failure. Pure but for `saveBulk`, which calls
 * the api it is given.
 */

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .replace(/\s+/gu, " ")
    .trim();

/** A short, stable hash of a text (djb2), so a row keeps its key while its text stays the same. */
function hashOf(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1)
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

/** Why a row's number cannot be created as it stands (C12, D68: a taken slot is never offered). */
export type NumberClash = {
  /** A written part already holds it, or another row of this paste that will be created does. */
  kind: "written" | "row";
  title: string;
  /** The holder's own number, as written. */
  number: string | null;
  /** The two are written in different styles ("1" beside "I"), said so (T242 Q4, V5). */
  otherStyle: boolean;
  /** The next free number, as "Criar" would take it for a new part (T242 W2). */
  free: string | null;
};

export interface BulkRow {
  /** Stable for the same text at the same place: a resume finds its row again. */
  key: string;
  index: number;
  title: string;
  /** The heading was only its number ("Capítulo 6"): the title is the heading as written (C7). */
  ownTitle: boolean;
  /** The number the part is saved with; null for an article. */
  number: string | null;
  pages: ContentsPlanEntry["pages"] | null;
  /**
   * A plan row answers this row (T242 Q2, V1): the same title once folded, chosen by the row's final
   * number (typed, frozen or the heading's): the plan row of that title and that value. With no
   * number, the first plan row of that title whose number no written part and no earlier row holds,
   * and the row takes that number ("número do plano"). The row is saved with the plan's spelling and
   * pages.
   */
  fromPlan: boolean;
  /** Exactly the text saved. */
  text: string;
  words: number;
  opening: string;
  /** A written part of the container already has this title (each part answers one row): not created again. */
  existing: { id: string } | null;
  /** The number clashes with a written part's or another row's: "Criar" waits until it is changed. */
  clash: NumberClash | null;
  /** Another row of this paste has the same title (said in the preview, never blocking). */
  sameTitle: boolean;
  /** The text before the first heading is joined to this row (the first one to be created, C9). */
  leadJoined: boolean;
  /**
   * An earlier row of this paste has exactly this text (K1d): flagged as its repeat, with the two
   * choices. Rows with one title and two texts are two parts (`sameTitle`), never repeats.
   */
  repeatOf: { index: number; title: string } | null;
  /** Where the number comes from; "free" is the next free slot, said on the row (no silent number). */
  numberFrom: "written" | "typed" | "frozen" | "heading" | "plan" | "free" | null;
}

/**
 * The rows the split makes under a container.
 * - A written part with a row's title answers that row (one part, one row: two "Interlúdio" in a paste
 *   are two rows); the row keeps the part's written number and takes no slot (C6).
 * - A number the person typed wins; then the number frozen at the first attempt (C6), so "Tentar de
 *   novo" and a re-paste never renumber; then the heading's own ("Capítulo 10 — …", "10. …"; a heading
 *   that is only "Capítulo 6" is chapter 6, C7); then the plan row with that title; then the next free
 *   slot, counting the written parts and the rows before it.
 * - A number another written part or row holds is a clash (C12), shown and blocking.
 * - "Juntar": the lead goes into the first row that will be created, never into a written one (C9).
 */
export function bulkRows(input: {
  split: HeadingSplit;
  joinLead: boolean;
  kind: PartKind;
  plan: readonly ContentsPlanEntry[] | null;
  parts: readonly SiblingPart[];
  /** Numbers frozen at the first attempt, by row key. */
  frozen?: Readonly<Record<string, string>>;
  /** Numbers the person typed, by the row's place in the split. */
  typed?: Readonly<Record<number, string>>;
  /** The row the lead was joined to at the first attempt (frozen, as the numbers are). */
  leadAt?: number | null;
  /**
   * Rows answered "Não criar", by key (T242 V2): created by nobody, they hold no number, so they
   * take no slot and make no other row clash.
   */
  skipped?: ReadonlySet<string>;
}): BulkRow[] {
  const { split, kind } = input;
  const numbered = numberFieldOf(kind) !== null;
  const plan = input.plan ?? [];
  // A number is a value in its sequence (T242 K5, L4c): roman "I" and digit "1" are two sequences
  // only when the plan holds both, or, with no numbered plan, the written parts do (T242 P1): the
  // pasted rows never decide, so an arabic paste beside a roman book clashes as it would anywhere.
  const mixed = twoSequences(
    plan.map((row) => row.number),
    input.parts.map((part) => part.number)
  );
  const valueOf = (number: string | null | undefined) => slotOf(number ?? null, mixed) ?? undefined;
  const byTitle = new Map<string, ContentsPlanEntry[]>();
  for (const row of plan)
    byTitle.set(fold(row.title), [...(byTitle.get(fold(row.title)) ?? []), row]);
  const planRowsOf = (title: string, heading: string) => {
    const rows = byTitle.get(fold(title)) ?? [];
    return fold(heading) === fold(title) ? rows : [...rows, ...(byTitle.get(fold(heading)) ?? [])];
  };
  const writtenValues = new Set(
    input.parts.flatMap((part) => {
      const value = valueOf(part.number);
      return value === undefined ? [] : [value];
    })
  );
  // Each written part answers one row: its title's first row in the paste.
  const unclaimed = new Map<string, SiblingPart[]>();
  for (const part of input.parts) {
    const key = fold(part.title);
    unclaimed.set(key, [...(unclaimed.get(key) ?? []), part]);
  }
  const heads = split.parts.map((part) => {
    const head = parseContents(part.heading).lines[0];
    const ownNumber = numbered && head?.kind === "entry" ? head.number : null;
    const title =
      head?.kind === "entry" && head.number && head.ownTitle ? head.title : part.heading;
    const existing = unclaimed.get(fold(title))?.shift() ?? null;
    return {
      part,
      ownNumber,
      title,
      ownTitle: !(head?.kind === "entry" && !head.ownTitle),
      existing
    };
  });
  const leadTarget =
    !input.joinLead || !split.lead
      ? null
      : input.leadAt !== undefined
        ? input.leadAt
        : (heads.find((head) => !head.existing)?.part.index ?? null);
  const titles = new Map<string, number>();
  for (const head of heads) titles.set(fold(head.title), (titles.get(fold(head.title)) ?? 0) + 1);
  const assigned: SiblingPart[] = [];
  const assignedValues = new Set<string>();
  // K1d: the first row of each text; a later row with exactly that text is its repeat.
  const firstOfText = new Map<string, { index: number; title: string }>();
  const rows = heads.map(({ part, ownNumber, title, ownTitle, existing }): BulkRow => {
    const leadJoined = leadTarget === part.index;
    const text = leadJoined ? joinLead(split.lead!.text, part.text) : part.text;
    const key = `${part.index}:${hashOf(text)}`;
    const skipped = input.skipped?.has(key) ?? false;
    const typed = input.typed?.[part.index]?.trim();
    const frozen = input.frozen?.[key];
    // V1: the plan row is chosen from the row's final number. With one (written, typed, frozen or
    // the heading's): the plan row of that title and that value, else none. With none: the first plan
    // row of that title whose number no written part and no earlier row holds (an unnumbered plan
    // row of that title is never held), and the row takes its number.
    const given = existing ? existing.number : typed || frozen || ownNumber || null;
    const candidates = planRowsOf(title, part.heading);
    const planned = !numbered
      ? (candidates[0] ?? null)
      : given
        ? (candidates.find(
            (row) => valueOf(row.number) !== undefined && valueOf(row.number) === valueOf(given)
          ) ?? null)
        : (candidates.find((row) => {
            const value = valueOf(row.number);
            return value === undefined || (!writtenValues.has(value) && !assignedValues.has(value));
          }) ?? null);
    const numberFrom: BulkRow["numberFrom"] = !numbered
      ? null
      : existing
        ? "written"
        : typed
          ? "typed"
          : frozen
            ? "frozen"
            : ownNumber
              ? "heading"
              : planned?.number
                ? "plan"
                : "free";
    const number = !numbered
      ? null
      : (given ??
        planned?.number ??
        nextPartSlot({ kind, siblings: [...input.parts, ...assigned], plan }).number);
    // A row already written (saved by this paste, read back) still names its text: a later row
    // with the same text stays its repeat across every re-read (T242 L1).
    const repeatOf = existing ? null : (firstOfText.get(text) ?? null);
    if (!firstOfText.has(text)) firstOfText.set(text, { index: part.index, title });
    if (number !== null && !existing && !skipped) {
      assigned.push({ id: `bulk-${part.index}`, title, number, firstPage: null });
      const value = valueOf(number);
      if (value !== undefined) assignedValues.add(value);
    }
    return {
      key,
      index: part.index,
      // Q2, Q3: a row the plan answers is saved with the plan's spelling (the titles differ at most
      // in case, accents or spaces) and the plan's pages.
      title: planned ? planned.title : title,
      ownTitle,
      number,
      pages: planned?.pages ?? null,
      fromPlan: planned !== null,
      text,
      words: part.words + (leadJoined ? (split.lead?.words ?? 0) : 0),
      opening: part.opening,
      existing: existing ? { id: existing.id } : null,
      clash: null,
      sameTitle: (titles.get(fold(title)) ?? 0) > 1,
      leadJoined,
      repeatOf,
      numberFrom
    };
  });
  // C12: a number held by a written part (other than the row's own) or by another row to create.
  // Each number is read once (a 5 MB paste has thousands of rows).
  const writtenBy = new Map<string, SiblingPart>();
  for (const part of input.parts) {
    const value = valueOf(part.number);
    if (value !== undefined && !writtenBy.has(value)) writtenBy.set(value, part);
  }
  // V2: a row already in the book or answered "Não criar" holds no number.
  const rowValues = rows.map((row) =>
    row.existing || input.skipped?.has(row.key) ? undefined : valueOf(row.number)
  );
  const rowsBy = new Map<string, BulkRow[]>();
  rows.forEach((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return;
    const holders = rowsBy.get(value);
    if (holders) holders.push(row);
    else rowsBy.set(value, [row]);
  });
  // W2: the number a clash can take, as "Criar" would give a new part: past the written parts and
  // every row of this paste that will be created (read once, only when a row clashes).
  let free: string | null | undefined;
  const freeSlot = () =>
    (free ??= nextPartSlot({
      kind,
      siblings: [
        ...input.parts,
        ...rows.flatMap((row, index) =>
          rowValues[index] === undefined
            ? []
            : [{ id: `bulk-${row.index}`, title: row.title, number: row.number, firstPage: null }]
        )
      ],
      plan
    }).number);
  const clashOf = (
    row: BulkRow,
    kind: NumberClash["kind"],
    holder: { title: string; number: string | null }
  ): NumberClash => ({
    kind,
    title: holder.title,
    number: holder.number,
    otherStyle: styleOf(holder.number) !== styleOf(row.number),
    free: freeSlot()
  });
  return rows.map((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return row;
    const writtenHolder = writtenBy.get(value);
    if (writtenHolder) return { ...row, clash: clashOf(row, "written", writtenHolder) };
    const rowHolder = rowsBy.get(value)?.find((other) => other !== row);
    return rowHolder ? { ...row, clash: clashOf(row, "row", rowHolder) } : row;
  });
}

/** A number's style for the clash's wording (V5): digits, or roman of either case. */
function styleOf(number: string | null): string | null {
  const style = parsePartNumber(number)?.style ?? null;
  return style === "romanLower" ? "roman" : style;
}

/** A row's state on screen. */
export type RowStatus =
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; id: string }
  /**
   * Answered "Não criar (manter o existente)" on a duplicate the preview showed (K1e): nothing
   * created, never counted; `id` is the source the same text already is, null for a repeat of an
   * earlier row of this paste.
   */
  | { kind: "kept"; id: string | null }
  | { kind: "failed"; reason: MessageKey };

/**
 * Where a row's text already lives in the Library (K1c), found when the preview opens: the source's
 * title and, for a part, its container's title.
 */
export interface LibraryDuplicate {
  id: string;
  title: string;
  parentTitle: string | null;
}

/** A row's answer on a duplicate (K1b): created here anyway (the default) or not created. */
export type DuplicateAnswer = "create" | "skip";

/** What the preview found per row key: a duplicate, or null when the row's text is new. */
export type DuplicateFindings = Readonly<Record<string, LibraryDuplicate | null>>;

/** The rows checked against the Library at most (a 5 MB paste has thousands; one call each). */
export const duplicateCheckLimit = 500;

/** A title as rows are compared (no case, no accents): two rows with one title (M4). */
export const titleKey = (title: string) => fold(title);

/**
 * The rows the preview checks against the Library (K1c, L4a): the first `duplicateCheckLimit` rows
 * that can be duplicates (not a written part, not a repeat of an earlier row), by position; `beyond`
 * counts the rest, which are created without the check and named as not checked.
 */
export function duplicateScope(rows: readonly BulkRow[]): {
  checkable: BulkRow[];
  beyond: number;
} {
  const all = rows.filter((row) => !row.existing && !row.repeatOf);
  return {
    checkable: all.slice(0, duplicateCheckLimit),
    beyond: Math.max(all.length - duplicateCheckLimit, 0)
  };
}

export type DuplicateCheckApi = {
  ingestion: Pick<Window["app"]["ingestion"], "findDuplicate">;
  knowledge: Pick<Window["app"]["knowledge"], "getSourceDetail">;
};

/**
 * K1c: each row's text checked against the Library when the preview opens, before anything is
 * created: one `findDuplicate` per row (the composer's own check), one after the other, at most
 * `duplicateCheckLimit` rows that can be duplicates (`duplicateScope`, by position), and stopped as
 * soon as `cancelled()` says so (a new paste, a save). A row checked already is skipped; a row whose
 * descriptor does not build is checked as new (L4a: no row waits for a check that never comes).
 * A part found is named with its container ("em “Livro”"): the part's own read gives its parent.
 */
export async function findDuplicates(
  api: DuplicateCheckApi,
  input: {
    container: PartContainer;
    parts: readonly SiblingPart[];
    rows: readonly BulkRow[];
    checked: DuplicateFindings;
  },
  onFound: (key: string, found: LibraryDuplicate | null) => void,
  cancelled: () => boolean
): Promise<void> {
  for (const row of duplicateScope(input.rows).checkable) {
    if (cancelled()) return;
    if (row.key in input.checked) continue;
    const descriptor = rowDescriptor(input.container, input.parts, row);
    if (!descriptor.success) {
      onFound(row.key, null);
      continue;
    }
    let found: LibraryDuplicate | null = null;
    try {
      const candidate = await api.ingestion.findDuplicate({
        descriptor: descriptor.data,
        content: row.text
      });
      if (candidate) {
        const detail = await api.knowledge.getSourceDetail(candidate.id).catch(() => null);
        const parentId = detail?.parentSourceItemId ?? null;
        let parentTitle =
          parentId === null
            ? null
            : (detail?.breadcrumbs.find((crumb) => crumb.id === parentId)?.title ?? null);
        if (parentId !== null && parentTitle === null)
          parentTitle =
            parentId === input.container.id
              ? input.container.title
              : ((await api.knowledge.getSourceDetail(parentId).catch(() => null))?.title ?? null);
        found = { id: candidate.id, title: candidate.title, parentTitle };
      }
    } catch {
      // A check that fails says nothing: the row is created as the default would.
      found = null;
    }
    if (cancelled()) return;
    onFound(row.key, found);
  }
}

/** The duplicate a row stands on: found in the Library, or an earlier row of this paste. */
/** What a row's text duplicates: a source in the Library, or an earlier row of this paste. */
export type RowDuplicate =
  { kind: "library"; found: LibraryDuplicate } | { kind: "repeat"; of: string };

/**
 * The person's answer on a row's duplicate, frozen by the row's key from the moment it is given
 * (L1), with the duplicate it answered: it survives every re-read and retry, as the numbers do.
 */
export interface FrozenAnswer {
  answer: DuplicateAnswer;
  of: RowDuplicate;
}

export type DuplicateAnswers = Readonly<Record<string, FrozenAnswer>>;

export function duplicateOf(
  row: BulkRow,
  found: DuplicateFindings,
  answers: DuplicateAnswers = {}
): RowDuplicate | null {
  if (row.existing) return null;
  const answered = answers[row.key];
  if (answered) return answered.of;
  const library = found[row.key];
  if (library) return { kind: "library", found: library };
  if (row.repeatOf) return { kind: "repeat", of: row.repeatOf.title };
  return null;
}

/** A row answered "Não criar" on its duplicate: it is never sent, whatever a later read finds. */
export const isSkipped = (row: BulkRow, answers: DuplicateAnswers) =>
  !row.existing && answers[row.key]?.answer === "skip";

export type BulkApi = {
  ingestion: Pick<Window["app"]["ingestion"], "createManual" | "process">;
};

export interface BulkSaveResult {
  statuses: Record<string, RowStatus>;
  /** The rows created now: the one `process` call names these. */
  created: string[];
  /** The notes were asked for (`process`), and whether that call failed. */
  processed: "none" | "queued" | "failed";
}

/** The descriptor of one row: the part composer's prefill (parent, inherited fields), its number, title and pages. */
export function rowDescriptor(
  container: PartContainer,
  parts: readonly SiblingPart[],
  row: BulkRow
) {
  const kind = partKindOf(container.type)!;
  const context = buildPartContext(container, parts);
  const numberField = numberFieldOf(kind);
  // The context's pages are the previous part's; a pasted part carries only its own.
  const rest = Object.fromEntries(
    Object.entries(context.values).filter(([name]) => name !== "pageStart" && name !== "pageEnd")
  );
  const values: FormValues = {
    ...rest,
    title: row.title,
    ...(numberField ? { [numberField]: row.number ?? "" } : {}),
    ...(row.pages
      ? { pageStart: row.pages.start, ...(row.pages.end ? { pageEnd: row.pages.end } : {}) }
      : {})
  };
  const provenance = {
    ...Object.fromEntries(
      Object.entries(context.provenance).filter(
        ([name]) => name !== "pageStart" && name !== "pageEnd"
      )
    ),
    // The title, the number and the pages come from the text or the plan, not from typing.
    title: { source: "extracted" as const },
    ...(numberField && row.number ? { [numberField]: { source: "extracted" as const } } : {}),
    ...(row.pages
      ? {
          pageStart: { source: "extracted" as const },
          ...(row.pages.end ? { pageEnd: { source: "extracted" as const } } : {})
        }
      : {})
  };
  return buildDescriptor(kind, values, null, provenance);
}

/** A row still to save: not created, not kept, not answered by a written part. */
export const isOpen = (row: BulkRow, status: RowStatus | undefined) =>
  !row.existing && status?.kind !== "saved" && status?.kind !== "kept";

/**
 * The save scheme A4 kept (scheme 1; the count is in the card's report): each row saved as its own
 * part with the import-only plan (no AI stage), one after the other, the first stop ending the run;
 * then, unless the mode stores only, one `ingestion.process` on the rows created now, with the
 * mode's plan, `missing_stages`, scope `source_only`.
 *
 * Duplicates (K1): the preview found them before this runs (`findDuplicates`) and the person
 * answered there, so nothing stops mid-run for one. A row answered "Não criar" is never sent (it
 * reads "não criado"); every other row is sent as a new source (`version`, the composer's default).
 * As the single composer does, a result main marks `duplicate` under `version` was STORED (a new
 * source beside the one with the same text): it is saved, created, processed and counted. The bulk
 * never sends `update` (it would rewrite another object's descriptor) nor `ignore` (main would keep
 * the other one silently). Nothing here reads or writes a composer draft.
 */
export async function saveBulk(
  api: BulkApi,
  input: {
    container: PartContainer;
    parts: readonly SiblingPart[];
    rows: readonly BulkRow[];
    mode: ImportMode;
    statuses: Readonly<Record<string, RowStatus>>;
    found?: DuplicateFindings;
    answers?: DuplicateAnswers;
  },
  onStatus: (key: string, status: RowStatus) => void = () => undefined
): Promise<BulkSaveResult> {
  const statuses: Record<string, RowStatus> = { ...input.statuses };
  const set = (key: string, status: RowStatus) => {
    statuses[key] = status;
    onStatus(key, status);
  };
  // The answers carry the duplicate each one answered (L1); `found` is the preview's, kept for callers.
  const answers = input.answers ?? {};
  const storeOnly: ProcessingPlanRequest = planOfMode("storeOnly");
  const created: string[] = [];
  for (const row of input.rows) {
    const before = statuses[row.key];
    if (!isOpen(row, before)) continue;
    if (isSkipped(row, answers)) {
      const of = answers[row.key]?.of;
      set(row.key, { kind: "kept", id: of?.kind === "library" ? of.found.id : null });
      continue;
    }
    const descriptor = rowDescriptor(input.container, input.parts, row);
    if (!descriptor.success) {
      set(row.key, { kind: "failed", reason: "errors.common.validationFailed" });
      break;
    }
    set(row.key, { kind: "saving" });
    let result: IngestionResult;
    try {
      result = await api.ingestion.createManual({
        descriptor: descriptor.data,
        content: row.text,
        duplicatePolicy: "version",
        processingPlan: storeOnly
      });
    } catch (error) {
      set(row.key, { kind: "failed", reason: errorMessageKey(error) });
      break;
    }
    // Under `version` main stores a new source even when `duplicate` says the text existed (D46).
    set(row.key, { kind: "saved", id: result.sourceItemId });
    created.push(result.sourceItemId);
  }
  // The rows after a stop wait as they were: "Tentar de novo" sends them.
  let processed: BulkSaveResult["processed"] = "none";
  if (input.mode !== "storeOnly" && created.length > 0) {
    try {
      await api.ingestion.process({
        plan: { ...planOfMode(input.mode), targetSourceItemIds: created, scope: "source_only" },
        runKind: "missing_stages",
        trigger: "interactive_import"
      });
      processed = "queued";
    } catch {
      processed = "failed";
    }
  }
  return { statuses, created, processed };
}

/**
 * What the rows come to: to create (rows answered "Não criar" left out), created, not created,
 * still open, the first stopped one, the clashes.
 */
export function bulkTally(
  rows: readonly BulkRow[],
  statuses: Readonly<Record<string, RowStatus>>,
  found: DuplicateFindings = {},
  answers: DuplicateAnswers = {}
) {
  // A row this paste saved stays counted after the list reads it back as a written part.
  const answered = rows.filter((row) => !row.existing || statuses[row.key] !== undefined);
  const skipped = answered.filter(
    (row) => statuses[row.key]?.kind === "kept" || isSkipped(row, answers)
  );
  const toCreate = answered.filter((row) => !skipped.includes(row));
  const saved = toCreate.filter((row) => statuses[row.key]?.kind === "saved");
  const stopped = toCreate.find((row) => statuses[row.key]?.kind === "failed") ?? null;
  const missing = toCreate.filter((row) => isOpen(row, statuses[row.key]));
  const clashes = toCreate.filter((row) => row.clash !== null && isOpen(row, statuses[row.key]));
  const duplicates = answered.filter(
    (row) => isOpen(row, statuses[row.key]) && duplicateOf(row, found, answers) !== null
  );
  return { toCreate, saved, kept: skipped, stopped, missing, clashes, duplicates };
}
