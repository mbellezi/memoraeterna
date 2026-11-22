/**
 * Fitting a label into a width without cutting a word (design record 5.3, 20.1 row 34). Pure: the
 * caller measures text, so the rules are tested without a browser. The same rule serves every list
 * label of the app (the navigator, Pinned and Recents, the Library, Cmd-K, the Inbox):
 *
 * - a label that fits is shown whole;
 * - otherwise it is cut only at word boundaries, keeping the distinguishing end: whole head words,
 *   an ellipsis, then whole tail words ("Microbiologia…cap. 3", "Temperatura…final");
 * - when not even one head word fits beside the tail, a leading ellipsis keeps the tail words
 *   ("…alcoólica");
 * - only when the last word alone does not fit is it cut at its end with an ellipsis, the last
 *   resort (the caller's CSS tail ellipsis).
 *
 * A row that must show its name (the open row, its ancestors, a tentative row) wraps instead
 * (`fitLines`): at most N lines, the last one ended after its last whole word.
 */

/** Width of a string in px, as drawn. */
export type Measure = (text: string) => number;

export const ellipsis = "…";

/**
 * A title with no space in it ("wikibooks-en-memory-and-language", "Memory_and_Language.pdf") has
 * word breaks too: after a "-" or "_" that follows a letter, and after a "." between two letters,
 * as long as another letter or digit follows. Each break is a word boundary for every rule here:
 * its word ends with an invisible mark, the words are joined with a space the mark takes back, so
 * the drawn text never has a space the title did not have, and a line cut at the break ends on the
 * "-" ("wikibooks-en-memory-and- / language", gate U2, seventh reading). A "." breaks only between
 * words of two letters or more ("file.name.pdf", not "J.R.R." nor "Node.js"), and a cut head never
 * ends on a "." ("Node.…internals").
 */
const breakMark = "\u2060";
const softBreak = /(?<=\p{L})[-_](?=[\p{L}\p{N}])|(?<=\p{L}{2})\.(?=\p{L}{2})/gu;
const markedBreak = new RegExp(`${breakMark} ?`, "gu");

const words = (text: string): string[] =>
  text
    .trim()
    .replace(softBreak, (dash) => `${dash}${breakMark} `)
    .split(/\s+/u)
    .filter(Boolean);

/** The words as compared between forms: a break's mark is the layout's, not part of the word. */
const bareWords = (text: string): string[] => words(text).map(plainText);

/** Text without the break marks and the spaces that follow them: what is drawn and measured. */
const plainText = (text: string): string =>
  text.includes(breakMark) ? text.replace(markedBreak, "") : text;

/** A measure that never sees a break mark: the words joined across a break measure as one. */
const plainMeasure =
  (measure: Measure): Measure =>
  (text) =>
    measure(plainText(text));

/** A tail word too short to tell labels apart ("3", "II", "p.") takes the word before it along. */
const thinWord = (word: string): boolean => word.replace(/[^\p{L}\p{N}]/gu, "").length < 3;

/**
 * The short words a cut label must not end its head on before its ellipsis ("aprendizagem e…",
 * "Número de…", "Replication and…"): articles, prepositions and conjunctions of the five interface
 * languages.
 */
export const functionWords: ReadonlySet<string> = new Set(
  [
    "e de do da dos das em no na nos nas o a os as ao um uma por para com", // pt
    "y del la el en los las con", // es
    "et du des le les au aux", // fr
    "di il lo gli per", // it
    "and of the in on to an for with" // en
  ]
    .join(" ")
    .split(" ")
);

/** Whether a word is one a cut head must not end on ({@link functionWords}). */
export const isFunctionWord = (word: string): boolean =>
  functionWords.has(word.toLocaleLowerCase());

/** Whether a drawn form's head ends on a function word before its ellipsis ("Número de…"). */
function headEndsOnFunctionWord(text: string): boolean {
  const at = text.indexOf(ellipsis);
  if (at <= 0) return false;
  const head = words(text.slice(0, at));
  const last = plainText(head[head.length - 1] ?? "");
  // A head that ends on a "." ("Node.…internals", "example.…") leaves its word half said.
  return head.length > 0 && (isFunctionWord(last) || last.endsWith("."));
}

/** The words of a drawn form that are not function words, its ellipsis set aside. */
const contentWords = (text: string): number =>
  words(text.split(ellipsis).join(" ")).filter((word) => !isFunctionWord(word)).length;

