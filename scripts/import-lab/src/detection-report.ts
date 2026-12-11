/**
 * What the run step writes about one detection: the regression runner's snapshot (samples/
 * structure-regression.mjs) with more per division, and the same invariant checks.
 */
import type { DocumentDivisionCandidate } from "@app/domain";

import type { MarkdownConversionResult, StructureDetectionResult } from "@app/conversion";

const previewChars = 120;

/** The regression runner's invariant checks: parents, levels, ranges and overlaps. */
export function validateDetection(
  detection: Pick<StructureDetectionResult, "divisions">,
  markdownLength: number
): string[] {
  const issues: string[] = [];
  const byId = new Map(detection.divisions.map((division) => [division.id, division]));
  const processable = detection.divisions.filter(
    (division) => division.isProcessable && division.reviewStatus !== "rejected"
  );
  for (const division of detection.divisions) {
    if (division.parentId && !byId.has(division.parentId))
      issues.push(`missing-parent:${division.title}`);
    if (division.parentId && (byId.get(division.parentId)?.level ?? -1) >= division.level)
      issues.push(`invalid-level:${division.title}`);
  }
  for (const division of processable) {
    if (division.markdownStart === undefined || division.markdownEnd === undefined)
      issues.push(`missing-range:${division.title}`);
    else if (division.markdownEnd <= division.markdownStart)
      issues.push(`empty-range:${division.title}`);
    else if (division.markdownEnd > markdownLength)
      issues.push(`range-outside-markdown:${division.title}`);
  }
  const ordered = processable
    .filter(
      (division) => division.markdownStart !== undefined && division.markdownEnd !== undefined
    )
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index]!.markdownStart! < ordered[index - 1]!.markdownEnd!)
      issues.push(`overlap:${ordered[index - 1]!.title}:${ordered[index]!.title}`);
  }
  return [...new Set(issues)];
}

export interface StructureSnapshot {
  fileHash: string;
  conversionEngine: string;
  format: StructureDetectionResult["format"];
  detectorVersion: string;
  overallConfidence: number;
  pageCount: number | null;
  convertedPageCount: number | null;
  sourcePageCount: number | null;
  outlineCount: number | null;
  navigationKind: string | null;
  warnings: string[];
  issues: string[];
  divisions: SnapshotDivision[];
}

export type SnapshotDivision = Omit<
  DocumentDivisionCandidate,
  "id" | "parentId" | "isProcessable" | "startPage" | "endPage" | "markdownStart" | "markdownEnd"
> & {
  startPage: number | null;
  endPage: number | null;
  markdownStart: number | null;
  markdownEnd: number | null;
  processable: boolean;
  parentTitle: string | null;
  textPreview: string;
};

/** The snapshot of samples/structure-regression.mjs, each division with its id-independent fields. */
export function createSnapshot(
  fileHash: string,
  conversion: MarkdownConversionResult,
  detection: StructureDetectionResult,
  issues: string[]
): StructureSnapshot {
  const titles = new Map(detection.divisions.map((division) => [division.id, division.title]));
  return {
    fileHash,
    conversionEngine: `${conversion.engine}@${conversion.engineVersion}`,
    format: detection.format,
    detectorVersion: detection.detectorVersion,
    overallConfidence: detection.overallConfidence,
    pageCount: numberOrNull(
      detection.metadata.pageCount ?? conversion.documentStructure?.pageCount
    ),
    convertedPageCount: numberOrNull(conversion.documentStructure?.pageCount),
    sourcePageCount: numberOrNull(
      conversion.metadata.localSourcePageCount ??
        detection.metadata.pageCount ??
        conversion.documentStructure?.pageCount
    ),
    outlineCount: numberOrNull(detection.metadata.outlineCount),
    navigationKind:
      typeof detection.metadata.navigationKind === "string"
        ? detection.metadata.navigationKind
        : null,
    warnings: detection.warnings,
    issues,
    divisions: detection.divisions.map((division) => {
      const {
        id: _id,
        title,
        level,
        kind,
        parentId,
        isProcessable,
        startPage,
        endPage,
        markdownStart,
        markdownEnd,
        ...rest
      } = division;
      void _id;
      return {
        title,
        level,
        kind,
        startPage: startPage ?? null,
        endPage: endPage ?? null,
        markdownStart: markdownStart ?? null,
        markdownEnd: markdownEnd ?? null,
        processable: isProcessable,
        ...rest,
        parentTitle: parentId ? (titles.get(parentId) ?? null) : null,
        textPreview:
          markdownStart !== undefined
            ? conversion.markdown.slice(
                markdownStart,
                Math.min(markdownStart + previewChars, markdownEnd ?? Infinity)
              )
            : ""
      };
    })
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
