import { createHash } from "node:crypto";

import type { DocumentDivisionCandidate, DocumentDivisionKind } from "@app/domain";

import type { ConversionBlock, MarkdownConversionResult } from "../types.js";

export interface StructureDetectionResult {
  format: "epub" | "pdf" | "markdown" | "other";
  detectorVersion: string;
  overallConfidence: number;
  divisions: DocumentDivisionCandidate[];
  warnings: string[];
  metadata: Record<string, unknown>;
}

export interface StructureDetectionInput {
  data?: Uint8Array;
  sourcePath?: string;
  fileName?: string;
  mimeType?: string;
  conversion: MarkdownConversionResult;
  documentKind: "book" | "periodical" | "paper" | "other";
}

export interface CanonicalMarkdownIndex {
  text: string;
  sourceOffsets: number[];
}

export function createCanonicalMarkdownIndex(markdown: string): CanonicalMarkdownIndex {
  const output: string[] = [];
  const sourceOffsets: number[] = [];
  let pendingSeparator: number | undefined;
  for (let offset = 0; offset < markdown.length;) {
    const codePoint = markdown.codePointAt(offset)!;
    const sourceCharacter = String.fromCodePoint(codePoint);
    const folded = foldHeadingText(sourceCharacter);
    for (const character of folded) {
      if (/^[\p{Letter}\p{Number}]$/u.test(character)) {
        if (pendingSeparator !== undefined && output.length > 0) {
          output.push(" ");
          sourceOffsets.push(pendingSeparator);
        }
        pendingSeparator = undefined;
        output.push(character);
        sourceOffsets.push(offset);
      } else if (output.length > 0 && pendingSeparator === undefined) {
        pendingSeparator = offset;
      }
    }
    offset += sourceCharacter.length;
  }
  return { text: output.join(""), sourceOffsets };
}

export function similarCanonicalTitle(left: string, right: string): boolean {
  left = normalizeTerminalOrdinal(normalizeEpubNotation(left));
  right = normalizeTerminalOrdinal(normalizeEpubNotation(right));
  if (left === right) return true;
  const leftOrdinal = /(?:^| )(\d+|[ivxlcdm]+)$/.exec(left)?.[1];
  const rightOrdinal = /(?:^| )(\d+|[ivxlcdm]+)$/.exec(right)?.[1];
  if (leftOrdinal && rightOrdinal && leftOrdinal !== rightOrdinal) return false;
  const significant = (token: string) => token.length > 1 || /^\d+$|^[ivxlcdm]+$/.test(token);
  const leftTokens = new Set(left.split(" ").filter(significant));
  const rightTokens = new Set(right.split(" ").filter(significant));
  if (leftTokens.size === 0 || rightTokens.size === 0) return false;
  const common = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return common / Math.max(leftTokens.size, rightTokens.size) >= 0.72;
}

function normalizeEpubNotation(value: string): string {
  return value.replace(/\b(\d+)x[oh]x\b/g, "$1");
}

function normalizeTerminalOrdinal(value: string): string {
  return value.replace(
    /(?:^| )([xvi\u03b9\u0456]+)$/u,
    (match, ordinal: string) =>
      match.slice(0, -ordinal.length) + ordinal.replace(/[\u03b9\u0456]/gu, "i")
  );
}

export function isCanonicalWordBoundary(value: string, offset: number, length: number): boolean {
  return (
    (offset === 0 || value[offset - 1] === " ") &&
    (offset + length === value.length || value[offset + length] === " ")
  );
}

export interface PdfOutlineEntry {
  title: string;
  page: number;
  level: number;
  parentIndex: number | null;
  position: number;
}

export interface CanonicalMarkdownHeading {
  title: string;
  markdownStart: number;
  headingEnd: number;
  markdownLevel: number;
  block?: ConversionBlock;
}

