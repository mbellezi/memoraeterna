/**
 * A PDF's title, authors and year read from its first page (F7, the owner's "Pedir à IA" of
 * 2026-12-11): when a PDF names no title of its own, the file name is its title; when the import may
 * use AI and a writer is routed, one call reads the first page and the code keeps only what that
 * page prints. The decision, the page's slice, the call, the checks and the descriptor it gives are
 * here; `IngestionService.persist` runs it once per new PDF source, before the source's processing
 * is queued. Every text of the page is data, never instructions.
 */
import { pageRunsOfBlocks, type EvidenceBlock } from "@app/conversion";
import {
  SourceDescriptorSchema,
  parseSingleJsonObject,
  processingPlanUsesWriter,
  type AiOutputContract,
  type MetadataFieldProvenance,
  type ProcessingPlanRequest,
  type SourceDescriptor
} from "@app/domain";
import { z } from "zod";

import type { AiService, AiTaskLogContext } from "./ai-service.js";
import { firstPageMetadataOperation } from "./ai-task-parameters.js";
import { promptAudit, renderPrompt } from "./prompt-runtime.js";

export const firstPagePromptId = "metadata.first_page";

/** The bounds of the request and of the answer. */
export const firstPageMetadataLimits = {
  /** The first page's text is cut here (at a line end when one is near): never the whole document. */
  maxPageChars: 4_000,
  /** A page with fewer letters than this says nothing worth a call. */
  minPageLetters: 40,
  maxOutputTokens: 800,
  /** The import waits for the call no longer than this; past it the file name stays. */
  deadlineMs: 30_000,
  maxAuthors: 12,
  maxTitleChars: 500,
  maxNameChars: 200,
  /** The earliest year kept; the latest is next year. */
  minYear: 1400
} as const;

/** The lines that close the page's block: a page holding one of them is not sent. */
export const firstPageBegin = "<<<FIRST PAGE";
export const firstPageEnd = "FIRST PAGE>>>";

/** The provenance evidence of a field the writer read from the first page. */
export const firstPageEvidence = "ai-first-page";

/** The answer, closed: anything else is refused. */
export const firstPageAnswerSchema = z
  .object({
    title: z.string().max(firstPageMetadataLimits.maxTitleChars).nullable(),
    subtitle: z.string().max(firstPageMetadataLimits.maxTitleChars).nullable(),
    authors: z
      .array(z.string().max(firstPageMetadataLimits.maxNameChars))
      .max(firstPageMetadataLimits.maxAuthors),
    year: z.number().int().nullable()
  })
  .strict();
export type FirstPageAnswer = z.infer<typeof firstPageAnswerSchema>;

export const firstPageOutputContract: AiOutputContract = {
  name: "first_page_metadata",
  contract: firstPageAnswerSchema
};

/** What the code keeps of an answer: only what the page prints. */
export interface FirstPageReading {
  title: string;
  subtitle: string | null;
  authors: string[];
  year: number | null;
}

/** Why a new source gets no reading (`firstPageEligibility`). */
export type FirstPageIneligible =
  "not_pdf" | "not_a_new_file" | "title_given" | "plan_without_ai" | "no_writer";

/**
 * Whether a new source may have its first page read, before any call: (a) a PDF imported as a
 * file, (b) whose title is still its file name (neither the file's metadata nor the person gave
 * one), (c) whose plan uses a writer. The routed writer (d) is asked by the caller.
 */
export function firstPageEligibility(input: {
  sourceOrigin: string;
  fileName: string | null;
  mimeType: string | null;
  descriptor: Pick<SourceDescriptor, "provenance" | "type">;
  plan: ProcessingPlanRequest;
}): FirstPageIneligible | null {
  if (input.sourceOrigin !== "file_upload") return "not_a_new_file";
  const pdf = input.mimeType === "application/pdf" || /\.pdf$/iu.test(input.fileName?.trim() ?? "");
  if (!pdf) return "not_pdf";
  if (!titleIsFileName(input.descriptor.provenance.title)) return "title_given";
  if (!processingPlanUsesWriter(input.plan)) return "plan_without_ai";
  return null;
}

