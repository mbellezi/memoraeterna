import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { validateDivisionTree, type DocumentDivisionCandidate } from "@app/domain";

import type { MarkdownConversionResult } from "../types.js";
import { bookHeadingRole } from "./book-roles.js";
import {
  detectEpubStructure,
  EPUB_BOOK_LIMITS,
  EPUB_DATE_LINE,
  epubBookHeadingRole,
  epubRangeEnds
} from "./epub.js";
import {
  canonicalHeadingText,
  foldHeadingText,
  markdownHeadingLines,
  stripClosingHeadingHashes
} from "./shared.js";

// Every fixture here is synthetic: no title, author or text of a corpus book.

const limits = EPUB_BOOK_LIMITS;

interface BookOptions {
  title?: string;
  creators?: string[];
  files?: Record<string, string>;
}

function bookEpub(navigationItems: string, options: BookOptions = {}): Uint8Array {
  const files = options.files ?? { "book.xhtml": "" };
  const names = Object.keys(files);
  return zipSync({
    "META-INF/container.xml": strToU8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="EPUB/package.opf"/></rootfiles></container>'
    ),
    "EPUB/package.opf": strToU8(
      [
        '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>',
        options.title ? `<dc:title>${options.title}</dc:title>` : "",
        ...(options.creators ?? []).map((creator) => `<dc:creator>${creator}</dc:creator>`),
        '</metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>',
        ...names.map(
          (name, index) =>
            `<item id="f${index}" href="${name}" media-type="application/xhtml+xml"/>`
        ),
        "</manifest><spine>",
        ...names.map((_, index) => `<itemref idref="f${index}"/>`),
        "</spine></package>"
      ].join("")
    ),
    "EPUB/nav.xhtml": strToU8(
      `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${navigationItems}</ol></nav></body></html>`
    ),
    ...Object.fromEntries(
      Object.entries(files).map(([name, body]) => [
        `EPUB/${name}`,
        strToU8(`<html><body>${body}</body></html>`)
      ])
    )
  });
}

function li(title: string, href: string, children = ""): string {
  return `<li><a href="${href}">${title}</a>${children ? `<ol>${children}</ol>` : ""}</li>`;
}

function md(...blocks: string[]): string {
  return blocks.join("\n\n");
}

function conversion(markdown: string): MarkdownConversionResult {
  return {
    status: "converted",
    markdown,
    contentHash: "b".repeat(64),
    blocks: [],
    assets: [],
    engine: "docling",
    engineVersion: "test",
    profile: "standard",
    options: {},
    warnings: [],
    quality: {},
    metadata: {}
  };
}

function detect(navigation: string, markdown: string, options: BookOptions = {}) {
  return detectEpubStructure(bookEpub(navigation, options), "book", conversion(markdown));
}

function shape(result: { divisions: DocumentDivisionCandidate[] }): string[] {
  return result.divisions.map(
    (division) =>
      `${division.level} ${division.kind}${division.isProcessable ? " P" : ""} ${division.title}`
  );
}

/** Text of exactly `letters` letters, in words of five, as a paragraph of prose. */
function prose(letters: number, word = "abcde"): string {
  const whole = Math.floor(letters / word.length);
  return `${`${word} `.repeat(whole)}${word.slice(0, letters % word.length)}`.trim();
}

/** Sentences (lowercase, distinct per seed) whose words are all distinct from other seeds'. */
function sentence(seed: string, words: number): string {
  return Array.from({ length: words }, (_, index) => `${seed}${index}x`).join(" ");
}

function lettersIn(value: string): number {
  return (value.match(/[\p{Letter}\p{Number}]/gu) ?? []).length;
}

/** Share of the Markdown's letters from `from` on that processable divisions hold. */
function unitCoverage(
  result: { divisions: DocumentDivisionCandidate[] },
  markdown: string,
  from = 0
): number {
  let covered = 0;
  for (const division of result.divisions.filter((candidate) => candidate.isProcessable))
    covered += lettersIn(
      markdown.slice(Math.max(from, division.markdownStart!), Math.max(from, division.markdownEnd!))
    );
  return covered / Math.max(1, lettersIn(markdown.slice(from)));
}

function expectSoundRanges(result: { divisions: DocumentDivisionCandidate[] }, length: number) {
  expect(validateDivisionTree(result.divisions)).toEqual([]);
  const units = result.divisions
    .filter((division) => division.isProcessable)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  let previousEnd = 0;
  for (const unit of units) {
    expect(unit.markdownStart).toBeGreaterThanOrEqual(previousEnd);
    expect(unit.markdownEnd).toBeGreaterThan(unit.markdownStart!);
    expect(unit.markdownEnd).toBeLessThanOrEqual(length);
    previousEnd = unit.markdownEnd!;
  }
}

