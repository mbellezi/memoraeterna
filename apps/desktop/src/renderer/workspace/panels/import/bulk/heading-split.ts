/**
 * The heading split of "Colar vários capítulos" (D47 A3, frame 6a): a pasted text cut at its
 * Markdown headings of one level into parts, in the renderer. A heading inside a fenced code block
 * is code, never a cut; a Setext heading ("Título" over "===" or "---") counts as its level. The text
 * before the first heading is kept apart (the lead): it is no part unless the person joins it to
 * the first one. Each part's text is exactly what the preview shows and what is saved: its heading
 * line and everything up to the next cut, trimmed. Pure.
 */

export interface SplitPart {
  /** Its place among the parts (0, 1, …). */
  index: number;
  /** The heading's words, without its marks. */
  heading: string;
  /** The part's text as saved: its heading line, then its body. */
  text: string;
  words: number;
  /** The first words of the body, for the preview's second line. */
  opening: string;
}

export interface HeadingSplit {
  /** The heading levels the text holds (1 to 6), shallowest first. */
  levels: number[];
  /** The level the text is cut at. */
  level: number | null;
  /** The text before the first cut, when it has words. */
  lead: { text: string; words: number } | null;
  parts: SplitPart[];
}

const fenceLine = /^\s{0,3}(`{3,}|~{3,})/u;
const atxHeading = /^\s{0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/u;
const setextLine = /^\s{0,3}(=+|-+)\s*$/u;

interface Heading {
  /** The line where the heading starts (a Setext heading's text line). */
  line: number;
  /** The line after the heading (the body starts there). */
  next: number;
  level: number;
  text: string;
}

export const countWords = (text: string) => {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
};

/**
 * The words of a text's body (T243): every heading line (ATX, or a Setext heading's text and its
 * underline) is left out, at any level, outside code fences; what a count says is the text the
 * person wrote under the titles, never the titles or their marks.
 */
export function countTextWords(text: string): number {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  const heading = new Set<number>();
  for (const each of headingsOf(text))
    for (let line = each.line; line < each.next; line += 1) heading.add(line);
  return countWords(lines.filter((_, index) => !heading.has(index)).join("\n"));
}

/** The headings of a text, outside code fences, in order. */
export function headingsOf(text: string): Heading[] {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  const out: Heading[] = [];
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const opens = fenceLine.exec(line)?.[1];
    if (fence !== null) {
      if (opens && opens[0] === fence[0] && opens.length >= fence.length) fence = null;
      continue;
    }
    if (opens) {
      fence = opens;
      continue;
    }
    const atx = atxHeading.exec(line);
    if (atx && atx[2]?.trim()) {
      out.push({ line: index, next: index + 1, level: atx[1]!.length, text: atx[2].trim() });
      continue;
    }
    // A Setext heading: a text line (not a list item, not blank) over "===" or "---".
    const under = lines[index + 1];
    const setext = under !== undefined ? setextLine.exec(under) : null;
    if (
      setext &&
      line.trim() &&
      !/^\s{0,3}(?:[-*+]\s|\d{1,9}[.)]\s|>)/u.test(line) &&
      // A paragraph's last line only: the line before is blank or the text's start.
      (index === 0 || !lines[index - 1]!.trim())
    ) {
      out.push({
        line: index,
        next: index + 2,
        level: setext[1]![0] === "=" ? 1 : 2,
        text: line.trim()
      });
      index += 1;
    }
  }
  return out;
}

/** The level a text is cut at by default: the shallowest that makes two parts or more, else the shallowest. */
function defaultLevel(headings: readonly Heading[], levels: readonly number[]): number | null {
  return (
    levels.find((level) => headings.filter((heading) => heading.level === level).length >= 2) ??
    levels[0] ??
    null
  );
}

const openingMax = 90;

function openingOf(body: string): string {
  const text = body
    .split("\n")
    .filter((line) => line.trim() && !atxHeading.test(line) && !fenceLine.test(line))
    .join(" ")
    .replace(/[*_`>#]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (text.length <= openingMax) return text;
  const cut = text.slice(0, openingMax);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Cuts a text at its headings of `level` (the default when none is given). Deeper headings stay in
 * their part's text; a shallower heading opens the part after it (or, over the first, the lead).
 */
export function splitByHeadings(input: string, level?: number): HeadingSplit {
  const text = input.replace(/\r\n?/gu, "\n");
  const lines = text.split("\n");
  const headings = headingsOf(text);
  const levels = [...new Set(headings.map((heading) => heading.level))].sort((a, b) => a - b);
  const cutLevel =
    level !== undefined && levels.includes(level) ? level : defaultLevel(headings, levels);
  // A lead exists when it holds anything; its count is its body's words alone (`countTextWords`).
  if (cutLevel === null) {
    const words = countTextWords(text);
    return {
      levels,
      level: null,
      lead: countWords(text) ? { text: text.trim(), words } : null,
      parts: []
    };
  }
  const cuts = headings.filter((heading) => heading.level === cutLevel);
  // A part starts at its heading, or earlier over the shallower headings (and blank lines) right
  // before it ("# Parte II" over "## C"): they open it rather than close the part before. The
  // first part does not reach back: what is over it is the lead (a book's own title).
  const shallower = new Map(
    headings
      .filter((heading) => heading.level < cutLevel)
      .map((heading) => [heading.next - 1, heading])
  );
  const starts = cuts.map((heading, index) => {
    if (index === 0) return heading.line;
    let start = heading.line;
    let line = start - 1;
    const floor = cuts[index - 1]!.next;
    while (line >= floor) {
      if (!lines[line]!.trim()) {
        line -= 1;
        continue;
      }
      const over = shallower.get(line);
      if (!over) break;
      start = over.line;
      line = over.line - 1;
    }
    return start;
  });
  const leadText = lines
    .slice(0, starts[0] ?? lines.length)
    .join("\n")
    .trim();
  const parts = cuts.map((heading, index): SplitPart => {
    const end = starts[index + 1] ?? lines.length;
    const partText = lines.slice(starts[index], end).join("\n").trim();
    const body = lines.slice(heading.next, end).join("\n");
    return {
      index,
      heading: heading.text,
      text: partText,
      words: countTextWords(body),
      opening: openingOf(body)
    };
  });
  return {
    levels,
    level: cutLevel,
    lead: countWords(leadText) ? { text: leadText, words: countTextWords(leadText) } : null,
    parts
  };
}

/** The first part's text with the lead joined before it (in the pasted order). */
export function joinLead(lead: string, part: string): string {
  return `${lead.trim()}\n\n${part.trim()}`;
}
