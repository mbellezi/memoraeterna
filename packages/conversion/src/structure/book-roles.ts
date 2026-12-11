import type { DocumentDivisionKind } from "@app/domain";

import { canonicalHeadingText, foldHeadingText } from "./shared.js";

export function classifyBookHierarchyEntries(
  entries: Array<{ title: string; level: number; parentIndex: number | null }>
): DocumentDivisionKind[] {
  const explicitRoles = entries.map((entry) => bookHeadingRole(entry.title));
  const kinds: DocumentDivisionKind[] = [];
  const contentsIndex = entries.findIndex((entry) =>
    /^(contents|table of contents|sumario|indice geral|sommaire|inhaltsverzeichnis)(\b|$)/.test(
      canonicalHeadingText(entry.title)
    )
  );
  const firstExplicitChapter = explicitRoles.findIndex(
    (role) => role === "chapter" || role === "part"
  );
  for (const [index, entry] of entries.entries()) {
    const role = explicitRoles[index]!;
    const parentKind = entry.parentIndex === null ? undefined : kinds[entry.parentIndex];
    if (role !== "unknown") kinds.push(role);
    else if (
      entry.level === 0 &&
      ((contentsIndex >= 0 && index < contentsIndex) ||
        (firstExplicitChapter >= 0 && index < firstExplicitChapter))
    )
      kinds.push("frontmatter");
    else if (parentKind === "part") kinds.push("chapter");
    else if (parentKind === "chapter" || parentKind === "subsection") kinds.push("subsection");
    else kinds.push(entry.level === 0 ? "chapter" : "subsection");
  }
  return kinds;
}

export function bookHeadingRole(title: string): DocumentDivisionKind | "unknown" {
  const normalized = canonicalHeadingText(title);
  if (
    /^(?:(?:part|parte|partie|teil|livro|libro|book)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)|(?:first|second|third|fourth|fifth|primeira|segunda|terceira|quarta|quinta)\s+(?:part|parte)|\d+\s+a\s+parte)(\b|$)/.test(
      normalized
    )
  )
    return "part";
  if (
    /^(appendix|appendices|apendice|apendices|annexe|annexes|appendice|appendici|anexo|anexos)(\b|$)/.test(
      normalized
    )
  )
    return "appendix";
  if (
    /^(cover|capa|couverture|copertina|umschlag|title page|folha de rosto|pagina de titulo|copyright|direitos autorais|credits?|creditos|ficha catalografica|dedication|dedicatoria|epigraph|epigrafe|contents|table of contents|sumario|indice geral|sommaire|inhaltsverzeichnis|list of illustrations|illustrations tables and diagrams|list of figures|lista de ilustracoes|lista de figuras|insert with full color images|preface|prefacio|foreword|avant propos|premessa|presentation|apresentacao|prologue|prologo|introduction|introducao|introduccion|introduzione|einleitung|explanatory note|nota ?explic)(\b|$)/.test(
      normalized
    )
  )
    return "frontmatter";
  if (
    /^(afterword|posfacio|epilogue|epilogo|conclusion|conclusao|acknowledg(e)?ments?|agradecimentos?|bibliography|bibliografia|bibliographie|references|referencias|notes|notas|biographical notes|notas biograficas|endnotes|glossary|glossario|glossaire|index|indice|about the authors?|sobre (?:a|as|o|os) autor(?:a|as|es)?|fourth way centers|centros do quarto caminho|about the publisher|also by|colophon|colofao|e mail sign up|email sign up|conheca outros? titulos?|informacoes sobre os proximos lancamentos|saiba mais)(\b|$)/.test(
      normalized
    )
  )
    return "backmatter";
  if (
    /^(chapter|capitulo|chapitre|capitolo|kapitel)\s*(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)(\b|$)/.test(
      normalized
    )
  )
    return "chapter";
  if (/^(?:stanza|estancia|strophe|strofe)\s+(?:\d+|[ivxlcdm]+)(\b|$)/.test(normalized))
    return "chapter";
  if (/^\s*(?:\d{1,3}|[ivxlcdm]+)\s*[-–—:]\s*\S/i.test(foldHeadingText(title))) return "chapter";
  if (
    /^\s*[ivx]{1,5}\s+\p{Letter}/iu.test(foldHeadingText(title)) ||
    /^\s*[一二三四五六七八九十]\s*\S/u.test(title)
  )
    return "chapter";
  return "unknown";
}

export function isGenericChapterMarker(title: string): boolean {
  const normalized = canonicalHeadingText(title);
  return (
    /^(?:chapter|capitulo|chapitre|capitolo|kapitel)\s*(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)$/.test(
      normalized
    ) ||
    /^(?:stanza|estancia|strophe|strofe)\s+(?:\d+|[ivxlcdm]+)$/.test(normalized) ||
    /^\d{1,3}$/.test(normalized)
  );
}
