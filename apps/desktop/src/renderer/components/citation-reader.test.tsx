import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { AtomicNoteCard } from "../workspace/panels/source/source-parts";
import { MarkdownPreview } from "./MarkdownEditor";

const t = createTranslator("en");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sourceId = id(1);
const chunkIds = [id(11), id(12), id(13)];
const noop = () => undefined;
const spanIds = [id(21), id(22), id(23)];

describe("Markdown highlight", () => {
  const render = (value: string, highlight?: { start: number; end: number; id: string }) =>
    renderToString(<MarkdownPreview markdown={value} emptyLabel="empty" highlight={highlight} />);

  it("marks the run of blocks the range touches as one passage with a single anchor", () => {
    const value = "alpha\n\nbeta\n\ngamma\n\ndelta";
    const start = value.indexOf("beta") + 2;
    const end = value.indexOf("gamma") + 2;
    const html = render(value, { start, end, id: "here" });
    expect(html.match(/data-cited-passage="true"/g)).toHaveLength(1);
    expect(html.match(/id="here"/g)).toHaveLength(1);
    // Both touched blocks share the one highlight; their neighbours stay outside it.
    expect(html).toMatch(/id="here"[^>]*><p[^>]*>beta<\/p><p[^>]*>gamma<\/p><\/div>/);
    expect(html).toMatch(/<p[^>]*>alpha<\/p><div id="here"/);
    expect(html).toMatch(/<\/div><p[^>]*>delta<\/p>/);
  });

  it("measures offsets in the stored text, whatever its line endings", () => {
    const value = "one\r\n\r\ntwo\r\n\r\nthree";
    const start = value.indexOf("two");
    const html = render(value, { start, end: start + 3, id: "here" });
    expect(html).toMatch(/id="here"[^>]*><p[^>]*>two/);
    expect(html.match(/data-cited-passage="true"/g)).toHaveLength(1);
  });

  it("keeps headings, lists and code blocks whole when they are cited", () => {
    const value = "# Head\n\n- one\n- two\n\n```\ncode\n```\n";
    const list = render(value, {
      start: value.indexOf("- two"),
      end: value.indexOf("- two") + 5,
      id: "x"
    });
    expect(list).toMatch(
      /data-cited-passage="true"[^>]*><ul[^>]*><li[^>]*>one<\/li><li[^>]*>two<\/li>/
    );
    const code = render(value, {
      start: value.indexOf("code"),
      end: value.indexOf("code") + 4,
      id: "x"
    });
    expect(code).toMatch(/data-cited-passage="true"[^>]*><pre/);
    expect(render(value, { start: 0, end: 4, id: "x" })).toMatch(
      /data-cited-passage="true"[^>]*><h1/
    );
  });

  it("renders exactly as before without a highlight or outside every block", () => {
    const value = "alpha\n\nbeta";
    expect(render(value)).not.toContain("data-cited-passage");
    expect(render(value, { start: 500, end: 600, id: "x" })).not.toContain("data-cited-passage");
    expect(render(value, { start: 3, end: 3, id: "x" })).not.toContain("data-cited-passage");
  });
});

describe("note cards", () => {
  const note = {
    ownership: "source",
    supersessionStatus: "current",
    id: id(30),
    title: "Spacing flattens the curve",
    bodyMarkdown: "Reviewing at spaced intervals flattens the forgetting curve.",
    ideaStatement: "Spacing flattens forgetting.",
    language: "en",
    status: "active",
    sourceItemId: sourceId,
    sourceSpanId: spanIds[1]!,
    evidenceChunkId: chunkIds[1]!,
    generationModel: "model",
    generationPromptVersion: "atomic-note-v4",
    humanProtected: false,
    createdAt: "2026-10-14T10:00:00.000Z",
    updatedAt: "2026-10-14T10:00:00.000Z"
  } as Parameters<typeof AtomicNoteCard>[0]["note"];

  it("is a summary whose title opens the Note page", () => {
    const html = renderToString(<AtomicNoteCard note={note} focused t={t} onOpenNote={noop} />);
    expect(html).toMatch(/<button[^>]*>Spacing flattens the curve<\/button>/);
    expect(html).toContain("Spacing flattens forgetting.");
    expect(html).toContain('id="atomic-note-');
    expect(html).toContain("ring-accent");
    // The page shows the text, the passage and where the note is: the card does not.
    expect(html).not.toContain("Reviewing at spaced intervals");
    expect(html).not.toContain("where-is-this");
    expect(html).not.toContain("Open the passage this note comes from");
    expect(html).not.toContain("aria-expanded");
  });

  it("shows the title as text without a way to open the page", () => {
    const bare = renderToString(<AtomicNoteCard note={note} t={t} />);
    expect(bare).not.toContain("<button");
    expect(bare).toContain("Spacing flattens the curve");
    expect(bare).not.toContain("ring-accent");
  });
});

// What a converted paper holds (the journeys' E6 paper, as the reader showed it raw in gate U2):
// a GFM table, a converter's "<!-- image -->" marker and headings. The reader shows the text, never
// the markup.
describe("the Markdown a source reader shows", () => {
  const paper = [
    "## Results",
    "",
    "Table 1. Average number of repetitions until once correct.",
    "",
    "|         |   n | Learning |   SD |",
    "|---------|-----|----------|------|",
    "| 20 min  |  10 |    30.77 | 2.90 |",
    "| 1 hour  |  10 |    30.64 | 2.28 |",
    "",
    "doi:10.1371/journal.pone.0120644.t001",
    "",
    "<!-- image -->",
    "",
    "<!-- a comment",
    "over two lines -->",
    "",
    "Fig 3 using log coordinates. <!-- inline -->"
  ].join("\n");
  const html = renderToString(<MarkdownPreview markdown={paper} emptyLabel="empty" />);

  it("draws a pipe table as a table, its numbers lined up on the right", () => {
    expect(html).toContain("<table");
    expect(html).toMatch(/<th[^>]*>Learning<\/th>/u);
    expect(html).toMatch(/<td[^>]*text-right[^>]*>30.77<\/td>/u);
    expect(html).toMatch(/<td[^>]*text-left[^>]*>20 min<\/td>/u);
    expect(html).not.toContain("|---");
    expect(html).not.toMatch(/\|\s*20 min/u);
    expect(html).toContain("tabular-nums");
  });

  it("never shows an HTML comment, on its own line, over lines or inside a paragraph", () => {
    expect(html).not.toContain("&lt;!--");
    expect(html).not.toContain("image");
    expect(html).not.toContain("over two lines");
    expect(html).toContain("Fig 3 using log coordinates.");
    expect(html).toMatch(/<h2[^>]*>Results<\/h2>/u);
  });

  it("captions a cited passage when asked, and keeps it in the text column", () => {
    const start = paper.indexOf("Table 1.");
    const cited = renderToString(
      <MarkdownPreview
        markdown={paper}
        emptyLabel="empty"
        highlight={{ start, end: start + 20, id: "cited-passage", label: "Cited passage" }}
      />
    );
    expect(cited).toMatch(
      /id="cited-passage"[^>]*><p data-cited-label=""[^>]*>Cited passage<\/p>/u
    );
    const box = cited.match(/<div id="cited-passage"[^>]*>/u)?.[0] ?? "";
    expect(box).toContain("scroll-mt-14");
    expect(box).toContain("border-l-2");
    expect(box).not.toMatch(/-mx-|ring-2/u);
  });
});