describe("EPUB book: no body text outside every unit (M1)", () => {
  it("never divides a work by a chronology of date lines clustered at its end", () => {
    const chapters = Array.from({ length: 10 }, (_, index) => [
      `## Do capítulo de nome ${index}`,
      prose(800)
    ]).flat();
    const dates = Array.from({ length: 12 }, (_, index) => [
      `${index + 3} de janeiro de 18${60 + index}.`,
      "Um fato."
    ]).flat();
    const markdown = md("# Capa", "# Obra Inteira", ...chapters, ...dates);
    const result = detect(
      li("Capa", "book.xhtml#c") + li("Obra Inteira", "book.xhtml#o"),
      markdown,
      { title: "Obra Inteira" }
    );

    expect(shape(result)).toEqual(["0 frontmatter Capa", "0 chapter P Obra Inteira"]);
    expect(unitCoverage(result, markdown, markdown.indexOf("# Obra"))).toBeGreaterThan(0.99);
    expectSoundRanges(result, markdown.length);
  });

  it("gives chapter I printed inside a preface its own unit beside the run II, III...", () => {
    const markdown = md(
      "# Ao Leitor",
      prose(900),
      "## I",
      prose(1200),
      "## II",
      prose(1200),
      "## III",
      prose(1200),
      "## IV",
      prose(1200)
    );
    const result = detect(
      ["Ao Leitor", "II", "III", "IV"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      markdown
    );

    expect(shape(result)).toEqual([
      "0 frontmatter Ao Leitor",
      "0 chapter P I",
      "0 chapter P II",
      "0 chapter P III",
      "0 chapter P IV"
    ]);
    const first = result.divisions[1]!;
    expect(first.markdownStart).toBe(markdown.indexOf("## I\n"));
    expect(first.reviewStatus).toBe("proposed");
    expect(first.metadata).toMatchObject({ derivedFrom: "markdown" });
    expectSoundRanges(result, markdown.length);
  });

  it("splits chapter I off a titled entry that holds a long text before it, never nesting the run", () => {
    const build = (lead: number) =>
      md(
        "# A word before",
        prose(lead),
        "## I",
        prose(1200),
        "## II",
        prose(1200),
        "## III",
        prose(1200),
        "# Another story",
        prose(9000)
      );
    const navigation = ["A word before", "II", "III", "Another story"]
      .map((title, index) => li(title, `book.xhtml#e${index}`))
      .join("");

    expect(shape(detect(navigation, build(limits.ownTextFloor)))).toEqual([
      "0 chapter P A word before",
      "0 chapter P I",
      "0 chapter P II",
      "0 chapter P III",
      "0 chapter P Another story"
    ]);
    // Below the floor the titled entry is a story whose sections are numbered.
    expect(shape(detect(navigation, build(limits.ownTextFloor - 1)))).toEqual([
      "0 chapter P A word before",
      "1 subsection II",
      "1 subsection III",
      "0 chapter P Another story"
    ]);
  });

  it("gives the work's text before its first numbered chapter a unit of its own", () => {
    const argument = prose(limits.maxGroupLeadLetters + 200);
    const markdown = md(
      "# Presentation",
      prose(300),
      "# The Novel",
      "## Historical argument",
      argument,
      "# 1",
      prose(4000),
      "# 2",
      prose(4000),
      "# 3",
      prose(4000),
      "# About the work",
      prose(200)
    );
    const result = detect(
      li("Presentation", "book.xhtml#p") +
        li("The Novel", "book.xhtml#n") +
        li("About the work", "book.xhtml#a"),
      markdown,
      { title: "The Novel" }
    );

    expect(shape(result)).toEqual([
      "0 frontmatter Presentation",
      "0 part The Novel",
      "1 chapter P The Novel",
      "1 chapter P 1",
      "1 chapter P 2",
      "1 chapter P 3",
      "0 backmatter About the work"
    ]);
    const lead = result.divisions[2]!;
    expect(lead.metadata).toMatchObject({ derivedFrom: "group-text" });
    expect(lead.markdownStart).toBe(markdown.indexOf("# The Novel\n") + "# The Novel\n".length);
    expect(lead.markdownEnd).toBe(markdown.indexOf("# 1\n"));
    expectSoundRanges(result, markdown.length);
  });

  it("leaves a group's short lead (a title, an epigraph) outside units, and gives a longer one a unit", () => {
    const build = (lead: number) =>
      md("# Part One", prose(lead), "## Chapter 1", prose(2000), "## Chapter 2", prose(2000));
    const navigation = li(
      "Part One",
      "book.xhtml#p",
      li("Chapter 1", "book.xhtml#c1") + li("Chapter 2", "book.xhtml#c2")
    );

    expect(shape(detect(navigation, build(limits.maxGroupLeadLetters)))).toEqual([
      "0 part Part One",
      "1 chapter P Chapter 1",
      "1 chapter P Chapter 2"
    ]);
    expect(shape(detect(navigation, build(limits.maxGroupLeadLetters + 1)))).toEqual([
      "0 part Part One",
      "1 chapter P Part One",
      "1 chapter P Chapter 1",
      "1 chapter P Chapter 2"
    ]);
  });

  it("falls back to the navigation's entries as units when no unit would hold the body", () => {
    const markdown = md(
      "# Preface",
      prose(300),
      "# Scene 1",
      prose(limits.maxGroupLeadLetters + 500),
      "# Scene 2",
      prose(limits.maxGroupLeadLetters + 500)
    );
    const result = detect(
      li("Preface", "book.xhtml#p") +
        li("Scene 1", "book.xhtml#s1") +
        li("Scene 2", "book.xhtml#s2"),
      markdown
    );

    expect(result.warnings).toContain("structure.epub.bookStructureFallback");
    expect(shape(result)).toEqual([
      "0 frontmatter Preface",
      "0 chapter P Scene 1",
      "0 chapter P Scene 2"
    ]);
    expectSoundRanges(result, markdown.length);
  });

  it("keeps a body text segment within maxGroupLeadLetters outside units without falling back", () => {
    const build = (letters: number) =>
      md("# The Storm", prose(3000), "# Scene 1", prose(letters), "# The Calm", prose(3000));
    const navigation =
      li("The Storm", "book.xhtml#c1") +
      li("Scene 1", "book.xhtml#s") +
      li("The Calm", "book.xhtml#c2");

    expect(detect(navigation, build(limits.maxGroupLeadLetters)).warnings).not.toContain(
      "structure.epub.bookStructureFallback"
    );
    expect(detect(navigation, build(limits.maxGroupLeadLetters + 1)).warnings).toContain(
      "structure.epub.bookStructureFallback"
    );
  });

  it("keeps processable ranges apart, in order, inside the Markdown and over the body (generated shapes)", () => {
    const random = mulberry32(20261210);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
    const titles = [
      "Preface",
      "Contents",
      "Notes",
      "Index",
      "Part One",
      "Book Two",
      "Chapter 3",
      "II",
      "III",
      "Scene 1",
      "Poems of love",
      "The Hill",
      "The Sea",
      "Summary",
      "Summary",
      "Generated Book",
      "Letters of a friend",
      "Afterword"
    ] as const;
    for (let sample = 0; sample < 120; sample += 1) {
      const count = 2 + Math.floor(random() * 12);
      const entries: Array<{ title: string; level: number; letters: number; printed: boolean }> =
        [];
      for (let index = 0; index < count; index += 1) {
        const previous = entries.at(-1)?.level ?? 0;
        const level = index === 0 ? 0 : Math.max(0, Math.min(2, previous + pick([-1, 0, 0, 1])));
        entries.push({
          title: pick(titles),
          level,
          letters: pick([0, 0, 120, 600, 1500, 4000]),
          printed: random() < 0.85
        });
      }
      const ownFiles = random() < 0.5;
      const files: Record<string, string> = {};
      const items = entries.map((entry, index) => {
        const file = ownFiles ? `e${index}.xhtml` : "book.xhtml";
        files[file] = ownFiles ? `<p>${sentence(`s${sample}e${index}w`, 12)}</p>` : "";
        return { ...entry, href: ownFiles ? file : `book.xhtml#e${index}` };
      });
      const markdown = md(
        ...items.flatMap((entry, index) => [
          ...(entry.printed ? [`${"#".repeat(entry.level + 1)} ${entry.title}`] : []),
          ...(ownFiles ? [sentence(`s${sample}e${index}w`, 12)] : []),
          ...(entry.letters > 0 ? [prose(entry.letters)] : [])
        ])
      );
      const navigation = nestedItems(items);
      const result = detect(navigation, markdown, {
        title: "Generated Book",
        files: ownFiles ? files : { "book.xhtml": "" }
      });
      expectSoundRanges(result, markdown.length);
      if (result.divisions.length > 0)
        expect(result.divisions.some((division) => division.isProcessable)).toBe(true);
      expect(uncoveredBodySegments(result.divisions, markdown)).toEqual([]);
    }
  });
});

describe("EPUB book: title pages judged by their own size (M2)", () => {
  const stories = (first: string) =>
    md(
      `# ${first}`,
      prose(2000),
      "# The Mirror",
      prose(3000),
      "# Two Arms",
      prose(3000),
      "# Notes",
      prose(1500)
    );
  const storyNavigation = (first: string) =>
    li(first, "book.xhtml#s1") +
    li("The Mirror", "book.xhtml#s2") +
    li("Two Arms", "book.xhtml#s3") +
    li("Notes", "book.xhtml#n");

  it("keeps a story named like its collection as a unit", () => {
    const result = detect(storyNavigation("The Fortune Teller"), stories("The Fortune Teller"), {
      title: "The Fortune Teller and other stories"
    });

    expect(shape(result)).toEqual([
      "0 chapter P The Fortune Teller",
      "0 chapter P The Mirror",
      "0 chapter P Two Arms",
      "0 backmatter Notes"
    ]);
  });

  it("keeps a critical edition's work, titled as the book, as a unit and never ends without one", () => {
    const markdown = md(
      "# Introdução",
      prose(4000),
      "# The Letter of the Scribe",
      prose(2000),
      "# Notas",
      prose(4000)
    );
    const result = detect(
      li("Introdução", "book.xhtml#i") +
        li("The Letter of the Scribe", "book.xhtml#c") +
        li("Notas", "book.xhtml#n"),
      markdown,
      { title: "The Letter of the Scribe" }
    );

    expect(shape(result)).toEqual([
      "0 frontmatter Introdução",
      "0 chapter P The Letter of the Scribe",
      "0 backmatter Notas"
    ]);
  });

  it("reads the book's title over less than ownTextFloor letters of prose as its title page", () => {
    const build = (letters: number) =>
      md("# The Book", prose(letters), "# The Storm", prose(3000), "# The Calm", prose(3000));
    const navigation =
      li("The Book", "book.xhtml#t") +
      li("The Storm", "book.xhtml#c1") +
      li("The Calm", "book.xhtml#c2");

    expect(
      shape(detect(navigation, build(limits.ownTextFloor - 1), { title: "The Book" }))[0]
    ).toBe("0 frontmatter The Book");
    expect(shape(detect(navigation, build(limits.ownTextFloor), { title: "The Book" }))[0]).toBe(
      "0 chapter P The Book"
    );
  });

  it("never counts a title page's contents links, table rows or headings as its text", () => {
    const links = Array.from(
      { length: 60 },
      (_, index) => `- [Chapter number ${index}](c${index}_chapter_number.xhtml)`
    ).join("\n");
    const markdown = md(
      "## The Book",
      "### An Author",
      "##### Exported on a day",
      prose(100),
      links,
      "| [One](c1.xhtml) | [Two](c2.xhtml) |",
      "# Chapter One",
      prose(3000),
      "# Chapter Two",
      prose(3000)
    );
    const result = detect(
      li("The Book", "t.xhtml") + li("Chapter One", "c1.xhtml") + li("Chapter Two", "c2.xhtml"),
      markdown,
      { title: "The Book", files: { "t.xhtml": "", "c1.xhtml": "", "c2.xhtml": "" } }
    );

    expect(shape(result)[0]).toBe("0 frontmatter The Book");
  });

  it("makes the entries units, with a warning, when every one is matter by name", () => {
    const markdown = md(
      "# Preface",
      prose(3000),
      "# Foreword",
      prose(3000),
      "# Notes",
      prose(4000)
    );
    const result = detect(
      li("Preface", "book.xhtml#p") + li("Foreword", "book.xhtml#f") + li("Notes", "book.xhtml#n"),
      markdown
    );

    expect(result.warnings).toContain("structure.epub.bookStructureFallback");
    expect(result.divisions.filter((division) => division.isProcessable)).toHaveLength(3);
    expectSoundRanges(result, markdown.length);
  });

  it("reads matter by name that holds most of the book as the work", () => {
    const markdown = md("# Introduction", prose(9000), "# Appendix", prose(3000));
    const result = detect(
      li("Introduction", "book.xhtml#i") + li("Appendix", "book.xhtml#a"),
      markdown
    );

    expect(shape(result)).toEqual(["0 chapter P Introduction", "0 appendix P Appendix"]);
  });
});

describe("EPUB book: repeated titles and page locators (M3)", () => {
  it("keeps a navigation whose entries repeat one legitimate title, one file each", () => {
    const sonnets = Array.from({ length: 10 }, (_, index) => `s${index}.xhtml`);
    const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
    const markdown = md(
      "# Prefácio",
      prose(800),
      ...sonnets.flatMap((_, index) => [`## Soneto ${roman[index]}`, sentence(`v${index}w`, 30)])
    );
    const result = detect(
      li("Prefácio", "p.xhtml") + sonnets.map((file) => li("Soneto", file)).join(""),
      markdown,
      {
        files: {
          "p.xhtml": "",
          ...Object.fromEntries(
            sonnets.map((file, index) => [
              file,
              `<h2>Soneto ${roman[index]}</h2><p>${sentence(`v${index}w`, 30)}</p>`
            ])
          )
        }
      }
    );

    expect(result.warnings).not.toContain("structure.epub.navigationUnusable");
    const units = result.divisions.filter((division) => division.isProcessable);
    expect(units).toHaveLength(10);
    expect(units.map((unit) => unit.markdownStart)).toEqual(
      roman.map((numeral) => markdown.indexOf(`## Soneto ${numeral}\n`))
    );
  });

  it("never lets entries that point at different files collapse onto one heading", () => {
    const markdown = md(
      "## Ode to the sea",
      prose(1500),
      "## Sonnet",
      prose(600),
      "## Sonnet",
      prose(600),
      "## Sonnet",
      prose(600)
    );
    const files = ["o.xhtml", "a.xhtml", "b.xhtml", "c.xhtml"];
    const result = detect(
      li("Ode to the sea", "o.xhtml") +
        files
          .slice(1)
          .map((file) => li("Sonnet", file))
          .join(""),
      markdown,
      { files: Object.fromEntries(files.map((file) => [file, ""])) }
    );

    const starts = result.divisions.map((division) => division.markdownStart);
    expect(new Set(starts).size).toBe(4);
    expect(result.divisions[0]!.markdownEnd).toBe(markdown.indexOf("## Sonnet"));
    expect(result.warnings).not.toContain("structure.epub.overlappingProcessableDivision");
  });

  it("gives a page-locator navigation up to the Markdown only when that yields minFallbackUnits units", () => {
    const pages = Array.from({ length: 6 }, (_, index) => `page-${index + 1}.xhtml`);
    const navigation = pages.map((page) => li("Introduction", page)).join("");
    const files = Object.fromEntries(pages.map((page) => [page, ""]));
    const chapters = (count: number) =>
      md(
        ...Array.from({ length: count }, (_, index) => [
          `# Chapter ${index + 1}`,
          prose(2000)
        ]).flat()
      );

    expect(limits.minFallbackUnits).toBe(2);
    const enough = detect(navigation, chapters(2), { files });
    expect(enough.warnings).toContain("structure.epub.navigationUnusable");
    expect(shape(enough)).toEqual(["0 chapter P Chapter 1", "0 chapter P Chapter 2"]);
    // The navigation stays; here it places nothing, so nothing is proposed.
    const tooFew = detect(navigation, chapters(1), { files });
    expect(tooFew.warnings).toEqual(
      expect.arrayContaining([
        "structure.epub.navigationPageLocators",
        "structure.epub.noReliableDivisions"
      ])
    );
    expect(tooFew.divisions).toEqual([]);
  });

  it("retitles page locators from their files' first heading and merges continuation pages", () => {
    const files: Record<string, string> = {
      "p1.xhtml": `<h1>Opening words</h1><p>${sentence("a", 20)}</p>`,
      "p2.xhtml": `<p>${sentence("b", 20)}</p>`,
      "p3.xhtml": `<h1>Second movement</h1><p>${sentence("c", 20)}</p>`,
      "p4.xhtml": `<p>${sentence("d", 20)}</p>`
    };
    const markdown = md(
      "## Opening words",
      sentence("a", 20),
      sentence("b", 20),
      "## Second movement",
      sentence("c", 20),
      sentence("d", 20)
    );
    const result = detect(
      Object.keys(files)
        .map((file) => li("Text", file))
        .join(""),
      markdown,
      { files }
    );

    expect(shape(result)).toEqual(["0 chapter P Opening words", "0 chapter P Second movement"]);
    expect(result.divisions[0]!.metadata).toMatchObject({ titleFrom: "file-heading" });
    expect(result.divisions[0]!.markdownEnd).toBe(markdown.indexOf("## Second movement"));
  });

  it("keeps untitled pieces apart, located by their files' text", () => {
    const files = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [
        `u${index}.xhtml`,
        `<p>${sentence(`u${index}w`, 16)}</p>`
      ])
    );
    const markdown = md(...Array.from({ length: 5 }, (_, index) => sentence(`u${index}w`, 16)));
    const result = detect(
      Object.keys(files)
        .map((file) => li("Untitled", file))
        .join(""),
      markdown,
      { files }
    );

    expect(result.divisions.filter((division) => division.isProcessable)).toHaveLength(5);
  });

  it("reads a navigation as page locators only past pageLocatorShare and pageLocatorMinEntries", () => {
    const chapters = md("# Chapter 1", prose(2000), "# Chapter 2", prose(2000));
    const navigation = (repeated: number, total: number) => {
      const titles = Array.from({ length: total }, (_, index) =>
        index < repeated ? "Introduction" : `Other ${index}`
      );
      const files = Object.fromEntries(titles.map((_, index) => [`f${index}.xhtml`, ""]));
      return { items: titles.map((title, index) => li(title, `f${index}.xhtml`)).join(""), files };
    };
    const unusable = (repeated: number, total: number) => {
      const { items, files } = navigation(repeated, total);
      return detect(items, chapters, { files }).warnings.includes(
        "structure.epub.navigationUnusable"
      );
    };

    expect(limits.pageLocatorShare).toBe(0.5);
    expect(unusable(4, 8)).toBe(false);
    expect(unusable(5, 8)).toBe(true);
    expect(unusable(limits.pageLocatorMinEntries - 1, limits.pageLocatorMinEntries - 1)).toBe(
      false
    );
    expect(unusable(limits.pageLocatorMinEntries, limits.pageLocatorMinEntries)).toBe(true);
  });
});

