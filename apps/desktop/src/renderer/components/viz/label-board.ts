import { measureMargin, type MeasureText, type VizFont } from "./font-metrics";

/**
 * The LabelBoard: where every chart label is placed (F6 T200, D17; design D-V11 and §4.6). Labels
 * are placed, never hoped for: each is a measured box (through the `MeasureText` port, grown by the
 * 3 % margin), placed by priority, and refused wherever it would overlap a label, a mark, a line or
 * a zone it does not own. A name is wrapped before it is cut, in balanced lines; a cut ends at a word
 * with "…", never after a function word; a number is never cut and a label's count and separators
 * (its tail) are never cut or wrapped apart from the end of its name. The full text always stays in
 * the readout, the list twin and the accessible name.
 *
 * Everything here is a pure function of its input: no DOM, no timer, no random choice, and ties are
 * broken by plain string order, so two renders of the same data place the same labels byte for byte.
 * The design record's generators (`docs/design/f6-mockups/gen-*.mjs`) are its reference behaviour,
 * and the placement rules of the EGOLBL branch (ownership, segment clipping, hysteresis, no
 * one-word stubs) are carried over with their tests.
 */

// ---------------------------------------------------------------------------------------------
// Geometry

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A dot: its centre and radius. */
export interface Dot extends Point {
  r: number;
}

/** The space kept between a label and anything it may not touch, in CSS pixels. */
export const labelClearance = 2;
/** From where a label meets its dot, every other dot is at least this many times as far… */
export const labelOwnership = 2.5;
/** …and no other dot comes nearer the label's box than this, in CSS pixels. */
export const labelForeignGap = 8;
/** The slack, in CSS pixels, a label keeps its previous place with (hysteresis). */
export const labelHold = 3;
/** A label may cover less than this much of a foreign line, in CSS pixels (rounding). */
export const labelLineTolerance = 0.5;
/** A label's previous place may cover a relation's line this much more to keep it, in CSS pixels. */
export const labelRequiredHold = 8;
/** A line a required label covers keeps at least this much of itself in sight, in CSS pixels. */
export const labelLineLeft = 12;

/** One decimal, the precision every chart writes into its SVG (no float noise in the markup). */
export function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function boxWidth(box: Box): number {
  return box.x1 - box.x0;
}

export function boxHeight(box: Box): number {
  return box.y1 - box.y0;
}

/** A box around a dot. */
export function dotBox(dot: Dot, pad = 0): Box {
  return {
    x0: dot.x - dot.r - pad,
    y0: dot.y - dot.r - pad,
    x1: dot.x + dot.r + pad,
    y1: dot.y + dot.r + pad
  };
}

/** Whether two boxes overlap when each is grown by `clearance` / 2 (touching is not overlapping). */
export function boxesOverlap(a: Box, b: Box, clearance = 0): boolean {
  return (
    a.x0 < b.x1 + clearance &&
    b.x0 < a.x1 + clearance &&
    a.y0 < b.y1 + clearance &&
    b.y0 < a.y1 + clearance
  );
}

/** Whether `inner` lies inside `outer` (half a pixel of rounding allowed). */
export function boxInside(inner: Box, outer: Box): boolean {
  return (
    inner.x0 >= outer.x0 - 0.5 &&
    inner.y0 >= outer.y0 - 0.5 &&
    inner.x1 <= outer.x1 + 0.5 &&
    inner.y1 <= outer.y1 + 0.5
  );
}

/** How far a point is from a box (0 inside it). */
export function distanceToBox(point: Point, box: Box): number {
  const dx = Math.max(box.x0 - point.x, 0, point.x - box.x1);
  const dy = Math.max(box.y0 - point.y, 0, point.y - box.y1);
  return Math.hypot(dx, dy);
}

/** The length of a segment inside a box grown by `clearance` (Liang-Barsky clipping). */
export function segmentLengthInBox(segment: Segment, box: Box, clearance = labelClearance): number {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  let low = 0;
  let high = 1;
  const edges: [number, number][] = [
    [-dx, segment.x1 - (box.x0 - clearance)],
    [dx, box.x1 + clearance - segment.x1],
    [-dy, segment.y1 - (box.y0 - clearance)],
    [dy, box.y1 + clearance - segment.y1]
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return 0;
      continue;
    }
    const t = q / p;
    if (p < 0) low = Math.max(low, t);
    else high = Math.min(high, t);
    if (low > high) return 0;
  }
  return (high - low) * Math.hypot(dx, dy);
}

/** Whether two segments cross properly (a shared end point is not a crossing). */
export function segmentsCross(a: Segment, b: Segment): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = side(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d2 = side(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  const d3 = side(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d4 = side(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** The distance from a point to a segment. */
export function distanceToSegment(point: Point, segment: Segment): number {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((point.x - segment.x1) * dx + (point.y - segment.y1) * dy) / length)
        );
  return Math.hypot(segment.x1 + t * dx - point.x, segment.y1 + t * dy - point.y);
}

/** The distance between two segments (0 when they cross or touch). */
export function segmentDistance(a: Segment, b: Segment): number {
  if (segmentsCross(a, b)) return 0;
  return Math.min(
    distanceToSegment({ x: a.x1, y: a.y1 }, b),
    distanceToSegment({ x: a.x2, y: a.y2 }, b),
    distanceToSegment({ x: b.x1, y: b.y1 }, a),
    distanceToSegment({ x: b.x2, y: b.y2 }, a)
  );
}

// ---------------------------------------------------------------------------------------------
// Text: words, wrapping and cuts

/**
 * Words a cut never ends on ("Savings cresce com o…" becomes "Savings cresce…"), per interface
 * language: articles and determiners, prepositions and their contractions, conjunctions, relative
 * words, possessives and demonstratives, the copula and common auxiliaries, and negation; each
 * word stands with the word after it. The pt list extends the record's `FN` (`gen-relations.mjs:163`),
 * which missed "após", "entre", "como" (its frame 2 shows "…de casa após…"; T200 review C1-2).
 * Elided forms ("l'", "d'") are not listed: they are never a word of their own.
 */
const functionWordList: Readonly<Record<string, string>> = {
  pt: [
    "a o as os à às ao aos um uma uns umas",
    "de da do das dos em no na nos nas num numa dum duma",
    "neste nesta nestes nestas nesse nessa nesses nessas naquele naquela",
    "deste desta destes destas desse dessa desses dessas daquele daquela",
    "por pela pelo pelas pelos para com sem sob sobre entre após até desde contra durante perante",
    "e ou mas nem que se como quando porque embora cujo cuja cujos cujas",
    "seu sua seus suas meu minha teu tua nosso nossa",
    "este esta estes estas esse essa esses essas aquele aquela aqueles aquelas",
    "é são ser foi foram era eram está estão estar ter tem têm há não"
  ].join(" "),
  en: [
    "a an the of to in on at by for with from into onto upon via per as than",
    "after before about above below between among through over under within without",
    "against during since until toward towards across behind beyond",
    "and or nor but so if while because although that which who whom whose",
    "this these those its their his her our your my",
    "be is are was were been being has have had do does did can could will would should may might must not no"
  ].join(" "),
  es: [
    "el la los las lo un una unos unas",
    "de del a al en con por para sin sobre entre hasta tras desde hacia contra durante según ante bajo",
    "y e o u ni pero que si como cuando porque cuyo cuya cuyos cuyas",
    "su sus mi mis tu tus nuestro nuestra",
    "este esta estos estas ese esa esos esas aquel aquella",
    "es son ser fue fueron era está están estar ha han hay no"
  ].join(" "),
  fr: [
    "le la les un une des du de au aux à",
    "en dans sur sous avec par pour sans entre après avant vers chez contre depuis pendant selon parmi",
    "et ou mais ni que qui dont si comme quand lorsque car",
    "ce cet cette ces son sa ses leur leurs mon ma mes notre votre",
    "être est sont était étaient a ont ne pas"
  ].join(" "),
  it: [
    "il lo la i gli le un uno una",
    "di del dello della dei degli delle a al allo alla ai agli alle da dal dallo dalla dai dagli dalle",
    "in nel nello nella nei negli nelle su sul sullo sulla sui sugli sulle con per tra fra",
    "dopo prima senza verso contro durante presso",
    "e o ma né che se come quando perché cui",
    "suo sua suoi sue loro mio mia questo questa questi queste quello quella",
    "essere è sono era erano ha hanno non"
  ].join(" ")
};

const functionWords: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries(functionWordList).map(([language, words]) => [
    language,
    new Set(words.split(/\s+/u))
  ])
);

function functionWordsOf(locale: string): ReadonlySet<string> {
  return functionWords[locale.slice(0, 2).toLowerCase()] ?? functionWords.en!;
}

/** Whether a word is a function word of the locale (articles, prepositions, conjunctions). */
export function isFunctionWord(word: string, locale: string): boolean {
  const bare = word.toLocaleLowerCase(locale).replace(/^[«“"‘(]+|[»”"’),;:.]+$/gu, "");
  return functionWordsOf(locale).has(bare);
}

/**
 * The text with a no-break space after each function word, for text the browser wraps (a list
 * row's title): no line then ends on a function word, as the board's own wrap promises (T200
 * review round 4, item 8). The last word is never bound to nothing.
 */
export function bindFunctionWords(text: string, locale: string): string {
  const words = text.split(" ");
  return words
    .map((word, index) =>
      index < words.length - 1 && isFunctionWord(word, locale) ? `${word}\u00a0` : `${word} `
    )
    .join("")
    .trimEnd();
}

/** A word that holds a digit: never split, never cut. */
const numeric = /\p{Nd}/u;

/** Units a number keeps on its line and in a cut ("15 %", "300 px", "2 h"). */
const unitWords = new Set(
  "% ‰ ° °c °f px km m cm mm µm nm kg g mg ml h min s ms µs ns hz khz mhz ghz db kb mb gb tb ×".split(
    " "
  )
);
/** Currency signs that stand before their number ("R$ 1.500"): never wrapped apart from it. */
const currencyWords = new Set("R$ US$ $ € £ ¥ CHF".split(" "));

/** Split on white space other than the no-break spaces, which bind (they are drawn as spaces). */
const breakingSpace = /[^\S\u00a0\u202f]+/u;

/**
 * The words of a text, the units it wraps and cuts at. White space splits words (tabs and line
 * breaks too); a no-break space binds; a number keeps the unit after it ("15 %", "300 px") and a
 * currency sign the number after it ("R$ 1.500"). Applying it to its own joined output gives the
 * same words.
 */
