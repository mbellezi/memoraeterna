/**
 * Trusted fixtures for the import lab's self-test, generated on the host from this code alone: a
 * small multi-page paper PDF with numbered section headings (no outline, so detection reads the
 * headings) and a small EPUB 3 book with parts and chapters in its navigation document. Their gold
 * division lists are written next to them.
 */
import { strToU8, zipSync } from "fflate";

import type { GoldFile } from "./scoring.ts";
import type { LabEntry } from "./manifest.ts";

const sentences = [
  "The fixture describes an invented measurement of reading speed across printed pages.",
  "Each paragraph is long enough to be read as body text rather than as a heading.",
  "Participants in this imaginary study turned pages at a steady pace during each session.",
  "The numbers reported here are synthetic and exist only to give the converter real prose.",
  "Several sessions were repeated on different days to check that the pace stayed stable.",
  "A short pause between sections lets the layout model see where one part ends.",
  "None of the values below should be cited, because none of them were ever measured.",
  "The text keeps to plain ASCII so that the standard fonts can draw every character.",
  "Results are summarized in prose instead of tables to keep the document simple.",
  "Later sections refer back to earlier ones only by their numbered headings."
];

function paragraph(seed: number, count: number): string {
  return Array.from({ length: count }, (_, index) => sentences[(seed + index) % sentences.length])
    .join(" ")
    .trim();
}