export function parseCanonicalMarkdownHeadings(
  markdown: string,
  blocks: ConversionBlock[]
): CanonicalMarkdownHeading[] {
  const blockQueues = new Map<string, ConversionBlock[]>();
  for (const block of blocks.filter(isHeadingBlock)) {
    const key = canonicalHeadingText(block.text);
    const queue = blockQueues.get(key) ?? [];
    queue.push(block);
    blockQueues.set(key, queue);
  }
  return markdownHeadingLines(markdown).map((heading) => {
    const title = stripClosingHeadingHashes(heading.title).trim();
    const block = blockQueues.get(canonicalHeadingText(title))?.shift();
    return {
      title,
      markdownStart: heading.offset,
      headingEnd: heading.end,
      markdownLevel: heading.depth,
      ...(block ? { block } : {})
    };
  });
}

export interface MarkdownHeadingLine {
  /** Number of `#` marks (1-6). */
  depth: number;
  /** The heading text after the marks, without its trailing whitespace. */
  title: string;
  offset: number;
  /** Where `/^(#{1,6})[ \t]+(.+?)\s*$/gm` ends its match (past blank lines that follow). */
  end: number;
}

const LINE_TERMINATOR = /[\n\r\u2028\u2029]/;

/**
 * The ATX heading lines of a Markdown text: the same lines, titles and match ends as
 * `/^(#{1,6})[ \t]+(.+?)\s*$/gm`, in linear time (that pattern backtracks quadratically on a heading
 * line holding a long run of spaces).
 */