export function textWords(text: string): string[] {
  const raw = text.trim().split(breakingSpace).filter(Boolean);
  const words: string[] = [];
  for (const word of raw) {
    const last = words.at(-1);
    const unit = unitWords.has(word.toLowerCase().replace(/[.,;:)]+$/u, ""));
    if (last !== undefined && numeric.test(last) && unit)
      words[words.length - 1] = `${last} ${word}`;
    else if (last !== undefined && currencyWords.has(last) && numeric.test(word))
      words[words.length - 1] = `${last} ${word}`;
    else words.push(word);
  }
  return words;
}

export interface WrapResult {
  lines: string[];
  /** The text was cut: the last line ends with "…" and words are missing. */
  cut: boolean;
}

export interface WrapOptions {
  measure: MeasureText;
  font: VizFont;
  locale: string;
  /** Most lines; a text that needs more is cut on its last line. Default unbounded. */
  maxLines?: number;
  /** Width the last line must leave free (a tail that follows it: " · 4"). */
  lastLineReserve?: number;
}

const ellipsis = "…";

/**
 * A cut line never ends on a function word or a separator (gen-relations.mjs:165-170): both are
 * dropped until neither is left ("Notas de — revisão" cuts to "Notas…", not "Notas de…").
 */
function trimCut(words: readonly string[], locale: string): string[] {
  const kept = [...words];
  for (;;) {
    let changed = false;
    const last = kept.at(-1);
    if (last !== undefined) {
      const bare = last.replace(/[,;:·—–-]+$/u, "");
      if (bare !== last) {
        changed = true;
        if (bare.length > 0) kept[kept.length - 1] = bare;
        else kept.pop();
      }
    }
    while (kept.length > 1 && isFunctionWord(kept.at(-1)!, locale)) {
      kept.pop();
      changed = true;
    }
    if (!changed) return kept;
  }
}

/** Opening quotes and the closing quote each one wants. */
const quotePairs: readonly (readonly [string, string])[] = [
  ["“", "”"],
  ["«", "»"],
  ["„", "“"],
  ["‘", "’"]
];

/**
 * The text of a cut line: its words, "…", and the closing quote of a quotation the cut left open
 * ('Em “A Cartomante…”'), so no quote stands unbalanced.
 */
function cutLine(words: readonly string[], locale: string): string {
  const text = trimCut(words, locale).join(" ");
  let closers = "";
  for (const [open, close] of quotePairs) {
    if (open === "‘") {
      // ’ is also the apostrophe: close a single quote only when one opens a word.
      const opened = (text.match(/(^|\s)‘/gu) ?? []).length;
      const closed = (text.match(/’(?=$|[\s.,;:!?])/gu) ?? []).length;
      if (opened > closed) closers += close;
      continue;
    }
    const opened = text.split(open).length - 1;
    const closed = open === close ? 0 : text.split(close).length - 1;
    if (opened > closed) closers += close.repeat(opened - closed);
  }
  if ((text.split('"').length - 1) % 2 === 1) closers += '"';
  return text + ellipsis + closers;
}

/**
 * Widths within this much of the room still fit: the canvas and the table differ by about 0.01 px,
 * so a wrap decision does not flip between the tested layout and the drawn one (T200 review C1-7).
 */
export const wrapEpsilon = 0.05;

/**
 * Greedy word wrap (gen-lib.mjs:212-242), with a tail reserve on the last line. A word wider than
 * the width is never cut inside: it stands alone and overflows (a caller rejects that form). A text
 * longer than `maxLines` is cut at a word on the last line with "…", trimmed of function words.
 */
export function wrapText(text: string, width: number, options: WrapOptions): WrapResult {
  const { measure, font, locale } = options;
  const maxLines = options.maxLines ?? Number.POSITIVE_INFINITY;
  const reserve = options.lastLineReserve ?? 0;
  const words = textWords(text);
  if (words.length === 0) return { lines: [], cut: false };
  const fits = (line: string, room: number) => measure(line, font) <= room + wrapEpsilon;
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || fits(candidate, width)) current = candidate;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  // The last line must leave room for the tail: move its end to a line of its own if needed.
  if (reserve > 0 && !fits(lines.at(-1)!, width - reserve)) {
    const last = textWords(lines.pop()!);
    const suffix: string[] = [];
    while (last.length > 0 && fits([last.at(-1)!, ...suffix].join(" "), width - reserve))
      suffix.unshift(last.pop()!);
    // The tail never stands alone on a line: its last word goes with it, even when that overflows
    // (the caller then rejects the form).
    if (suffix.length === 0 && last.length > 0) suffix.unshift(last.pop()!);
    if (last.length > 0) lines.push(last.join(" "));
    lines.push(suffix.join(" "));
  }
  if (lines.length <= maxLines) return { lines, cut: false };
  // Cut: keep maxLines - 1 lines, then the longest run of the rest that fits with "…".
  const kept = lines.slice(0, maxLines - 1);
  const rest = textWords(lines.slice(maxLines - 1).join(" "));
  const room = width - reserve;
  let shown: string[] = [];
  for (const word of rest) {
    const candidate = [...shown, word];
    if (fits(cutLine(candidate, locale), room)) shown = candidate;
    else break;
  }
  if (shown.length === 0) shown = rest.slice(0, 1);
  kept.push(cutLine(shown, locale));
  return { lines: kept, cut: true };
}

/**
 * Balanced wrap (gen-lib.mjs:246-263): the greedy line count at the narrowest width that keeps it,
 * so lines come out even and no last line is one word where another split fits. A cut text stays
 * greedy.
 */
export function wrapTextBalanced(text: string, width: number, options: WrapOptions): WrapResult {
  const greedy = wrapText(text, width, options);
  if (greedy.cut || greedy.lines.length < 2) return greedy;
  const count = greedy.lines.length;
  const unbounded = { ...options, maxLines: Number.POSITIVE_INFINITY };
  let low = Math.max(...textWords(text).map((word) => options.measure(word, options.font)));
  let high = width;
  for (let step = 0; step < 24; step += 1) {
    const mid = (low + high) / 2;
    if (wrapText(text, mid, unbounded).lines.length <= count) high = mid;
    else low = mid;
  }
  const balanced = wrapText(text, high + 0.01, options);
  const base = balanced.lines.length === count && !balanced.cut ? balanced : greedy;
  return lessDangling(base, width, options) ?? base;
}

/**
 * How much an uneven wrap of three lines or more costs beside its widest line, per px between its
 * widest and narrowest line (T212 round 4: "Reaprender é mais / rápido mesmo / sem lembrança consciente" reads as three
 * fragments; "Reaprender é mais / rápido mesmo sem / lembrança consciente" as one name).
 */
export const raggedWeight = 0.5;

/**
 * What a wrapped line ending on a function word ("Savings superestima a / retenção…") costs in the
 * balance, in em of the font: another break of the same line count is taken when it widens the
 * widest line by less than this (T200 review C2-15), and when it adds no one-word line. 3 em (36-39
 * px at 12-13 px, under a fifth of a dial label's width) leaves one such end on the round-3 fixture
 * at 11 and 40 in pt-BR and en ("Sílabas sem sentido / controlam o / conhecimento prévio", where
 * every other three-line break strands a word); 1 em and 2 em left more.
 */
export const danglingWordPenaltyEm = 3;

/** The lines before the last that end on a function word. */
export function danglingLineEnds(lines: readonly string[], locale: string): number {
  return lines.slice(0, -1).filter((line) => {
    const last = textWords(line).at(-1);
    return last !== undefined && isFunctionWord(last, locale);
  }).length;
}

/**
 * The same line count with fewer lines ending on a function word, when one fits and its widest
 * line, plus the penalty per dangling end, scores below the balanced wrap's; null otherwise. The
 * breaks are searched exhaustively (labels have up to four lines and a few dozen words).
 */
function lessDangling(base: WrapResult, width: number, options: WrapOptions): WrapResult | null {
  const { measure, font, locale } = options;
  const count = base.lines.length;
  if (count < 2 || count > 4) return null;
  const words = textWords(base.lines.join(" "));
  const reserve = options.lastLineReserve ?? 0;
  const penalty = danglingWordPenaltyEm * font.size;
  const widths = new Map<string, number>();
  const lineWidth = (from: number, to: number) => {
    const key = `${from}:${to}`;
    let value = widths.get(key);
    if (value === undefined) {
      value = measure(words.slice(from, to).join(" "), font);
      widths.set(key, value);
    }
    return value;
  };
  const score = (lines: readonly string[], widest: number, narrowest: number) =>
    widest +
    penalty * danglingLineEnds(lines, locale) +
    (count >= 3 ? raggedWeight * (widest - narrowest) : 0);
  const baseWidths = base.lines.map((line) => measure(line, font));
  let best: { lines: string[]; score: number } = {
    lines: base.lines,
    score: score(base.lines, Math.max(...baseWidths), Math.min(...baseWidths))
  };
  // The balanced wrap's other promise holds: no more one-word lines than it had ("Sílabas / sem
  // sentido controlam…" is worse than "…controlam o / conhecimento prévio").
  const alone = base.lines.filter((line) => textWords(line).length === 1).length;
  const search = (from: number, left: number, breaks: number[]) => {
    if (left === 1) {
      if (lineWidth(from, words.length) > width - reserve + wrapEpsilon) return;
      const starts = [0, ...breaks];
      const ends = [...breaks, words.length];
      if (starts.filter((start, index) => ends[index]! - start === 1).length > alone) return;
      const lines = ends.map((end, index) => words.slice(starts[index], end).join(" "));
      const each = ends.map((end, index) => lineWidth(starts[index]!, end));
      const value = score(lines, Math.max(...each), Math.min(...each));
      if (value < best.score - 1e-6) best = { lines, score: value };
      return;
    }
    for (let end = from + 1; end <= words.length - (left - 1); end += 1) {
      if (lineWidth(from, end) > width + wrapEpsilon) break;
      search(end, left - 1, [...breaks, end]);
    }
  };
  search(0, count, []);
  return best.lines === base.lines ? null : { lines: best.lines, cut: false };
}

