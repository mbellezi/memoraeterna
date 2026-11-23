import type { ContentsPlanEntry, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { IngestionResult } from "../../../../../shared/ipc";
import { planOfMode, type ImportMode } from "../../../add/add-model";
import { parseContents } from "../../source/parts/planner/contents-parser";
import { buildPartContext, type PartContainer } from "../composer/part-context";
import {
  nextPartSlot,
  numberFieldOf,
  partKindOf,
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

export interface BulkRow {
  /** Stable for the same text at the same place: a resume finds its row again. */
  key: string;
  index: number;
  title: string;
  /** The number the part is saved with; null for an article (or past the read's cap). */
  number: string | null;
  pages: ContentsPlanEntry["pages"] | null;
  /** The row's title is a plan row's: its number and pages come from the plan ("do plano"). */
  fromPlan: boolean;
  /** Exactly the text saved. */
  text: string;
  words: number;
  opening: string;
  /** A written part of the container already has this title: the row is not created again. */
  existing: { id: string } | null;
}

/**
 * The rows the split makes under a container: a heading's own number ("Capítulo 10 — …", "10. …")
 * wins; a heading that is a plan row's title takes that row's number and pages; any other takes the
 * next free number, as the part composer would (`nextPartSlot`, counting the rows before it). A row
 * whose title a written part already has is marked `existing` and is never created: a paste saved
 * before an interruption, pasted again, makes no second part.
 */
export function bulkRows(input: {
  split: HeadingSplit;
  /** "Juntar ao capítulo N": the lead goes into the first part's text. */
  joinLead: boolean;
  kind: PartKind;
  plan: readonly ContentsPlanEntry[] | null;
  parts: readonly SiblingPart[];
}): BulkRow[] {
  const { split, kind } = input;
  const numbered = numberFieldOf(kind) !== null;
  const plan = input.plan ?? [];
  const byTitle = new Map(plan.map((row) => [fold(row.title), row]));
  const written = new Map(input.parts.map((part) => [fold(part.title), part]));
  const assigned: SiblingPart[] = [];
  return split.parts.map((part) => {
    const head = parseContents(part.heading).lines[0];
    const ownNumber = numbered && head?.kind === "entry" ? head.number : null;
    const title = head?.kind === "entry" && head.number ? head.title : part.heading;
    const planned = byTitle.get(fold(title)) ?? byTitle.get(fold(part.heading)) ?? null;
    const number = !numbered
      ? null
      : (ownNumber ??
        planned?.number ??
        nextPartSlot({ kind, siblings: [...input.parts, ...assigned], plan }).number);
    const text =
      part.index === 0 && input.joinLead && split.lead
        ? joinLead(split.lead.text, part.text)
        : part.text;
    const existing = written.get(fold(title)) ?? null;
    if (number !== null)
      assigned.push({ id: `bulk-${part.index}`, title, number, firstPage: null });
    return {
      key: `${part.index}:${hashOf(text)}`,
      index: part.index,
      title,
      number,
      pages: planned?.pages ?? null,
      fromPlan: planned !== null,
      text,
      words: part.words + (part.index === 0 && input.joinLead ? (split.lead?.words ?? 0) : 0),
      opening: part.opening,
      existing: existing ? { id: existing.id } : null
    };
  });
}

/** A row's state on screen: not saved yet, being saved, saved (or found already saved), or refused. */
export type RowStatus =
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; id: string; existing: boolean }
  | { kind: "failed"; reason: MessageKey };

export type BulkApi = {
  ingestion: Pick<Window["app"]["ingestion"], "createManual" | "process">;
};

export interface BulkSaveResult {
  statuses: Record<string, RowStatus>;
  /** The rows saved now (not found already saved): the one `process` call names these. */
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

/**
 * The save scheme A4 kept (scheme 1; the count is in the card's report): each row saved as its own
 * part with the import-only plan (no AI stage, its run completes at once), one after the other, the
 * first refusal stopping the rest; then, unless the mode stores only, one `ingestion.process` on the
 * rows saved now, with the mode's plan and `missing_stages`, scope `source_only` (each part's
 * content run, plus one catalogue run of the container). A row already saved (by an earlier attempt,
 * or found as a written part) is never sent again, and main is asked with `ignore` so a race never
 * makes a second part. Nothing here reads or writes a composer draft.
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
    if (row.existing || statuses[row.key]?.kind === "saved") continue;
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
        duplicatePolicy: "ignore",
        processingPlan: storeOnly
      });
    } catch (error) {
      set(row.key, { kind: "failed", reason: errorMessageKey(error) });
      break;
    }
    set(row.key, { kind: "saved", id: result.sourceItemId, existing: result.duplicate });
    if (!result.duplicate) created.push(result.sourceItemId);
  }
  // The rows after a refusal wait as they were: "Tentar de novo" sends them.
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

/** What the rows come to: how many will be (or were) created, saved, refused, and the first refused. */
export function bulkTally(rows: readonly BulkRow[], statuses: Readonly<Record<string, RowStatus>>) {
  const toCreate = rows.filter((row) => !row.existing);
  const saved = toCreate.filter((row) => statuses[row.key]?.kind === "saved");
  const failed = toCreate.find((row) => statuses[row.key]?.kind === "failed") ?? null;
  const missing = toCreate.filter((row) => statuses[row.key]?.kind !== "saved");
  return { toCreate, saved, failed, missing };
}