export function markdownHeadingLines(markdown: string): MarkdownHeadingLine[] {
  const output: MarkdownHeadingLine[] = [];
  for (const match of markdown.matchAll(/^(#{1,6})[ \t]+([^\n\r\u2028\u2029]+)/gm)) {
    const raw = match[2]!;
    const trimmed = raw.trimEnd();
    let end = match.index + match[0].length;
    for (let cursor = end; ; cursor += 1) {
      const character = markdown[cursor];
      if (character === undefined || LINE_TERMINATOR.test(character)) end = cursor;
      if (character === undefined || !/\s/.test(character)) break;
    }
    output.push({
      depth: match[1]!.length,
      title: trimmed.length > 0 ? trimmed : raw.slice(0, 1),
      offset: match.index,
      end
    });
  }
  return output;
}

/** `title.replace(/[ \t]+#+[ \t]*$/, "")` (closing `#` marks) without the regex's backtracking. */
export function stripClosingHeadingHashes(title: string): string {
  const blank = (index: number) => title[index] === " " || title[index] === "\t";
  let hashesEnd = title.length;
  while (hashesEnd > 0 && blank(hashesEnd - 1)) hashesEnd -= 1;
  let hashesStart = hashesEnd;
  while (hashesStart > 0 && title[hashesStart - 1] === "#") hashesStart -= 1;
  if (hashesStart === hashesEnd) return title;
  let cut = hashesStart;
  while (cut > 0 && blank(cut - 1)) cut -= 1;
  return cut === hashesStart ? title : title.slice(0, cut);
}

export interface PdfNavigation {
  outline: PdfOutlineEntry[];
  pageLabels: string[];
  pageCount: number;
}

export function parseRomanNumeral(value: string): number | null {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1_000 };
  let total = 0;
  for (let index = 0; index < value.length; index += 1) {
    const current = values[value[index]!] ?? 0;
    const next = values[value[index + 1]!] ?? 0;
    total += current < next ? -current : current;
  }
  return total > 0 ? total : null;
}

export type PaperHeadingRole =
  "frontmatter" | "core" | "backmatter" | "appendix" | "toc" | "metadata" | "unknown";

export function paperHeadingRole(title: string): PaperHeadingRole {
  const normalized = canonicalHeadingBody(title);
  if (
    /^(table of contents|contents|sumario|indice|sommaire|list of figures|list of tables|lista de figuras|lista de tabelas)$/.test(
      normalized
    )
  )
    return "toc";
  if (
    /^(abstract|summary|resumo|resumen|resume|riassunto|sommario|sintesi|zusammenfassung)(\b|$)/.test(
      normalized
    )
  )
    return "frontmatter";
  if (
    /^(appendix|appendices|apendice|apendices|annexe|annexes|appendice|appendici|anexo|anexos)(\b|$)/.test(
      normalized
    )
  )
    return "appendix";
  if (
    /^(references|reference list|referencias|referencias bibliograficas|bibliography|bibliografia|bibliographie|riferimenti bibliografici|literatur|literaturverzeichnis|notes|notas|note)(\b|$)/.test(
      normalized
    )
  )
    return "backmatter";
  if (
    /^(acknowledg(e)?ments?|agradecimentos?|agradecimientos?|remerciements|ringraziamenti|danksagung|declarations?|declaracoes|declaraciones|dichiarazioni|funding|financiamento|financiacion|competing interests|conflicts? of interest|conflitos? de interesses|conflits? d interets|conflitti? di interesse|data availability|availability of data and materials|disponibilidade de dados|author contributions?|contribuicoes? dos autores|supplementary materials?|supplementary information)(\b|$)/.test(
      normalized
    )
  )
    return "backmatter";
  if (
    /^(introduction|introducao|introduccion|introduzione|einleitung|background|antecedentes|fundamentacao teorica|referencial teorico|theoretical framework|marco teorico|cadre theorique|quadro teorico|theoretischer rahmen|revisao de literatura|literature review|review of the literature|revue de la litterature|etat de l art|stato dell arte|hintergrund)(\b|$)/.test(
      normalized
    )
  )
    return "core";
  if (
    /^(materials? and methods?|materials? methods?|methods? and materials?|methods?|methodology|materiais? e metodos?|metodos?|metodologia|materiales? y metodos?|metodos? y materiales?|metodologia|materiels? et methodes|materiaux et methodes|methodologie|materiali e metodi|metodologia|methoden)(\b|$)/.test(
      normalized
    )
  )
    return "core";
  if (
    /^(results?|resultados|resultats|risultati|ergebnisse|discussion|discussao|discusion|discussione|diskussion)(\b|$)/.test(
      normalized
    )
  )
    return "core";
  if (
    /^(conclusions?|conclusao|conclusoes|consideracoes finais|conclusiones|consideraciones finales|conclusioni|considerazioni finali|schlussfolgerungen|fazit|outlook|perspectives|future work|trabalhos futuros|travaux futurs|lavori futuri)(\b|$)/.test(
      normalized
    )
  )
    return "core";
  if (
    /^(authors?|autores?|auteurs?|autori|author information|corresponding author|autor correspondente|autor de correspondencia|auteur correspondant|autore corrispondente|affiliations?|correspondence|keywords?|palavras chave|palabras clave|mots cles|parole chiave|schlusselworter|jel classification|how to cite|suggested citation|citation)(\b|$)/.test(
      normalized
    )
  )
    return "metadata";
  if (
    /^(review|original article|research article|review article|article|artigo|articulo|case report|short communication|project muse|modelo institucional|artigo cientifico|terms and conditions|rights and permissions|publisher s note)(\b|$)/.test(
      normalized
    )
  )
    return "metadata";
  return "unknown";
}

export function sectionNumberLevel(title: string): number | null {
  const folded = foldHeadingText(title);
  const arabic =
    /^\s*(?:(?:section|secao|seccion|sezione)\s+)?(\d+(?:\s*\.\s*\d+)*)(?:\s*[.)])?(?=\s+)/.exec(
      folded
    );
  if (arabic?.[1]) return Math.max(0, arabic[1].split(".").length - 1);
  return /^\s*[ivxlcdm]+[.)]\s+/i.test(folded) ? 0 : null;
}

export function canonicalHeadingBody(title: string): string {
  const folded = foldHeadingText(title)
    .replace(/^\s*(?:(?:section|secao|seccion|sezione)\s+)?\d+(?:\s*\.\s*\d+)*(?:\s*[.)])?\s+/, "")
    .replace(/^\s*[ivxlcdm]+[.)]\s+/i, "");
  return canonicalHeadingText(folded);
}

