import { sanitizeExtractedValue } from "@app/domain";

import { detectEpubStructure } from "./structure/epub.js";
import { detectMarkdownStructure } from "./structure/markdown.js";
import { detectPdfStructure } from "./structure/pdf.js";
import type { StructureDetectionInput, StructureDetectionResult } from "./structure/shared.js";

export { detectEpubStructure } from "./structure/epub.js";
export { detectMarkdownStructure } from "./structure/markdown.js";
export { detectPdfStructure, readPdfPageCount } from "./structure/pdf.js";
export { PDF_BOOK_LIMITS, detectPdfBookStructure } from "./structure/pdf-book.js";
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
