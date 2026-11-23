import type { ContentsPlanEntry, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type {
  DuplicateCandidate,
  DuplicatePolicy,
  IngestionResult
} from "../../../../../shared/ipc";
import { planOfMode, type ImportMode } from "../../../add/add-model";
import { parseContents } from "../../source/parts/planner/contents-parser";
import { buildPartContext, type PartContainer } from "../composer/part-context";
import {
  nextPartSlot,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  slotOf,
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
export type NumberClash =
  /** A written part already holds it. */
  | { kind: "written"; title: string }
  /** Another row of this paste holds it. */
  | { kind: "row"; title: string };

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
  /** The row's title is a plan row's: its number and pages come from the plan ("título do plano"). */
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
}): BulkRow[] {
  const { split, kind } = input;
  const numbered = numberFieldOf(kind) !== null;
  const plan = input.plan ?? [];
  const byTitle = new Map(plan.map((row) => [fold(row.title), row]));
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
  const rows = heads.map(({ part, ownNumber, title, ownTitle, existing }): BulkRow => {
    const planned = byTitle.get(fold(title)) ?? byTitle.get(fold(part.heading)) ?? null;
    const leadJoined = leadTarget === part.index;
    const text = leadJoined ? joinLead(split.lead!.text, part.text) : part.text;
    const key = `${part.index}:${hashOf(text)}`;
    const typed = input.typed?.[part.index]?.trim();
    const number = !numbered
      ? null
      : existing
        ? existing.number
        : typed ||
          input.frozen?.[key] ||
          ownNumber ||
          planned?.number ||
          nextPartSlot({ kind, siblings: [...input.parts, ...assigned], plan }).number;
    if (number !== null && !existing)
      assigned.push({ id: `bulk-${part.index}`, title, number, firstPage: null });
    return {
      key,
      index: part.index,
      title,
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
      leadJoined
    };
  });
  // C12: a number held by a written part (other than the row's own) or by another row to create.
  // Each number is read once (a 5 MB paste has thousands of rows).
  // A number is a value in a style (T242 K5): roman "I" and digit "1" are two sequences.
  const valueOf = (number: string | null) => slotOf(number) ?? undefined;
  const writtenBy = new Map<string, SiblingPart>();
  for (const part of input.parts) {
    const value = valueOf(part.number);
    if (value !== undefined && !writtenBy.has(value)) writtenBy.set(value, part);
  }
  const rowValues = rows.map((row) => (row.existing ? undefined : valueOf(row.number)));
  const rowsBy = new Map<string, BulkRow[]>();
  rows.forEach((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return;
    const holders = rowsBy.get(value);
    if (holders) holders.push(row);
    else rowsBy.set(value, [row]);
  });
  return rows.map((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return row;
    const writtenHolder = writtenBy.get(value);
    if (writtenHolder) return { ...row, clash: { kind: "written", title: writtenHolder.title } };
    const rowHolder = rowsBy.get(value)?.find((other) => other !== row);
    return rowHolder ? { ...row, clash: { kind: "row", title: rowHolder.title } } : row;
  });
}

/** A row's state on screen. */
export type RowStatus =
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; id: string }
  /**
   * The same text is already in the Library (main's content check): nothing was stored, the row
   * stops with the composer's three choices; "Tentar de novo" sends the one chosen (D46).
   */
  | {
      kind: "duplicate";
      candidate: Pick<DuplicateCandidate, "id" | "title">;
      policy: DuplicatePolicy;
    }
  /** The person chose to keep the source already there: nothing created, never counted as created. */
  | { kind: "kept"; id: string }
  | { kind: "failed"; reason: MessageKey };

export type BulkApi = {
  ingestion: Pick<Window["app"]["ingestion"], "createManual" | "process" | "findDuplicate">;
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
 * mode's plan, `missing_stages`, scope `source_only`. As the single composer does (D46): each row is
 * first checked against the Library (`findDuplicate`); a duplicate stops the run on that row with
 * the composer's choices and stores nothing; otherwise the row is sent as a new source ("version",
 * the composer's default), never with `ignore` unasked. A row the person answered on its duplicate
 * is sent with the policy they chose. Nothing here reads or writes a composer draft.
 */
export async function saveBulk(
  api: BulkApi,
  input: {
    container: PartContainer;
    parts: readonly SiblingPart[];
    rows: readonly BulkRow[];
    mode: ImportMode;
    statuses: Readonly<Record<string, RowStatus>>;
  },
  onStatus: (key: string, status: RowStatus) => void = () => undefined
): Promise<BulkSaveResult> {
  const statuses: Record<string, RowStatus> = { ...input.statuses };
  const set = (key: string, status: RowStatus) => {
    statuses[key] = status;
    onStatus(key, status);
  };
  const storeOnly: ProcessingPlanRequest = planOfMode("storeOnly");
  const created: string[] = [];
  for (const row of input.rows) {
    const before = statuses[row.key];
    if (!isOpen(row, before)) continue;
    const descriptor = rowDescriptor(input.container, input.parts, row);
    if (!descriptor.success) {
      set(row.key, { kind: "failed", reason: "errors.common.validationFailed" });
      break;
    }
    const answered = before?.kind === "duplicate" ? before : null;
    set(row.key, { kind: "saving" });
    let result: IngestionResult;
    try {
      if (!answered) {
        const found = await api.ingestion.findDuplicate({
          descriptor: descriptor.data,
          content: row.text
        });
        if (found) {
          set(row.key, {
            kind: "duplicate",
            candidate: { id: found.id, title: found.title },
            policy: "version"
          });
          break;
        }
      }
      result = await api.ingestion.createManual({
        descriptor: descriptor.data,
        content: row.text,
        duplicatePolicy: answered?.policy ?? "version",
        processingPlan: storeOnly
      });
    } catch (error) {
      set(row.key, { kind: "failed", reason: errorMessageKey(error) });
      break;
    }
    if (result.duplicate) {
      // Main kept the source already there (the person chose so, or one appeared meanwhile).
      if (answered?.policy === "ignore") set(row.key, { kind: "kept", id: result.sourceItemId });
      else {
        set(row.key, {
          kind: "duplicate",
          candidate: { id: result.sourceItemId, title: row.title },
          policy: "version"
        });
        break;
      }
      continue;
    }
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

/** What the rows come to: to create, created, still open, the first stopped one. */
export function bulkTally(rows: readonly BulkRow[], statuses: Readonly<Record<string, RowStatus>>) {
  // A row this paste saved stays counted after the list reads it back as a written part.
  const toCreate = rows.filter((row) => !row.existing || statuses[row.key] !== undefined);
  const saved = toCreate.filter((row) => statuses[row.key]?.kind === "saved");
  const kept = toCreate.filter((row) => statuses[row.key]?.kind === "kept");
  const stopped =
    toCreate.find((row) => {
      const kind = statuses[row.key]?.kind;
      return kind === "failed" || kind === "duplicate";
    }) ?? null;
  const missing = toCreate.filter((row) => isOpen(row, statuses[row.key]));
  const clashes = toCreate.filter((row) => row.clash !== null && isOpen(row, statuses[row.key]));
  return { toCreate, saved, kept, stopped, missing, clashes };
}
