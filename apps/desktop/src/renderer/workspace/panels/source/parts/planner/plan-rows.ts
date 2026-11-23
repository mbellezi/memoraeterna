import {
  ContentsPlanEntrySchema,
  contentsPlanMaxEntries,
  type ContentsPlanEntry
} from "@app/domain";

import { parsePartNumber } from "../../../import/composer/part-rules";
import {
  parseContents,
  planLine,
  titleMax,
  type ParsedLine,
  type UnknownReason
} from "./contents-parser";

/**
 * The planner's rows (D47 frames 5a-5c): what the preview shows and what "Guardar plano" saves.
 *
 * - A line of the text that is a saved row's line, left as it was, IS that row: carried verbatim,
 *   never parsed again, so "Editar plano" saved unchanged writes the stored plan byte for byte.
 * - Every other line is parsed (`contents-parser.ts`): a recognised line is a row as read; a doubtful
 *   line waits in its place, left out unless the person keeps it (with a number or without).
 * - Every row can be corrected in place (number, title, pages); a correction turns it into a row of
 *   the plan as corrected.
 * - The person's choices are keyed by the line's text and its occurrence (the second "Notas" is its
 *   own line), so an edit of the text keeps the choices of every line it left alone.
 */

export type RowChoice =
  /** A doubtful line: "Deixar de fora" (the default) or "Manter", with an optional number. */
  { kind: "out" } | { kind: "keep"; number: string };

export interface RowFix {
  number: string;
  title: string;
  pages: string;
}

export interface PlanRow {
  /** The line's text and its occurrence: the key the person's choices are kept under. */
  key: string;
  line: ParsedLine;
  /** The saved row this line is, unchanged (carried verbatim), or null. */
  stored: ContentsPlanEntry | null;
  /** A line the parser could not read as a row: the person decides it. */
  doubtful: boolean;
  /** Why it is doubtful. */
  reason: UnknownReason | null;
}

export interface PlanChoices {
  choices: Readonly<Record<string, RowChoice>>;
  fixes: Readonly<Record<string, RowFix>>;
}

export const noChoices: PlanChoices = { choices: {}, fixes: {} };

/** Builds the rows of a text, the saved plan's own lines carried as they are. */
export function planRows(text: string, stored: readonly ContentsPlanEntry[] | null): PlanRow[] {
  const parsed = parseContents(text);
  const saved = new Map<string, ContentsPlanEntry[]>();
  for (const entry of stored ?? []) {
    const line = planLine(entry);
    saved.set(line, [...(saved.get(line) ?? []), entry]);
  }
  const seen = new Map<string, number>();
  return parsed.lines.map((line) => {
    const occurrence = seen.get(line.raw) ?? 0;
    seen.set(line.raw, occurrence + 1);
    const queue = saved.get(line.raw);
    const own = queue?.shift() ?? null;
    return {
      key: `${line.raw}\u0000${occurrence}`,
      line,
      stored: own,
      doubtful: own === null && line.kind === "unknown",
      reason: own === null && line.kind === "unknown" ? line.reason : null
    };
  });
}

/** A page field as the person types it ("29", "29-42", "xi") into the plan's pages; null when unreadable. */
export function pagesOf(value: string): ContentsPlanEntry["pages"] | null | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const match = /^([\divxlcIVXLC]{1,50})(?:\s*[-–—]\s*([\divxlcIVXLC]{1,50}))?$/u.exec(text);
  if (!match) return null;
  return match[2] && match[2] !== match[1]
    ? { start: match[1]!, end: match[2] }
    : { start: match[1]! };
}

/** The row as it reads before any correction: its number, title and pages. */
export function rowFields(row: PlanRow): RowFix {
  const source = row.stored ?? {
    ...(row.line.number ? { number: row.line.number } : {}),
    title: row.line.title,
    ...(row.line.pages ? { pages: row.line.pages } : {})
  };
  return {
    number: source.number ?? "",
    title: source.title,
    pages: source.pages
      ? source.pages.end
        ? `${source.pages.start}–${source.pages.end}`
        : source.pages.start
      : ""
  };
}

export type RowState =
  | { kind: "in"; entry: ContentsPlanEntry; numbered: boolean }
  | { kind: "out" }
  | { kind: "invalid"; field: "number" | "title" | "pages" };

/** What one row comes to: in the plan (as stored, as read, or as corrected), left out, or not valid. */
export function rowState(row: PlanRow, choices: PlanChoices): RowState {
  const choice = choices.choices[row.key];
  const fix = choices.fixes[row.key];
  if (row.doubtful && choice?.kind !== "keep") return { kind: "out" };
  if (row.stored && !fix)
    return { kind: "in", entry: row.stored, numbered: Boolean(row.stored.number) };
  const base = rowFields(row);
  // A doubtful line keeps a number only when the person typed one.
  const ownNumber = (
    fix?.number ?? (row.doubtful ? (choice?.kind === "keep" ? choice.number : "") : base.number)
  ).trim();
  const title = (fix?.title ?? base.title).replace(/\s+/gu, " ").trim().slice(0, titleMax);
  const pages = pagesOf(fix?.pages ?? base.pages);
  if (!title) return { kind: "invalid", field: "title" };
  if (pages === null) return { kind: "invalid", field: "pages" };
  const entry = {
    ...(ownNumber ? { number: ownNumber } : {}),
    title,
    ...(pages ? { pages } : {})
  };
  const valid = ContentsPlanEntrySchema.safeParse(entry);
  if (!valid.success) return { kind: "invalid", field: "number" };
  return { kind: "in", entry: valid.data, numbered: Boolean(ownNumber) };
}

export type PlanProblem =
  | { kind: "empty" }
  | { kind: "tooMany"; count: number }
  | { kind: "sharedNumber"; number: string }
  | { kind: "invalid"; title: string; field: "number" | "title" | "pages" };

export interface PlanOutcome {
  entries: ContentsPlanEntry[];
  /** The rows kept without a number. */
  unnumbered: number;
  /** The doubtful lines left out, by their titles (a leader and its page dropped; the line when it has none). */
  leftOut: string[];
  /** Doubtful lines the person has not touched yet (each one stays out as it is). */
  untouched: number;
  problem: PlanProblem | null;
}

/** The plan "Guardar plano" writes: the rows in, in the text's order, or the reason it cannot. */
export function planOutcome(rows: readonly PlanRow[], choices: PlanChoices): PlanOutcome {
  const entries: ContentsPlanEntry[] = [];
  const leftOut: string[] = [];
  let unnumbered = 0;
  let untouched = 0;
  let problem: PlanProblem | null = null;
  for (const row of rows) {
    if (row.doubtful && !choices.choices[row.key]) untouched += 1;
    const state = rowState(row, choices);
    if (state.kind === "out") {
      leftOut.push(rowFields(row).title.trim() || row.line.raw);
      continue;
    }
    if (state.kind === "invalid") {
      problem ??= { kind: "invalid", title: row.line.title, field: state.field };
      continue;
    }
    if (!state.numbered) unnumbered += 1;
    entries.push(state.entry);
  }
  if (!problem) {
    const seen = new Set<number>();
    for (const entry of entries) {
      const value = parsePartNumber(entry.number)?.value;
      if (value === undefined) continue;
      if (seen.has(value)) {
        problem = { kind: "sharedNumber", number: entry.number! };
        break;
      }
      seen.add(value);
    }
  }
  if (!problem && entries.length === 0) problem = { kind: "empty" };
  if (!problem && entries.length > contentsPlanMaxEntries)
    problem = { kind: "tooMany", count: entries.length };
  return { entries, unnumbered, leftOut, untouched, problem };
}
