/**
 * The ceiling of the proposal approach, pure part: the answer a perfect chooser would give from a
 * document's evidence sheet (each gold division mapped to the sheet line of the same title, units
 * as the gold flags them, "either way" ones by their kind), and why a gold division has no line: thinned out by the sheet's caps,
 * printed in the text but not a candidate line, or not in the text at all.
 */
import type { EvidenceLine, StructureEvidence, StructureProposal } from "@app/conversion";

import type { GoldFile } from "./scoring.ts";
import {
  foldText,
  normalizeTitle,
  titlesMatchExactly,
  titlesMatchFuzzily,
  type NormalizedTitle
} from "./titles.ts";

export type CeilingMissReason = "thinned" | "not-a-candidate" | "not-in-text";

export interface CeilingMiss {
  title: string;
  level: number;
  unit: boolean;
  reason: CeilingMissReason;
}

const sourceRank: Record<EvidenceLine["source"], number> = {
  navigation: 0,
  heading: 1,
  line: 2,
  detected: 3,
  contents: 4
};

const proposalKind = (kind: string | undefined, level: number) => {
  if (
    kind === "part" ||
    kind === "chapter" ||
    kind === "section" ||
    kind === "subsection" ||
    kind === "frontmatter" ||
    kind === "backmatter" ||
    kind === "appendix"
  )
    return kind;
  if (kind === "article") return "chapter";
  return level === 1 ? "section" : "subsection";
};

/**
 * A gold division left "either way" is a unit for the perfect chooser when it is body text (a poem
 * of a collection, an appendix), navigation when it is front or back matter (an abstract, the
 * references).
 */
const eitherWayUnit: ReadonlySet<string> = new Set(["chapter", "section", "appendix"]);

interface Indexed {
  line: EvidenceLine;
  title: NormalizedTitle;
}

/**
 * The line a gold title maps to: an exact title match before a fuzzy one; among them a placed line
 * after the previous choice (not one printed inside the contents, nor a label run into a paragraph
 * when a line of its own matches), the earliest and then the strongest source; an unplaced navigation or contents line only when nothing placed matches.
 */
function chooseLine(
  candidates: readonly Indexed[],
  title: NormalizedTitle,
  after: number
): EvidenceLine | null {
  for (const test of [titlesMatchExactly, titlesMatchFuzzily]) {
    const matches = candidates.filter((candidate) => test(title, candidate.title));
    if (!matches.length) continue;
    const inText = matches.filter(
      (candidate) => candidate.line.offset !== null && !candidate.line.inContents
    );
    const ownLines = inText.filter((candidate) => !candidate.line.runIn);
    const placed = (ownLines.length ? ownLines : inText).sort(
      (left, right) =>
        left.line.offset! - right.line.offset! ||
        sourceRank[left.line.source] - sourceRank[right.line.source]
    );
    const next = placed.find((candidate) => candidate.line.offset! > after) ?? placed[0];
    if (next) return next.line;
    const unplaced = matches.filter((candidate) => candidate.line.offset === null);
    if (unplaced.length) return unplaced[0]!.line;
    return matches[0]!.line;
  }
  return null;
}

/** The perfect chooser's answer from this sheet, and the gold divisions it cannot name. */
export function ceilingAnswer(
  gold: GoldFile,
  evidence: StructureEvidence
): { answer: StructureProposal; mapped: number; unmatched: GoldFile["divisions"] } {
  const indexed = evidence.lines.map((line) => ({ line, title: normalizeTitle(line.text) }));
  const divisions: StructureProposal["divisions"] = [];
  const unmatched: GoldFile["divisions"] = [];
  const taken = new Set<number>();
  const eitherWay: boolean[] = [];
  let after = -1;
  for (const division of gold.divisions) {
    const line = chooseLine(
      indexed.filter((candidate) => !taken.has(candidate.line.n)),
      normalizeTitle(division.title),
      after
    );
    if (!line) {
      unmatched.push(division);
      continue;
    }
    taken.add(line.n);
    if (line.offset !== null) after = line.offset;
    const level = Math.min(3, Math.max(1, division.level)) as 1 | 2 | 3;
    divisions.push({
      line: line.n,
      level,
      kind: proposalKind(division.kind, level),
      unit: division.processable ?? eitherWayUnit.has(proposalKind(division.kind, level))
    });
    eitherWay.push(division.processable === undefined);
  }
  // A gold that flags no unit (a review with only its references) still needs one to be applied.
  if (!divisions.some((division) => division.unit))
    divisions.forEach((division, index) => {
      if (eitherWay[index]) division.unit = true;
    });
  return {
    answer: { divisions, confidence: "high", note: "ceiling: mapped from the gold" },
    mapped: divisions.length,
    unmatched
  };
}

/**
 * The review baseline with no model: the automatic reading returned unchanged, from the lines a
 * review sheet marks (in document order; at one offset, the higher level first). Null when the
 * evidence was built without the detector's reading.
 */
export function automaticAnswer(evidence: StructureEvidence): StructureProposal | null {
  if (!evidence.review) return null;
  const divisions = evidence.lines
    .filter((line) => line.auto && line.offset !== null)
    .sort(
      (left, right) =>
        left.offset! - right.offset! || left.auto!.level - right.auto!.level || left.n - right.n
    )
    .map((line) => ({
      line: line.n,
      level: line.auto!.level,
      kind: line.auto!.kind,
      unit: line.auto!.unit
    }));
  return { divisions, confidence: "high", note: "the automatic reading, unchanged" };
}

/**
 * Why each unmatched gold division has no line: among the candidates before the caps (thinned),
 * printed in the folded text (not a candidate line), or neither (garbled, lost or never printed).
 */
export function classifyMisses(
  unmatched: GoldFile["divisions"],
  uncapped: StructureEvidence,
  markdown: string
): CeilingMiss[] {
  const titles = uncapped.lines.map((line) => normalizeTitle(line.text));
  const folded = ` ${foldText(markdown)} `;
  return unmatched.map((division) => {
    const title = normalizeTitle(division.title);
    const candidate = titles.some(
      (other) => titlesMatchExactly(title, other) || titlesMatchFuzzily(title, other)
    );
    const words = title.core || title.full;
    const reason: CeilingMissReason = candidate
      ? "thinned"
      : words && folded.includes(` ${words} `)
        ? "not-a-candidate"
        : "not-in-text";
    return {
      title: division.title,
      level: division.level,
      unit: division.processable === true,
      reason
    };
  });
}

/** Limits that keep every candidate: the sheet as it would be without its caps. */
export const uncappedLimits = {
  maxLines: 1_000_000,
  maxSheetChars: 1_000_000_000,
  maxContentsBlocks: 8
};
