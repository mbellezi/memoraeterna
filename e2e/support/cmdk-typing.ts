// What the Cmd-K latency journey (`e2e/cmdk-latency.spec.ts`, F5 bar X3(b)) types and how it reads the
// marks by key position. Pure: no Playwright, no page; the spec calls these and the tests hand them
// synthetic or recorded marks.
import {
  spread,
  type Spread
} from "../../apps/desktop/src/renderer/workspace/palette/omni-latency";

import type { MarkEntry } from "./perf.js";

/**
 * The keystrokes of one query: one per character (code point), spaces included, from the first
 * character to the last. A person types "Teoria d" as eight keys; the journey waits 80 ms after each
 * of them, so the app sees the pace the bar is stated for. Code points, not UTF-16 units: a character
 * outside the BMP is one key and a combining mark is its own key, as the query set's `prefixOf` counts.
 */
export function cmdkKeystrokes(query: string): string[] {
  return [...query];
}

/**
 * Whether Playwright's keyboard types `keystroke` as a key (a keydown, then the text): a printable ASCII character is on
 * its US layout. Any other character (an accented letter, a combining mark, a symbol) it types as inserted text, with
 * no keydown, and the palette writes its `omni:key` mark on keydown: the key would never be measured (33 of the 942 keys
 * of the query set, F6 FU-19). The spec sends those through `keydownThenText` instead.
 */
export function typedAsKey(keystroke: string): boolean {
  return /^[\u0020-\u007e]$/u.test(keystroke);
}

const keyName = "omni:key";
const sendName = "omni:send";
const paintName = "omni:paint";

interface KeyMark {
  seq: number;
  at: number;
  /** The box's value BEFORE the key (`omni:key` is written on keydown); null when the mark has none. */
  before: string | null;
}

const detailOf = (mark: MarkEntry): Record<string, unknown> =>
  typeof mark.detail === "object" && mark.detail !== null
    ? (mark.detail as Record<string, unknown>)
    : {};

const seqOf = (mark: MarkEntry): number | null => {
  const seq = detailOf(mark).seq;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : null;
};

/** The marks in time order (a stable sort: marks with the same stamp keep their order). */
const byTime = (marks: readonly MarkEntry[]): MarkEntry[] =>
  marks
    .map((mark, index) => ({ mark, index }))
    .sort((a, b) => a.mark.startTime - b.mark.startTime || a.index - b.index)
    .map(({ mark }) => mark);

function keyMarks(ordered: readonly MarkEntry[]): KeyMark[] {
  return ordered.flatMap((mark) => {
    const seq = mark.name === keyName ? seqOf(mark) : null;
    if (seq === null) return [];
    const query = detailOf(mark).query;
    return [{ seq, at: mark.startTime, before: typeof query === "string" ? query : null }];
  });
}

/**
 * The marks without those of the keys that changed no search, and how many were dropped. The palette
 * sends the trimmed text and sends nothing when it did not change, so a space typed after a word has
 * no request and no paint of its own: it would be "answered" by the paint of the next key, one pause
 * of 80 ms later, and read as a slow key. A key is one of them when the next key finds a different
 * box value with the same trimmed text: only whitespace was added. A key after which the box is
 * unchanged (the box lost the key) is not idle: it stays measured. The last key of a query is never
 * one (nothing follows it in the marks, or an empty box follows, which is the next query), and the
 * journey's queries never end in a space.
 */
export function withoutIdleKeys(marks: readonly MarkEntry[]): {
  marks: MarkEntry[];
  idleKeys: number;
} {
  const ordered = byTime(marks);
  const keys = ordered.filter((mark) => mark.name === keyName && seqOf(mark) !== null);
  const idle = new Set<MarkEntry>();
  for (let index = 0; index + 1 < keys.length; index += 1) {
    const now = detailOf(keys[index]!).query;
    const next = detailOf(keys[index + 1]!).query;
    // The box changed but the search did not: only whitespace was added. A key after which the box
    // is unchanged (a key the box lost) is NOT idle: it stays measured and reads as slow.
    if (
      typeof now === "string" &&
      typeof next === "string" &&
      next !== "" &&
      next !== now &&
      now.trim() === next.trim()
    )
      idle.add(keys[index]!);
  }
  return { marks: ordered.filter((mark) => !idle.has(mark)), idleKeys: idle.size };
}

export interface KeyPositionReport {
  /** Latency (key to paint, as `report.latency`) of the first key of a query: the box was empty. */
  first: Spread;
  /** The second key: one character in the box. */
  second: Spread;
  /** Every later key. */
  later: Spread;
  /**
   * From the first key's own request leaving to the next send or paint: what that request cost.
   * Since the palette sends nothing under two characters (spec 3.4 D12), the first key has no
   * request and this is empty (count 0); its key is answered by the paint of the recents list.
   */
  firstRequestRoundTrip: Spread;
}

const round = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 10) / 10;

const rounded = (values: readonly number[]): Spread => {
  const all = spread(values);
  return { count: all.count, p50: round(all.p50), p95: round(all.p95), max: round(all.max) };
};

/**
 * The latency of the keys by their position in the query, reported and never gated: the first key
 * (the box was empty before it), the second (one character) and all later keys, each as count, p50,
 * p95 and max in milliseconds (rounded to 0.1), and the round trip of the first key's own request.
 * A key's latency is the first paint of its own request or a later one, minus its time stamp
 * (`analyzeOmniLatency`'s rule); a key with no paint is not counted. The position is the box's length
 * in code points before the key. The marks may hold many queries: a query starts at a key whose box
 * was empty.
 */
export function analyzeKeyPositions(marks: readonly MarkEntry[]): KeyPositionReport {
  const ordered = byTime(marks);
  const keys = keyMarks(ordered);
  const paints = ordered.flatMap((mark) => {
    const seq = mark.name === paintName ? seqOf(mark) : null;
    return seq === null ? [] : [{ seq, at: mark.startTime }];
  });
  const first: number[] = [];
  const second: number[] = [];
  const later: number[] = [];
  for (const key of keys) {
    if (key.before === null) continue;
    const paint = paints.find((entry) => entry.seq >= key.seq && entry.at >= key.at);
    if (!paint) continue;
    const length = [...key.before].length;
    (length === 0 ? first : length === 1 ? second : later).push(paint.at - key.at);
  }

  const trips: number[] = [];
  const traffic = ordered.filter((mark) => mark.name === sendName || mark.name === paintName);
  const starts = keys.filter((key) => key.before === "");
  for (const [index, key] of starts.entries()) {
    const sendIndex = traffic.findIndex(
      (mark) => mark.name === sendName && seqOf(mark) === key.seq && mark.startTime >= key.at
    );
    if (sendIndex < 0) continue;
    const send = traffic[sendIndex]!;
    const next = traffic[sendIndex + 1];
    const end = starts[index + 1]?.at ?? Infinity;
    if (next && next.startTime < end) trips.push(next.startTime - send.startTime);
  }
  return {
    first: rounded(first),
    second: rounded(second),
    later: rounded(later),
    firstRequestRoundTrip: rounded(trips)
  };
}
