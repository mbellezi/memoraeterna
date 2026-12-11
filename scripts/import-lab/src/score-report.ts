/** Renders the import lab's score report as a Markdown page, worst documents first. */
import type { AggregateRow, DocumentScore } from "./scoring.ts";

export interface ScoreReport {
  scoredAt: string;
  threshold: { minF1: number };
  totals: {
    documents: number;
    goldDocuments: number;
    passed: number;
    failed: number;
    withInvariantIssues: number;
  };
  documents: Array<
    DocumentScore & {
      language: string;
      kind: string;
      format: string;
      area: string;
      traits: string[];
    }
  >;
  aggregates: AggregateRow[];
}

const fixed = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined ? "–" : value.toFixed(digits);
const percent = (value: number) => `${Math.round(value * 100)}%`;
const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\n/g, " ");
const list = (values: readonly string[], limit = 12) =>
  values.length > limit
    ? `${values.slice(0, limit).map(cell).join("; ")}; … (+${values.length - limit})`
    : values.map(cell).join("; ");

export function renderScoreMarkdown(report: ScoreReport): string {
  const lines: string[] = [];
  const { totals, threshold } = report;
  lines.push("# Import lab score report", "");
  lines.push(
    `Scored ${report.scoredAt}. Threshold: navigation F1 >= ${threshold.minF1}, units F1 >= ${threshold.minF1} ` +
      "when the gold flags units, and no invariant issue. " +
      `${totals.documents} document(s), ${totals.goldDocuments} with gold: ${totals.passed} passed, ` +
      `${totals.failed} failed; ${totals.withInvariantIssues} with invariant issues.`,
    ""
  );
  lines.push("## Documents (worst first)", "");
  lines.push(
    "| id | lang | kind/format | status | pass | gold | matched | P | R | F1 | missing | extra | order | level | kind | U gold | U det | U matched | U P | U R | U F1 | U missing | U extra | divisions | coverage | largest | short | dup | issues |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"
  );
  for (const document of report.documents) {
    const gold = document.gold;
    const units = gold?.units ?? null;
    const signals = document.signals;
    lines.push(
      `| ${cell(document.id)} | ${document.language} | ${document.kind}/${document.format} | ${document.status} | ` +
        `${document.passed === null ? "–" : document.passed ? "yes" : "NO"} | ${gold ? gold.count : "–"} | ` +
        `${gold ? gold.matched : "–"} | ${fixed(gold?.precision)} | ${fixed(gold?.recall)} | ${fixed(gold?.f1)} | ` +
        `${gold ? gold.missing.length : "–"} | ${gold ? gold.extra.length : "–"} | ` +
        `${gold ? gold.orderViolations : "–"} | ${gold ? gold.levelMismatches.length : "–"} | ` +
        `${gold ? gold.kindMismatches.length : "–"} | ${units ? units.count : "–"} | ` +
        `${units ? units.detected : signals.processable} | ${units ? units.matched : "–"} | ` +
        `${fixed(units?.precision)} | ${fixed(units?.recall)} | ${fixed(units?.f1)} | ` +
        `${units ? units.missing.length : "–"} | ${units ? units.extra.length : "–"} | ` +
        `${signals.divisions} | ${percent(signals.coverage)} | ${percent(signals.largestShare)} | ` +
        `${signals.shortDivisions} | ${signals.duplicateTitles} | ${signals.invariantIssues} |`
    );
  }
  lines.push("");

  const dimensions: Array<[AggregateRow["dimension"], string]> = [
    ["language", "By language"],
    ["kind-format", "By kind and format"],
    ["area", "By area"],
    ["trait", "By trait"]
  ];
  for (const [dimension, heading] of dimensions) {
    const rows = report.aggregates.filter((row) => row.dimension === dimension);
    if (!rows.length) continue;
    lines.push(`## ${heading}`, "");
    lines.push(
      "| value | documents | with gold | mean P | mean R | mean F1 | with units | mean U P | mean U R | mean U F1 | below threshold | with invariant issues |",
      "|---|---|---|---|---|---|---|---|---|---|---|---|"
    );
    for (const row of rows) {
      lines.push(
        `| ${cell(row.value)} | ${row.documents} | ${row.goldDocuments} | ${fixed(row.meanPrecision)} | ` +
          `${fixed(row.meanRecall)} | ${fixed(row.meanF1)} | ${row.unitsDocuments} | ` +
          `${fixed(row.meanUnitsPrecision)} | ${fixed(row.meanUnitsRecall)} | ${fixed(row.meanUnitsF1)} | ` +
          `${row.belowThreshold} | ${row.withInvariantIssues} |`
      );
    }
    lines.push("");
  }

  const details = report.documents.filter(
    (document) =>
      document.passed === false ||
      (document.gold &&
        (document.gold.missing.length ||
          document.gold.extra.length ||
          document.gold.levelMismatches.length ||
          document.gold.kindMismatches.length ||
          document.gold.units?.missing.length ||
          document.gold.units?.extra.length))
  );
  if (details.length) {
    lines.push("## Details", "");
    for (const document of details) {
      const gold = document.gold!;
      lines.push(`### ${document.id}`, "");
      if (document.status !== "ok") lines.push(`- Status: ${document.status}`);
      if (gold.missing.length) lines.push(`- Missing: ${list(gold.missing)}`);
      if (gold.extra.length) lines.push(`- Extra: ${list(gold.extra)}`);
      if (gold.fuzzy) lines.push(`- Fuzzy matches: ${gold.fuzzy}`);
      if (gold.orderViolations) lines.push(`- Order violations: ${gold.orderViolations}`);
      if (gold.levelMismatches.length)
        lines.push(
          `- Level mismatches (detected level offset ${gold.levelOffset}): ${list(
            gold.levelMismatches.map(
              (mismatch) =>
                `${mismatch.title} (gold ${mismatch.goldLevel}, detected ${mismatch.detectedLevel})`
            )
          )}`
        );
      if (gold.kindMismatches.length)
        lines.push(
          `- Kind mismatches: ${list(
            gold.kindMismatches.map(
              (mismatch) =>
                `${mismatch.title} (gold ${mismatch.goldKind}, detected ${mismatch.detectedKind})`
            )
          )}`
        );
      if (gold.units?.missing.length) lines.push(`- Units missing: ${list(gold.units.missing)}`);
      if (gold.units?.extra.length) lines.push(`- Units extra: ${list(gold.units.extra)}`);
      if (document.issues.length) lines.push(`- Invariant issues: ${list(document.issues)}`);
      lines.push(`- Tree: \`${document.id}/comparison.md\``);
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