/** The content words before a drawn form's ellipsis; a form with no ellipsis has them all. */
function contentHeadWords(text: string): number {
  const at = text.indexOf(ellipsis);
  return contentWords(at < 0 ? text : text.slice(0, at));
}

/**
 * A two-line form that reads better than a one-line form: it shows more of the label's content
 * words, keeps the label's last word (the end that tells it apart), and its second line does not
 * start on "…".
 */
function readsBetter(lines: readonly string[], one: string, label: string): boolean {
  const last = lines[lines.length - 1] ?? "";
  const end = words(label).at(-1) ?? "";
  return (
    !last.startsWith(ellipsis) &&
    end !== "" &&
    last.endsWith(end) &&
    contentWords(lines.join(" ")) > contentWords(one)
  );
}

export interface FittedLabel {
  /** What to draw. */
  text: string;
  /** Whether words were left out. */
  cut: boolean;
}

export interface FitLabelOptions {
  /**
   * The head never ends on a function word before the ellipsis: that word goes, and the room it
   * leaves takes tail words ("Replication…Forgetting Curve", not "Replication and…Curve"; the
   * navigator's leaves, gate U2 11-18).
   */
  contentHead?: boolean;
}

const endsOnDot = (word: string): boolean => plainText(word).endsWith(".");

const urlLike = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^\s/]+\.[^\s/.]{2,})((?:\/[^\s/]*)+)$/iu;

/**
 * A URL that does not fit, as its host and the end of its file name, as far as it fits
 * ("example.org/…/file.name.pdf", then "example.org/…/name.pdf", then "example.org/…"), never as a
 * tail alone ("…pdf") or a cut host ("https://example."), and never with its "user:secret@" part,
 * its query string or its fragment. Null for what is not a URL (a host, a path with a segment) or
 * when not even the host fits.
 */