export function foldHeadingText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .toLowerCase();
}

export function canonicalHeadingText(value: string): string {
  return foldHeadingText(value)
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findResolvedHeadingParent<T extends { level: number }>(
  headings: T[],
  index: number
): T | null {
  const level = headings[index]?.level ?? 0;
  if (level === 0) return null;
  for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
    if ((headings[candidate]?.level ?? level) < level) return headings[candidate] ?? null;
  }
  return null;
}

export function averageConfidence(divisions: DocumentDivisionCandidate[]): number {
  return (
    divisions.reduce((total, division) => total + division.confidence, 0) /
    Math.max(1, divisions.length)
  );
}

export function divisionsFromBlocks(
  blocks: ConversionBlock[],
  markdownLength: number,
  documentKind: StructureDetectionInput["documentKind"],
  evidenceSource: string
): DocumentDivisionCandidate[] {
  return blocks.map((block, index) => {
    const next = blocks[index + 1];
    const level = headingLevel(block.type);
    const kind = classifyDivision(block.text, documentKind, level);
    return {
      id: stableUuid(`block:${block.id}`),
      parentId: null,
      kind,
      title: block.text.trim(),
      level,
      position: index,
      startSelector: { format: "pdf", blockId: block.id, markdownOffset: block.markdownStart },
      endSelector: {
        format: "pdf",
        blockId: next?.id ?? block.id,
        markdownOffset: next?.markdownStart ?? markdownLength
      },
      ...(block.page ? { startPage: block.page } : {}),
      ...(next?.page ? { endPage: next.page } : block.page ? { endPage: block.page } : {}),
      markdownStart: block.markdownStart,
      markdownEnd: next?.markdownStart ?? markdownLength,
      confidence: block.confidence ? Math.min(0.85, Math.max(0.4, block.confidence)) : 0.65,
      evidence: [
        {
          kind: "structured-heading",
          source: evidenceSource,
          score: block.confidence ?? 0.65,
          metadata: {
            blockId: block.id,
            blockType: block.type,
            ...(block.page ? { page: block.page } : {})
          }
        }
      ],
      reviewStatus: "proposed",
      isProcessable: isDefaultProcessable(kind, level),
      metadata: {}
    } satisfies DocumentDivisionCandidate;
  });
}

export function classifyDivision(
  title: string,
  documentKind: StructureDetectionInput["documentKind"],
  level: number
): DocumentDivisionKind {
  const normalized = canonicalHeadingBody(title);
  const paperRole = paperHeadingRole(title);
  if (/^(part|parte|partie)\b/.test(normalized)) return "part";
  if (paperRole === "appendix") return "appendix";
  if (
    paperRole === "frontmatter" ||
    /^(preface|prefacio|foreword|avant propos|premessa)\b/.test(normalized)
  )
    return "frontmatter";
  if (paperRole === "backmatter" || /^(index|indice)\b/.test(normalized)) return "backmatter";
  if (documentKind === "periodical") return level === 0 ? "article" : "subsection";
  if (documentKind === "paper") return level === 0 ? "section" : "subsection";
  if (documentKind === "book" || /^(chapter|capitulo|chapitre|capitolo)\b/.test(normalized))
    return level === 0 ? "chapter" : "subsection";
  return level === 0 ? "section" : "subsection";
}

export function isDefaultProcessable(kind: DocumentDivisionKind, level: number): boolean {
  return level === 0 && ["chapter", "article", "section", "appendix"].includes(kind);
}

export function isHeadingBlock(block: ConversionBlock): boolean {
  return (
    /^(title|section_header|heading|h[1-6])$/i.test(block.type) && block.text.trim().length > 0
  );
}

function headingLevel(type: string): number {
  const match = /^h([1-6])$/i.exec(type);
  return match ? Number(match[1]) - 1 : type === "title" ? 0 : 1;
}

export function stableUuid(value: string): string {
  const hash = createHash("sha256").update(value).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
