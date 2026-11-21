// A small EPUB 3 for the journeys (J2, T208): a Book of three chapters named in its navigation, the
// file whose kind is a Book and whose structure the import's structure editor shows. No golden file
// in the set has detectable chapters and is not already in BASE-J, so the journey writes this one.
import { strToU8, zipSync } from "fflate";

/** The book's title, as the package names it (the Source's `h1` after the import). */
export const handbookTitle = "A Short Handbook of Memory";

/** The chapters of the navigation, in order. */
export const handbookChapters = [
  "Chapter 1: Encoding",
  "Chapter 2: Storage",
  "Chapter 3: Retrieval"
] as const;

const body = (title: string) =>
  `${title.replace(/^Chapter \d+: /u, "")} is where a memory is made, kept or found again. `.repeat(
    12
  );

const xhtml = (inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${inner}</body></html>`;

export function handbookEpub(): Uint8Array {
  const files = handbookChapters.map((title, index) => ({
    href: `chapter-${index + 1}.xhtml`,
    title
  }));
  return zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    ),
    "EPUB/package.opf": strToU8(
      [
        '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">',
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
        '<dc:identifier id="id">urn:uuid:7c1d2b1e-0b6a-4a52-9a0e-3d6a9f1d7a11</dc:identifier>',
        `<dc:title>${handbookTitle}</dc:title><dc:language>en</dc:language>`,
        "<dc:creator>Journey Fixture</dc:creator></metadata>",
        '<manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>',
        ...files.map(
          (file, index) =>
            `<item id="c${index + 1}" href="${file.href}" media-type="application/xhtml+xml"/>`
        ),
        "</manifest><spine>",
        ...files.map((_, index) => `<itemref idref="c${index + 1}"/>`),
        "</spine></package>"
      ].join("")
    ),
    "EPUB/nav.xhtml": strToU8(
      xhtml(
        `<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol>${files
          .map((file) => `<li><a href="${file.href}">${file.title}</a></li>`)
          .join("")}</ol></nav>`
      )
    ),
    ...Object.fromEntries(
      files.map((file) => [
        `EPUB/${file.href}`,
        strToU8(xhtml(`<h1>${file.title}</h1><p>${body(file.title)}</p>`))
      ])
    )
  });
}