interface PdfLine {
  text: string;
  font: "F1" | "F2";
  size: number;
  gapBefore: number;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    if (current && current.length + 1 + word.length > width) {
      lines.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines;
}

const escapePdf = (value: string) => value.replace(/[\\()]/g, (match) => `\\${match}`);

/** A minimal, valid PDF 1.4 with Helvetica text; every heading is bold and larger. */
export function buildPaperPdf(): Uint8Array {
  const lines: PdfLine[] = [];
  const heading = (text: string, size: number) =>
    lines.push({ text, font: "F2", size, gapBefore: size });
  const body = (seed: number, count: number) => {
    wrap(paragraph(seed, count), 88).forEach((text, index) =>
      lines.push({ text, font: "F1", size: 10, gapBefore: index === 0 ? 6 : 0 })
    );
  };
  heading("Synthetic Headings in a Small Fixture Paper", 18);
  lines.push({ text: "A. Fixture and B. Example", font: "F1", size: 11, gapBefore: 6 });
  const sections: Array<[string, number]> = [
    ["Abstract", 12],
    ["1 Introduction", 14],
    ["2 Methods", 14],
    ["2.1 Data Collection", 12],
    ["2.2 Analysis", 12],
    ["3 Results", 14],
    ["4 Discussion", 14],
    ["References", 12]
  ];
  sections.forEach(([title, size], index) => {
    heading(title, size);
    if (title === "References") {
      lines.push({
        text: "[1] Example, B. An invented reference. Fixture Press, 2026.",
        font: "F1",
        size: 10,
        gapBefore: 6
      });
      lines.push({
        text: "[2] Fixture, A. Another invented reference. Fixture Press, 2025.",
        font: "F1",
        size: 10,
        gapBefore: 2
      });
      return;
    }
    body(index, title === "Abstract" ? 4 : 9);
    if (title !== "Abstract") body(index + 3, 8);
  });

  const pages: string[] = [];
  let content = "";
  let y = 720;
  for (const line of lines) {
    const step = line.gapBefore + line.size * 1.35;
    if (y - step < 72 && content) {
      pages.push(content);
      content = "";
      y = 720;
    }
    y -= step;
    content += `BT /${line.font} ${line.size} Tf 72 ${y.toFixed(2)} Td (${escapePdf(line.text)}) Tj ET\n`;
  }
  if (content) pages.push(content);

  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 5 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  pages.forEach((stream, index) => {
    const pageId = pageIds[index]!;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`;
  });
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = pdf.length;
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1)
    pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(pdf);
}

export const paperGold: Omit<GoldFile, "id"> = {
  basis: "Generated fixture: the section headings the generator wrote, in order.",
  divisions: [
    { title: "Abstract", level: 1, kind: "frontmatter", processable: false },
    { title: "1 Introduction", level: 1, kind: "section", processable: true },
    { title: "2 Methods", level: 1, kind: "section", processable: true },
    { title: "2.1 Data Collection", level: 2, kind: "subsection", processable: false },
    { title: "2.2 Analysis", level: 2, kind: "subsection", processable: false },
    { title: "3 Results", level: 1, kind: "section", processable: true },
    { title: "4 Discussion", level: 1, kind: "section", processable: true },
    { title: "References", level: 1, kind: "backmatter", processable: false }
  ]
};

const bookParts: Array<{ part: string; chapters: string[] }> = [
  { part: "Part One: Departure", chapters: ["Chapter 1: The Harbour", "Chapter 2: Open Water"] },
  { part: "Part Two: Return", chapters: ["Chapter 3: The Storm", "Chapter 4: Home Again"] }
];

function xhtml(title: string, bodyHtml: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n` +
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">` +
    `<head><title>${title}</title></head><body>${bodyHtml}</body></html>\n`
  );
}

/** A minimal EPUB 3: two parts of two chapters each, with a nav document. */
export function buildBookEpub(): Uint8Array {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  const add = (path: string, text: string, level: 0 | 6 = 6) => {
    files[path] = [strToU8(text), { level }];
  };
  add("mimetype", "application/epub+zip", 0);
  add(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">` +
      `<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n`
  );
  const documents: Array<{ id: string; title: string; html: string }> = [];
  let chapterSeed = 0;
  bookParts.forEach((part, partIndex) => {
    documents.push({
      id: `part${partIndex + 1}`,
      title: part.part,
      html: xhtml(part.part, `<section epub:type="part"><h1>${part.part}</h1></section>`)
    });
    part.chapters.forEach((chapter) => {
      chapterSeed += 1;
      const paragraphs = [0, 1, 2, 3]
        .map((offset) => `<p>${paragraph(chapterSeed * 3 + offset, 6)}</p>`)
        .join("");
      documents.push({
        id: `ch${chapterSeed}`,
        title: chapter,
        html: xhtml(
          chapter,
          `<section epub:type="chapter"><h1>${chapter}</h1>${paragraphs}</section>`
        )
      });
    });
  });
  const navItems = bookParts
    .map((part, partIndex) => {
      const chapters = part.chapters
        .map((chapter) => {
          const document = documents.find((candidate) => candidate.title === chapter)!;
          return `<li><a href="${document.id}.xhtml">${chapter}</a></li>`;
        })
        .join("");
      return `<li><a href="part${partIndex + 1}.xhtml">${part.part}</a><ol>${chapters}</ol></li>`;
    })
    .join("");
  add(
    "OEBPS/nav.xhtml",
    xhtml("Contents", `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${navItems}</ol></nav>`)
  );
  for (const document of documents) add(`OEBPS/${document.id}.xhtml`, document.html);
  const manifestItems = documents
    .map(
      (document) =>
        `<item id="${document.id}" href="${document.id}.xhtml" media-type="application/xhtml+xml"/>`
    )
    .join("");
  const spine = documents.map((document) => `<itemref idref="${document.id}"/>`).join("");
  add(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">` +
      `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:00000000-0000-4000-8000-000000000001</dc:identifier>` +
      `<dc:title>A Voyage in Four Chapters</dc:title><dc:creator>A. Fixture</dc:creator><dc:language>en</dc:language>` +
      `<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>` +
      `<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifestItems}</manifest>` +
      `<spine>${spine}</spine></package>\n`
  );
  return zipSync(files, { mtime: new Date("2026-01-01T00:00:00Z") });
}

export const bookGold: Omit<GoldFile, "id"> = {
  basis: "Generated fixture: the parts and chapters of its navigation document, in order.",
  divisions: bookParts.flatMap((part) => [
    { title: part.part, level: 1, kind: "part" as const, processable: false },
    ...part.chapters.map((chapter) => ({
      title: chapter,
      level: 2,
      kind: "chapter" as const,
      processable: true
    }))
  ])
};

/** Manifest entries of the two fixtures, without their hash, size and page count. */
export const fixtureEntries: Array<Omit<LabEntry, "sha256" | "bytes" | "pages">> = [
  {
    id: "selftest-paper",
    kind: "paper",
    format: "pdf",
    area: "fixture",
    language: "en",
    title: "Synthetic Headings in a Small Fixture Paper",
    authors: ["A. Fixture", "B. Example"],
    year: 2026,
    license: "CC0-1.0",
    licenseEvidenceUrl: "https://example.invalid/selftest",
    landingUrl: "https://example.invalid/selftest",
    url: "https://example.invalid/selftest-paper.pdf",
    traits: ["generated", "numbered-sections", "no-outline"],
    notes: "Generated on the host by scripts/import-lab/src/fixtures.ts; never fetched."
  },
  {
    id: "selftest-book",
    kind: "book",
    format: "epub",
    area: "fixture",
    language: "en",
    title: "A Voyage in Four Chapters",
    authors: ["A. Fixture"],
    year: 2026,
    license: "CC0-1.0",
    licenseEvidenceUrl: "https://example.invalid/selftest",
    landingUrl: "https://example.invalid/selftest",
    url: "https://example.invalid/selftest-book.epub",
    traits: ["generated", "parts"],
    notes: "Generated on the host by scripts/import-lab/src/fixtures.ts; never fetched."
  }
];
