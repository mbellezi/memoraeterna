import {
  ContentsPlanEntrySchema,
  contentsPlanMaxEntries,
  type ContentsPlanEntry
} from "@app/domain";

import { mixedSequences, slotOf } from "../../../import/composer/part-rules";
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
  /**
   * The saved row this line is an edit of (T242 K3): a line changed in place keeps the row's
   * decision by default, so a typo fixed never drops it from the plan. Null for a new line.
   */
  was: ContentsPlanEntry | null;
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

/** Character pairs of a folded text: how alike two lines read (Dice), 0 to 1. */
function likeness(left: string, right: string): number {
  const pairs = (text: string) => {
    const folded = text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLocaleLowerCase()
      .replace(/\s+/gu, " ");
    const out = new Map<string, number>();
    for (let index = 0; index < folded.length - 1; index += 1) {
      const pair = folded.slice(index, index + 2);
      out.set(pair, (out.get(pair) ?? 0) + 1);
    }
    return out;
  };
  const a = pairs(left);
  const b = pairs(right);
  let sizeA = 0;
  let shared = 0;
  for (const [pair, count] of a) {
    sizeA += count;
    shared += Math.min(count, b.get(pair) ?? 0);
  }
  let sizeB = 0;
  for (const count of b.values()) sizeB += count;
  return sizeA + sizeB === 0 ? 0 : (2 * shared) / (sizeA + sizeB);
}

/** Two lines this alike are one line edited (a typo, a word added). */
const editedLikeness = 0.5;
/** Past this many comparisons (changed lines times missing rows) nothing pairs: a 5 MB paste is new text. */
const likenessBudget = 250_000;

/**
 * Builds the rows of a text, the saved plan's own lines carried as they are. A line that is no saved
 * row verbatim is paired with the saved row it edits (T242 K3, L3): only a line that reads like a
 * missing row (likeness 0.5 or more), the best pairs first, each row and each line at most once.
 * A line that pairs with nothing is new: "Deixar de fora" by default, no number inherited.
 */
export function planRows(text: string, stored: readonly ContentsPlanEntry[] | null): PlanRow[] {
  const parsed = parseContents(text);
  const entries = stored ?? [];
  const saved = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    const line = planLine(entry);
    const queue = saved.get(line);
    if (queue) queue.push(index);
    else saved.set(line, [index]);
  });
  const seen = new Map<string, number>();
  const ownIndex = parsed.lines.map((line) => saved.get(line.raw)?.shift() ?? null);
  const was = new Array<number | null>(parsed.lines.length).fill(null);
  const used = new Set(ownIndex.filter((index): index is number => index !== null));
  const missing = entries.flatMap((_, index) => (used.has(index) ? [] : [index]));
  const changed = ownIndex.flatMap((own, index) => (own === null ? [index] : []));
  if (
    missing.length > 0 &&
    changed.length > 0 &&
    missing.length * changed.length <= likenessBudget
  ) {
    const pairs: Array<{ line: number; row: number; score: number }> = [];
    for (const line of changed) {
      const raw = parsed.lines[line]!.raw;
      for (const row of missing) {
        const score = likeness(raw, planLine(entries[row]!));
        if (score >= editedLikeness) pairs.push({ line, row, score });
      }
    }
    // The best score first; on a tie, the row nearer the line's place.
    pairs.sort(
      (left, right) =>
        right.score - left.score ||
        Math.abs(left.row - left.line) - Math.abs(right.row - right.line)
    );
    const takenRows = new Set<number>();
    for (const pair of pairs) {
      if (was[pair.line] !== null || takenRows.has(pair.row)) continue;
      was[pair.line] = pair.row;
      takenRows.add(pair.row);
    }
  }
  return parsed.lines.map((line, index) => {
    const occurrence = seen.get(line.raw) ?? 0;
    seen.set(line.raw, occurrence + 1);
    const own = ownIndex[index] === null ? null : entries[ownIndex[index]!]!;
    const edited = own === null && was[index] !== null ? entries[was[index]!]! : null;
    return {
      key: `${line.raw}\u0000${occurrence}`,
      line,
      stored: own,
      was: edited,
      doubtful: own === null && line.kind === "unknown",
      reason: own === null && line.kind === "unknown" ? line.reason : null
    };
  });
}

/**
 * The decision a row stands on: the person's, else (a doubtful line that edits a saved row) the
 * saved row's own (K3: kept, with its number), else none ("Deixar de fora").
 */
export function choiceOf(row: PlanRow, choices: PlanChoices): RowChoice | null {
  const own = choices.choices[row.key];
  if (own) return own;
  if (row.doubtful && row.was) return { kind: "keep", number: row.was.number ?? "" };
  return null;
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
/** A title without the number it starts with and that number's separator, when it does. */
function withoutNumber(title: string, number: string): string {
  if (!title.startsWith(number)) return title;
  const rest = title.slice(number.length);
  const match = /^(?:[.):]\s*|\s*[—–-]\s+|\s+)(?=\S)/u.exec(rest);
  return match ? rest.slice(match[0].length) : title;
}

export function rowState(row: PlanRow, choices: PlanChoices): RowState {
  const choice = choiceOf(row, choices);
  const fix = choices.fixes[row.key];
  if (row.doubtful && choice?.kind !== "keep") return { kind: "out" };
  if (row.stored && !fix)
    return { kind: "in", entry: row.stored, numbered: Boolean(row.stored.number) };
  const base = rowFields(row);
  // A doubtful line keeps a number only when the person typed one.
  const ownNumber = (
    fix?.number ?? (row.doubtful ? (choice?.kind === "keep" ? choice.number : "") : base.number)
  ).trim();
  // A doubtful line kept with the number it starts with ("A. Apêndices" kept as "A") does not
  // repeat it in its title.
  const words =
    !fix && row.doubtful && ownNumber ? withoutNumber(base.title, ownNumber) : base.title;
  const title = (fix?.title ?? words).replace(/\s+/gu, " ").trim().slice(0, titleMax);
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
  /** Rows that cannot be saved as they read (a title emptied, pages unreadable). */
  invalid: number;
  problem: PlanProblem | null;
}

/** The plan "Guardar plano" writes: the rows in, in the text's order, or the reason it cannot. */
export function planOutcome(rows: readonly PlanRow[], choices: PlanChoices): PlanOutcome {
  const entries: ContentsPlanEntry[] = [];
  const leftOut: string[] = [];
  let unnumbered = 0;
  let untouched = 0;
  let invalid = 0;
  let problem: PlanProblem | null = null;
  for (const row of rows) {
    if (row.doubtful && !choiceOf(row, choices)) untouched += 1;
    const state = rowState(row, choices);
    if (state.kind === "out") {
      leftOut.push(rowFields(row).title.trim() || row.line.raw);
      continue;
    }
    if (state.kind === "invalid") {
      invalid += 1;
      problem ??= { kind: "invalid", title: row.line.title, field: state.field };
      continue;
    }
    if (!state.numbered) unnumbered += 1;
    entries.push(state.entry);
  }
  if (!problem) {
    // A number is a value in its sequence (K5, L4c): "I. Prolegômenos" and "1. Primeiro" are two
    // sequences in a plan that holds both; in a plan of one style "IX" and "9" are one number.
    const mixed = mixedSequences(entries.map((entry) => entry.number));
    const seen = new Set<string>();
    for (const entry of entries) {
      const value = slotOf(entry.number, mixed);
      if (value === null) continue;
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
  return { entries, unnumbered, leftOut, untouched, invalid, problem };
}
