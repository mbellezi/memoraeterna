import type { DocumentDivisionCandidate } from "@app/domain";

import { divisionsFromPaperMarkdown } from "./paper.js";
import {
  averageConfidence,
  classifyDivision,
  isDefaultProcessable,
  stableUuid,
  type StructureDetectionInput,
  type StructureDetectionResult
} from "./shared.js";

export function detectMarkdownStructure(
  markdown: string,
  documentKind: StructureDetectionInput["documentKind"] = "other"
): StructureDetectionResult {
  if (documentKind === "paper") {
    const detected = divisionsFromPaperMarkdown(markdown, [], undefined, "markdown");
    return {
      format: "markdown",
      detectorVersion: "markdown-paper-v4",
      overallConfidence:
        detected.divisions.length > 0 ? averageConfidence(detected.divisions) : 0.1,
      divisions: detected.divisions,
      warnings: detected.divisions.length > 0 ? [] : ["structure.markdown.noHeadings"],
      metadata: {
        headingCount: detected.headingCount,
        rejectedHeadingCount: detected.rejectedCount
      }
    };
  }
  const headings = [...markdown.matchAll(/^(#{1,6})\s+(.+)$/gm)];
  const divisions = headings.map((match, index): DocumentDivisionCandidate => {
    const start = match.index;
    const end = headings[index + 1]?.index ?? markdown.length;
    const level = match[1]!.length - 1;
    const title = match[2]!.trim();
    const kind = classifyDivision(title, documentKind, level);
    return {
      id: stableUuid(`markdown:${start}:${title}`),
      parentId: findHeadingParent(headings, index),
      kind,
      title,
      level,
      position: index,
      startSelector: { format: "markdown", offset: start },
      endSelector: { format: "markdown", offset: end },
      markdownStart: start,
      markdownEnd: end,
      confidence: 0.7,
      evidence: [
        { kind: "heading", source: "markdown", score: 0.7, metadata: { level: level + 1 } }
      ],
      reviewStatus: "accepted",
      isProcessable: isDefaultProcessable(kind, level),
      metadata: {}
    };
  });
  return {
    format: "markdown",
    detectorVersion: "markdown-heading-v1",
    overallConfidence: divisions.length > 0 ? 0.7 : 0.1,
    divisions,
    warnings: divisions.length > 0 ? [] : ["structure.markdown.noHeadings"],
    metadata: { headingCount: headings.length }
  };
}

function findHeadingParent(headings: RegExpMatchArray[], index: number): string | null {
  const level = headings[index]?.[1]?.length ?? 1;
  for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
    const parent = headings[candidate];
    if ((parent?.[1]?.length ?? 7) < level)
      return stableUuid(`markdown:${parent!.index}:${parent![2]!.trim()}`);
  }
  return null;
}