/** A title the extraction took from the file name and nobody changed since. */
export function titleIsFileName(provenance: MetadataFieldProvenance | undefined): boolean {
  return provenance?.source === "extracted" && provenance.evidence === "file-name";
}

/**
 * The text of the document's first page: the Markdown from its start to where the next page's
 * text begins, read where the blocks' text is (`pageRunsOfBlocks`, never the converter's drifting
 * offsets). The first page is the first that has text (a cover without any is skipped). Lines that
 * are only a picture are left out; the slice is cut at `maxChars`, at a line end when one is near.
 * Null when no block gives a page, or the page has too few letters to read.
 */
export function firstPageText(
  markdown: string,
  blocks: readonly EvidenceBlock[],
  maxChars: number = firstPageMetadataLimits.maxPageChars
): string | null {
  const runs = pageRunsOfBlocks(markdown, blocks);
  const first = runs[0];
  if (!first || typeof first.page !== "number") return null;
  const next = runs.find(
    (run) => typeof run.page === "number" && run.page > first.page! && run.markdownStart > 0
  );
  const page = markdown
    .slice(0, next ? next.markdownStart : markdown.length)
    .split("\n")
    .filter((line) => !/^\s*(?:<!--\s*image\s*-->|!\[[^\]]*\]\([^)]*\))\s*$/u.test(line))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  let text = page;
  if (text.length > maxChars) {
    const cut = text.lastIndexOf("\n", maxChars);
    text = text.slice(0, cut > maxChars * 0.75 ? cut : maxChars).trimEnd();
  }
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters >= firstPageMetadataLimits.minPageLetters ? text : null;
}

/** The catalog prompt with the page as literal data. */
export function renderFirstPagePrompt(page: string): string {
  return renderPrompt(firstPagePromptId, { first_page: page });
}

/** Letters and digits only, without accents, lowercased: how a printed text is looked for. */
export function foldForMatch(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]/gu)
      ?.join("") ?? ""
  );
}

/**
 * One line of printed text: spaces closed up, an apostrophe the conversion left between two spaces
 * ("Ebbinghaus ' Forgetting Curve") back on its word, footnote marks and stray punctuation off its end.
 */
