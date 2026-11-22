import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarkdownPreview } from "./reading/MarkdownEditor";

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
    expect(html).toMatch(
      /id="here"[^>]*><div data-cited-rule=""[^>]*><p[^>]*>beta<\/p><p[^>]*>gamma<\/p><\/div><\/div>/
    );
    expect(html).toMatch(/<p[^>]*>alpha<\/p><div id="here"/);
    expect(html).toMatch(/<\/div><p[^>]*>delta<\/p>/);
  });

  it("measures offsets in the stored text, whatever its line endings", () => {
    const value = "one\r\n\r\ntwo\r\n\r\nthree";
    const start = value.indexOf("two");
    const html = render(value, { start, end: start + 3, id: "here" });
    expect(html).toMatch(/id="here"[^>]*><div data-cited-rule=""[^>]*><p[^>]*>two/);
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
      /data-cited-passage="true"[^>]*><div data-cited-rule=""[^>]*><ul[^>]*><li[^>]*>one<\/li><li[^>]*>two<\/li>/
    );
    const code = render(value, {
      start: value.indexOf("code"),
      end: value.indexOf("code") + 4,
      id: "x"
    });
    expect(code).toMatch(/data-cited-passage="true"[^>]*><div data-cited-rule=""[^>]*><pre/);
    expect(render(value, { start: 0, end: 4, id: "x" })).toMatch(
      /data-cited-passage="true"[^>]*><div data-cited-rule=""[^>]*><h1/
    );
  });

  it("renders exactly as before without a highlight or outside every block", () => {
    const value = "alpha\n\nbeta";
    expect(render(value)).not.toContain("data-cited-passage");
    expect(render(value, { start: 500, end: 600, id: "x" })).not.toContain("data-cited-passage");
    expect(render(value, { start: 3, end: 3, id: "x" })).not.toContain("data-cited-passage");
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
      /data-cited-rule=""[^>]*><p data-cited-label=""[^>]*>Cited passage<\/p>/u
    );
    const box = cited.match(/<div id="cited-passage"[^>]*>/u)?.[0] ?? "";
    expect(box).toContain("scroll-mt-14");
    // The wrapper is the landing's target; the accent rule is the block inside it.
    expect(box).not.toContain("border-l-2");
    expect(cited.match(/<div data-cited-rule=""[^>]*>/u)?.[0]).toContain("border-l-2");
    expect(box).not.toMatch(/-mx-|ring-2/u);
  });

  it("draws a band above the ruled passage, outside its rule, inside the landing's target", () => {
    const start = paper.indexOf("Table 1.");
    const html = renderToString(
      <MarkdownPreview
        markdown={paper}
        emptyLabel="empty"
        highlight={{
          start,
          end: start + 20,
          id: "cited-passage",
          band: <aside data-the-band="">Aberto pela citação 1</aside>
        }}
      />
    );
    const wrapper = html.indexOf('id="cited-passage"');
    const band = html.indexOf("data-the-band");
    const rule = html.indexOf("data-cited-rule");
    expect(band).toBeGreaterThan(wrapper);
    expect(rule).toBeGreaterThan(band);
    // Closed before the ruled block opens: the band is not inside the rule.
    expect(html.slice(band, rule)).toContain("</aside>");
    expect(html.slice(wrapper, rule)).not.toContain("border-l-2");
    // With no band the wrapper holds the rule alone.
    expect(
      renderToString(
        <MarkdownPreview
          markdown={paper}
          emptyLabel="empty"
          highlight={{ start, end: start + 20, id: "cited-passage" }}
        />
      )
    ).not.toContain("data-the-band");
  });
});