describe("EPUB book: linear cost on hostile sizes (M4, N3)", () => {
  it("stays fast on thousands of entries alternating two titles over a large Markdown", () => {
    const entries = 2_000;
    const markdown = `# Alpha chapter\n\n${prose(800_000).replace(/(.{120}) /g, "$1\n")}\n\n# Beta chapter\n\n${prose(200)}`;
    const navigation = Array.from({ length: entries }, (_, index) =>
      li(index % 2 === 0 ? "Alpha chapter" : "Beta chapter", `book.xhtml#e${index}`)
    ).join("");
    const started = performance.now();
    const result = detect(navigation, markdown);
    expect(performance.now() - started).toBeLessThan(4_000);
    expectSoundRanges(result, markdown.length);
  });

  it("stays fast on thousands of distinct and bare-ordinal entries over a large Markdown", () => {
    const entries = 3_000;
    const blocks: string[] = [];
    const items: string[] = [];
    for (let index = 0; index < entries; index += 1) {
      const title =
        index % 3 === 0 ? String((index % 900) + 1) : `Entry number ${index} of the book`;
      items.push(li(title, `book.xhtml#e${index}`));
      blocks.push(`## ${title}`, index % 3 === 0 ? "A TITLE LINE OF CAPITALS" : "", prose(600));
    }
    const markdown = md(...blocks);
    const started = performance.now();
    const result = detect(items.join(""), markdown);
    expect(performance.now() - started).toBeLessThan(6_000);
    expectSoundRanges(result, markdown.length);
  });

  it("reads heading lines exactly as the old pattern did, in linear time", () => {
    const old = (markdown: string) =>
      [...markdown.matchAll(/^(#{1,6})[ \t]+(.+?)\s*$/gm)].map((match) =>
        [match.index, match.index + match[0].length, match[1]!.length, match[2]].join("|")
      );
    const now = (markdown: string) =>
      markdownHeadingLines(markdown).map((heading) =>
        [heading.offset, heading.end, heading.depth, heading.title].join("|")
      );
    const random = mulberry32(7);
    const pieces = ["#", "##", "#######", " ", "\t", "\n", "\r", " ", " ", "a", "Bé", "#x", " #"];
    for (let sample = 0; sample < 3_000; sample += 1) {
      const length = 1 + Math.floor(random() * 24);
      const value = Array.from(
        { length },
        () => pieces[Math.floor(random() * pieces.length)]!
      ).join("");
      expect(now(value)).toEqual(old(value));
      for (const heading of markdownHeadingLines(value))
        expect(stripClosingHeadingHashes(heading.title)).toBe(
          heading.title.replace(/[ \t]+#+[ \t]*$/, "")
        );
    }
    const hostile = `# A${" ".repeat(40_000)}B\n\n# C ${" ".repeat(40_000)}#`;
    const started = performance.now();
    expect(markdownHeadingLines(hostile)).toHaveLength(2);
    expect(stripClosingHeadingHashes(`A${" \t".repeat(20_000)}x#`)).toBe(
      `A${" \t".repeat(20_000)}x#`
    );
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("finds each range's next start and its boundary as a quadratic scan does", () => {
    const random = mulberry32(11);
    for (let sample = 0; sample < 300; sample += 1) {
      const count = Math.floor(random() * 30);
      const starts = Array.from({ length: count }, () =>
        random() < 0.2 ? undefined : Math.floor(random() * 20)
      );
      const levels = Array.from({ length: count }, () => Math.floor(random() * 3));
      const expected = starts.map((start, position) => {
        if (start === undefined) return [undefined, undefined];
        let next: number | undefined;
        let boundary: number | undefined;
        for (let later = position + 1; later < count; later += 1) {
          const candidate = starts[later];
          if (candidate === undefined || candidate <= start) continue;
          next ??= candidate;
          if (levels[later]! <= levels[position]!) {
            boundary = candidate;
            break;
          }
        }
        return [next, boundary];
      });
      const ranges = epubRangeEnds(starts, levels);
      expect(
        starts.map((_, position) => [ranges.next[position], ranges.boundary[position]])
      ).toEqual(expected);
    }
  });
});

describe("EPUB book: the review's SHOULD-FIX rules (S1-S7)", () => {
  const numbered = (count: number, letters = 2000) =>
    Array.from({ length: count }, (_, index) => [
      `## ${["I", "II", "III", "IV"][index]}`,
      prose(letters)
    ]).flat();

  it("S1: never divides a long story among other stories by its numbered sections", () => {
    const markdown = md(
      "# The Alienist",
      ...numbered(3, 4000),
      "# The Medallion",
      prose(3000),
      "# The Fortune Teller",
      prose(3000)
    );
    const result = detect(
      li("The Alienist", "book.xhtml#a") +
        li("The Medallion", "book.xhtml#m") +
        li("The Fortune Teller", "book.xhtml#f"),
      markdown
    );

    expect(shape(result)).toEqual([
      "0 chapter P The Alienist",
      "0 chapter P The Medallion",
      "0 chapter P The Fortune Teller"
    ]);
  });

  it("S1: never derives chapters from a numbered block of notes at the work's end", () => {
    const markdown = md(
      "# The Work",
      prose(20000),
      "## 1.",
      "A note.",
      "## 2.",
      "A note.",
      "## 3.",
      "A note."
    );
    const result = detect(li("The Work", "book.xhtml#w"), markdown, { title: "The Work" });

    expect(shape(result)).toEqual(["0 chapter P The Work"]);
  });

  it("S1: derives the chapters of the work itself among at most maxWorkBodyEntries body entries", () => {
    const build = (others: number) =>
      md(
        "# The Long Tale",
        "# 1",
        prose(6000),
        "# 2",
        prose(6000),
        "# 3",
        prose(6000),
        ...Array.from({ length: others }, (_, index) => [
          `# Another tale ${index}`,
          prose(300)
        ]).flat()
      );
    const navigation = (others: number) =>
      li("The Long Tale", "book.xhtml#t") +
      Array.from({ length: others }, (_, index) =>
        li(`Another tale ${index}`, `book.xhtml#a${index}`)
      ).join("");
    const derived = (others: number) =>
      detect(navigation(others), build(others)).divisions.some(
        (division) => division.metadata.derivedFrom === "markdown"
      );

    expect(limits.maxWorkBodyEntries).toBe(2);
    expect(derived(1)).toBe(true);
    expect(derived(2)).toBe(false);
  });

  it("S2: never cuts a poem whose heading and opening line a preface quotes", () => {
    const poem = Array.from({ length: 12 }, (_, line) => sentence(`p${line}w`, 6));
    const markdown = md(
      "# Prefácio",
      prose(400),
      "Night Sonnet",
      poem[0]!,
      prose(400),
      "## Night Sonnet",
      ...poem
    );
    const result = detect(li("Prefácio", "pref.xhtml") + li("A Poem", "poem.xhtml"), markdown, {
      files: {
        "pref.xhtml": "",
        "poem.xhtml": `<h2>Night Sonnet</h2>${poem.map((line) => `<p>${line}</p>`).join("")}`
      }
    });

    expect(result.divisions[1]!.markdownStart).toBe(markdown.indexOf("## Night Sonnet"));
  });

  it("S2: places the articles of a periodical by the text of the files they own", () => {
    const article = (seed: string) => sentence(seed, 40);
    const markdown = md("# Issue", prose(200), article("a"), article("b"));
    const epub = bookEpub(li("Unprinted one", "a.xhtml") + li("Unprinted two", "b.xhtml"), {
      files: { "a.xhtml": `<p>${article("a")}</p>`, "b.xhtml": `<p>${article("b")}</p>` }
    });
    const result = detectEpubStructure(epub, "periodical", conversion(markdown));

    expect(result.divisions.map((division) => division.markdownStart)).toEqual([
      markdown.indexOf(article("a")),
      markdown.indexOf(article("b"))
    ]);
  });

  it("S3: never drops a leading part heading the package does not name", () => {
    const markdown = md(
      "# LIVRO PRIMEIRO",
      "## Capítulo I",
      prose(2000),
      "## Capítulo II",
      prose(2000),
      "# LIVRO SEGUNDO",
      "## Capítulo III",
      prose(2000)
    );
    const result = detect(
      ["LIVRO PRIMEIRO", "Capítulo I", "Capítulo II", "LIVRO SEGUNDO", "Capítulo III"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      markdown,
      { title: "A Romance" }
    );

    expect(shape(result)).toEqual([
      "0 part LIVRO PRIMEIRO",
      "1 chapter P Capítulo I",
      "1 chapter P Capítulo II",
      "0 part LIVRO SEGUNDO",
      "1 chapter P Capítulo III"
    ]);
  });

  it("S3: keeps files of one paragraph each whose titles are not printed", () => {
    const paragraphs = Array.from({ length: 5 }, (_, index) => sentence(`q${index}w`, 30));
    const files = Object.fromEntries(
      paragraphs.map((text, index) => [`q${index}.xhtml`, `<p>${text}</p>`])
    );
    const result = detect(
      paragraphs.map((_, index) => li(`Thought ${index}`, `q${index}.xhtml`)).join(""),
      md(...paragraphs),
      { files }
    );

    expect(result.divisions.filter((division) => division.isProcessable)).toHaveLength(5);
  });

  it("S3: drops the title, author and byline lines the package names, and closing marks without text", () => {
    const markdown = md(
      "# The Story",
      "### POR",
      "### Ann Writer",
      "## The Beginning",
      prose(3000),
      "## The End of It",
      prose(3000),
      "## FIM"
    );
    const result = detect(
      ["The Story", "POR", "Ann Writer", "The Beginning", "The End of It", "FIM"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      markdown,
      { title: "The Story", creators: ["Writer, Ann, 1900-1980"] }
    );

    expect(shape(result)).toEqual(["0 chapter P The Beginning", "0 chapter P The End of It"]);
    // An entry the package does not name stays, and a closing mark with text is text.
    const kept = detect(
      ["A Dedication Line", "The Beginning", "FIM"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      md("# A Dedication Line", "## The Beginning", prose(3000), "## FIM", prose(100)),
      { title: "The Story" }
    );
    expect(shape(kept).map((row) => row.split(" ").slice(-1)[0])).toEqual([
      "Line",
      "Beginning",
      "FIM"
    ]);
  });

  it("S4: reads a collection word as a group only where its sectioned siblings are so named too", () => {
    const chapter = (title: string, index: number) =>
      li(
        title,
        `book.xhtml#c${index}`,
        li("The opening", `book.xhtml#c${index}a`) + li("The closing", `book.xhtml#c${index}b`)
      );
    const markdown = (titles: string[]) =>
      md(
        ...titles.flatMap((title) => [
          `# ${title}`,
          "## The opening",
          prose(1500),
          "## The closing",
          prose(1500)
        ])
      );
    const titles = ["The Meeting", "Cartas na mesa", "The Parting"];

    expect(shape(detect(titles.map(chapter).join(""), markdown(titles)))).toEqual([
      "0 chapter P The Meeting",
      "1 subsection The opening",
      "1 subsection The closing",
      "0 chapter P Cartas na mesa",
      "1 subsection The opening",
      "1 subsection The closing",
      "0 chapter P The Parting",
      "1 subsection The opening",
      "1 subsection The closing"
    ]);
    const qualified = ["The Meeting", "Contos da carochinha", "The Parting"];
    expect(shape(detect(qualified.map(chapter).join(""), markdown(qualified)))[3]).toBe(
      "0 chapter P Contos da carochinha"
    );
    const groups = ["Poems of love", "Poems of night"];
    expect(shape(detect(groups.map(chapter).join(""), markdown(groups)))).toEqual([
      "0 part Poems of love",
      "1 chapter P The opening",
      "1 chapter P The closing",
      "0 part Poems of night",
      "1 chapter P The opening",
      "1 chapter P The closing"
    ]);
  });

  it("S5: keeps the entries before a contents list printed at the end as units", () => {
    const markdown = md(
      "# A Partida",
      prose(3000),
      "# O Mar",
      prose(3000),
      "# O Regresso",
      prose(3000),
      "# Sumário",
      "A Partida, O Mar, O Regresso."
    );
    const result = detect(
      ["A Partida", "O Mar", "O Regresso", "Sumário"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      markdown
    );

    expect(shape(result)).toEqual([
      "0 chapter P A Partida",
      "0 chapter P O Mar",
      "0 chapter P O Regresso",
      "0 backmatter Sumário"
    ]);
    // Before any text, a contents list still makes the entries ahead of it front matter.
    const front = detect(
      ["Cover", "Sumário", "A Partida"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      md("# Cover", "# Sumário", "A Partida.", "# A Partida", prose(3000))
    );
    expect(shape(front)).toEqual([
      "0 frontmatter Cover",
      "0 frontmatter Sumário",
      "0 chapter P A Partida"
    ]);
  });

  it("S6: proposes derived divisions with lower confidence and marks where titles and starts came from", () => {
    const markdown = md("# The Novel", "# 1", prose(4000), "# 2", prose(4000), "# 3", prose(4000));
    const novel = detect(li("The Novel", "book.xhtml#n"), markdown, { title: "The Novel" });
    const derived = novel.divisions.filter(
      (division) => division.metadata.derivedFrom === "markdown"
    );
    expect(derived).toHaveLength(3);
    for (const division of derived) {
      expect(division.reviewStatus).toBe("proposed");
      expect(division.confidence).toBe(limits.derivedConfidence);
      expect(division.confidence).toBeLessThan(novel.divisions[0]!.confidence);
    }

    const completed = detect(
      li("II", "book.xhtml#2") + li("III", "book.xhtml#3"),
      md("## II", "TORRENT OF MADMEN", prose(2000), "## III", prose(2000))
    );
    expect(completed.divisions[0]!.title).toBe("II: TORRENT OF MADMEN");
    expect(completed.divisions[0]!.metadata).toMatchObject({ titleFrom: "markdown" });
    expect(completed.divisions[1]!.metadata.titleFrom).toBeUndefined();

    // A part the Markdown does not print starts at its first chapter: inherited, not found.
    const inherited = detect(
      li(
        "Unprinted part",
        "book.xhtml#p",
        li("The Storm", "book.xhtml#s") + li("The Calm", "book.xhtml#c")
      ),
      md("## The Storm", prose(2000), "## The Calm", prose(2000))
    );
    const part = inherited.divisions[0]!;
    expect(part.markdownStart).toBe(0);
    expect(part.metadata).toMatchObject({ markdownAligned: false, startFrom: "first-child" });
    expect(part.evidence.map((evidence) => evidence.kind)).toEqual(["native-navigation"]);
    expect(inherited.divisions[1]!.evidence.map((evidence) => evidence.kind)).toEqual([
      "native-navigation",
      "heading-alignment"
    ]);
  });

  it("S6: never completes a title from a dateline or a salutation, nor from a lowercase line", () => {
    const result = detect(
      ["I", "II", "III", "IV", "V"].map((title) => li(title, `book.xhtml#${title}`)).join(""),
      md(
        "## I",
        "LISBOA, 3 DE MAIO DE 1890.",
        prose(1000),
        "## II",
        "MEU CARO AMIGO,",
        prose(1000),
        "## III",
        "THE MARCH OF TIME",
        prose(1000),
        "## IV",
        "Ordinary sentence of the text",
        prose(1000),
        "## V",
        "PARIS, 1889",
        prose(1000)
      )
    );

    expect(result.divisions.map((division) => division.title)).toEqual([
      "I",
      "II",
      "III: THE MARCH OF TIME",
      "IV",
      "V"
    ]);
  });

  it("S7: derives ids from the parent entry, an ordinal and the title, never from an offset", () => {
    const build = (preamble: number) =>
      md(
        "# The Novel",
        prose(preamble),
        "# 1",
        prose(4000),
        "# 2",
        prose(4000),
        "# 3",
        prose(4000)
      );
    const ids = (preamble: number) =>
      detect(li("The Novel", "book.xhtml#n"), build(preamble), {
        title: "The Novel"
      }).divisions.map((division) => division.id);

    const before = ids(10);
    const after = ids(400);
    expect(after).toEqual(before);
    expect(new Set(before).size).toBe(before.length);

    // Divisions read from the Markdown alone keep their ids when the text moves too.
    const pages = Array.from({ length: 5 }, (_, index) => `page-${index}.xhtml`);
    const fallbackIds = (preamble: number) =>
      detect(
        pages.map((page) => li("Introduction", page)).join(""),
        md(prose(preamble), "# Chapter 1", prose(2000), "# Chapter 2", prose(2000)),
        { files: Object.fromEntries(pages.map((page) => [page, ""])) }
      ).divisions.map((division) => division.id);
    expect(fallbackIds(400)).toEqual(fallbackIds(10));
  });
});

describe("EPUB book lexicon (N1)", () => {
  it("names parts, chapters and scenes by ordinal words, never titles that merely start alike", () => {
    const roles = (titles: string[]) => titles.map((title) => epubBookHeadingRole(title));

    expect(roles(["Capítulo Primeiro", "Chapter the Third", "Act the First"])).toEqual([
      "chapter",
      "chapter",
      "chapter"
    ]);
    expect(roles(["Cena Segunda", "Scene the Second"])).toEqual(["subsection", "subsection"]);
    expect(
      roles([
        "Livro Primeiro",
        "Parte Primeira",
        "Book the First",
        "Tomo II",
        "Volume 3",
        "Vol. IV"
      ])
    ).toEqual(["part", "part", "part", "part", "part", "part"]);
    expect(
      roles([
        "Volume of water",
        "Tomo",
        "Book of Job",
        "Cena de crime",
        "Capítulo de uma vida",
        "Livro aberto"
      ])
    ).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown", "unknown"]);
  });

  it("names Ao leitor, Nota prévia, Proêmio, Errata, Cronologia and Table des matières as matter", () => {
    for (const title of [
      "Ao leitor",
      "Aos leitores",
      "Nota prévia",
      "Proêmio",
      "Prefação",
      "Errata",
      "Cronologia",
      "Table des matières"
    ])
      expect([title, epubBookHeadingRole(title)]).toEqual([title, "frontmatter"]);
    for (const title of [
      "Leitor",
      "Erratas da vida",
      "Cronologias",
      "Table des vins",
      "Nota",
      "Proemios"
    ])
      expect([title, epubBookHeadingRole(title)]).toEqual([title, "unknown"]);
  });

  it("places errata, chronologies and contents lists after the first unit at the back", () => {
    const result = detect(
      ["Cronologia", "The Storm", "The Calm", "Errata", "Table des matières"]
        .map((title, index) => li(title, `book.xhtml#e${index}`))
        .join(""),
      md(
        "# Cronologia",
        prose(400),
        "# The Storm",
        prose(3000),
        "# The Calm",
        prose(3000),
        "# Errata",
        prose(100),
        "# Table des matières",
        prose(100)
      )
    );

    expect(shape(result)).toEqual([
      "0 frontmatter Cronologia",
      "0 chapter P The Storm",
      "0 chapter P The Calm",
      "0 backmatter Errata",
      "0 backmatter Table des matières"
    ]);
  });

  it("builds the lexicon from word lists matching exactly what v3 matched, plus the N1 additions", () => {
    const v3Role = (title: string) => {
      const role = bookHeadingRole(title);
      if (role !== "unknown") return role;
      const normalized = canonicalHeadingText(title);
      if (V3_PATTERNS.front.test(normalized)) return "frontmatter";
      if (V3_PATTERNS.back.test(normalized)) return "backmatter";
      if (V3_PATTERNS.act.test(normalized)) return "chapter";
      if (V3_PATTERNS.scene.test(normalized)) return "subsection";
      return "unknown";
    };
    const additions = new Map<string, string>([
      ["Ao leitor", "frontmatter"],
      ["Aos leitores", "frontmatter"],
      ["Nota prévia", "frontmatter"],
      ["Proêmio", "frontmatter"],
      ["Prefação", "frontmatter"],
      ["Errata", "frontmatter"],
      ["Cronologia", "frontmatter"],
      ["Chronology", "frontmatter"],
      ["Table des matières", "frontmatter"],
      ["Capítulo Primeiro", "chapter"],
      ["Act the First", "chapter"],
      ["Cena Segunda", "subsection"],
      ["Livro Primeiro", "part"],
      ["Book the First", "part"],
      ["Tomo II", "part"],
      ["Volume 3", "part"]
    ]);
    const words = [
      ...V3_PATTERNS.front.source.split(/[|()?:^$\\]+/),
      ...V3_PATTERNS.back.source.split(/[|()?:^$\\]+/),
      "Act 1",
      "Act IV",
      "Acto primeiro",
      "Second act",
      "Erster Aufzug",
      "Scene 3",
      "Cena primeira",
      "Escena unica",
      "Editor's note",
      "Nota da editora",
      "About",
      "Sobre o livro",
      "The full Project Gutenberg License",
      "Title",
      "Titulo",
      "Notes",
      "Chapter 4",
      "The Storm",
      "Of Truth",
      "Act of faith",
      "Scene of the crime",
      "About time",
      "Titles and names",
      ...additions.keys()
    ].filter((word) => word.trim().length > 1);
    for (const word of words) {
      const expected = additions.get(word) ?? v3Role(word);
      expect([word, epubBookHeadingRole(word)]).toEqual([word, expected]);
    }
  });

  it("reads pt weekdays with a hyphen, 1.º, old spellings and abbreviated months as dates", () => {
    const date = (line: string) => EPUB_DATE_LINE.test(foldHeadingText(line));
    for (const line of [
      "Segunda-feira, 3 de março",
      "1.º de Maio",
      "1.ª de Maio",
      "3 Sept. 1890",
      "Jan. 5",
      "9 de Septembro.",
      "Sexta-feira 3 de abril"
    ])
      expect([line, date(line)]).toEqual([line, true]);
    for (const line of [
      "Segunda-feira",
      "1.º lugar",
      "3 set of rules",
      "2 out of 3",
      "Sept 3",
      "3 marcos de pedra"
    ])
      expect([line, date(line)]).toEqual([line, false]);
    // Every date line v3 read is still read.
    for (const line of [
      "9 de Janeiro.",
      "March 3rd",
      "3 March 1890",
      "1o de maio",
      "Lundi, 3 mars",
      "12 de dezembro de 1888"
    ]) {
      expect(V3_DATE_LINE.test(foldHeadingText(line))).toBe(true);
      expect([line, date(line)]).toEqual([line, true]);
    }
  });
});

describe("EPUB book limits: both sides of every cut-off (N2)", () => {
  it("maxTitleLineLength: drops a title line the package names only up to that length", () => {
    const run = (length: number) => {
      const title = `T${"t".repeat(length - 1)}`;
      return shape(
        detect(
          li(title, "book.xhtml#t") + li("The Storm", "book.xhtml#s"),
          md(`# ${title}`, "# The Storm", prose(3000)),
          { title }
        )
      );
    };

    expect(run(limits.maxTitleLineLength)).toEqual(["0 chapter P The Storm"]);
    expect(run(limits.maxTitleLineLength + 1)).toHaveLength(2);
  });

  it("maxLineLength: completes an ordinal's title only within that many blank characters", () => {
    const run = (blank: number) =>
      detect(
        li("II", "book.xhtml#2") + li("III", "book.xhtml#3"),
        `## II\n${"\n".repeat(blank - 1)}TORRENT OF MADMEN\n\n${prose(2000)}\n\n## III\n\n${prose(2000)}`
      ).divisions[0]!.title;

    expect(run(limits.maxLineLength)).toBe("II: TORRENT OF MADMEN");
    expect(run(limits.maxLineLength + 1)).toBe("II");
  });

  it("min/maxCompletedTitleLength: takes a title line of that many characters only", () => {
    const run = (line: string) =>
      detect(
        li("II", "book.xhtml#2") + li("III", "book.xhtml#3"),
        md("## II", line, prose(2000), "## III", prose(2000))
      ).divisions[0]!.title;

    expect(run("A".repeat(limits.minCompletedTitleLength))).toBe(
      `II: ${"A".repeat(limits.minCompletedTitleLength)}`
    );
    expect(run("A".repeat(limits.minCompletedTitleLength - 1))).toBe("II");
    expect(run("A".repeat(limits.maxCompletedTitleLength))).toBe(
      `II: ${"A".repeat(limits.maxCompletedTitleLength)}`
    );
    expect(run("A".repeat(limits.maxCompletedTitleLength + 1))).toBe("II");
  });

  it("dominantShare: divides only an entry that spans that share of the book", () => {
    const novel = md("# The Novel", "# 1", prose(3000), "# 2", prose(3000), "# 3", prose(3000));
    const about = `\n\n# About\n\n${prose(300)}`;
    const head = "# Presentation\n\n";
    const span = novel.length + 2;
    const run = (filler: number) => {
      const markdown = `${head}${"x".repeat(filler)}\n\n${novel}${about}`;
      return detect(
        li("Presentation", "book.xhtml#p") +
          li("The Novel", "book.xhtml#n") +
          li("About", "book.xhtml#a"),
        markdown,
        { title: "The Novel" }
      ).divisions.some((division) => division.metadata.derivedFrom === "markdown");
    };
    // The novel spans `span` characters of `head + filler + 2 + span + about`.
    const exact =
      Math.floor(span / limits.dominantShare) - span - about.length + 2 - head.length - 2;

    expect(run(exact)).toBe(true);
    expect(run(exact + 1)).toBe(false);
  });

  it("minDerivedMarkers: needs that many numbered headings", () => {
    const run = (count: number) =>
      detect(
        li("The Novel", "book.xhtml#n"),
        md(
          "# The Novel",
          ...Array.from({ length: count }, (_, index) => [`# ${index + 1}`, prose(3000)]).flat()
        ),
        { title: "The Novel" }
      ).divisions.length;

    expect(run(limits.minDerivedMarkers)).toBe(limits.minDerivedMarkers + 1);
    expect(run(limits.minDerivedMarkers - 1)).toBe(1);
  });

  it("minDiaryDates: reads an entry as a diary with that many date lines spread through it, under its years", () => {
    const run = (dates: number) =>
      detect(
        li("The Diary", "book.xhtml#d"),
        md(
          "# The Diary",
          "## 1888",
          ...Array.from({ length: dates }, (_, index) => [
            `${index + 1} de Janeiro.`,
            prose(800)
          ]).flat()
        ),
        { title: "The Diary" }
      );

    const diary = run(limits.minDiaryDates);
    expect(shape(diary).slice(0, 3)).toEqual([
      "0 part The Diary",
      "1 part 1888",
      "2 chapter P 1 de Janeiro."
    ]);
    expect(diary.divisions.filter((division) => division.isProcessable)).toHaveLength(
      limits.minDiaryDates
    );
    expect(shape(run(limits.minDiaryDates - 1))).toEqual(["0 chapter P The Diary"]);
  });

  it("markerLeadFloor and markerLeadShare: the first marker starts near the work's beginning", () => {
    const run = (lead: number, rest: number) => {
      const markdown = md(
        "# The Novel",
        "y".repeat(lead),
        "# 1",
        prose(rest),
        "# 2",
        prose(rest),
        "# 3",
        prose(rest)
      );
      const result = detect(li("The Novel", "book.xhtml#n"), markdown, { title: "The Novel" });
      return {
        derived: result.divisions.some((division) => division.metadata.derivedFrom === "markdown"),
        // Characters between the end of the heading line and the first marker; the range's size.
        lead: markdown.indexOf("# 1\n") - "# The Novel\n".length,
        range: markdown.length
      };
    };
    // A short work: the floor bounds the lead.
    const short = run(10, 2000);
    const floorLead = limits.markerLeadFloor - (short.lead - 10);
    expect(short.range * limits.markerLeadShare).toBeLessThan(limits.markerLeadFloor);
    expect(run(floorLead, 2000).derived).toBe(true);
    expect(run(floorLead + 1, 2000).derived).toBe(false);
    // A long work: its share bounds the lead (lead + 3 <= share * (other + lead)).
    const long = run(10, 20000);
    const other = long.range - 10;
    const shareLead = Math.floor(
      (limits.markerLeadShare * other - (long.lead - 10)) / (1 - limits.markerLeadShare)
    );
    expect(run(shareLead, 20000).derived).toBe(true);
    expect(run(shareLead + 1, 20000).derived).toBe(false);
    expect(shareLead).toBeGreaterThan(limits.markerLeadFloor);
  });

  it("markerTailShare: the last marker lies past that share of the work", () => {
    const run = (tail: number) => {
      const head = md("# The Novel", "# 1", prose(1000), "# 2", prose(1000), "# 3");
      const markdown = `${head}\n\n${"t".repeat(tail)}`;
      return {
        derived: detect(li("The Novel", "book.xhtml#n"), markdown, {
          title: "The Novel"
        }).divisions.some((division) => division.metadata.derivedFrom === "markdown"),
        last: head.lastIndexOf("# 3")
      };
    };
    const { last } = run(0);
    // Derived while last >= share * (last + 3 + 2 + tail).
    const tail = Math.floor(last / limits.markerTailShare) - last - 5;

    expect(run(tail).derived).toBe(true);
    expect(run(tail + 1).derived).toBe(false);
  });

  it("minOrdinalRun: a run of that many ordinals after a titled entry numbers its sections", () => {
    const run = (ordinals: string[]) =>
      shape(
        detect(
          ["The Story", ...ordinals, "Another"]
            .map((title, index) => li(title, `book.xhtml#e${index}`))
            .join(""),
          md(
            "# The Story",
            "## I",
            prose(1000),
            ...ordinals.flatMap((ordinal) => [`## ${ordinal}`, prose(1000)]),
            "# Another",
            prose(9000)
          )
        )
      );

    expect(run(["II", "III"].slice(0, limits.minOrdinalRun))).toEqual([
      "0 chapter P The Story",
      "1 subsection II",
      "1 subsection III",
      "0 chapter P Another"
    ]);
    expect(run(["II"])).toEqual(["0 chapter P The Story", "0 chapter P II", "0 chapter P Another"]);
  });

  it("titleInFileWindow: a file agrees with a title printed within that many characters of its start", () => {
    const words = sentence("w", 70);
    const run = (titleOffset: number) => {
      const base = sentence("f", 60);
      const pad = "p".repeat(titleOffset - canonicalHeadingText(base).length - 2);
      const filler = `${base} ${pad}`;
      const result = detect(
        li("Opening", "a.xhtml") + li("Hidden Title", "b.xhtml#x"),
        md("# Opening", prose(500), `${filler} ${words}`),
        { files: { "a.xhtml": "", "b.xhtml": `<p>${filler} Hidden Title ${words}</p>` } }
      );
      return result.divisions[1]!.markdownStart;
    };

    expect(run(limits.titleInFileWindow)).toBeDefined();
    expect(run(limits.titleInFileWindow + 1)).toBeUndefined();
  });

  it("headingLookback: a file's text opens at a heading at most that many characters before it", () => {
    const words = sentence("h", 30);
    const run = (blankLines: number) => {
      const markdown = `# Opening\n\n${prose(500)}\n\n## H\n${"\n".repeat(blankLines)}${words}`;
      const start = detect(li("Opening", "a.xhtml") + li("Unprinted", "b.xhtml"), markdown, {
        files: { "a.xhtml": "", "b.xhtml": `<p>${words}</p>` }
      }).divisions[1]!.markdownStart;
      return start === markdown.indexOf("## H")
        ? "heading"
        : start === markdown.indexOf(words)
          ? "text"
          : start;
    };

    expect(run(limits.headingLookback - 5)).toBe("heading");
    expect(run(limits.headingLookback - 4)).toBe("text");
  });

  it("titleConfirmWindow: a located passage confirms the title printed at most that many characters before it", () => {
    // Twenty words in the file: its windows start at its first and seventh words only.
    const words = sentence("c", 18);
    const run = (gap: number) => {
      const markdown = `# Opening\n\n${prose(300)}\n\nHidden Title\n\n${"z".repeat(gap)}\n\n${words}`;
      const result = detect(li("Opening", "a.xhtml") + li("Hidden Title", "b.xhtml#x"), markdown, {
        files: { "a.xhtml": "", "b.xhtml": `<p>Hidden Title ${words}</p>` }
      });
      const title = markdown.indexOf("Hidden Title");
      // The file's window at its seventh word (c4x) is the first found once in the Markdown.
      return {
        start: result.divisions[1]!.markdownStart,
        title,
        passage: markdown.indexOf(words),
        distance: markdown.indexOf(" c4x") + 1 - title
      };
    };
    const probe = run(10);
    const gap = 10 + limits.titleConfirmWindow - probe.distance;

    const within = run(gap);
    expect(within.distance).toBe(limits.titleConfirmWindow);
    expect(within.start).toBe(within.title);
    const past = run(gap + 1);
    expect(past.start).toBe(past.passage);
  });

  it("maxTitleOccurrences: reads only that many occurrences of a title", () => {
    const run = (count: number) => {
      const markdown = md(
        ...Array.from({ length: count }, (_, index) => [`Ring song`, `verse ${index}`]).flat()
      );
      const lines = [...markdown.matchAll(/^Ring song$/gm)].map((match) => match.index);
      return {
        start: detect(li("Ring song", "book.xhtml#r"), markdown).divisions[0]!.markdownStart,
        lines
      };
    };

    const enough = run(limits.maxTitleOccurrences);
    expect(enough.start).toBe(enough.lines.at(-1));
    const past = run(limits.maxTitleOccurrences + 1);
    expect(past.start).toBe(past.lines.at(-2));
  });

  it("maxTitleWordScan: examines that many positions of a title's rarest word", () => {
    const run = (links: number) => {
      const markdown = `${"[zzqq](x)\n".repeat(links)}\nzzqq\n\n${prose(200)}`;
      return detect(li("zzqq", "book.xhtml#z"), markdown).divisions[0]?.markdownStart;
    };

    expect(run(limits.maxTitleWordScan - 1)).toBeDefined();
    expect(run(limits.maxTitleWordScan)).toBeUndefined();
  });

  it("maxFuzzyComparisons: compares titles with headings only within that budget", () => {
    // The start found by alignment (an unaligned first entry still starts where the book does).
    const run = () => {
      const first = detect(
        li("The Storm at Sea", "book.xhtml#s") + li("The Calm", "book.xhtml#c"),
        md("# The Storm at the Sea", prose(2000), "# The Calm", prose(2000))
      ).divisions[0]!;
      return first.metadata?.markdownAligned ? first.markdownStart : undefined;
    };
    const mutable = limits as { maxFuzzyComparisons: number };
    const saved = mutable.maxFuzzyComparisons;
    try {
      mutable.maxFuzzyComparisons = 1;
      expect(run()).toBe(0);
      mutable.maxFuzzyComparisons = 0;
      expect(run()).toBeUndefined();
    } finally {
      mutable.maxFuzzyComparisons = saved;
    }
  });
});

describe("EPUB book rules kept for their general shape, with negative tests", () => {
  it("counts a letter as an ordinal only after a chapter word (lettered chapters)", () => {
    const run = (titles: string[]) =>
      shape(
        detect(
          ["The Ark", ...titles, "The Mirror"]
            .map((title, index) => li(title, `book.xhtml#e${index}`))
            .join(""),
          md(
            "# The Ark",
            "## CHAPTER A",
            prose(1000),
            ...titles.flatMap((title) => [`## ${title}`, prose(1000)]),
            "# The Mirror",
            prose(9000)
          )
        )
      );

    expect(run(["CHAPTER B", "CHAPTER C"])).toEqual([
      "0 chapter P The Ark",
      "1 subsection CHAPTER B",
      "1 subsection CHAPTER C",
      "0 chapter P The Mirror"
    ]);
    expect(run(["B", "C"])).toEqual([
      "0 chapter P The Ark",
      "0 chapter P B",
      "0 chapter P C",
      "0 chapter P The Mirror"
    ]);
  });

  it("reads an empty heading among siblings that share its first word as a member of their series", () => {
    const run = (middle: string) =>
      shape(
        detect(
          ["Hymn 14", middle, "Hymn 16"]
            .map((title, index) => li(title, `book.xhtml#e${index}`))
            .join(""),
          md("# Hymn 14", prose(1500), `# ${middle}`, "# Hymn 16", prose(1500))
        )
      )[1];

    expect(run("Hymn 15")).toBe("0 subsection Hymn 15");
    expect(run("Interlude")).toBe("0 part Interlude");
  });

  it("nests the chapters listed after a part up to the next part, the back matter or an appendix", () => {
    const titles = [
      "Part One",
      "The Storm",
      "The Calm",
      "Appendix A",
      "Part Two",
      "The Return",
      "Notes"
    ];
    const result = detect(
      titles.map((title, index) => li(title, `book.xhtml#e${index}`)).join(""),
      md(...titles.flatMap((title) => [`# ${title}`, title.startsWith("Part") ? "" : prose(1500)]))
    );

    expect(shape(result)).toEqual([
      "0 part Part One",
      "1 chapter P The Storm",
      "1 chapter P The Calm",
      "0 appendix P Appendix A",
      "0 part Part Two",
      "1 chapter P The Return",
      "0 backmatter Notes"
    ]);
  });
});

describe("EPUB book: the second review's findings (R2)", () => {
  const units = (result: { divisions: DocumentDivisionCandidate[] }) =>
    result.divisions.filter((division) => division.isProcessable);
  /** Letters of `passage` (found once in `markdown`) that lie inside a processable division. */
  const held = (
    result: { divisions: DocumentDivisionCandidate[] },
    markdown: string,
    passage: string
  ) => {
    const start = markdown.indexOf(passage);
    expect(start).toBeGreaterThanOrEqual(0);
    return units(result).some(
      (unit) => unit.markdownStart! <= start && start + passage.length <= unit.markdownEnd!
    );
  };

  it("MUST1: gives an unprinted first member the text before its group's first printed member", () => {
    const sonnet = sentence("sonn", 90);
    const markdown = md(
      "# Poemas",
      sonnet,
      "## The Garden",
      prose(2000),
      "## Interlude",
      prose(2000)
    );
    expect(lettersIn(sonnet)).toBeLessThan(limits.maxGroupLeadLetters);
    const result = detect(
      li(
        "Poemas",
        "book.xhtml#p",
        li("Sonnet", "book.xhtml#s") +
          li("The Garden", "book.xhtml#g") +
          li("Interlude", "book.xhtml#i")
      ),
      markdown,
      { title: "Poemas" }
    );

    expect(shape(result)).toEqual([
      "0 part Poemas",
      "1 chapter P Sonnet",
      "1 chapter P The Garden",
      "1 chapter P Interlude"
    ]);
    const member = result.divisions[1]!;
    expect(member.markdownStart).toBe("# Poemas\n".length);
    expect(member.markdownEnd).toBe(markdown.indexOf("## The Garden"));
    expect(member.reviewStatus).toBe("proposed");
    expect(member.metadata).toMatchObject({ markdownAligned: false, startFrom: "group-text" });
    expect(held(result, markdown, sonnet)).toBe(true);
    expect(unitCoverage(result, markdown, "# Poemas\n".length)).toBeGreaterThan(0.99);
    expectSoundRanges(result, markdown.length);
  });

  it("MUST1: keeps two fragments of one file titled alike on their own headings inside a group", () => {
    const first = sentence("firstsonnet", 60);
    const second = sentence("secondsonnet", 60);
    const markdown = md(
      "# Poemas",
      "## Sonnet",
      first,
      "## Sonnet",
      second,
      "## The Garden",
      prose(2000)
    );
    const result = detect(
      li(
        "Poemas",
        "book.xhtml#p",
        li("Sonnet", "book.xhtml#s1") +
          li("Sonnet", "book.xhtml#s2") +
          li("The Garden", "book.xhtml#g")
      ),
      markdown,
      { title: "Poemas" }
    );

    expect(units(result).map((unit) => unit.markdownStart)).toEqual([
      markdown.indexOf("## Sonnet"),
      markdown.lastIndexOf("## Sonnet"),
      markdown.indexOf("## The Garden")
    ]);
    expect(held(result, markdown, first) && held(result, markdown, second)).toBe(true);
  });

  it("MUST1 (negative): a printed first member leaves a short lead outside units, an empty one adds nothing", () => {
    const epigraph = prose(300, "epigr");
    const navigation = li(
      "Part One",
      "book.xhtml#p",
      li("The Garden", "book.xhtml#g") + li("Interlude", "book.xhtml#i")
    );
    const printed = md(
      "# Part One",
      epigraph,
      "## The Garden",
      prose(2000),
      "## Interlude",
      prose(2000)
    );
    const result = detect(navigation, printed);
    expect(shape(result)).toEqual([
      "0 part Part One",
      "1 chapter P The Garden",
      "1 chapter P Interlude"
    ]);
    expect(held(result, printed, epigraph)).toBe(false);
    expect(result.warnings).not.toContain("structure.epub.bookStructureFallback");

    // An unprinted first member over a group with no text of its own gets no start.
    const empty = md("# Part One", "## Interlude", prose(2000));
    const unplaced = detect(
      li(
        "Part One",
        "book.xhtml#p",
        li("The Garden", "book.xhtml#g") + li("Interlude", "book.xhtml#i")
      ),
      empty
    );
    expect(unplaced.divisions[1]!.markdownStart).toBeUndefined();
    expect(unplaced.divisions[1]!.isProcessable).toBe(false);
  });

  it("MUST2: keeps a work titled as the book whose lines carry note links as a unit", () => {
    const verses = Array.from(
      { length: 60 },
      (_, index) => `${sentence(`verse${index}w`, 3)} [${index}](#n${index})`
    ).join("\n");
    const markdown = md(
      "# Introdução",
      prose(3000),
      "# Cantos do Sul",
      verses,
      "# Outros poemas",
      prose(2000),
      "# Notas",
      prose(3000)
    );
    const result = detect(
      li("Introdução", "book.xhtml#i") +
        li("Cantos do Sul", "book.xhtml#c") +
        li("Outros poemas", "book.xhtml#o") +
        li("Notas", "book.xhtml#n"),
      markdown,
      { title: "Cantos do Sul" }
    );

    expect(shape(result)).toEqual([
      "0 frontmatter Introdução",
      "0 chapter P Cantos do Sul",
      "0 chapter P Outros poemas",
      "0 backmatter Notas"
    ]);
  });

  it("MUST2: keeps a work titled as the book and set as a table as a unit (minTableWorkShare)", () => {
    const rows = Array.from(
      { length: 40 },
      (_, index) => `| ${sentence(`left${index}w`, 2)} | ${sentence(`right${index}w`, 2)} |`
    );
    const table = ["| A | B |", "|---|---|", ...rows].join("\n");
    const navigation =
      li("The Ledger", "book.xhtml#l") +
      li("The Storm", "book.xhtml#s") +
      li("Notes", "book.xhtml#n");
    // The Ledger spans `share` of the book: its span over the whole Markdown, the rest in a chapter.
    const build = (rest: number) =>
      md("# The Ledger", table, "# The Storm", "a".repeat(rest), "# Notes", "b");
    const span = build(0).indexOf("# The Storm");
    const fixed = build(0).length;
    // Lengths at which the span is exactly minTableWorkShare of the book, and just under it.
    const atShare = Math.floor(span / limits.minTableWorkShare) - fixed;
    const first = (rest: number) =>
      shape(detect(navigation, build(rest), { title: "The Ledger" }))[0];

    expect(span / build(atShare).length).toBeGreaterThanOrEqual(limits.minTableWorkShare);
    expect(span / build(atShare + 1).length).toBeLessThan(limits.minTableWorkShare);
    expect(first(atShare)).toBe("0 chapter P The Ledger");
    expect(first(atShare + 1)).toBe("0 frontmatter The Ledger");

    // The verifier's shape: a two-entry book whose work is a table.
    const result = detect(
      li("The Ledger", "book.xhtml#l") + li("Notes", "book.xhtml#n"),
      md("# The Ledger", table, "# Notes", prose(1500)),
      { title: "The Ledger" }
    );
    expect(shape(result)).toEqual(["0 chapter P The Ledger", "0 backmatter Notes"]);
    expect(result.warnings).not.toContain("structure.epub.bookStructureFallback");
  });

  it("MUST2 (negative): a title page's lines and table rows of links alone count nothing, link texts in prose count", () => {
    const build = (lines: string[]) =>
      md("# The Book", ...lines, "# The Storm", prose(3000), "# The Calm", prose(3000));
    const navigation =
      li("The Book", "book.xhtml#t") +
      li("The Storm", "book.xhtml#c1") +
      li("The Calm", "book.xhtml#c2");
    const contents = Array.from(
      { length: 40 },
      (_, index) => `- [The chapter called ${index}](c${index}.xhtml) ![cover art](i${index}.png)`
    );
    // A contents table: a row that holds a link (a page number) is a contents row, its title too.
    const table = Array.from(
      { length: 40 },
      (_, index) => `| The chapter called ${index} | [${index + 1}](c${index}.xhtml#page) |`
    );
    const kind = (lines: string[]) =>
      shape(detect(navigation, build(lines), { title: "The Book" }))[0]!.split(" ")[1];

    expect(kind([...contents, ...table])).toBe("frontmatter");
    expect(lettersIn(table.join(" ").replace(/\]\([^)]*\)/g, "]"))).toBeGreaterThan(
      limits.ownTextFloor
    );
    // Under the floor with its link texts, at the floor with them.
    const linked = (letters: number) => [`${prose(letters - 4)} [abcd](#note)`];
    expect(kind(linked(limits.ownTextFloor - 1))).toBe("frontmatter");
    expect(kind(linked(limits.ownTextFloor))).toBe("chapter");
  });

  it("S-1: keeps repeated titles that are fragments of one file on their own headings", () => {
    const markdown = md(
      "## Ode ao mar",
      prose(1500),
      "## Soneto",
      prose(600),
      "## Soneto",
      prose(600),
      "## Soneto",
      prose(600)
    );
    const result = detect(
      li("Ode ao mar", "book.xhtml#o") +
        ["a", "b", "c"].map((fragment) => li("Soneto", `book.xhtml#${fragment}`)).join(""),
      markdown
    );

    const starts = result.divisions.map((division) => division.markdownStart);
    expect(new Set(starts).size).toBe(4);
    expect(result.divisions[0]!.markdownEnd).toBe(markdown.indexOf("## Soneto"));
    expect(result.warnings).not.toContain("structure.epub.overlappingProcessableDivision");
    expect(units(result)).toHaveLength(4);
  });

  it("S-1 (negative): fragments of one file share a heading when there is no other place for them", () => {
    const markdown = md("## Ode ao mar", prose(1500), "## Soneto", prose(600));
    const result = detect(
      li("Ode ao mar", "book.xhtml#o") +
        li("Soneto", "book.xhtml#a") +
        li("Soneto", "book.xhtml#b"),
      markdown
    );

    expect(result.divisions[1]!.markdownStart).toBe(markdown.indexOf("## Soneto"));
    expect(result.divisions[2]!.markdownStart).toBe(markdown.indexOf("## Soneto"));
  });

  it("S-2: gives a part whose only member is unprinted a unit instead of falling back for the book", () => {
    const river = prose(limits.maxGroupLeadLetters + 500, "river");
    const markdown = md(
      "# Epigraph",
      prose(80),
      "# Preface",
      prose(1500),
      "# Primeira parte",
      "## The Garden",
      prose(2000),
      "# Part Two",
      "## Interlude",
      prose(2000),
      "## The Sea",
      prose(2000),
      "# Part One",
      river
    );
    const result = detect(
      li("Epigraph", "book.xhtml#e") +
        li("Preface", "book.xhtml#p") +
        li("Primeira parte", "book.xhtml#p1", li("The Garden", "book.xhtml#g")) +
        li(
          "Part Two",
          "book.xhtml#p2",
          li("Interlude", "book.xhtml#i") + li("The Sea", "book.xhtml#s")
        ) +
        li("Part One", "book.xhtml#p3", li("O Rio", "book.xhtml#r")),
      markdown
    );

    expect(result.warnings).not.toContain("structure.epub.bookStructureFallback");
    expect(shape(result).slice(2)).toEqual([
      "0 part Primeira parte",
      "1 chapter P The Garden",
      "0 part Part Two",
      "1 chapter P Interlude",
      "1 chapter P The Sea",
      "0 part Part One",
      "1 chapter P O Rio"
    ]);
    expect(held(result, markdown, river)).toBe(true);
    expectSoundRanges(result, markdown.length);
  });

  it("S-3: makes named matter over most of the book, with the chapters nested in it, their group", () => {
    const build = (chapter: number) =>
      md(
        "# Prefácio",
        prose(800),
        "## Um",
        prose(chapter),
        "## Dois",
        prose(chapter),
        "## Três",
        prose(chapter),
        "# O Fim do Mundo",
        prose(3000)
      );
    const navigation =
      li(
        "Prefácio",
        "book.xhtml#p",
        li("Um", "book.xhtml#1") + li("Dois", "book.xhtml#2") + li("Três", "book.xhtml#3")
      ) + li("O Fim do Mundo", "book.xhtml#f");

    expect(shape(detect(navigation, build(3000)))).toEqual([
      "0 part Prefácio",
      "1 chapter P Um",
      "1 chapter P Dois",
      "1 chapter P Três",
      "0 chapter P O Fim do Mundo"
    ]);
    // Under dominantShare of the book it stays front matter (notes sectioned by chapter).
    expect(shape(detect(navigation, build(500)))[0]).toBe("0 frontmatter Prefácio");
  });

  it("S-3: never reads an entry before the first explicit part as front matter when it holds text or works", () => {
    const build = (letters: number, children: boolean) =>
      md(
        "# The Arrival",
        prose(letters),
        ...(children ? ["## Poem A", prose(1500), "## Poem B", prose(1500)] : []),
        "# Book Three",
        "## The Return",
        prose(3000),
        "## The End",
        prose(3000)
      );
    const navigation = (children: boolean) =>
      li(
        "The Arrival",
        "book.xhtml#a",
        children ? li("Poem A", "book.xhtml#pa") + li("Poem B", "book.xhtml#pb") : ""
      ) +
      li(
        "Book Three",
        "book.xhtml#b",
        li("The Return", "book.xhtml#r") + li("The End", "book.xhtml#e")
      );
    const first = (letters: number, children: boolean) =>
      shape(detect(navigation(children), build(letters, children)))[0];

    expect(first(limits.ownTextFloor - 1, false)).toBe("0 frontmatter The Arrival");
    expect(first(limits.ownTextFloor, false)).toBe("0 chapter P The Arrival");
    expect(first(100, true)).toBe("0 chapter P The Arrival");
    // A member that holds only a catalogue table (no prose) leaves it front matter.
    const catalogue = Array.from(
      { length: 40 },
      (_, index) => `| ${sentence(`work${index}w`, 3)} | 1 volume |`
    );
    const withCatalogue = detect(
      li("The Arrival", "book.xhtml#a", li("Other works", "book.xhtml#o")) +
        li("Book Three", "book.xhtml#b", li("The Return", "book.xhtml#r")),
      md(
        "# The Arrival",
        prose(100),
        "## Other works",
        catalogue.join("\n"),
        "# Book Three",
        "## The Return",
        prose(3000)
      )
    );
    expect(lettersIn(catalogue.join(""))).toBeGreaterThan(limits.ownTextFloor);
    expect(shape(withCatalogue)[0]).toBe("0 frontmatter The Arrival");
  });

  it("S-3: makes front matter by name a unit when it holds the text of an unprinted entry after it", () => {
    const hidden = prose(3000, "hidden");
    const build = (preface: number) =>
      md("# Prefácio", prose(preface), hidden, "# The Sea", prose(3000), "# The Hill", prose(3000));
    const navigation =
      li("Prefácio", "book.xhtml#p") +
      li("The Garden", "book.xhtml#g") +
      li("The Sea", "book.xhtml#s") +
      li("The Hill", "book.xhtml#h");
    const result = detect(navigation, build(300));

    expect(shape(result)[0]).toBe("0 chapter P Prefácio");
    expect(held(result, build(300), hidden)).toBe(true);
    // With every entry printed the preface stays front matter.
    const printed = detect(
      navigation,
      md(
        "# Prefácio",
        prose(300),
        "# The Garden",
        hidden,
        "# The Sea",
        prose(3000),
        "# The Hill",
        prose(3000)
      )
    );
    expect(shape(printed)[0]).toBe("0 frontmatter Prefácio");
  });

  it("S-3: makes front matter by name before a run from II a unit when chapter I has no heading", () => {
    const build = (letters: number) =>
      md(
        "# Ao Leitor",
        prose(letters),
        "## II",
        prose(1200),
        "## III",
        prose(1200),
        "## IV",
        prose(1200)
      );
    const navigation = ["Ao Leitor", "II", "III", "IV"]
      .map((title, index) => li(title, `book.xhtml#e${index}`))
      .join("");

    expect(shape(detect(navigation, build(1491)))).toEqual([
      "0 chapter P Ao Leitor",
      "0 chapter P II",
      "0 chapter P III",
      "0 chapter P IV"
    ]);
    expect(shape(detect(navigation, build(limits.ownTextFloor)))[0]).toBe("0 chapter P Ao Leitor");
    expect(shape(detect(navigation, build(limits.ownTextFloor - 1)))[0]).toBe(
      "0 frontmatter Ao Leitor"
    );
  });

  it("S-4: reads a collection word as a group only with two so-named sectioned siblings, or more than half", () => {
    const chapter = (title: string, index: number) =>
      li(
        title,
        `book.xhtml#c${index}`,
        li("The opening", `book.xhtml#c${index}a`) + li("The closing", `book.xhtml#c${index}b`)
      );
    const markdown = (titles: string[]) =>
      md(
        ...titles.flatMap((title) => [
          `# ${title}`,
          "## The opening",
          prose(1500),
          "## The closing",
          prose(1500)
        ])
      );
    const kinds = (titles: string[]) =>
      shape(detect(titles.map(chapter).join(""), markdown(titles))).filter((row) =>
        row.startsWith("0")
      );

    expect(kinds(["The Meeting", "Contos da carochinha"])).toEqual([
      "0 chapter P The Meeting",
      "0 chapter P Contos da carochinha"
    ]);
    expect(kinds(["Contos da carochinha"])).toEqual(["0 part Contos da carochinha"]);
    expect(kinds(["The Meeting", "Poems of love", "Poems of night", "The Parting"])).toEqual([
      "0 chapter P The Meeting",
      "0 part Poems of love",
      "0 part Poems of night",
      "0 chapter P The Parting"
    ]);
  });

  it("places a chronology after a work divided into derived chapters at the back", () => {
    const markdown = md(
      "# Presentation",
      prose(300),
      "# The Novel",
      "# 1",
      prose(4000),
      "# 2",
      prose(4000),
      "# 3",
      prose(4000),
      "# Cronologia",
      prose(400)
    );
    const navigation =
      li("Presentation", "book.xhtml#p") +
      li("The Novel", "book.xhtml#n") +
      li("Cronologia", "book.xhtml#c");

    expect(shape(detect(navigation, markdown, { title: "The Novel" })).at(-1)).toBe(
      "0 backmatter Cronologia"
    );
    // Before any unit it is front matter.
    expect(
      shape(
        detect(
          li("Cronologia", "book.xhtml#c") + li("The Novel", "book.xhtml#n"),
          md("# Cronologia", prose(400), "# The Novel", prose(4000)),
          {
            title: "The Novel"
          }
        )
      )[0]
    ).toBe("0 frontmatter Cronologia");
  });

  it("holds every planted paragraph of a chapter in exactly one unit, or warns (generated shapes)", () => {
    const random = mulberry32(20261211);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
    const bookTitle = "Generated Book";
    const failures: string[] = [];
    for (let sample = 0; sample < 400; sample += 1) {
      type Entry = { title: string; level: number; text: string; planted: boolean };
      const entries: Entry[] = [];
      let serial = 0;
      const paragraph = (words: number) => sentence(`g${sample}p${(serial += 1)}w`, words);
      const chapter = (level: number) =>
        entries.push({
          title: pick(["Sonnet", "Sonnet", "The Garden", "The Sea", "Interlude", "O Rio", "Ode"]),
          level,
          text: paragraph(70 + Math.floor(random() * 200)),
          planted: true
        });
      for (let count = Math.floor(random() * 3); count > 0; count -= 1)
        entries.push({
          title: pick(["Preface", "Prefácio", "Introduction", "Epigraph", "Dedication"]),
          level: 0,
          text: paragraph(pick([10, 40, 150])),
          planted: false
        });
      const wrapped = random() < 0.35;
      if (wrapped) entries.push({ title: bookTitle, level: 0, text: "", planted: false });
      const base = wrapped ? 1 : 0;
      for (let count = 1 + Math.floor(random() * 3); count > 0; count -= 1) {
        if (random() < 0.4) {
          chapter(base);
          continue;
        }
        const lead = pick(["none", "epigraph", "long"] as const);
        entries.push({
          title: pick(["Part One", "Part Two", "Primeira parte", "Book Three"]),
          level: base,
          text: lead === "none" ? "" : paragraph(lead === "epigraph" ? 12 : 200),
          planted: lead === "long"
        });
        for (let members = 1 + Math.floor(random() * 3); members > 0; members -= 1)
          chapter(base + 1);
      }
      for (let count = Math.floor(random() * 3); count > 0; count -= 1)
        entries.push({
          title: pick(["Notes", "Index", "Afterword", "Cronologia"]),
          level: 0,
          text: paragraph(pick([40, 150])),
          planted: false
        });
      const printed = entries.map(() => random() >= 0.15);
      const mode = pick(["own", "fragments", "pairs"] as const);
      const files: Record<string, string> = {};
      const items = entries.map((entry, index) => {
        const name =
          mode === "own"
            ? `e${index}.xhtml`
            : mode === "pairs"
              ? `p${index >> 1}.xhtml`
              : "book.xhtml";
        files[name] =
          `${files[name] ?? ""}${entry.text && mode !== "fragments" ? `<p>${entry.text}</p>` : ""}`;
        const fragment = mode === "fragments" || (mode === "pairs" && index % 2 === 1);
        return { ...entry, href: fragment ? `${name}#e${index}` : name };
      });
      const markdown = md(
        ...items.flatMap((entry, index) => [
          ...(printed[index] ? [`${"#".repeat(entry.level + 1)} ${entry.title}`] : []),
          ...(entry.text ? [entry.text] : [])
        ])
      );
      const result = detect(nestedItems(items), markdown, { title: bookTitle, files });
      expectSoundRanges(result, markdown.length);
      if (result.warnings.includes("structure.epub.bookStructureFallback")) continue;
      for (const entry of entries.filter((candidate) => candidate.planted)) {
        const start = markdown.indexOf(entry.text);
        const holders = result.divisions.filter(
          (division) =>
            division.isProcessable &&
            division.markdownStart! <= start &&
            start + entry.text.length <= division.markdownEnd!
        );
        if (holders.length !== 1)
          failures.push(
            `${sample} ${mode} ${entries.map((e, i) => `${printed[i] ? "" : "~"}${e.level}:${e.title}`).join(", ")} -> ${entry.title}`
          );
      }
    }
    expect(failures).toEqual([]);
  });
});

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function nestedItems(items: Array<{ title: string; level: number; href: string }>): string {
  const render = (from: number, level: number): { html: string; next: number } => {
    let html = "";
    let index = from;
    while (index < items.length && items[index]!.level >= level) {
      const item = items[index]!;
      if (item.level > level) {
        const nested = render(index, item.level);
        html += nested.html;
        index = nested.next;
        continue;
      }
      const children = render(index + 1, level + 1);
      html += li(item.title, item.href, children.html);
      index = children.next;
    }
    return { html, next: index };
  };
  return render(0, 0).html;
}

/**
 * The guard's promise, checked from the output: every own text segment of a division that is not
 * front or back matter (nor inside it) leaves at most `maxGroupLeadLetters` letters outside units.
 */
function uncoveredBodySegments(divisions: DocumentDivisionCandidate[], markdown: string): string[] {
  const byId = new Map(divisions.map((division) => [division.id, division]));
  const inMatter = (division: DocumentDivisionCandidate | undefined): boolean =>
    division !== undefined &&
    (division.kind === "frontmatter" ||
      division.kind === "backmatter" ||
      inMatter(division.parentId ? byId.get(division.parentId) : undefined));
  const units = divisions.filter((division) => division.isProcessable);
  const ranged = divisions.filter((division) => division.markdownStart !== undefined);
  const problems: string[] = [];
  for (const [order, division] of ranged.entries()) {
    const start = division.markdownStart!;
    if (ranged.slice(order + 1).some((other) => other.markdownStart === start)) continue;
    const end = Math.min(
      markdown.length,
      ...ranged.map((other) => other.markdownStart!).filter((other) => other > start)
    );
    if (inMatter(division)) continue;
    const newline = markdown.indexOf("\n", start);
    const bodyStart = markdown[start] === "#" && newline >= 0 ? newline + 1 : start;
    let uncovered = 0;
    for (let offset = bodyStart; offset < end; offset += 1) {
      if (!/[\p{Letter}\p{Number}]/u.test(markdown[offset]!)) continue;
      if (!units.some((unit) => unit.markdownStart! <= offset && offset < unit.markdownEnd!))
        uncovered += 1;
    }
    if (uncovered > limits.maxGroupLeadLetters) problems.push(`${division.title}: ${uncovered}`);
  }
  return problems;
}

/** The EPUB lexicon patterns as v3 wrote them (one source line each), split only to fit lines. */
const V3_PATTERNS = {
  front: new RegExp(
    "^(?:page de couverture|ficha tecnica|front matter|elementos pre textuais|paginas iniciales" +
      "|epistle dedicatory|epistola dedicatoria|introductory note|nota introdutoria|note liminair" +
      "e|advertencia|avertissement|(?:editor s|editors|publisher s|translator s) note|nota d[oa] " +
      "(?:editor|editora|tradutor|tradutora)|nota del (?:editor|traductor)|note de l (?:editeur|e" +
      "ditrice|traducteur))(?:\\b|$)|^(?:title|titulo|titre|titel|titolo)$"
  ),
  back: new RegExp(
    "^(?:footnotes|about the (?:editors?|work|book)|sobre (?:a|as|o|os) (?:organizador(?:a|as|e" +
      "s)?|editor(?:a|as|es)?|tradutor(?:a|as|es)?|obra|livro)|authors|autores|auteurs|contributo" +
      "rs|colaboradores|biographical (?:study|sketch|note)|estudo biografico|nota biografica|noti" +
      "ce biographique|contracapa|back cover|quarta capa|(?:the )?(?:full )?project gutenberg(?:t" +
      "m)?|licen[cs]e|licenca|licencia|about this (?:digital )?edition|sobre esta edicao|a propos" +
      " de cette edition|acerca de esta edicion)(?:\\b|$)|^(?:about|sobre|a propos|acerca)$"
  ),
  act: new RegExp(
    "^(?:(?:act|acto|ato|acte|atto|akt|aufzug)\\s+(?:\\d+|[ivxlcdm]+|one|two|three|four|five|unic" +
      "o|unique|primeiro|segundo|terceiro|quarto|quinto|premier|deuxieme|second|troisieme|quatrie" +
      "me|cinquieme|primo|secondo|terzo)|(?:first|second|third|fourth|fifth|primeiro|segundo|terc" +
      "eiro|quarto|quinto|premier|deuxieme|troisieme|quatrieme|cinquieme|primo|secondo|terzo|erst" +
      "er|zweiter|dritter|vierter|funfter)\\s+(?:act|acto|ato|acte|atto|akt|aufzug))(?:\\b|$)"
  ),
  scene: new RegExp(
    "^(?:scene|cena|scena|escena|szene|auftritt)\\s+(?:\\d+|[ivxlcdm]+|one|two|three|four|five|si" +
      "x|seven|eight|nine|ten|primeira|unica|premiere|unique)(?:\\b|$)"
  ),
  months:
    "janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|e" +
    "nero|febrero|marzo|mayo|junio|julio|septiembre|setiembre|octubre|noviembre|diciembre|janvi" +
    "er|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|gennaio|fe" +
    "bbraio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre|januar|februar|marz|juni|jul" +
    "i|august|september|oktober|november|dezember|january|february|march|april|may|june|july|oc" +
    "tober|december",
  weekdays:
    "domingo|segunda feira|terca feira|quarta feira|quinta feira|sexta feira|sabado|lunes|marte" +
    "s|miercoles|jueves|viernes|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lunedi|mart" +
    "edi|mercoledi|giovedi|venerdi|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|" +
    "monday|tuesday|wednesday|thursday|friday|saturday|sunday"
};

const V3_DATE_LINE = new RegExp(
  `^(?:(?:${V3_PATTERNS.weekdays}),? )?(?:\\d{1,2}(?:st|nd|rd|th|er|o|º)?\\.? (?:(?:de|do|of|di) )?` +
    `(?:${V3_PATTERNS.months})|(?:${V3_PATTERNS.months}) \\d{1,2}(?:st|nd|rd|th)?)(?=[\\s.,;:]|$)`
);