export function fitUrl(label: string, measure: Measure, width: number): string | null {
  const match = urlLike.exec(label.trim());
  if (!match || width <= 0) return null;
  // The host alone: a "user:secret@" part is never what a cut label keeps.
  const host = (match[1] ?? "").replace(/^[^@]*@/u, "");
  const segments = (match[2] ?? "").split("/").filter(Boolean);
  // The file name alone: a query string or a fragment is not its end.
  const last = segments.at(-1)?.split(/[?#]/u)[0];
  if (host === "" || last === undefined) return null;
  if (last === "") return [`${host}/…`, host].find((form) => measure(form) <= width) ?? null;
  const pieces = last.split(/(?<=[-_.])/u);
  const forms = pieces.map((_, from) => {
    const tail = pieces.slice(from).join("");
    if (from === 0) return segments.length > 1 ? `${host}/…/${tail}` : `${host}/${tail}`;
    return segments.length > 1 || from > 0 ? `${host}/…/${tail}` : `${host}/${tail}`;
  });
  return [...forms, `${host}/…`, host].find((form) => measure(form) <= width) ?? null;
}

/**
 * The label in `width` px. `measure` must measure with the font the label is drawn in. A width that
 * is not known yet (0 or less) leaves the label whole, so a row that is not laid out is not cut.
 */
export function fitLabel(
  label: string,
  measure: Measure,
  width: number,
  options: FitLabelOptions = {}
): FittedLabel {
  const fitted = fitLabelWords(label, plainMeasure(measure), width, options);
  return { ...fitted, text: plainText(fitted.text) };
}

function fitLabelWords(
  label: string,
  measure: Measure,
  width: number,
  options: FitLabelOptions
): FittedLabel {
  const whole = words(label).join(" ");
  if (width <= 0 || whole === "" || measure(whole) <= width) return { text: whole, cut: false };
  const url = fitUrl(label, measure, width);
  if (url !== null) return { text: url, cut: true };
  const parts = words(whole);
  // One word that does not fit: the end is cut by the caller's own ellipsis.
  if (parts.length === 1) return { text: whole, cut: true };

  let tailCount = 1;
  while (tailCount < parts.length - 1 && thinWord(parts[parts.length - tailCount] ?? ""))
    tailCount += 1;
  const tail = parts.slice(parts.length - tailCount).join(" ");

  // Whole head words, as many as fit beside the ellipsis and the tail; the room left beside them
  // takes more tail words ("Número de…por intervalo", not "Número de…intervalo" and empty room).
  const headRoom = parts.length - tailCount;
  const endsOnFunctionWord = (head: number) =>
    plainText(parts[head - 1] ?? "").endsWith(".") ||
    (options.contentHead === true && isFunctionWord(parts[head - 1] ?? ""));
  for (let head = headRoom; head >= 1; head -= 1) {
    if (endsOnFunctionWord(head)) continue;
    const text = `${parts.slice(0, head).join(" ")}${ellipsis}${tail}`;
    if (measure(text) > width) continue;
    let best = text;
    for (let count = tailCount + 1; head + count < parts.length; count += 1) {
      const kept = parts.slice(parts.length - count);
      const longer = `${parts.slice(0, head).join(" ")}${ellipsis}${kept.join(" ")}`;
      if (measure(longer) > width) break;
      // A tail that would start on a thin word ("…de Ebbinghaus") waits for the word before it.
      if (!thinWord(kept[0] ?? "")) best = longer;
    }
    return { text: best, cut: true };
  }
  // No head word fits beside the tail: the tail alone, with a leading ellipsis, then fewer tail
  // words, as long as what is left still tells the label apart (a lone "on" or "3" does not).
  for (let count = tailCount; count >= 1; count -= 1) {
    const kept = parts.slice(parts.length - count);
    if (count === 1 && thinWord(kept[0] ?? "") && parts.length > 1) break;
    const text = `${ellipsis}${kept.join(" ")}`;
    if (measure(text) <= width) return { text, cut: true };
  }
  // The tail is too long, or too thin to stand alone: the head words that fit, then an ellipsis.
  for (let head = parts.length - 1; head >= 1; head -= 1) {
    if (endsOnFunctionWord(head)) continue;
    const text = `${parts.slice(0, head).join(" ")}${ellipsis}`;
    if (measure(text) <= width) return { text, cut: true };
  }
  // Not even the first word: it keeps its start, and the caller's ellipsis cuts it.
  return { text: whole, cut: true };
}

/**
 * The label cut at its END, at a word boundary: as many whole head words as fit beside a trailing
 * ellipsis ("Buracos negros não são…"), never ending on a function word nor on a "." before it
 * ("As partículas elementares…", not "As partículas elementares e…"). For a list whose rows are told
 * apart by something else (a chapter by its number), where the head…tail form of the navigator would
 * only spend room on the end. A width not known yet (0 or less) leaves the label whole; a first word
 * that does not fit alone is left to the caller's CSS ellipsis, the last resort.
 */
export function fitEnd(label: string, measure: Measure, width: number): FittedLabel {
  const plain = plainMeasure(measure);
  const whole = words(label).join(" ");
  if (width <= 0 || whole === "" || plain(whole) <= width)
    return { text: plainText(whole), cut: false };
  const parts = words(whole);
  for (let head = parts.length - 1; head >= 1; head -= 1) {
    const last = parts[head - 1] ?? "";
    if (isFunctionWord(plainText(last)) || endsOnDot(last)) continue;
    const text = `${parts.slice(0, head).join(" ")}${ellipsis}`;
    if (plain(text) <= width) return { text: plainText(text), cut: true };
  }
  return { text: plainText(whole), cut: true };
}

/**
 * A label beside a count (design record 5.3, "Fitting a name", steps 2 and 4): the label whole when
 * it fits beside its count; otherwise the count is dropped first (it moves to hover and focus, and
 * `countRoom` px come back to the label), and only then are words cut. So a long topic keeps its
 * head words and its tail, not only its tail.
 */
export function fitBesideCount(
  label: string,
  measure: Measure,
  width: number,
  countRoom: number,
  siblings: readonly string[] = []
): FittedLabel & { countDropped: boolean } {
  const beside = fitDistinct(label, siblings, measure, width);
  if (!beside.cut || countRoom <= 0) return { ...beside, countDropped: false };
  return { ...fitDistinct(label, siblings, measure, width + countRoom), countDropped: true };
}

/**
 * A wrapped label cut between its lines: the greedy lines but the last, the last of them ending on
 * "…" after its whole head words, then one line of the label's last words (a word of one or two
 * letters never starts the tail nor ends the head). Null when that leaves no word out, or no end
 * fits.
 */
function headThenTail(
  parts: readonly string[],
  greedy: readonly string[],
  measure: Measure,
  width: number,
  maxLines: number
): string[] | null {
  if (maxLines < 2 || greedy.length < maxLines - 1) return null;
  const head = greedy.slice(0, maxLines - 1).map((line) => words(line));
  let ending = head[head.length - 1] ?? [];
  while (ending.length > 1 && measure(`${ending.join(" ")}${ellipsis}`) > width)
    ending = ending.slice(0, -1);
  // Nor does the head end on one: "Procedimentos…", not "Procedimentos de…".
  while (
    ending.length > 1 &&
    ([...(ending[ending.length - 1] ?? "")].length <= 2 ||
      endsOnDot(ending[ending.length - 1] ?? ""))
  )
    ending = ending.slice(0, -1);
  const ended = `${ending.join(" ")}${ellipsis}`;
  if (ending.length === 0 || measure(ended) > width) return null;
  const used = head.slice(0, -1).reduce((count, line) => count + line.length, 0) + ending.length;
  let tail: string[] = [];
  // At least one word between the head and the tail is left out: that is what "…" says.
  for (let at = parts.length - 1; at > used; at -= 1) {
    const next = [parts[at] as string, ...tail];
    if (measure(next.join(" ")) > width) break;
    tail = next;
  }
  while (tail.length > 1 && [...(tail[0] ?? "")].length <= 2) tail = tail.slice(1);
  if (tail.length === 0 || [...(tail[0] ?? "")].length <= 2) return null;
  return [...head.slice(0, -1).map((line) => line.join(" ")), ended, tail.join(" ")];
}

/**
 * The label in at most `maxLines` lines of `width` px, broken greedily at spaces. When it needs
 * more lines, the last line ends after its last whole word that fits beside an ellipsis. A word
 * longer than a line sits on its own line and is left to the caller's overflow rule.
 */
export function fitLines(
  label: string,
  measure: Measure,
  width: number,
  maxLines: number,
  /**
   * The last line keeps the label's end as a one-line row does (head words…tail words), instead of
   * ending after its last whole word: a topic's name that does not fit in its two lines keeps the
   * words that tell it apart ("Procedimentos de / aprendizagem…reprodução").
   */
  keepEnd = false,
  options: FitLinesOptions = {}
): { lines: string[]; cut: boolean } {
  const plain = plainMeasure(measure);
  if (width > 0 && measure(plainText(words(label).join(" "))) > width) {
    const url = fitUrl(label, plain, width);
    if (url !== null) return { lines: [url], cut: true };
  }
  const fitted = fitLinesGreedy(label, plain, width, maxLines, keepEnd);
  const done =
    !fitted.cut || options.contentEnd !== true
      ? fitted
      : { lines: endOnContentWord(fitted.lines, plain, width), cut: true };
  return { ...done, lines: done.lines.map(plainText) };
}

export interface FitLinesOptions {
  /**
   * A clamped last line never ends on a function word before its ellipsis: that word goes ("Limitações
   * e / vantagens…", not "vantagens do…"; the navigator's open leaf and its places, gate U2 11-20).
   */
  contentEnd?: boolean;
}

/**
 * Lines whose last one ends on "…" give up the function words before it; a last line left with
 * none but function words goes, and the line above ends the label.
 */
function endOnContentWord(lines: readonly string[], measure: Measure, width: number): string[] {
  const kept = [...lines];
  const last = kept[kept.length - 1] ?? "";
  if (!last.endsWith(ellipsis)) return kept;
  const ending = (line: string) => {
    let head = words(line);
    while (
      head.length > 0 &&
      (isFunctionWord(head[head.length - 1] ?? "") ||
        (head.length > 1 && endsOnDot(head[head.length - 1] ?? "")) ||
        measure(`${head.join(" ")}${ellipsis}`) > width)
    )
      head = head.slice(0, -1);
    return head;
  };
  const head = ending(last.slice(0, -ellipsis.length));
  if (head.length > 0) {
    kept[kept.length - 1] = `${head.join(" ")}${ellipsis}`;
    return kept;
  }
  // The last line holds only function words: it goes, and the line above ends the label.
  if (kept.length === 1) return kept;
  kept.pop();
  const above = ending(kept[kept.length - 1] ?? "");
  if (above.length === 0) return lines.slice();
  kept[kept.length - 1] = `${above.join(" ")}${ellipsis}`;
  return kept;
}

function fitLinesGreedy(
  label: string,
  measure: Measure,
  width: number,
  maxLines: number,
  keepEnd: boolean
): { lines: string[]; cut: boolean } {
  const parts = words(label);
  if (width <= 0 || parts.length === 0 || maxLines < 1)
    return { lines: [parts.join(" ")], cut: false };
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const part of parts) {
    const next = line === "" ? part : `${line} ${part}`;
    if (line === "" || measure(next) <= width) {
      line = next;
      used += 1;
      continue;
    }
    lines.push(line);
    line = part;
    used += 1;
    if (lines.length === maxLines) {
      // The line that would be the next one was started by the word just placed.
      used -= 1;
      line = "";
      break;
    }
  }
  if (line !== "") lines.push(line);
  if (lines.length <= maxLines && used === parts.length) return { lines, cut: false };
  if (keepEnd) {
    const before = lines.slice(0, maxLines - 1);
    const placed = before.reduce((count, line) => count + words(line).length, 0);
    const last = fitLabel(parts.slice(placed).join(" "), measure, width);
    // Only with a head word: a line that starts on "…" ("Modelagem / …esquecimento") gives up the
    // words beside the line above for an end its siblings may share; it ends after a whole word.
    if (last.cut && !last.text.startsWith(ellipsis) && measure(last.text) <= width)
      return { lines: [...before, last.text], cut: true };
    // No head word fits beside the end on the last line: the cut moves to the line above, which
    // keeps its head words and ends on "…", and the last line holds the end ("Procedimentos… /
    // reprodução", gate U2, 11-17): no line starts on "…", and no word of two letters starts the
    // tail or ends the head.
    const split = headThenTail(parts, lines, measure, width, maxLines);
    if (split) return { lines: split, cut: true };
  }
  // Too long: the last allowed line gives up words until it fits with the ellipsis. When not even
  // its first word fits beside the ellipsis, that line goes and the line above ends the label, so
  // the ellipsis never pushes a word past the edge, where it would be cut inside ("experime…").
  const kept = lines.slice(0, maxLines);
  while (kept.length > 0) {
    let last = words(kept[kept.length - 1] ?? "");
    while (last.length > 1 && measure(`${last.join(" ")}${ellipsis}`) > width)
      last = last.slice(0, -1);
    // A cut never leaves "e.g.…" or "U.S.A.…": the word that ends on a "." goes with the ellipsis.
    while (last.length > 1 && endsOnDot(last[last.length - 1] ?? "")) last = last.slice(0, -1);
    const ended = `${last.join(" ")}${ellipsis}`;
    if (measure(ended) <= width || kept.length === 1) {
      kept[kept.length - 1] = ended;
      break;
    }
    kept.pop();
  }
  return { lines: kept, cut: true };
}

/**
 * A wrapped label beside a count: the count stays while the whole name fits beside it in
 * `maxLines` lines; otherwise it is dropped (to hover and focus) before any word is left out.
 */
export function fitLinesBesideCount(
  label: string,
  measure: Measure,
  width: number,
  maxLines: number,
  countRoom: number,
  keepEnd = false,
  options: FitLinesOptions = {}
): { lines: string[]; cut: boolean; countDropped: boolean } {
  const beside = fitLines(label, measure, width, maxLines, keepEnd, options);
  if (!beside.cut || countRoom <= 0) return { ...beside, countDropped: false };
  return {
    ...fitLines(label, measure, width + countRoom, maxLines, keepEnd, options),
    countDropped: true
  };
}

/**
 * Whether a drawn form could stand for `label`: the same words, or its first words, an ellipsis
 * and its last words with at least one word left out. A form that could stand for two siblings
 * does not tell them apart, even when the other one happens to be drawn otherwise.
 */
export function couldRead(text: string, label: string): boolean {
  return formReads(formOf(text), bareWords(label.toLocaleLowerCase()));
}

/** A drawn form split once: the whole words, or the head and tail words around its ellipsis. */
type Form = { whole: string[] } | { head: string[]; tail: string[] };

function formOf(text: string): Form {
  const lower = text.toLocaleLowerCase();
  const at = lower.indexOf(ellipsis);
  if (at < 0) return { whole: bareWords(lower) };
  return {
    head: bareWords(lower.slice(0, at)),
    tail: bareWords(lower.slice(at + ellipsis.length))
  };
}

/** Whether a split form could stand for a title given as its lower-case words. */
function formReads(form: Form, all: readonly string[]): boolean {
  if ("whole" in form)
    return form.whole.length === all.length && form.whole.every((word, at) => all[at] === word);
  const { head, tail } = form;
  if (head.length + tail.length >= all.length) return false;
  return (
    head.every((word, index) => all[index] === word) &&
    tail.every((word, index) => all[all.length - tail.length + index] === word)
  );
}

/**
 * A group of siblings' titles, normalised once (whole words, lower-case words) and kept for as long
 * as the group's array lives: every row of the group, and every form it tries, reads the same.
 */
interface SiblingWords {
  joined: readonly string[];
  lower: readonly (readonly string[])[];
}
const groupWords = new WeakMap<readonly string[], SiblingWords>();

function siblingWords(siblings: readonly string[]): SiblingWords {
  const known = groupWords.get(siblings);
  if (known) return known;
  const made: SiblingWords = {
    joined: siblings.map((title) => words(title).join(" ")),
    lower: siblings.map((title) => bareWords(title.toLocaleLowerCase()))
  };
  groupWords.set(siblings, made);
  return made;
}

const interned = new Map<string, readonly string[]>();
/** Groups kept by content; beyond this the table starts again (a tree draws a window of groups). */
const internLimit = 2000;

/**
 * One array for the same titles in the same order: a list drawn again with equal rows gives each
 * row the siblings it had, so nothing is normalised or fitted again (review of U2G-NAV).
 */
export function internSiblings(titles: readonly string[]): readonly string[] {
  const key = titles.join("\u0000");
  const known = interned.get(key);
  if (known) return known;
  if (interned.size >= internLimit) interned.clear();
  const kept = Object.freeze([...titles]);
  interned.set(key, kept);
  return kept;
}

/**
 * Every one-line form of the label that fits, in the order a row prefers them: the plain fit
 * first, then whole head words with whole tail words (most head words first, then most tail
 * words), then the tail alone, then the head alone.
 */
function oneLineForms(label: string, measure: Measure, width: number): string[] {
  const plain = fitLabel(label, measure, width, { contentHead: true });
  if (!plain.cut) return [plain.text];
  const parts = words(label);
  const forms: string[] = [];
  // No form's head ends on a function word ("Função das…clássicos", gate U2 11-18).
  const add = (text: string) => {
    if (!forms.includes(text) && measure(text) <= width && !headEndsOnFunctionWord(text))
      forms.push(text);
  };
  add(plain.text);
  for (let head = parts.length - 2; head >= 1; head -= 1) {
    const start = parts.slice(0, head).join(" ");
    const fitting: string[] = [];
    for (let tail = 1; head + tail < parts.length; tail += 1) {
      const text = `${start}${ellipsis}${parts.slice(parts.length - tail).join(" ")}`;
      if (measure(text) > width) break;
      fitting.push(text);
    }
    for (const text of fitting.reverse()) add(text);
  }
  for (let tail = parts.length - 1; tail >= 1; tail -= 1) {
    const kept = parts.slice(parts.length - tail);
    if (tail === 1 && thinWord(kept[0] ?? "")) continue;
    add(`${ellipsis}${kept.join(" ")}`);
  }
  for (let head = parts.length - 1; head >= 1; head -= 1)
    add(`${parts.slice(0, head).join(" ")}${ellipsis}`);
  return forms;
}

/**
 * The two-line forms of a label: the first line as many whole words as fit, the second the rest
 * in each of its one-line forms (so it keeps the end: "Replicação da curva / clássica…Ebbinghaus").
 */
function twoLineForms(label: string, measure: Measure, width: number): string[][] {
  const parts = words(label);
  let first = 0;
  while (first < parts.length && measure(parts.slice(0, first + 1).join(" ")) <= width) first += 1;
  if (first === 0 || first >= parts.length) return [];
  const line = parts.slice(0, first).join(" ");
  // A second line that starts on "…" comes last: it gives up the words beside the first line.
  const rests = oneLineForms(parts.slice(first).join(" "), measure, width);
  const ordered = [
    ...rests.filter((rest) => !rest.startsWith(ellipsis)),
    ...rests.filter((rest) => rest.startsWith(ellipsis))
  ];
  return ordered.map((rest) => [line, rest]);
}

/** Two lines read as one form, to compare with the siblings' titles. */
const asOne = (lines: readonly string[]) =>
  lines.reduce(
    (text, line) =>
      text === "" ? line : line.startsWith(ellipsis) ? `${text}${line}` : `${text} ${line}`,
    ""
  );

/** The most leaves in a topic's window for which the rows share one rhythm ({@link fitAmong}). */
export const rhythmWindow = 5;

/**
 * The label fitted among the labels of the rows beside it, so that it never reads the same as one
 * of theirs (design record 5.3, step 4: the distinguishing end is kept). The plain fit is kept
 * when no sibling's title could be drawn the same; otherwise the row takes the first form that
 * stands for its own title only: on two lines when it has them (`maxLines`), then another one-line
 * form. Each row decides from the titles alone, so rows of different widths agree and two of them
 * never end on the same text ("Replicação da curva…" twice, gate U2 11-17). When no form tells it
 * apart, the plain fit is the last resort.
 */
export function fitAmong(
  label: string,
  siblings: readonly string[],
  measure: Measure,
  width: number,
  maxLines = 1
): { lines: string[]; cut: boolean } {
  const fitted = fitAmongWords(label, siblings, plainMeasure(measure), width, maxLines);
  return { ...fitted, lines: fitted.lines.map(plainText) };
}

function fitAmongWords(
  label: string,
  siblings: readonly string[],
  measure: Measure,
  width: number,
  maxLines: number
): { lines: string[]; cut: boolean } {
  const whole = words(label).join(" ");
  // A leaf's head never ends on a function word, and the room that leaves takes tail words.
  const plain = fitLabel(whole, measure, width, { contentHead: true });
  if (!plain.cut) return { lines: [plain.text], cut: false };
  const group = siblingWords(siblings);
  const others = group.lower.filter(
    (_, at) => group.joined[at] !== "" && group.joined[at] !== whole
  );
  const alone = (text: string) => {
    const form = formOf(text);
    return others.every((other) => !formReads(form, other));
  };
  // A one-line form whose head keeps one content word at most reads as a riddle ("Sono…
  // esquecimento", "Questões…estudo"): with a second line, the row uses it first (gate U2, 11-20).
  const plainAlone = alone(plain.text);
  const riddle = plainAlone && maxLines >= 2 && contentHeadWords(plain.text) <= 1;
  // One rhythm in a small window (seventh reading): where a window holds at most `rhythmWindow`
  // leaves and a sibling is too long for one line, a one-line stub ("As curvas clássicas…dias")
  // beside whole two-line names takes its two-line form whenever that shows more of its name.
  const rhythm =
    plainAlone &&
    !riddle &&
    maxLines >= 2 &&
    siblings.length <= rhythmWindow &&
    group.joined.some((other) => other !== "" && other !== whole && measure(other) > width);
  if (plainAlone && !riddle && !rhythm) return { lines: [plain.text], cut: true };
  if (maxLines >= 2)
    for (const lines of twoLineForms(whole, measure, width)) {
      const text = asOne(lines);
      if (alone(text) && (!(riddle || rhythm) || readsBetter(lines, plain.text, whole)))
        return { lines, cut: text !== whole };
    }
  if (plainAlone) return { lines: [plain.text], cut: true };
  for (const text of oneLineForms(whole, measure, width))
    if (alone(text)) return { lines: [text], cut: true };
  return { lines: [plain.text], cut: true };
}

/** {@link fitAmong} beside a count, which is dropped before any word is left out. */
export function fitAmongBesideCount(
  label: string,
  siblings: readonly string[],
  measure: Measure,
  width: number,
  countRoom: number,
  maxLines = 1
): { lines: string[]; cut: boolean; countDropped: boolean } {
  const beside = fitAmong(label, siblings, measure, width, maxLines);
  if (!beside.cut || countRoom <= 0) return { ...beside, countDropped: false };
  return { ...fitAmong(label, siblings, measure, width + countRoom, maxLines), countDropped: true };
}

/** The label on one line among its siblings: {@link fitAmong} with one line. */
export function fitDistinct(
  label: string,
  siblings: readonly string[],
  measure: Measure,
  width: number
): FittedLabel {
  const { lines, cut } = fitAmong(label, siblings, measure, width, 1);
  return { text: lines[0] ?? "", cut };
}
