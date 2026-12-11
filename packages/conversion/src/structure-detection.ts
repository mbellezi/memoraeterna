import { sanitizeExtractedValue } from "@app/domain";

import { detectEpubStructure } from "./structure/epub.js";
import { detectMarkdownStructure } from "./structure/markdown.js";
import { detectPdfStructure } from "./structure/pdf.js";
import type { StructureDetectionInput, StructureDetectionResult } from "./structure/shared.js";

export { detectEpubStructure } from "./structure/epub.js";
export { detectMarkdownStructure } from "./structure/markdown.js";
export { detectPdfStructure, readPdfPageCount } from "./structure/pdf.js";
export { PDF_BOOK_LIMITS, detectPdfBookStructure } from "./structure/pdf-book.js";
export {
  buildStructureEvidence,
  contentsEntryTitle,
  headingLikeLine
} from "./structure/proposal-evidence.js";
export {
  EVIDENCE_SOURCES,
  parseStructureProposal,
  quoteEvidenceText,
  renderEvidenceLine,
  renderStructurePrompt,
  renderStructureSheet,
  STRUCTURE_PROMPT_INSTRUCTIONS,
  STRUCTURE_REVIEW_INSTRUCTIONS,
  STRUCTURE_PROPOSAL_KINDS,
  STRUCTURE_PROPOSAL_LIMITS,
  structureProposalJsonSchema,
  structureProposalSchema,
  stripMarkdownMarks
} from "./structure/proposal.js";
export type {
  EvidenceAnchor,
  EvidenceBlock,
  EvidenceLine,
  EvidenceSource,
  NativeNavigationEntry,
  NativeNavigationKind,
  StructureEvidence,
  StructureEvidenceInput,
  StructurePromptMeta,
  StructurePromptMode,
  StructureProposal,
  StructureProposalLimits
} from "./structure/proposal.js";
export {
  applyStructureProposal,
  assessStructure,
  proposalDivisionTitle,
  STRUCTURE_PROPOSAL_WARNINGS,
  STRUCTURE_WARNING_CODES,
  WEAK_STRUCTURE_WARNING_CODES
} from "./structure/proposal-apply.js";
export type {
  RejectedLineReason,
  StructureAssessment,
  StructureAssessmentInput,
  StructureProposalApplication,
  StructureProposalApplyOptions
} from "./structure/proposal-apply.js";
export { nativeNavigationEntries, structureReadingEvidence } from "./structure/proposal-input.js";
export {
  alignBlocksToMarkdown,
  pageOfOffset,
  pageRunsOfBlocks
} from "./structure/page-alignment.js";
export type {
  StructureReading,
  StructureReadingDivision,
  StructureReadingInput
} from "./structure/proposal-input.js";
export {
  nativeNavLimits,
  readEpubNativeNavigation,
  readNativeNavigation,
  readPdfNativeNavigation,
  readZipEntries,
  safeArchivePath
} from "./structure/native-navigation.js";
export type {
  EpubNativeNav,
  NativeNav,
  NativeNavEntry,
  PdfNativeNav,
  PdfOutlineNavEntry
} from "./structure/native-navigation.js";
export {
  editDistance,
  foldText,
  normalizeTitle,
  romanValue,
  titlesMatchExactly,
  titlesMatchFuzzily
} from "./structure/title-match.js";
export type { NormalizedTitle } from "./structure/title-match.js";
export type {
  StructureDetectionResult,
  StructureDetectionInput,
  PdfOutlineEntry,
  PdfNavigation
} from "./structure/shared.js";

export async function detectDocumentStructure(
  input: StructureDetectionInput
): Promise<StructureDetectionResult> {
  return sanitizeExtractedValue(await detectRawDocumentStructure(input));
}

async function detectRawDocumentStructure(
  input: StructureDetectionInput
): Promise<StructureDetectionResult> {
  const extension = input.fileName?.toLowerCase().split(".").pop();
  if (input.data && (extension === "epub" || input.mimeType === "application/epub+zip")) {
    return detectEpubStructure(input.data, input.documentKind, input.conversion);
  }
  if (extension === "pdf" || input.mimeType === "application/pdf") {
    return detectPdfStructure(input.conversion, input.documentKind, input.data, input.sourcePath);
  }
  return detectMarkdownStructure(input.conversion.markdown, input.documentKind);
}