function printed(value: string): string {
  return value
    .replace(/\s+/gu, " ")
    .replace(/(?<=[\p{L}\p{N}]) (['’])(?= |$)/gu, "$1")
    .replace(/[\s*†‡§¹²³⁴⁵⁶⁷⁸⁹⁰,;:]+$/u, "")
    .replace(/^[\s*†‡§,;:]+/u, "")
    .trim();
}

/**
 * What the code keeps of an answer, checked against the page sent: the title must be printed on it
 * (whitespace, case and accents aside), or the answer is refused; a subtitle not printed is
 * dropped; an author is kept when the page prints the surname; a year when it lies between
 * `minYear` and next year and the page prints it. Null when nothing can be kept.
 */
export function checkFirstPageAnswer(
  answer: FirstPageAnswer,
  page: string,
  now: Date = new Date()
): FirstPageReading | null {
  const folded = foldForMatch(page);
  const onPage = (value: string, minLetters = 3) => {
    const key = foldForMatch(value);
    return key.length >= minLetters && folded.includes(key);
  };
  const title = answer.title === null ? "" : printed(answer.title);
  if (!title || !onPage(title)) return null;
  const subtitle = answer.subtitle === null ? "" : printed(answer.subtitle);
  const seen = new Set<string>();
  const authors: string[] = [];
  for (const raw of answer.authors) {
    const name = printed(raw);
    const surname = name
      .split(/\s+/u)
      .map((part) => part.replace(/[^\p{L}'’-]/gu, ""))
      .filter((part) => /\p{L}{2}/u.test(part))
      .at(-1);
    const key = foldForMatch(name);
    if (!surname || name.length < 3 || seen.has(key) || !onPage(surname, 2)) continue;
    seen.add(key);
    authors.push(name);
  }
  const year =
    answer.year !== null &&
    answer.year >= firstPageMetadataLimits.minYear &&
    answer.year <= now.getFullYear() + 1 &&
    page.includes(String(answer.year))
      ? answer.year
      : null;
  return {
    title,
    subtitle: subtitle && subtitle !== title && onPage(subtitle) ? subtitle : null,
    authors: authors.slice(0, firstPageMetadataLimits.maxAuthors),
    year
  };
}

export type FirstPageOutcome =
  | { ok: true; reading: FirstPageReading; model: string | null }
  | {
      ok: false;
      reason: "no_route" | "call_failed" | "invalid_answer" | "not_on_page" | "page_delimiter";
    };

/**
 * The one call: the page in the catalog prompt, on the writing class, as a user-started import
 * call, audited with the source. Resolves to what the page prints or to why nothing is kept; never
 * rejects (an abort is a failed call).
 */
export async function readFirstPage(
  ai: Pick<AiService, "runDefaultTask">,
  page: string,
  options: {
    sourceItemId: string;
    signal?: AbortSignal;
    now?: Date;
  }
): Promise<FirstPageOutcome> {
  if (page.split("\n").some((line) => [firstPageBegin, firstPageEnd].includes(line.trim())))
    return { ok: false, reason: "page_delimiter" };
  const prompt = renderFirstPagePrompt(page);
  const context: AiTaskLogContext = {
    operation: firstPageMetadataOperation,
    stage: "first_page_metadata",
    origin: "import",
    workloadClass: "write-fast",
    // P1 and user-started, like the other calls of an import (the structure reading's lane).
    priority: "P1",
    budgetClass: "user",
    promptCompositions: promptAudit(prompt),
    outputContract: firstPageOutputContract,
    sourceItemId: options.sourceItemId
  };
  let result: Awaited<ReturnType<AiService["runDefaultTask"]>>;
  try {
    result = await ai.runDefaultTask("structured-output", prompt, context, options.signal, {
      maxOutputTokens: firstPageMetadataLimits.maxOutputTokens
    });
  } catch {
    return { ok: false, reason: "call_failed" };
  }
  if (!result) return { ok: false, reason: "no_route" };
  let parsed: unknown;
  try {
    parsed = parseSingleJsonObject(result.output);
  } catch {
    return { ok: false, reason: "invalid_answer" };
  }
  const answer = firstPageAnswerSchema.safeParse(parsed);
  if (!answer.success) return { ok: false, reason: "invalid_answer" };
  const reading = checkFirstPageAnswer(answer.data, page, options.now);
  if (!reading) return { ok: false, reason: "not_on_page" };
  return { ok: true, reading, model: result.modelId ?? null };
}

/**
 * The descriptor with what the page prints, each field it fills marked as the writer's reading of
 * the first page (`extracted`, evidence `ai-first-page`): the title (still the file name), and the
 * subtitle, the authors and the year only where the descriptor has none and the person typed none.
 * A later edit by the person marks the field `manual` and wins. Null when the title is no longer
 * the file name's.
 */
export function withFirstPageReading(
  descriptor: SourceDescriptor,
  reading: FirstPageReading,
  observedAt: Date = new Date()
): SourceDescriptor | null {
  if (!titleIsFileName(descriptor.provenance.title)) return null;
  const mark: MetadataFieldProvenance = {
    source: "extracted",
    evidence: firstPageEvidence,
    observedAt: observedAt.toISOString()
  };
  const typed = (key: string) => descriptor.provenance[key]?.source === "manual";
  const next: Record<string, unknown> = { ...descriptor, title: reading.title };
  const provenance: Record<string, MetadataFieldProvenance> = {
    ...descriptor.provenance,
    title: mark
  };
  if (reading.subtitle && !descriptor.subtitle && !typed("subtitle")) {
    next.subtitle = reading.subtitle;
    provenance.subtitle = mark;
  }
  if (reading.authors.length > 0 && descriptor.creators.length === 0 && !typed("creators")) {
    next.creators = reading.authors.map((name) => ({ name, role: "author" }));
    provenance.creators = mark;
  }
  if (reading.year !== null) {
    // A paper keeps its year; every other kind its publication date.
    const key = descriptor.type === "AcademicPaper" ? "year" : "publicationDate";
    if (next[key] === undefined && !typed(key)) {
      next[key] = key === "year" ? reading.year : String(reading.year);
      provenance[key] = mark;
    }
  }
  next.provenance = provenance;
  const parsed = SourceDescriptorSchema.safeParse(next);
  return parsed.success ? parsed.data : null;
}
