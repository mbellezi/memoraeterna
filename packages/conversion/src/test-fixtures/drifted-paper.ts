/**
 * A fictional multi-page paper as Docling converts it, and its blocks placed the way the Docling
 * sidecar places them (`_block_payload`: searched from a cursor, a block not found put at the cursor),
 * so their offsets drift as real ones do. For the tests of everything that reads a block's page.
 */
import type { ConversionBlock } from "../types.js";

/** A fictional paper's sentence, long enough to be prose. */
const sentence = (topic: string, n: number) =>
  `O ${topic} discute o ponto ${n} do argumento ficticio com palavras simples e claras aqui.`;
const paragraph = (topic: string, sentences = 6) =>
  Array.from({ length: sentences }, (_, index) => sentence(topic, index + 1)).join(" ");

export interface DriftedPaperItem {
  type: string;
  text: string;
  page: number;
  /** How the Markdown export writes it, or null when it leaves it out (page furniture). */
  markdown: string | null;
}

/**
 * A fictional seven-page paper as Docling gives it: every page opens with a running header and
 * closes with its number (furniture the Markdown leaves out), headings are `##` lines, and one
 * paragraph is exported with doubled spaces, as Docling's Markdown does around citations.
 */
export function driftedPaper(): { items: DriftedPaperItem[]; markdown: string } {
  const items: DriftedPaperItem[] = [];
  let page = 1;
  const push = (type: string, text: string, markdown: string | null = text) =>
    items.push({ type, text, page, markdown });
  const turn = () => {
    push("page_footer", String(page), null);
    page += 1;
    push("page_header", "Revista ficticia de estudos, v. 1, e2025", null);
  };
  push("page_header", "Revista ficticia de estudos, v. 1, e2025", null);
  push("section_header", "Memoria e esquecimento ficticios", "## Memoria e esquecimento ficticios");
  push("text", "Autora Ficticia Um; Autor Ficticio Dois");
  push("section_header", "Resumo", "## Resumo");
  push("text", paragraph("resumo", 4));
  turn();
  push("section_header", "Introdução", "## Introdução");
  push("text", paragraph("introducao"));
  push("section_header", "Procedimentos Metodológicos", "## Procedimentos Metodológicos");
  const cited = paragraph("metodo", 4) + " Ver Autor (2020, p. 3).";
  push("text", cited, cited.replace(/ \(/gu, "  ("));
  turn();
  push("text", paragraph("metodo continuado", 5));
  push("section_header", "Esquecimento como vilão", "## Esquecimento como vilão");
  push("text", paragraph("vilao", 8));
  turn();
  push("text", paragraph("vilao continuado", 8));
  turn();
  push("section_header", "Vandalismo ou resistência?", "## Vandalismo ou resistência?");
  push("text", paragraph("vandalismo", 8));
  turn();
  push("text", paragraph("vandalismo continuado", 4));
  push("section_header", "O paradoxo", "## O paradoxo");
  push("text", paragraph("paradoxo", 6));
  turn();
  push("section_header", "Conclusão", "## Conclusão");
  push("text", paragraph("conclusao", 4));
  push("section_header", "Referências", "## Referências");
  push("text", "AUTOR, Ficticio. Um livro inventado. Cidade: Editora, 2020.");
  push("page_footer", String(page), null);
  const markdown = `${items
    .flatMap((item) => (item.markdown === null ? [] : [item.markdown]))
    .join("\n\n")}\n`;
  return { items, markdown };
}

/**
 * The Docling sidecar's `_block_payload`: each text searched from a cursor; one not found is put at
 * the cursor, which moves past it.
 */
export function sidecarBlocks(
  items: readonly DriftedPaperItem[],
  markdown: string
): ConversionBlock[] {
  let cursor = 0;
  return items.map((item, index) => {
    let start = markdown.indexOf(item.text, cursor);
    if (start < 0) start = cursor;
    const end = Math.min(markdown.length, start + item.text.length);
    cursor = end;
    return {
      id: `#/texts/${index}`,
      type: item.type,
      text: item.text,
      page: item.page,
      // A box of its own per block, so a test can tell which block a reader took.
      boundingBox: { left: 0, top: index + 1, right: 1, bottom: index },
      markdownStart: start,
      markdownEnd: end
    };
  });
}
