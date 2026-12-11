import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { buildBookEpub } from "./fixtures.ts";
import {
  readEpubNativeNavigation,
  readNativeNavigation,
  safeArchivePath,
  type EpubNativeNav,
  type PdfNativeNav
} from "./native-nav.ts";

const container =
  '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';

function epub(files: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries({
        mimetype: "application/epub+zip",
        "META-INF/container.xml": container,
        ...files
      }).map(([name, text]) => [name, strToU8(text)])
    )
  );
}

const opf = (manifest: string, spineAttributes = "") =>
  `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata/>` +
  `<manifest>${manifest}</manifest><spine${spineAttributes}>` +
  '<itemref idref="c1"/><itemref idref="c2"/></spine></package>';

const nav =
  '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>' +
  '<nav epub:type="landmarks"><ol><li><a href="text/c1.xhtml">Landmark</a></li></ol></nav>' +
  '<nav epub:type="toc"><ol>' +
  '<li><a href="text/c1.xhtml">Part   One</a><ol><li><a href="text/c1.xhtml#ch1">Chapter 1</a></li></ol></li>' +
  '<li><span>Unlinked group</span><ol><li><a href="text/c2.xhtml#s%201">Chapter 2</a></li></ol></li>' +
  '<li><a href="https://example.invalid/x">Outside</a></li>' +
  '<li><a href="../../../etc/passwd">Escape</a></li>' +
  "</ol></nav></body></html>";

const ncx =
  '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>' +
  '<navPoint id="a"><navLabel><text>Part One</text></navLabel><content src="text/c1.xhtml"/>' +
  '<navPoint id="b"><navLabel><text>Chapter 1</text></navLabel><content src="text/c1.xhtml#ch1"/></navPoint></navPoint>' +
  "</navMap></ncx>";

describe("readEpubNativeNavigation", () => {
  it("reads the toc nav, the NCX, what the OPF declares and the spine", () => {
    const result = readEpubNativeNavigation(
      epub({
        "OEBPS/content.opf": opf(
          '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
            '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' +
            '<item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/>' +
            '<item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>',
          ' toc="ncx"'
        ),
        "OEBPS/nav.xhtml": nav,
        "OEBPS/toc.ncx": ncx
      })
    );
    expect(result.declared).toEqual({
      nav: "OEBPS/nav.xhtml",
      ncx: "OEBPS/toc.ncx",
      ncxFromSpineToc: true
    });
    expect(result.nav?.entries).toEqual([
      { title: "Part One", level: 1, href: "OEBPS/text/c1.xhtml" },
      { title: "Chapter 1", level: 2, href: "OEBPS/text/c1.xhtml#ch1" },
      { title: "Unlinked group", level: 1, href: "" },
      { title: "Chapter 2", level: 2, href: "OEBPS/text/c2.xhtml#s%201" },
      { title: "Outside", level: 1, href: "external:https://example.invalid/x" },
      { title: "Escape", level: 1, href: "unsafe:../../../etc/passwd" }
    ]);
    expect(result.ncx?.entries).toEqual([
      { title: "Part One", level: 1, href: "OEBPS/text/c1.xhtml" },
      { title: "Chapter 1", level: 2, href: "OEBPS/text/c1.xhtml#ch1" }
    ]);
    expect(result.spine).toEqual({
      hrefs: ["OEBPS/text/c1.xhtml", "OEBPS/text/c2.xhtml"],
      truncated: 0
    });
  });

  it("finds an NCX by media type when the spine names none, and records a missing nav file", () => {
    const result = readEpubNativeNavigation(
      epub({
        "OEBPS/content.opf": opf(
          '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
            '<item id="n" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' +
            '<item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/>'
        ),
        "OEBPS/toc.ncx": ncx
      })
    );
    expect(result.declared).toEqual({
      nav: "OEBPS/nav.xhtml",
      ncx: "OEBPS/toc.ncx",
      ncxFromSpineToc: false
    });
    expect(result.nav).toBeNull();
    expect(result.warnings.join(" ")).toContain("epub_entry_missing");
    expect(result.ncx?.entries).toHaveLength(2);
    expect(result.spine.hrefs).toEqual(["OEBPS/text/c1.xhtml"]);
  });

  it("reads the self-test book's navigation", () => {
    const result = readEpubNativeNavigation(buildBookEpub());
    expect(result.nav?.entries.map((entry) => [entry.level, entry.title])).toEqual([
      [1, "Part One: Departure"],
      [2, "Chapter 1: The Harbour"],
      [2, "Chapter 2: Open Water"],
      [1, "Part Two: Return"],
      [2, "Chapter 3: The Storm"],
      [2, "Chapter 4: Home Again"]
    ]);
  });

  it("refuses an archive entry that climbs out of the archive", async () => {
    const bytes = zipSync({
      "../evil.txt": strToU8("x"),
      "META-INF/container.xml": strToU8(container)
    });
    expect(await readNativeNavigation("epub", bytes)).toEqual({
      error: "epub_path_traversal_rejected"
    });
    expect(() => safeArchivePath("/etc/passwd")).toThrow("epub_path_traversal_rejected");
    expect(safeArchivePath("OEBPS/./a/../b.xhtml")).toBe("OEBPS/b.xhtml");
  });

  it("records a broken archive as an error instead of throwing", async () => {
    expect(await readNativeNavigation("epub", strToU8("PK not a zip"))).toHaveProperty("error");
  });
});

/** A two-page PDF whose outline has a nested entry and an entry without a destination. */
function outlinePdf(): Uint8Array {
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>";
  objects[2] = "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>";
  objects[3] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>";
  objects[4] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>";
  objects[5] = "<< /Type /Outlines /First 6 0 R /Last 7 0 R /Count 3 >>";
  objects[6] =
    "<< /Title (Introduction) /Parent 5 0 R /Next 7 0 R /Dest [3 0 R /Fit] /First 8 0 R /Last 8 0 R /Count 1 >>";
  objects[7] = "<< /Title (Results) /Parent 5 0 R /Prev 6 0 R /Dest [4 0 R /Fit] >>";
  objects[8] = "<< /Title (No destination) /Parent 6 0 R >>";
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

describe("readNativeNavigation for a PDF", () => {
  it("reads the outline with levels and destination pages, and the page count", async () => {
    const result = (await readNativeNavigation("pdf", outlinePdf())) as PdfNativeNav;
    expect(result.format).toBe("pdf");
    expect(result.pageCount).toBe(2);
    expect(result.outline).toEqual({
      entries: [
        { title: "Introduction", level: 1, page: 1 },
        { title: "No destination", level: 2, page: null },
        { title: "Results", level: 1, page: 2 }
      ],
      truncated: 0
    });
  });

  it("records an unreadable PDF as an error", async () => {
    const result = await readNativeNavigation("pdf", strToU8("%PDF-1.4\nnothing here"));
    expect(result).toHaveProperty("error");
    expect((result as EpubNativeNav).format).toBeUndefined();
  });
});