/** The words a wrapped label shows (an ellipsis is not a word). */
export function shownWordCount(lines: readonly string[]): number {
  return lines
    .join(" ")
    .replace(/…["”»“’]*$/u, "")
    .split(" ")
    .filter(Boolean).length;
}

// ---------------------------------------------------------------------------------------------
// Labels as runs

/** What a run of a label says: the person's text, a count, a separator, meta or a mark word. */
export type LabelRole = "name" | "count" | "separator" | "meta" | "mark";

/** A piece of a label in one font and ink. Its text carries its own spaces (" · 4"). */
export interface LabelRun {
  text: string;
  font: VizFont;
  role: LabelRole;
  /** The token it is drawn in (`--text-secondary`), for the renderer; the board ignores it. */
  ink?: string;
}

export interface TextSpec {
  /** The person's text: wrapped, and cut at a word only when it needs more than `maxLines`. */
  text: string;
  font: VizFont;
  /** Runs after the text on its last line, in one text element: never cut, never wrapped apart. */
  tail?: readonly LabelRun[];
  /** The ink of the text run. */
  ink?: string;
  lineHeight: number;
  maxLines: number;
  /** Width of the label; an anchor may narrow it. */
  maxWidth: number;
  /** Balanced lines (design D-V11). Default true. */
  balanced?: boolean;
  /** Never cut (a fitted name in a cell, a selected note): only whole forms are offered. */
  noCut?: boolean;
  /** A cut form keeps at least this many words, or it is not offered (no one-word stub). Default 2. */
  minCutWords?: number;
  /** A cut form keeps at least this share of the text's characters. Default 0. */
  minCutShare?: number;
  /**
   * When no form fits because one word is wider than the room (a URL, a long compound), offer a
   * last form cut inside that word, at a grapheme, with "…" (never inside a number). The board
   * turns it on for a `required` label, which must never be refused for that. Default false.
   */
  breakLongWords?: boolean;
}

/** A run placed on its line: `x` from the line's start, widths as drawn (no margin). */
export interface FittedRun extends LabelRun {
  x: number;
  width: number;
}

export interface FittedLine {
  runs: FittedRun[];
  /** Drawn width of the line, no margin: where a mark after the runs sits (design §4.1). */
  width: number;
}

/** One form of a label's text. */
export interface FittedText {
  lines: FittedLine[];
  /** Drawn width of the widest line, no margin. */
  width: number;
  /** The box width: `width` × the 3 % margin. */
  boxWidth: number;
  height: number;
  lineHeight: number;
  cut: boolean;
  /** The last-resort form: a word was cut inside (`TextSpec.breakLongWords`). */
  broken?: boolean;
  /** The whole text (for the accessible name, the readout and the hover). */
  text: string;
}

function runsWidth(runs: readonly LabelRun[], measure: MeasureText): number {
  return runs.reduce((sum, run) => sum + measure(run.text, run.font), 0);
}

function fittedLine(runs: readonly LabelRun[], measure: MeasureText): FittedLine {
  let x = 0;
  const placed = runs.map((run) => {
    const width = measure(run.text, run.font);
    const fitted = { ...run, x, width };
    x += width;
    return fitted;
  });
  return { runs: placed, width: x };
}

function formOf(
  spec: TextSpec,
  lines: readonly string[],
  cut: boolean,
  measure: MeasureText
): FittedText {
  const tail = spec.tail ?? [];
  const nameRun = (text: string): LabelRun =>
    spec.ink === undefined
      ? { text, font: spec.font, role: "name" }
      : { text, font: spec.font, role: "name", ink: spec.ink };
  const fitted = lines.map((line, index) => {
    const runs: LabelRun[] = line ? [nameRun(line)] : [];
    if (index === lines.length - 1) runs.push(...tail);
    return fittedLine(runs, measure);
  });
  const width = Math.max(0, ...fitted.map((line) => line.width));
  return {
    lines: fitted,
    width,
    boxWidth: width * measureMargin,
    height: fitted.length * spec.lineHeight,
    lineHeight: spec.lineHeight,
    cut,
    text: spec.text
  };
}

/**
 * The forms of a label at a width, preferred first: the whole text wrapped in up to `maxLines`
 * (balanced; cut on its last line only when it needs more), then shorter cut forms with fewer
 * lines, each offered only when it keeps `minCutWords` words and `minCutShare` of the text. A form
 * whose line is wider than the width (one long word) is never offered: words are not cut inside.
 */
export function textForms(
  spec: TextSpec,
  width: number,
  measure: MeasureText,
  locale: string
): FittedText[] {
  const tail = spec.tail ?? [];
  const reserve = runsWidth(tail, measure);
  // Measured without the margin; the margin is the box's, so the drawn width fits the room.
  const room = width / measureMargin;
  const options = (maxLines: number): WrapOptions => ({
    measure,
    font: spec.font,
    locale,
    maxLines,
    lastLineReserve: reserve
  });
  const minWords = spec.minCutWords ?? 2;
  const minShare = spec.minCutShare ?? 0;
  const total = spec.text.trim().replace(/\s+/gu, " ").length;
  const forms: FittedText[] = [];
  const seen = new Set<string>();
  for (let lines = spec.maxLines; lines >= 1; lines -= 1) {
    const wrapped =
      (spec.balanced ?? true)
        ? wrapTextBalanced(spec.text, room, options(lines))
        : wrapText(spec.text, room, options(lines));
    if (wrapped.lines.length === 0 && tail.length === 0) continue;
    if (wrapped.cut) {
      if (spec.noCut) continue;
      const kept = wrapped.lines
        .join(" ")
        .replace(/…["”»“’]*$/u, "")
        .trim();
      if (shownWordCount(wrapped.lines) < minWords || kept.length < total * minShare) continue;
    }
    const key = wrapped.lines.join("\n");
    if (seen.has(key)) continue;
    seen.add(key);
    const form = formOf(spec, wrapped.lines, wrapped.cut, measure);
    if (form.width > room + wrapEpsilon) continue;
    forms.push(form);
  }
  if (forms.length === 0 && spec.breakLongWords && !spec.noCut) {
    const line = brokenLine(
      spec.text,
      (text) => measure(text, spec.font) <= room - reserve + wrapEpsilon
    );
    if (line !== null) forms.push({ ...formOf(spec, [line], true, measure), broken: true });
  }
  return forms;
}

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

/**
 * One line of a text whose word is wider than the room: the whole words that fit, then as much of
 * the long word as fits before "…", cut at a grapheme. A number is not cut when words stand before
 * it (the line stops before it); a number that is the first word is cut at a grapheme like any
 * word, or a required label would get no form at all (T200 review round 5, B7). Null when not even
 * one grapheme fits.
 */
function brokenLine(text: string, fits: (text: string) => boolean): string | null {
  const words = textWords(text);
  const shown: string[] = [];
  for (const word of words) {
    if (fits([...shown, word].join(" ") + ellipsis)) {
      shown.push(word);
      continue;
    }
    if (numeric.test(word) && shown.length > 0) break;
    let part = "";
    for (const { segment } of graphemes.segment(word)) {
      const candidate = [...shown, part + segment].join(" ") + ellipsis;
      if (!fits(candidate)) break;
      part += segment;
    }
    if (part) shown.push(part);
    break;
  }
  return shown.length > 0 ? shown.join(" ") + ellipsis : null;
}

/** The best form of a label at a width, or null when no form fits (see `textForms`). */
export function fitText(
  spec: TextSpec,
  width: number,
  measure: MeasureText,
  locale: string
): FittedText | null {
  return textForms(spec, width, measure, locale)[0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// The board

/** Where a label may stand: a point, how the text hangs from it, and the room it has. */
export interface LabelAnchor {
  x: number;
  y: number;
  /** The text starts at x, is centred on it, or ends at it. */
  align: "start" | "middle" | "end";
  /** y is the block's top, middle or bottom. */
  vertical: "top" | "middle" | "bottom";
  /** Narrower room than the spec's `maxWidth` at this place. */
  maxWidth?: number;
  /**
   * A centred label may slide sideways this far to stay inside the frame, as long as it still
   * spans its target (a name over or under a dot near the edge).
   */
  slide?: number;
  /** A name for the debug overlay ("right", "below"). */
  name?: string;
}

export interface LabelRequest {
  id: string;
  /** Marks, lines, zones and labels of the same owner may touch this label. Default: the id. */
  owner?: string;
  /** Lower first; ties by id (plain string order). */
  priority?: number;
  text: TextSpec;
  /** Tried in order, for each form (the whole form at every anchor before a shorter one). */
  anchors: readonly LabelAnchor[];
  /** A last say on where the box may stand, after the board's own rules (round 9, M3): false refuses the option. */
  boxAllows?: (box: Box) => boolean;
  /** A last say on the leader's path, after the board's own rules (round 8, J2): false refuses the option. */
  leaderAllows?: (segment: Segment) => boolean;
  /** The leader may cross dots and zones (a leading note named in free room far from the mass it sits in). */
  leaderMayCross?: boolean;
  /** The dot it names: placed only where that dot is plainly the nearest (EGOLBL ownership). */
  target?: Dot;
  /**
   * The subject: always placed, at the least harmful option in order (inside the frame, clear of
   * labels, clear of zones, its leader clear, cutting no line down to a stub, the fuller form, over
   * fewer marks, over less line). A title one word wider than the room gets a form cut inside that
   * word (`TextSpec.breakLongWords`) rather than no form.
   */
  required?: boolean;
  /**
   * A note under the pointer, on the keyboard cursor or chosen: named wherever it can be read (inside
   * the frame, clear of every label and zone), over marks and lines if it must, the least first.
   */
  insist?: boolean;
  /**
   * Last frame's place: kept, with `labelHold` px of slack, while it still holds (hysteresis). The
   * anchor is matched by its `name` when a string (stable when the anchor order changes), else by index.
   */
  previous?: { anchor: number | string; form: number } | null;
  /** A container the label stays inside. */
  within?: Box;
  /**
   * The label's leader for an option's box (from the target's edge to the box). An option whose
   * leader crosses a foreign label or zone, or passes within `r + 1` of a foreign dot, does not fit;
   * the placed label's leader is registered as a line of its owner, so later labels keep off it.
   */
  leader?: (box: Box) => Segment;
}

export interface PlacedLabel {
  id: string;
  owner: string;
  /** Index into the request's anchors and into the forms at that anchor. */
  anchor: number;
  /** The anchor's `name`, when it has one (what `previous` should carry). */
  anchorName?: string;
  form: number;
  /** The label's box, margin included. */
  box: Box;
  /** The text block's left and top; draw each line at `top + i·lineHeight`. */
  left: number;
  top: number;
  /** Where the text is anchored when drawn (`text-anchor`): x for start, middle or end. */
  textX: number;
  align: LabelAnchor["align"];
  /** How far a centred label slid to stay inside the frame. */
  shift: number;
  text: FittedText;
  /** The leader, when the request has one (`LabelRequest.leader`). */
  leader?: Segment;
}

interface Obstacle {
  id: string;
  owner: string;
  box: Box;
}

interface LineObstacle {
  id: string;
  owner: string;
  segment: Segment;
  /** Length of the line not drawn (under its end marks), for the required label's "line left" rule. */
  hidden: number;
}

export interface LabelBoardOptions {
  width: number;
  height: number;
  measure: MeasureText;
  locale: string;
  /** Clear band kept along the frame's edges. Default 0. */
  margin?: number;
  /** Space between a label and what it may not touch. Default `labelClearance`. */
  clearance?: number;
  /** A counter of the work done, for a test. */
  work?: WorkCounter;
  /** The nearest a label may come to a mark however long it has been held, in px (round 7, H1). Default 0. */
  markFloor?: number;
}

export type DebugKind = "label" | "fixed-label" | "mark" | "line" | "zone";

export interface LabelBoardDebugItem {
  kind: DebugKind;
  id: string;
  owner: string;
  box?: Box;
  segment?: Segment;
}

export interface LabelBoardDebug {
  items: LabelBoardDebugItem[];
  /** Requests no option could hold (named on hover, in the readout and the list). */
  refused: string[];
}

interface Option {
  anchor: number;
  form: number;
  text: FittedText;
  box: Box;
  left: number;
  top: number;
  textX: number;
  shift: number;
  align: LabelAnchor["align"];
  name?: string;
}

/**
 * The work a layout does, counted when a caller (a test) passes one in: boards built, marks put on
 * them, requests placed, options weighed, boxes weighed for a name. Production passes none, so the
 * hot path counts nothing.
 */
export interface WorkCounter {
  boards: number;
  marks: number;
  places: number;
  options: number;
  candidates: number;
}

export function newWorkCounter(): WorkCounter {
  return { boards: 0, marks: 0, places: 0, options: 0, candidates: 0 };
}

export class LabelBoard {
  readonly width: number;
  readonly height: number;
  readonly measure: MeasureText;
  readonly locale: string;
  readonly margin: number;
  readonly clearance: number;
  /** A held label may come nearer to a mark than the clearance by its hold, but never nearer than this (default 0). */
  readonly markFloor: number;
  private readonly labels: (Obstacle & { placed?: PlacedLabel })[] = [];
  private readonly marks: (Obstacle & { dot?: Dot })[] = [];
  private readonly zones: Obstacle[] = [];
  private readonly lines: LineObstacle[] = [];
  private readonly refusedIds: string[] = [];
  private readonly work: WorkCounter | undefined;

  constructor(options: LabelBoardOptions) {
    this.width = options.width;
    this.height = options.height;
    this.measure = options.measure;
    this.locale = options.locale;
    this.margin = options.margin ?? 0;
    this.clearance = options.clearance ?? labelClearance;
    this.work = options.work;
    this.markFloor = Math.min(options.markFloor ?? 0, this.clearance);
    if (this.work) this.work.boards += 1;
  }

  /** A mark (a dot, a glyph, a plate): no foreign label touches it. A dot also counts for ownership. */
  addMark(id: string, shape: Box | Dot, owner = id): void {
    if (this.work) this.work.marks += 1;
    if ("r" in shape) this.marks.push({ id, owner, box: dotBox(shape), dot: shape });
    else this.marks.push({ id, owner, box: shape });
  }

  /** A drawn line (a leader, a spoke, an edge): no foreign label covers it. */
  addLine(id: string, segment: Segment, owner = id, hidden = 0): void {
    this.lines.push({ id, owner, segment, hidden });
  }

  /** An area labels stay out of (a filled block, the zoom controls). */
  addZone(id: string, box: Box, owner = id): void {
    this.zones.push({ id, owner, box });
  }

  /** A label placed by other geometry (a sweep column, a header): later labels keep off it. */
  addLabel(id: string, box: Box, owner = id): void {
    this.labels.push({ id, owner, box });
  }

  /**
   * Takes back a label this board placed, with its leader, so the board is as it was before (one
   * board serves many tries: a try that fails is taken back, never a board built again).
   */
  unplace(id: string): void {
    const at = this.labels.findIndex((label) => label.id === id && label.placed !== undefined);
    if (at >= 0) this.labels.splice(at, 1);
    const line = this.lines.findIndex((entry) => entry.id === `leader:${id}`);
    if (line >= 0) this.lines.splice(line, 1);
    this.forgetRefusal(id);
  }

  /** An id that was refused and is placed (or taken back) is not left among the refused. */
  private forgetRefusal(id: string): void {
    for (let at = this.refusedIds.indexOf(id); at >= 0; at = this.refusedIds.indexOf(id))
      this.refusedIds.splice(at, 1);
  }

  /**
   * Hands the marks in `ids` to `owner` (null: each its own again): the dots of one topic are its
   * name's own while that name is placed, and one board serves each topic's name in turn.
   */
  reown(ids: ReadonlySet<string>, owner: string | null): void {
    for (const mark of this.marks) if (ids.has(mark.id)) mark.owner = owner ?? mark.id;
  }

  /** The labels this board placed, in placement order. */
  get placed(): readonly PlacedLabel[] {
    return this.labels.flatMap((label) => (label.placed ? [label.placed] : []));
  }

  /** The ids of the requests no option could hold. */
  get refused(): readonly string[] {
    return this.refusedIds;
  }

  private frame(): Box {
    return {
      x0: this.margin,
      y0: this.margin,
      x1: this.width - this.margin,
      y1: this.height - this.margin
    };
  }

  private optionsOf(request: LabelRequest): Option[] {
    const formsByWidth = new Map<number, FittedText[]>();
    const formsAt = (width: number) => {
      let forms = formsByWidth.get(width);
      if (!forms) {
        const spec = request.required
          ? { ...request.text, breakLongWords: request.text.breakLongWords ?? true }
          : request.text;
        forms = textForms(spec, width, this.measure, this.locale);
        formsByWidth.set(width, forms);
      }
      return forms;
    };
    const perAnchor = request.anchors.map((anchor) =>
      formsAt(Math.min(anchor.maxWidth ?? request.text.maxWidth, request.text.maxWidth))
    );
    const deepest = Math.max(0, ...perAnchor.map((forms) => forms.length));
    const options: Option[] = [];
    const frame = this.frame();
    for (let form = 0; form < deepest; form += 1)
      request.anchors.forEach((anchor, index) => {
        const text = perAnchor[index]![form];
        if (!text) return;
        const w = text.boxWidth;
        const h = text.height;
        let left =
          anchor.align === "start"
            ? anchor.x
            : anchor.align === "end"
              ? anchor.x - w
              : anchor.x - w / 2;
        const top =
          anchor.vertical === "top"
            ? anchor.y
            : anchor.vertical === "bottom"
              ? anchor.y - h
              : anchor.y - h / 2;
        let shift = 0;
        if (anchor.align === "middle" && anchor.slide !== undefined) {
          if (left < frame.x0) shift = frame.x0 - left;
          else if (left + w > frame.x1) shift = frame.x1 - w - left;
          const reach = (request.target?.r ?? 0) + this.clearance;
          if (Math.abs(shift) > Math.min(anchor.slide, w / 2 - reach)) return;
          left += shift;
        }
        const textX =
          anchor.align === "start" ? left : anchor.align === "end" ? left + w : left + w / 2;
        options.push({
          anchor: index,
          form,
          text,
          box: { x0: left, y0: top, x1: left + w, y1: top + h },
          left,
          top,
          textX,
          shift,
          align: anchor.align,
          ...(anchor.name === undefined ? {} : { name: anchor.name })
        });
      });
    return options;
  }

  private foreign<T extends { owner: string }>(list: readonly T[], owner: string): T[] {
    return list.filter((item) => item.owner !== owner);
  }

  /** Where a label meets its target: the middle of the box edge that faces it. */
  private meetingPoint(option: Option, target: Dot): Point {
    const { box } = option;
    const x = Math.max(box.x0, Math.min(box.x1, target.x));
    const y = Math.max(box.y0, Math.min(box.y1, target.y));
    if (target.x < box.x0) return { x: box.x0, y: (box.y0 + box.y1) / 2 };
    if (target.x > box.x1) return { x: box.x1, y: (box.y0 + box.y1) / 2 };
    if (target.y < box.y0) return { x, y: box.y0 };
    if (target.y > box.y1) return { x, y: box.y1 };
    return { x, y };
  }

  /** Place one label; null when no option holds (and the request is not required). */
  place(request: LabelRequest): PlacedLabel | null {
    const owner = request.owner ?? request.id;
    const options = this.optionsOf(request);
    if (this.work) {
      this.work.places += 1;
      this.work.options += options.length;
    }
    const frame = this.frame();
    const labels = this.foreign(this.labels, owner);
    const marks = this.foreign(this.marks, owner);
    const zones = this.foreign(this.zones, owner);
    const lines = this.foreign(this.lines, owner);
    const previous = request.previous ?? null;
    const held = (option: Option) =>
      previous !== null &&
      previous.form === option.form &&
      (typeof previous.anchor === "string"
        ? previous.anchor === option.name
        : previous.anchor === option.anchor);
    const slack = (option: Option) => (held(option) ? labelHold : 0);
    const inside = (option: Option) =>
      boxInside(option.box, frame) &&
      (!request.within || boxInside(option.box, request.within)) &&
      (!request.boxAllows || request.boxAllows(option.box));
    const clearOfLabels = (option: Option) =>
      labels.every((other) => !boxesOverlap(option.box, other.box, this.clearance));
    const clearOfZones = (option: Option) =>
      zones.every((zone) => !boxesOverlap(option.box, zone.box, 0));
    const marksCovered = (option: Option) =>
      marks.filter((mark) =>
        mark.dot
          ? // The hold relaxes the clearance only: a held label may touch a dot, never cut into it.
            distanceToBox(mark.dot, option.box) <
            mark.dot.r + Math.max(this.markFloor, this.clearance - slack(option))
          : boxesOverlap(
              option.box,
              mark.box,
              Math.max(this.markFloor, this.clearance - slack(option))
            )
      ).length;
    const leaderOf = (option: Option) => request.leader?.(option.box);
    const leaderClear = (option: Option) => {
      const segment = leaderOf(option);
      if (!segment) return true;
      if (request.leaderAllows && !request.leaderAllows(segment)) return false;
      // A leader that may cross (a leading note named far from a dense mass) keeps off other labels only.
      if (request.leaderMayCross)
        return labels.every((other) => segmentLengthInBox(segment, other.box, 0) === 0);
      return (
        labels.every((other) => segmentLengthInBox(segment, other.box, 0) === 0) &&
        zones.every((zone) => segmentLengthInBox(segment, zone.box, 0) === 0) &&
        marks.every((mark) =>
          mark.dot
            ? // The leader starts at its own target, whoever owns that dot.
              (request.target !== undefined &&
                mark.dot.x === request.target.x &&
                mark.dot.y === request.target.y) ||
              distanceToSegment(mark.dot, segment) >= mark.dot.r + 1
            : segmentLengthInBox(segment, mark.box, 0) === 0
        )
      );
    };
    const covered = (option: Option) =>
      lines.reduce(
        (sum, line) =>
          sum +
          segmentLengthInBox(line.segment, option.box, Math.max(0, this.clearance - slack(option))),
        0
      );
    const severed = (option: Option) =>
      lines.filter((line) => {
        const under = segmentLengthInBox(line.segment, option.box, this.clearance);
        const { x1, y1, x2, y2 } = line.segment;
        return under > 0 && Math.hypot(x2 - x1, y2 - y1) - line.hidden - under < labelLineLeft;
      }).length;
    const owned = (option: Option) => {
      const target = request.target;
      if (!target) return true;
      const meet = this.meetingPoint(option, target);
      const own = Math.hypot(meet.x - target.x, meet.y - target.y) - target.r;
      return marks.every((mark) => {
        if (!mark.dot) return true;
        const dot = mark.dot;
        return (
          Math.hypot(meet.x - dot.x, meet.y - dot.y) - dot.r + slack(option) * 2 >=
            own * labelOwnership &&
          distanceToBox(dot, option.box) - dot.r + slack(option) >= labelForeignGap
        );
      });
    };
    const fits = (option: Option) =>
      inside(option) &&
      clearOfLabels(option) &&
      clearOfZones(option) &&
      marksCovered(option) === 0 &&
      covered(option) < labelLineTolerance &&
      leaderClear(option) &&
      owned(option);

    const rank = (list: readonly Option[], score: (option: Option) => number[]) =>
      list
        .map((option, order) => ({ option, order, score: score(option) }))
        .sort((a, b) => compareScores(a.score, b.score) || a.order - b.order);
    let chosen: Option | undefined;
    if (request.required && options.length > 0) {
      // The subject is always named: the option that harms least, in order; last frame's place
      // stays while it harms no more, but for a little more covered line.
      const ranked = rank(options, (option) => [
        inside(option) ? 0 : 1,
        clearOfLabels(option) ? 0 : 1,
        clearOfZones(option) ? 0 : 1,
        leaderClear(option) ? 0 : 1,
        severed(option),
        option.form,
        marksCovered(option),
        covered(option)
      ]);
      const best = ranked[0]!;
      const kept = ranked.find(({ option }) => held(option));
      chosen =
        kept &&
        compareScores(kept.score.slice(0, -1), best.score.slice(0, -1)) === 0 &&
        kept.score.at(-1)! <= best.score.at(-1)! + labelRequiredHold
          ? kept.option
          : best.option;
    } else if (request.insist) {
      // A note the person points at is named wherever it can be read, over the fewest marks.
      const readable = options.filter(
        (option) => inside(option) && clearOfLabels(option) && clearOfZones(option)
      );
      const ranked = rank(readable, (option) => [
        leaderClear(option) ? 0 : 1,
        marksCovered(option),
        covered(option),
        option.form
      ]);
      chosen =
        ranked.find(
          ({ option, score }) => held(option) && compareScores(score, ranked[0]!.score) <= 0
        )?.option ?? ranked[0]?.option;
    } else {
      chosen = options.find((option) => held(option) && fits(option)) ?? options.find(fits);
    }
    if (!chosen) {
      this.refusedIds.push(request.id);
      return null;
    }
    const placed: PlacedLabel = {
      id: request.id,
      owner,
      anchor: chosen.anchor,
      ...(chosen.name === undefined ? {} : { anchorName: chosen.name }),
      form: chosen.form,
      box: chosen.box,
      left: chosen.left,
      top: chosen.top,
      textX: chosen.textX,
      align: chosen.align,
      shift: chosen.shift,
      text: chosen.text
    };
    const leader = leaderOf(chosen);
    if (leader) {
      placed.leader = leader;
      this.addLine(`leader:${request.id}`, leader, owner);
    }
    this.labels.push({ id: request.id, owner, box: chosen.box, placed });
    this.forgetRefusal(request.id);
    return placed;
  }

  /** Place labels by priority (lower first), ties by id; the input order never matters. */
  placeAll(requests: readonly LabelRequest[]): ReadonlyMap<string, PlacedLabel> {
    const ordered = [...requests].sort(
      (a, b) =>
        Number(b.required ?? false) - Number(a.required ?? false) ||
        (a.priority ?? 0) - (b.priority ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
    const result = new Map<string, PlacedLabel>();
    for (const request of ordered) {
      const placed = this.place(request);
      if (placed) result.set(request.id, placed);
    }
    return result;
  }

  /**
   * Every overlap between a label and a label, mark, zone or line of another owner, and every label
   * outside the frame, as sentences; empty for a clean board. Judged without clearance (the
   * acceptance bar: zero overlaps), so it also audits labels added by other geometry.
   */
  audit(): string[] {
    const defects: string[] = [];
    const frame = this.frame();
    const fmt = (box: Box) =>
      `[${round1(box.x0)},${round1(box.y0)} ${round1(box.x1)},${round1(box.y1)}]`;
    this.labels.forEach((label, index) => {
      if (!boxInside(label.box, frame))
        defects.push(`${label.id} outside the frame ${fmt(label.box)}`);
      for (const other of this.labels.slice(index + 1))
        if (other.owner !== label.owner && boxesOverlap(label.box, other.box))
          defects.push(`${label.id} overlaps label ${other.id}`);
      // A dot is judged by its circle, as place() judges it; a box mark by its box.
      for (const mark of this.marks)
        if (
          mark.owner !== label.owner &&
          (mark.dot
            ? distanceToBox(mark.dot, label.box) < mark.dot.r
            : boxesOverlap(label.box, mark.box))
        )
          defects.push(`${label.id} overlaps mark ${mark.id}`);
      for (const zone of this.zones)
        if (zone.owner !== label.owner && boxesOverlap(label.box, zone.box))
          defects.push(`${label.id} overlaps zone ${zone.id}`);
      for (const line of this.lines)
        if (line.owner !== label.owner && segmentLengthInBox(line.segment, label.box, -0.5) > 0)
          defects.push(`line ${line.id} crosses ${label.id}`);
    });
    return defects;
  }

  /** What the debug overlay draws: every box and line the board knows, and the refused ids. */
  debug(): LabelBoardDebug {
    return {
      items: [
        ...this.zones.map((zone) => ({
          kind: "zone" as const,
          id: zone.id,
          owner: zone.owner,
          box: zone.box
        })),
        ...this.marks.map((mark) => ({
          kind: "mark" as const,
          id: mark.id,
          owner: mark.owner,
          box: mark.box
        })),
        ...this.lines.map((line) => ({
          kind: "line" as const,
          id: line.id,
          owner: line.owner,
          segment: line.segment
        })),
        ...this.labels.map((label) => ({
          kind: label.placed ? ("label" as const) : ("fixed-label" as const),
          id: label.id,
          owner: label.owner,
          box: label.box
        }))
      ],
      refused: [...this.refusedIds]
    };
  }
}

function compareScores(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Anchors around a dot

export type LabelSide = "right" | "below" | "left" | "above";

const sideOrder: readonly LabelSide[] = ["below", "above", "right", "left"];
const sideAngle: Readonly<Record<LabelSide, number>> = {
  right: 0,
  below: Math.PI / 2,
  left: Math.PI,
  above: -Math.PI / 2
};

/** The sides facing away from `angle` (radians, y down) first; under the dot on a tie (EGOLBL). */
export function sidesOutward(angle: number): LabelSide[] {
  const facing = (side: LabelSide) => Math.cos(angle - sideAngle[side]);
  return [...sideOrder].sort((a, b) => {
    const difference = facing(b) - facing(a);
    return Math.abs(difference) > 1e-6 ? difference : sideOrder.indexOf(a) - sideOrder.indexOf(b);
  });
}

/** The sides with the fewest of a dot's own lines first; under it on a tie (EGOLBL). */
export function sidesByClearance(edgeAngles: readonly number[]): LabelSide[] {
  const load = (side: LabelSide) =>
    edgeAngles.reduce((sum, angle) => sum + Math.max(0, Math.cos(angle - sideAngle[side])), 0);
  return [...sideOrder].sort((a, b) => {
    const difference = load(a) - load(b);
    return Math.abs(difference) > 1e-6 ? difference : sideOrder.indexOf(a) - sideOrder.indexOf(b);
  });
}

/**
 * The anchors of a label beside a dot, one per side in the order given: right and left hang the
 * text from the dot's middle; above and below centre it on the dot and let it slide to stay inside.
 */
export function anchorsAround(
  dot: Dot,
  options: { sides: readonly LabelSide[]; gap?: number; maxWidth?: number; slide?: number }
): LabelAnchor[] {
  const gap = dot.r + (options.gap ?? 4);
  const extra = options.maxWidth === undefined ? {} : { maxWidth: options.maxWidth };
  return options.sides.map((side): LabelAnchor => {
    if (side === "right")
      return { x: dot.x + gap, y: dot.y, align: "start", vertical: "middle", name: side, ...extra };
    if (side === "left")
      return { x: dot.x - gap, y: dot.y, align: "end", vertical: "middle", name: side, ...extra };
    return {
      x: dot.x,
      y: side === "below" ? dot.y + gap : dot.y - gap,
      align: "middle",
      vertical: side === "below" ? "top" : "bottom",
      slide: options.slide ?? Number.POSITIVE_INFINITY,
      name: side,
      ...extra
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The dial's curve-hugging two-column sweep (design §5.1 round 3, gen-relations.mjs:194-400)

export interface SweepItem {
  id: string;
  /** The person's title. */
  title: string;
  /** The meta line ("sugerida · em Medida de savings"): split at " · " before it is wrapped. */
  meta?: string;
  /** The radius of the ring the mark sits on, exactly. */
  ring: number;
  /** 0 for the strongest band: one-line fallbacks take the weakest (largest) first. */
  strength: number;
  selected?: boolean;
  /**
   * Drawn after the title's last line and never cut away with it (the dense dial's " ↗" for a
   * neighbour in another branch, T212 round 3): its width is reserved on the last line.
   */
  tail?: string;
}

/** A sector: its header ("apoiam esta nota · 4") and its items, in sort order. */
/** How far past the label frame a one-line sector header may run (its view widens to hold it). */
export const headerOverhang = 48;

export interface SweepGroup {
  id: string;
  /** One line, never broken inside (T212 round 4). */
  header: string;
  /** A second line under the header ("1 sugerida"), drawn in the secondary colour. */
  subheader?: string;
  items: readonly SweepItem[];
}

export interface SweepGeometry {
  cx: number;
  cy: number;
  /** The column band: labels stay between top and bottom, left and right. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Labels are pulled toward the centre as far as this circle allows at their height (RL). */
  labelRadius: number;
  /** Half-width of the corridors kept clear at 12 and 6 o'clock. */
  corridor: number;
  /** A label's widest line. */
  maxWidth: number;
}

export interface SweepStyle {
  /** ≤12 neighbours: up to three balanced lines and a meta; 13-40: one or two lines, no meta. */
  mode: "full" | "dense";
  /** The mark's radius (a 16 px disc: 8; an 8 px dot: 4); the selected mark's ring adds 4. */
  markRadius: number;
  label: VizFont;
  labelSelected: VizFont;
  meta: VizFont;
  header: VizFont;
  lineHeight: number;
  metaLineHeight: number;
  headerHeight: number;
  /** Room the header's glyph takes before its words. */
  headerGlyph: number;
  gapHead: number;
  gapItem: number;
  gapGroup: number;
  titleLines: number;
  metaLines: number;
  /** At density a cut one-line title must keep this many words, else it takes two lines. */
  denseMinWords: number;
  /**
   * The least gap between two labels of a sector when either has two lines (T212 round 3: stacked
   * two-line names read as one paragraph). Default `gapItem`.
   */
  gapTwoLine?: number;
  /** The leader meets the label this far from its text. */
  anchorGap: number;
  /**
   * Adjacent leaders in a column at least this far apart over their run (Annex E P6: 12 px; T212
   * sets and asserts it): marks are pushed apart along their rings until it holds. Off by default;
   * `SweepStats.leaderGapMin` reports the separation either way.
   */
  leaderGap?: number;
  /**
   * Where a kind header stands across. "curve" (the default, the record's layout): at its own
   * height on the label curve, beside the kind arc the dial draws, so it sits nearer the disc than
   * its labels above 3 o'clock and farther below it. "column": on the text edge of its group's first
   * label (its left edge on the right side, its right edge on the left side), for a sweep drawn
   * without kind arcs (the primitives sheet), where a header off its column reads as stray text.
   * T212's dial draws the arcs and keeps "curve".
   */
  headerAnchor?: "curve" | "column";
}

/** Design §5.1's two regimes (round 3): fonts, lines, gaps. */
export const sweepStyles: Readonly<Record<"full" | "dense", SweepStyle>> = {
  full: {
    mode: "full",
    markRadius: 8,
    label: { family: "ui", size: 13, weight: 400 },
    labelSelected: { family: "ui", size: 13, weight: 550 },
    meta: { family: "ui", size: 12, weight: 400 },
    header: { family: "ui", size: 12, weight: 550 },
    lineHeight: 19.5,
    metaLineHeight: 16,
    headerHeight: 16,
    headerGlyph: 18,
    gapHead: 4,
    gapItem: 10,
    gapGroup: 16,
    titleLines: 3,
    metaLines: 2,
    denseMinWords: 5,
    anchorGap: 6
  },
  dense: {
    mode: "dense",
    markRadius: 4,
    label: { family: "ui", size: 12, weight: 400 },
    labelSelected: { family: "ui", size: 12, weight: 550 },
    meta: { family: "ui", size: 12, weight: 400 },
    header: { family: "ui", size: 12, weight: 550 },
    lineHeight: 16,
    metaLineHeight: 16,
    headerHeight: 16,
    headerGlyph: 18,
    gapHead: 2,
    // The record has 1 (gen-relations.mjs:222): a label gap equal to the leading inside a two-line
    // label made a column read as one paragraph (T200 review C1-8). 3 px separates them at the cost,
    // on the round-3 fixture at 40, of 4 more cut titles and 4 fewer two-line ones.
    gapItem: 3,
    gapGroup: 9,
    titleLines: 2,
    metaLines: 0,
    denseMinWords: 5,
    anchorGap: 6
  }
};

export type SweepSide = "R" | "L";

export interface SweepHeader {
  groupId: string;
  side: SweepSide;
  /** The column's anchor x: text starts here on the right, ends here on the left. */
  x: number;
  top: number;
  height: number;
  text: string;
  /** The header's line, then its subheader's when it has one. */
  lines: string[];
  /** Whether the second line is a subheader (drawn in the secondary colour). */
  subheader: boolean;
  /** Drawn width of the widest line, without the glyph. */
  width: number;
  /** Drawn width of each line, so the glyph can touch the first. */
  lineWidths: number[];
  box: Box;
}

export interface SweepLabel {
  id: string;
  groupId: string;
  side: SweepSide;
  x: number;
  top: number;
  align: "start" | "end";
  /** The width the label was wrapped to. */
  width: number;
  lines: string[];
  meta: string[];
  height: number;
  box: Box;
  cut: boolean;
  selected: boolean;
}

export interface SweepMark {
  id: string;
  /** The angle on the ring (radians, y down) after the spread, and the label ray's angle before it. */
  angle: number;
  rayAngle: number;
  ring: number;
  x: number;
  y: number;
  /** The mark's outer radius (the selected mark's accent ring included). */
  outer: number;
}

export interface SweepLeader extends Segment {
  id: string;
  length: number;
}

export interface SweepStats {
  minWidth: number;
  maxWidth: number;
  leaderMax: number;
  leaderMedian: number;
  minMarkDistance: number;
  maxShiftAlongRing: number;
  cut: number;
  cutWordsMin: number;
  twoLine: number;
  oneWordLast: number;
  columnHeight: Readonly<Record<SweepSide, number>>;
  /** The smallest distance between two adjacent leaders of a column (Infinity with fewer than two). */
  leaderGapMin: number;
}

export interface SweepLayout {
  headers: SweepHeader[];
  labels: SweepLabel[];
  marks: SweepMark[];
  leaders: SweepLeader[];
  stats: SweepStats;
  /** The record generator's checks: empty on a good layout. */
  defects: string[];
}

export interface SweepInput {
  /** Sectors in clockwise order from 12 o'clock; the right column fills first. */
  groups: readonly SweepGroup[];
  geometry: SweepGeometry;
  style: SweepStyle;
  measure: MeasureText;
  locale: string;
}

interface Block {
  type: "head" | "item";
  group: SweepGroup;
  item?: SweepItem;
  h: number;
  gapBefore: number;
  gapAfter: number;
  w: number;
  lines: string[];
  meta: string[];
  cut: boolean;
  force1: boolean;
  force2: boolean;
  top: number;
  x: number;
  avail: number;
  side: SweepSide;
}

/**
 * The dial's labels, placed first, and the marks that follow them: the sectors fill the right
 * column clockwise until it holds half, the rest stack on the left bottom-up; each column is
 * centred on the dial and every block is pulled toward the centre as far as the label circle allows
 * at its height (corridors at 12 and 6 o'clock); labels wrap in balanced lines to the width left at
 * their height, a too-tall column takes its weakest two-line titles to one line, spare height gives
 * cut titles a second line; each label's anchor defines a ray, its mark sits where the ray meets its
 * ring and is then spread along that ring (never off it) to a minimum gap.
 */
export function sweepDialLabels(input: SweepInput): SweepLayout {
  const { geometry: g, style: s, measure, locale } = input;
  const { cx, cy } = g;
  const defects: string[] = [];
  const minWidth = Math.floor(
    Math.min(g.right - (cx + g.labelRadius), cx - g.labelRadius - g.left)
  );
  const wrapOptions = (font: VizFont, maxLines: number): WrapOptions => ({
    measure,
    font,
    locale,
    maxLines
  });
  const groups = input.groups.filter((group) => group.items.length > 0);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const right: SweepGroup[] = [];
  const left: SweepGroup[] = [];
  let inRight = 0;
  const half = Math.ceil(total / 2);
  for (const group of groups) {
    if (inRight >= total / 2) {
      left.push(group);
      continue;
    }
    // The group that crosses the half splits in two of the same kind, its header on both sides,
    // when the whole of it would leave one column at least three labels heavier than the other (a
    // dominant kind on one side: 39 + 1, or one kind alone). T212 round 2.
    const need = half - inRight;
    const whole = inRight + group.items.length;
    const imbalance = Math.abs(whole - (total - whole));
    if (need >= 1 && need < group.items.length && imbalance >= 3) {
      right.push({ ...group, items: group.items.slice(0, need) });
      left.push({ ...group, items: group.items.slice(need) });
      inRight += need;
      continue;
    }
    right.push(group);
    inRight += group.items.length;
  }
  left.reverse();

  const blank = (group: SweepGroup, type: Block["type"], side: SweepSide): Block => ({
    type,
    group,
    h: 0,
    gapBefore: 0,
    gapAfter: 0,
    w: minWidth,
    lines: [],
    meta: [],
    cut: false,
    force1: false,
    force2: false,
    top: 0,
    x: 0,
    avail: 0,
    side
  });
  const blocksOf = (list: readonly SweepGroup[], side: SweepSide): Block[] => {
    const blocks: Block[] = [];
    for (const group of list) {
      // The header is one line, never broken inside its phrase; a phrase wider than the label
      // column takes the column's full width. Its suggestions are a second line (T212 round 4).
      const headLines = group.subheader ? [group.header, group.subheader] : [group.header];
      blocks.push({
        ...blank(group, "head", side),
        h: s.headerHeight * headLines.length,
        lines: headLines
      });
      group.items.forEach((item, index) =>
        blocks.push({
          ...blank(group, "item", side),
          item,
          gapBefore: index === 0 ? s.gapHead : s.gapItem
        })
      );
      blocks[blocks.length - 1]!.gapAfter = s.gapGroup;
    }
    if (blocks.length > 0) blocks[blocks.length - 1]!.gapAfter = 0;
    return blocks;
  };
  const room = (width: number) => width / measureMargin;
  const measureBlock = (block: Block) => {
    if (block.type !== "item" || !block.item) return;
    const item = block.item;
    const font = item.selected ? s.labelSelected : s.label;
    if (s.mode === "full") {
      const title = wrapTextBalanced(item.title, room(block.w), wrapOptions(font, s.titleLines));
      block.lines = title.lines;
      block.cut = title.cut;
      const meta = item.meta ?? "";
      let metaLines: string[] = [];
      if (meta) {
        const pieces = meta.split(" · ");
        if (measure(meta, s.meta) <= room(block.w)) metaLines = [meta];
        else if (
          pieces.length > 1 &&
          pieces.every((piece) => measure(piece, s.meta) <= room(block.w))
        )
          metaLines = pieces;
        else {
          const wrapped = wrapTextBalanced(meta, room(block.w), wrapOptions(s.meta, s.metaLines));
          metaLines = wrapped.lines;
          block.cut ||= wrapped.cut;
        }
      }
      block.meta = metaLines;
      block.h = block.lines.length * s.lineHeight + block.meta.length * s.metaLineHeight;
      return;
    }
    const tail = item.tail ?? "";
    const withTail = (options: WrapOptions): WrapOptions =>
      tail ? { ...options, lastLineReserve: measure(tail, font) } : options;
    const one = wrapText(item.title, room(block.w), withTail(wrapOptions(font, 1)));
    if (
      !block.force2 &&
      (!one.cut || shownWordCount(one.lines) >= s.denseMinWords || block.force1)
    ) {
      block.lines = one.lines;
      block.cut = one.cut;
    } else {
      const two = wrapTextBalanced(
        item.title,
        room(block.w),
        withTail(wrapOptions(font, s.titleLines))
      );
      block.lines = two.lines;
      block.cut = two.cut;
    }
    if (tail && block.lines.length > 0)
      block.lines = [...block.lines.slice(0, -1), `${block.lines.at(-1)!}${tail}`];
    block.meta = [];
    block.h = block.lines.length * s.lineHeight;
  };
  const position = (blocks: Block[], side: SweepSide): number => {
    // Two labels of a sector, either of two lines, keep `gapTwoLine` apart.
    blocks.forEach((block, index) => {
      const before = blocks[index - 1];
      if (block.type !== "item" || before?.type !== "item" || before.group !== block.group) return;
      const wide = block.lines.length > 1 || before.lines.length > 1;
      block.gapBefore = wide ? Math.max(s.gapItem, s.gapTwoLine ?? s.gapItem) : s.gapItem;
    });
    const height = blocks.reduce(
      (sum, block) => sum + block.gapBefore + block.h + block.gapAfter,
      0
    );
    let y = Math.max(g.top, Math.min(g.bottom - height, Math.round(cy - height / 2)));
    for (const block of blocks) {
      y += block.gapBefore;
      block.top = y;
      y += block.h + block.gapAfter;
      const y0 = block.top;
      const y1 = block.top + block.h;
      const nearest = y0 <= cy && cy <= y1 ? 0 : Math.min(Math.abs(y0 - cy), Math.abs(y1 - cy));
      const offset = Math.max(
        g.corridor,
        Math.sqrt(Math.max(0, g.labelRadius ** 2 - nearest ** 2))
      );
      block.x = side === "R" ? cx + offset : cx - offset;
      block.avail = side === "R" ? g.right - block.x : block.x - g.left;
      block.side = side;
    }
    return height;
  };
  const band = g.bottom - g.top;
  const columns: [Block[], SweepSide][] = [
    [blocksOf(right, "R"), "R"],
    [blocksOf(left, "L"), "L"]
  ];
  const columnHeight: Record<SweepSide, number> = { R: 0, L: 0 };
  for (const [blocks, side] of columns) {
    if (blocks.length === 0) continue;
    blocks.forEach(measureBlock);
    position(blocks, side);
    for (let pass = 0; pass < 10; pass += 1) {
      let changed = false;
      for (const block of blocks)
        if (block.type === "item") {
          const width = Math.min(g.maxWidth, Math.floor(block.avail));
          if (width !== block.w) {
            block.w = width;
            changed = true;
          }
        }
      blocks.forEach(measureBlock);
      let height = position(blocks, side);
      // Too tall: two-line titles fall back to one line, those whose one line keeps at least
      // `denseMinWords` first (a cut that leaves a 2- or 4-word stub only when nothing else fits;
      // T212 round 2), then the weakest, the longest.
      // The words a block's one line would keep (all of them when it is not cut).
      const oneWords = (block: Block) => {
        const font = block.item!.selected ? s.labelSelected : s.label;
        const tail = block.item!.tail;
        const one = wrapText(block.item!.title, room(block.w), {
          ...wrapOptions(font, 1),
          ...(tail ? { lastLineReserve: measure(tail, font) } : {})
        });
        return one.cut ? shownWordCount(one.lines) : 99;
      };
      // Tiers: a one line that keeps `denseMinWords`, then one that keeps four (round 3: no cut
      // under four words; a stub is the last resort).
      const tier = (block: Block) => {
        const words = oneWords(block);
        return words >= s.denseMinWords ? 2 : words >= 4 ? 1 : 0;
      };
      while (height > band) {
        const two = blocks
          .filter((block) => block.type === "item" && block.lines.length > 1 && !block.force1)
          .sort(
            (p, q) =>
              tier(q) - tier(p) ||
              q.item!.strength - p.item!.strength ||
              oneWords(q) - oneWords(p) ||
              q.item!.title.length - p.item!.title.length ||
              (p.item!.id < q.item!.id ? -1 : 1)
          );
        if (two.length === 0) break;
        two[0]!.force1 = true;
        measureBlock(two[0]!);
        height = position(blocks, side);
      }
      if (!changed) break;
    }
    // Room left (density only): cut one-line titles take a second line, the strongest first.
    if (s.mode === "dense") {
      const cutOnes = blocks
        .filter((block) => block.type === "item" && block.lines.length === 1 && block.cut)
        .sort(
          (p, q) =>
            Number(shownWordCount(p.lines) >= s.denseMinWords) -
              Number(shownWordCount(q.lines) >= s.denseMinWords) ||
            p.item!.strength - q.item!.strength
        );
      for (const block of cutOnes) {
        block.force2 = true;
        measureBlock(block);
        if (position(blocks, side) > band) {
          block.force2 = false;
          measureBlock(block);
        }
      }
      // A stub under four words that found no room: it takes its second line from a two-line
      // name of the same column whose one line keeps four words or more, the weakest first
      // (round 3: "take the line from a baixa neighbour of the same column first").
      const words = (block: Block) => shownWordCount(block.lines);
      for (const stub of blocks.filter(
        (block) =>
          block.type === "item" && block.lines.length === 1 && block.cut && words(block) < 4
      )) {
        const donors = blocks
          .filter(
            (block) =>
              block !== stub && block.type === "item" && block.lines.length > 1 && !block.cut
          )
          .sort((p, q) => q.item!.strength - p.item!.strength);
        for (const donor of donors) {
          donor.force1 = true;
          donor.force2 = false;
          measureBlock(donor);
          if (!donor.cut || words(donor) >= 4) {
            stub.force2 = true;
            stub.force1 = false;
            measureBlock(stub);
            if (position(blocks, side) <= band && !(stub.cut && words(stub) < 4)) break;
            stub.force2 = false;
            measureBlock(stub);
          }
          donor.force1 = false;
          measureBlock(donor);
        }
        position(blocks, side);
      }
    }
    const height = position(blocks, side);
    columnHeight[side] = height;
    if (height > band)
      defects.push(`column ${side} too tall: ${round1(height)} in ${round1(band)}`);
    for (const block of blocks)
      if (block.type === "item" && s.mode === "full" && block.cut)
        defects.push(`label cut in full mode: ${block.item!.id}`);
  }
  const blocks = columns.flatMap(([list]) => list);

  // Headers and labels as boxes.
  const headers: SweepHeader[] = [];
  const labels: SweepLabel[] = [];
  for (const [index, block] of blocks.entries()) {
    const atRight = block.side === "R";
    if (block.type === "head") {
      const headLines = block.lines.length > 0 ? block.lines : [block.group.header];
      const lineWidths = headLines.map((line) => measure(line, s.header));
      const width = Math.max(...lineWidths);
      const full = width * measureMargin + s.headerGlyph;
      // "column": the x of the group's first label, the block right after its header.
      const first = blocks[index + 1];
      const x =
        s.headerAnchor === "column" && first?.type === "item" && first.group === block.group
          ? first.x
          : block.x;
      const avail = atRight ? g.right - x : x - g.left;
      // A one-line header may run past the label frame by `headerOverhang` (T212 round 4: a phrase
      // is never broken; the figure's view is measured from what is drawn, so it widens instead).
      if (full > avail + headerOverhang) defects.push(`header too wide: ${block.group.id}`);
      block.x = x;
      headers.push({
        groupId: block.group.id,
        side: block.side,
        x,
        top: block.top,
        height: block.h,
        text: block.group.header,
        lines: headLines,
        subheader: headLines.length > 1,
        width,
        lineWidths,
        box: atRight
          ? { x0: block.x, y0: block.top, x1: block.x + full, y1: block.top + block.h }
          : { x0: block.x - full, y0: block.top, x1: block.x, y1: block.top + block.h }
      });
      continue;
    }
    const item = block.item!;
    const font = item.selected ? s.labelSelected : s.label;
    const widths = [
      ...block.lines.map((line) => measure(line, font)),
      ...block.meta.map((line) => measure(line, s.meta))
    ];
    const drawn = Math.max(0, ...widths) * measureMargin;
    labels.push({
      id: item.id,
      groupId: block.group.id,
      side: block.side,
      x: block.x,
      top: block.top,
      align: atRight ? "start" : "end",
      width: block.w,
      lines: block.lines,
      meta: block.meta,
      height: block.h,
      box: atRight
        ? { x0: block.x, y0: block.top, x1: block.x + drawn, y1: block.top + block.h }
        : { x0: block.x - drawn, y0: block.top, x1: block.x, y1: block.top + block.h },
      cut: block.cut,
      selected: item.selected ?? false
    });
  }

  // Rays from the label anchors; each mark starts on its ring at its ray's angle.
  const outerOf = (item: SweepItem) => (item.selected ? s.markRadius + 4 : s.markRadius);
  interface Geo {
    label: SweepLabel;
    item: SweepItem;
    ax: number;
    ay: number;
    ray: number;
    angle: number;
    r: number;
  }
  const itemOf = new Map(
    groups.flatMap((group) => group.items.map((item) => [item.id, item] as const))
  );
  const geo: Geo[] = labels.map((label) => {
    const ax = label.side === "R" ? label.x - s.anchorGap : label.x + s.anchorGap;
    const ay = label.top + s.lineHeight / 2;
    // The left column's rays run through 9 o'clock, where atan2 jumps from π to −π: read them on
    // [0, 2π) so the column sorts and spreads in one unbroken order (a mark at 9 o'clock was never
    // pushed off its neighbour across the seam; T212 round 2).
    const atan = Math.atan2(ay - cy, ax - cx);
    const ray = label.side === "L" && atan < 0 ? atan + 2 * Math.PI : atan;
    const item = itemOf.get(label.id)!;
    return { label, item, ax, ay, ray, angle: ray, r: item.ring };
  });
  // A leader runs from just outside its mark to its label's anchor.
  const leaderSegment = (each: Geo): Segment => {
    const reach = each.r + outerOf(each.item) + 3;
    return {
      x1: cx + reach * Math.cos(each.angle),
      y1: cy + reach * Math.sin(each.angle),
      x2: each.ax,
      y2: each.ay
    };
  };
  // Crowding is resolved along the ring, never across it: two marks on one ring keep two radii and
  // 4 px of arc, two on different rings one radius and 5 px at the outer ring. With `leaderGap`,
  // two neighbouring leaders (in ray order) are also pushed apart until they are that far apart,
  // a quarter pixel of arc a step, in the same loop, so the mark spacing still holds.
  const leaderGap = s.leaderGap ?? 0;
  const columnsByRay = (["R", "L"] as const).map((side) =>
    geo.filter((each) => each.label.side === side).sort((p, q) => p.ray - q.ray)
  );
  for (const column of columnsByRay) {
    const need = (p: Geo, q: Geo) =>
      p.r === q.r
        ? (outerOf(p.item) + outerOf(q.item) + 4) / p.r
        : (Math.max(outerOf(p.item), outerOf(q.item)) + 5) / Math.max(p.r, q.r);
    for (let pass = 0; pass < (leaderGap > 0 ? 4000 : 400); pass += 1) {
      let moved = false;
      for (let i = 0; i + 1 < column.length; i += 1) {
        const gap = column[i + 1]!.angle - column[i]!.angle;
        const wanted = need(column[i]!, column[i + 1]!);
        if (gap < wanted - 1e-6) {
          const push = (wanted - gap) / 2;
          column[i]!.angle -= push;
          column[i + 1]!.angle += push;
          moved = true;
        }
      }
      for (let i = 0; i < column.length; i += 1)
        for (let j = i + 2; j < column.length && j < i + 6; j += 1) {
          const p = column[i]!;
          const q = column[j]!;
          if (p.r === q.r && q.angle - p.angle < need(p, q)) {
            const push = (need(p, q) - (q.angle - p.angle)) / 2;
            p.angle -= push;
            q.angle += push;
            moved = true;
          }
        }
      if (!moved && leaderGap > 0)
        for (let i = 0; i + 1 < column.length; i += 1) {
          const p = column[i]!;
          const q = column[i + 1]!;
          if (segmentDistance(leaderSegment(p), leaderSegment(q)) < leaderGap - 1e-6) {
            p.angle -= 0.25 / p.r;
            q.angle += 0.25 / q.r;
            moved = true;
          }
        }
      if (!moved) break;
    }
  }
  let leaderGapMin = Number.POSITIVE_INFINITY;
  for (const column of columnsByRay)
    for (let i = 0; i + 1 < column.length; i += 1)
      leaderGapMin = Math.min(
        leaderGapMin,
        segmentDistance(leaderSegment(column[i]!), leaderSegment(column[i + 1]!))
      );
  if (leaderGap > 0 && leaderGapMin < leaderGap - 1e-6)
    defects.push(`leaders closer than ${leaderGap}: ${round1(leaderGapMin)}`);
  const marks: SweepMark[] = geo.map((each) => ({
    id: each.item.id,
    angle: each.angle,
    rayAngle: each.ray,
    ring: each.r,
    x: cx + each.r * Math.cos(each.angle),
    y: cy + each.r * Math.sin(each.angle),
    outer: outerOf(each.item)
  }));
  let minMarkDistance = Number.POSITIVE_INFINITY;
  let maxShiftAlongRing = 0;
  marks.forEach((mark, i) => {
    maxShiftAlongRing = Math.max(
      maxShiftAlongRing,
      Math.abs(mark.angle - mark.rayAngle) * mark.ring
    );
    for (const other of marks.slice(i + 1)) {
      const distance = Math.hypot(mark.x - other.x, mark.y - other.y);
      minMarkDistance = Math.min(minMarkDistance, distance);
      if (distance < 2 * s.markRadius + 2) defects.push(`marks touch: ${mark.id} / ${other.id}`);
    }
  });
  // Leaders: from just outside the mark to the label's anchor.
  const leaders: SweepLeader[] = [];
  geo.forEach((each, index) => {
    const mark = marks[index]!;
    const x1 = mark.x + (mark.outer + 3) * Math.cos(mark.angle);
    const y1 = mark.y + (mark.outer + 3) * Math.sin(mark.angle);
    const length = Math.hypot(each.ax - x1, each.ay - y1);
    if (length > 4) leaders.push({ id: mark.id, x1, y1, x2: each.ax, y2: each.ay, length });
  });
  leaders.forEach((leader, i) => {
    for (const other of leaders.slice(i + 1))
      if (segmentsCross(leader, other)) defects.push(`leaders cross: ${leader.id} / ${other.id}`);
    for (const mark of marks)
      if (mark.id !== leader.id && distanceToSegment(mark, leader) < s.markRadius + 1)
        defects.push(`leader over a mark: ${leader.id} / ${mark.id}`);
  });
  defects.push(...leadersOverHeaders(leaders, headers));
  const lengths = leaders.map((leader) => leader.length).sort((a, b) => a - b);
  const cutLabels = labels.filter((label) => label.cut);
  const stats: SweepStats = {
    minWidth: Math.min(...labels.map((label) => label.width)),
    maxWidth: Math.max(...labels.map((label) => label.width)),
    leaderMax: lengths.at(-1) ?? 0,
    leaderMedian: lengths[Math.floor(lengths.length / 2)] ?? 0,
    minMarkDistance: Number.isFinite(minMarkDistance) ? minMarkDistance : 0,
    maxShiftAlongRing,
    cut: cutLabels.length,
    cutWordsMin:
      cutLabels.length > 0 ? Math.min(...cutLabels.map((label) => shownWordCount(label.lines))) : 0,
    twoLine: labels.filter((label) => label.lines.length === 2).length,
    oneWordLast: labels.filter(
      (label) => label.lines.length > 1 && shownWordCount([label.lines.at(-1)!]) === 1
    ).length,
    columnHeight,
    leaderGapMin
  };
  return { headers, labels, marks, leaders, stats, defects };
}

/** A leader never runs through a kind header (its glyph included): one defect per crossing. */
export function leadersOverHeaders(
  leaders: readonly SweepLeader[],
  headers: readonly Pick<SweepHeader, "groupId" | "box">[]
): string[] {
  return leaders.flatMap((leader) =>
    headers
      .filter((header) => segmentLengthInBox(leader, header.box, 0) > 0)
      .map((header) => `leader over a header: ${leader.id} / ${header.groupId}`)
  );
}

/**
 * The ids of a sweep's marks clockwise from 12 o'clock (T200 review round 5, B4): the order a
 * keyboard cursor steps in. `layout.labels` is not it: the right column runs top-down and the left
 * groups are stacked bottom-up with their items top-down.
 */
export function sweepOrder(layout: Pick<SweepLayout, "marks">): string[] {
  const turn = 2 * Math.PI;
  const fromNoon = (angle: number) => (((angle + Math.PI / 2) % turn) + turn) % turn;
  return [...layout.marks]
    .sort((a, b) => fromNoon(a.angle) - fromNoon(b.angle) || a.id.localeCompare(b.id))
    .map((mark) => mark.id);
}

/** Where a ring word goes: on a ring of radius `r` around (cx, cy), or on a row `y` (no ring). */
export type RingWordSite = { cx: number; cy: number; r: number } | { cx: number; y: number };

export interface RingWordOptions {
  font: VizFont;
  /** The knock-out's padding a side, tried in order (largest first). */
  pads?: readonly number[];
  /** What the knock-out keeps from a mark's edge, a leader and a label box (px). */
  clearance?: number;
  /**
   * What the word's ink should keep from a mark's edge (px), tried first with every padding; when
   * no spot gives it, `clearance` is enough. Defaults to `clearance`.
   */
  markClearance?: number;
  /** How far the word may slide from 12 o'clock, either way, in px of x (default 48). */
  maxShift?: number;
}

export interface PlacedRingWord {
  text: string;
  /** The ink's centre x and its baseline. */
  x: number;
  baseline: number;
  /** The knock-out: the ink plus the padding, 14 px tall. */
  box: Box;
  /** The ink alone (no padding). */
  ink: Box;
  /** A sentence when no spot was clear: the word sits at the least-bad spot found. */
  defect: string | null;
}

/**
 * A word placed on a dial's ring at 12 o'clock (the confidence words, design §5.1 round 3; T200
 * review round 5, B1). Marks own their positions and never move for a word: when a mark, a leader
 * or a label sits on the spot, the word slides along its ring (its centre follows the circle; on a
 * row it keeps its y), half a pixel at a time to either side, up to `maxShift`, to the first spot
 * clear of all of them, trying the larger `markClearance` from the marks first, then the plain
 * `clearance`, each with the padding shrinking from the largest. When no spot is clear it returns
 * the least-bad one (the largest distance to the nearest mark among spots that cross no leader or
 * label, else the centre) with a defect, as the sweep reports its own.
 */
export function placeRingWord(
  text: string,
  site: RingWordSite,
  layout: Pick<SweepLayout, "marks" | "leaders" | "labels" | "headers">,
  measure: MeasureText,
  options: RingWordOptions
): PlacedRingWord {
  const pads = options.pads ?? [4, 3, 2, 1];
  const clearance = options.clearance ?? 3;
  const markClearance = options.markClearance ?? clearance;
  const maxShift = options.maxShift ?? 48;
  const width = measure(text, options.font);
  const yAt = (x: number) =>
    "r" in site ? site.cy - Math.sqrt(Math.max(0, site.r ** 2 - (x - site.cx) ** 2)) : site.y;
  const boxAt = (x: number, pad: number): Box => {
    const y = yAt(x);
    return {
      x0: round1(x - width / 2 - pad),
      y0: round1(y - 7),
      x1: round1(x + width / 2 + pad),
      y1: round1(y + 7)
    };
  };
  const others = [...layout.labels, ...layout.headers].map((item) => item.box);
  const markGap = (box: Box) =>
    Math.min(Infinity, ...layout.marks.map((mark) => distanceToBox(mark, box) - mark.outer));
  const crosses = (box: Box) =>
    layout.leaders.some((leader) => segmentLengthInBox(leader, box, clearance) > 0) ||
    others.some((other) => boxesOverlap(box, other, clearance));
  const xs: number[] = [site.cx];
  for (let shift = 0.5; shift <= maxShift; shift += 0.5) xs.push(site.cx - shift, site.cx + shift);
  const placed = (x: number, pad: number, defect: string | null): PlacedRingWord => ({
    text,
    x: round1(x),
    baseline: round1(yAt(x) + 4),
    box: boxAt(x, pad),
    ink: boxAt(x, 0),
    defect
  });
  for (const wanted of markClearance > clearance ? [markClearance, clearance] : [clearance])
    for (const pad of pads)
      for (const x of xs) {
        const box = boxAt(x, pad);
        if (markGap(boxAt(x, 0)) >= wanted && markGap(box) > clearance && !crosses(box))
          return placed(x, pad, null);
      }
  const pad = pads.at(-1) ?? 0;
  let best = { x: site.cx, gap: -Infinity };
  for (const x of xs) {
    const box = boxAt(x, pad);
    const gap = crosses(box) ? -Infinity : markGap(box);
    if (gap > best.gap) best = { x, gap };
  }
  return placed(
    best.x,
    pad,
    `ring word "${text}" has no clear spot within ${maxShift} px of 12 o'clock`
  );
}
