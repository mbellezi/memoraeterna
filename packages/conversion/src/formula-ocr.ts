import { sanitizeConversionResult } from "./conversion-sanitizer.js";
import { sha256 } from "./markdown-normalizer.js";
import {
  formulaTokenPattern,
  type ConversionBlock,
  type MarkdownConversionResult
} from "./types.js";

/** What Docling writes for a display formula it could not read; kept for one the OCR route did not read. */
export const undecodedFormulaMarkdown = "<!-- formula-not-decoded -->";

/** Longest LaTeX kept for one formula; a longer answer is a runaway, not a formula. */
export const maxFormulaLatexLength = 4_000;

/**
 * The LaTeX of an OCR answer for one formula crop, or null when the answer holds none. Models wrap
 * it differently (a ```latex fence, `$$`, `\[ \]`, `\( \)`), so the wrapping is removed; an answer
 * that repeats one short piece over and over (a decoding loop) or runs past the length cap is
 * refused rather than stored.
 */
export function normalizeFormulaLatex(raw: string): string | null {
  let text = raw.trim();
  const fence = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/u.exec(text);
  if (fence) text = fence[1]!.trim();
  for (const [open, close] of [
    ["$$", "$$"],
    ["\\[", "\\]"],
    ["\\(", "\\)"],
    ["$", "$"]
  ] as const) {
    if (text.length <= open.length + close.length) continue;
    if (!text.startsWith(open) || !text.endsWith(close)) continue;
    const inner = text.slice(open.length, text.length - close.length);
    // `$a$ + $b$` is two inline pieces, not one wrapped formula.
    if (open === "$" && inner.includes("$")) continue;
    text = inner.trim();
  }
  // CJK punctuation after the formula (a remote model once ended one with "】【。") is not LaTeX.
  text = text.replace(/[\u3000-\u303f\uff00-\uffef]+$/u, "").trim();
  if (text.length === 0 || text.length > maxFormulaLatexLength) return null;
  if (/\$\$/u.test(text)) return null;
  if (looksLikeLoop(text)) return null;
  return text;
}

/** A piece of 4 to 40 characters repeated at least 12 times in a row. */
function looksLikeLoop(text: string): boolean {
  return /(.{4,40}?)\1{11,}/su.test(text.replace(/\s+/gu, " "));
}

interface Replacement {
  start: number;
  end: number;
  text: string;
  token: string;
}

/**
 * Puts the LaTeX the OCR route read in place of each formula mark (`MEMORA-FORMULA-nnnnn`) in the
 * markdown, the blocks and the structure, and Docling's undecoded comment back for a formula with
 * no reading (a missing or null entry), whose block keeps the PDF's own text of the formula as
 * Docling's plain conversion gives it (dropped when it has none) and spans that comment. A read
 * formula's block holds its LaTeX and spans it. Other blocks' offsets follow the new markdown, the
 * content hash is recomputed and the crop list leaves the result (its temporary paths are never
 * stored).
 */
export function resolveFormulaTokens(
  result: MarkdownConversionResult,
  readings: ReadonlyMap<string, string | null>
): MarkdownConversionResult {
  const replacements: Replacement[] = [];
  for (const match of result.markdown.matchAll(formulaTokenPattern)) {
    const token = match[0];
    const start = match.index;
    const latex = readings.get(token) ?? null;
    if (latex !== null) {
      replacements.push({ start, end: start + token.length, text: latex, token });
      continue;
    }
    const wrapped =
      result.markdown.slice(start - 2, start) === "$$" &&
      result.markdown.slice(start + token.length, start + token.length + 2) === "$$";
    replacements.push(
      wrapped
        ? { start: start - 2, end: start + token.length + 2, text: undecodedFormulaMarkdown, token }
        : { start, end: start + token.length, text: undecodedFormulaMarkdown, token }
    );
  }

  let markdown = "";
  let cursor = 0;
  for (const replacement of replacements) {
    markdown += result.markdown.slice(cursor, replacement.start) + replacement.text;
    cursor = replacement.end;
  }
  markdown += result.markdown.slice(cursor);

  const shift = (offset: number, edge: "start" | "end"): number => {
    let delta = 0;
    for (const replacement of replacements) {
      if (offset <= replacement.start) break;
      if (offset >= replacement.end) {
        delta += replacement.text.length - (replacement.end - replacement.start);
        continue;
      }
      // Inside a replaced span: the start stays at its start, the end moves to its new end.
      return edge === "start"
        ? replacement.start + delta
        : replacement.start + delta + replacement.text.length;
    }
    return offset + delta;
  };

  const originals = new Map(
    (result.formulaImages?.images ?? []).map((image) => [image.token, image.originalText])
  );
  const blocks: ConversionBlock[] = [];
  for (const block of result.blocks) {
    const token = block.text.match(formulaTokenPattern)?.[0];
    if (token !== undefined && block.text.trim() === token) {
      const latex = readings.get(token) ?? null;
      const text = latex ?? originals.get(token)?.trim() ?? "";
      if (text.length === 0) continue;
      const replaced = replacements.find((replacement) => replacement.token === token);
      const start = replaced ? shift(replaced.start, "start") : shift(block.markdownStart, "start");
      const length = replaced ? replaced.text.length : 0;
      blocks.push({ ...block, text, markdownStart: start, markdownEnd: start + length });
      continue;
    }
    blocks.push({
      ...block,
      markdownStart: shift(block.markdownStart, "start"),
      markdownEnd: shift(block.markdownEnd, "end")
    });
  }

  const rest: Omit<MarkdownConversionResult, "formulaImages"> = { ...result };
  delete (rest as Partial<MarkdownConversionResult>).formulaImages;
  const options = { ...rest.options };
  delete options.formulaImages;
  const resolved: MarkdownConversionResult = {
    ...rest,
    options,
    markdown,
    blocks,
    contentHash: sha256(markdown),
    ...(rest.documentStructure !== undefined
      ? { documentStructure: replaceTokens(rest.documentStructure, readings) }
      : {}),
    ...(rest.rawStructuredResult !== undefined
      ? { rawStructuredResult: replaceTokens(rest.rawStructuredResult, readings) }
      : {})
  };
  return sanitizeConversionResult(resolved);
}

/** Every string that is a formula mark becomes its LaTeX, or empty text (Docling's undecoded formula). */
function replaceTokens<T>(value: T, readings: ReadonlyMap<string, string | null>): T {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^MEMORA-FORMULA-\d{5}$/u.test(trimmed)) return (readings.get(trimmed) ?? "") as T;
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => replaceTokens(item, readings)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceTokens(item, readings)])
    ) as T;
  }
  return value;
}
