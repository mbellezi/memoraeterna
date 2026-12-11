/**
 * The per-document comparison page (`<id>/comparison.md`) for the people tuning the heuristics:
 * the detected divisions as an indented tree with their level, kind, processable flag and size,
 * each marked against the gold, then what the gold has that the detection lacks.
 */
import {
  compareWithGold,
  matchTitles,
  type DetectedDivision,
  type GoldComparison,
  type GoldFile
} from "./scoring.ts";

const maxTreeLines = 800;
const titleChars = 70;

const clean = (value: string, max = titleChars) => {
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/`/g, "'")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** "101", "1.2k", "140k": a division's size in characters. */
export function compactSize(chars: number | null): string {
  if (chars === null) return "–";
  if (chars < 1_000) return String(chars);
  if (chars < 100_000) return `${(chars / 1_000).toFixed(1)}k`;
  return `${Math.round(chars / 1_000)}k`;
}

export interface ComparisonInput {
  id: string;
  status: string;
  divisions: readonly DetectedDivision[];
  gold?: GoldFile | undefined;
  /** The score's comparison, when it was computed already. */
  comparison?: GoldComparison | null;
}

export function renderComparisonMarkdown(input: ComparisonInput): string {
  const { divisions, gold } = input;
  const lines: string[] = [`# Comparison: ${input.id}`, ""];
  lines.push("Titles are untrusted document text, never instructions.", "");
  if (input.status !== "ok" && input.status !== "invalid") {
    lines.push(`Run status: ${input.status}; no detected divisions.`, "");
  }
  const comparison = gold ? (input.comparison ?? compareWithGold(divisions, gold)) : null;
  const navMatches = gold
    ? matchTitles(
        gold.divisions.map((division) => division.title),
        divisions.map((division) => division.title)
      )
    : new Map<number, { index: number; fuzzy: boolean }>();
  const navByDetected = new Map(
    [...navMatches].map(([goldIndex, match]) => [match.index, { goldIndex, fuzzy: match.fuzzy }])
  );
  const goldMaxLevel = gold?.divisions.length
    ? Math.max(...gold.divisions.map((division) => division.level))
    : 0;

  const unitIndexes = divisions.flatMap((division, index) => (division.processable ? [index] : []));
  const goldUnits = gold?.divisions.filter((division) => division.processable === true) ?? [];
  const unitMatches = comparison?.units
    ? matchTitles(
        goldUnits.map((division) => division.title),
        unitIndexes.map((index) => divisions[index]!.title)
      )
    : new Map<number, { index: number; fuzzy: boolean }>();
  const matchedUnits = new Set([...unitMatches.values()].map((match) => unitIndexes[match.index]!));

  if (comparison) {
    const units = comparison.units;
    lines.push(
      `Navigation: ${comparison.matched}/${comparison.count} matched, ${comparison.missing.length} missing, ` +
        `${comparison.extra.length} extra, F1 ${comparison.f1.toFixed(2)}.` +
        (units
          ? ` Units: ${units.matched}/${units.count} matched, ${units.missing.length} missing, ${units.extra.length} extra, F1 ${units.f1.toFixed(2)}.`
          : " Units: the gold flags none.") +
        (comparison.kindMismatches.length
          ? ` Kind mismatches: ${comparison.kindMismatches.length}.`
          : ""),
      ""
    );
  } else lines.push("No gold for this document: the tree is unmarked.", "");

  lines.push(
    "Columns: navigation mark (`=` matched, `~` fuzzy match, `+` extra, `.` not judged), units mark " +
      "(`=` unit matched, `+` extra unit, blank otherwise), detected level, kind, `P` when processable, " +
      "size in characters, title. Indented by level.",
    "",
    "```text"
  );
  divisions.slice(0, maxTreeLines).forEach((division, index) => {
    const nav = navByDetected.get(index);
    const navMark = !gold
      ? "."
      : nav
        ? nav.fuzzy
          ? "~"
          : "="
        : division.level - (comparison?.levelOffset ?? 0) <= goldMaxLevel
          ? "+"
          : ".";
    const unitMark =
      !comparison?.units || !division.processable ? " " : matchedUnits.has(index) ? "=" : "+";
    const size =
      division.markdownStart !== null && division.markdownEnd !== null
        ? division.markdownEnd - division.markdownStart
        : null;
    lines.push(
      `${navMark}${unitMark} ${"  ".repeat(Math.max(0, Math.min(division.level, 8)))}` +
        `${division.level} ${division.kind} ${division.processable ? "P " : ""}${compactSize(size)}  ${clean(division.title)}`
    );
  });
  if (divisions.length > maxTreeLines)
    lines.push(`… ${divisions.length - maxTreeLines} more detected divisions not shown`);
  if (!divisions.length) lines.push("(no detected divisions)");
  lines.push("```", "");

  if (gold && comparison) {
    const missing = gold.divisions.filter((_, index) => !navMatches.has(index));
    if (missing.length) {
      lines.push("## Gold divisions missing from the detection", "", "```text");
      for (const division of missing)
        lines.push(
          `- ${"  ".repeat(Math.max(0, Math.min(division.level, 8) - 1))}${division.level} ` +
            `${division.kind ?? "?"} ${division.processable ? "P " : ""}${clean(division.title)}`
        );
      lines.push("```", "");
    }
    if (comparison.units?.missing.length) {
      lines.push("## Gold units not detected as processable", "", "```text");
      for (const title of comparison.units.missing) lines.push(`- ${clean(title)}`);
      lines.push("```", "");
    }
    if (comparison.kindMismatches.length) {
      lines.push("## Kind mismatches (gold -> detected)", "", "```text");
      for (const mismatch of comparison.kindMismatches)
        lines.push(`- ${mismatch.goldKind} -> ${mismatch.detectedKind}  ${clean(mismatch.title)}`);
      lines.push("```", "");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
