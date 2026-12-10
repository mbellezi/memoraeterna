import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  pasteInto,
  typingField
} from "../../workspace/panels/import/composer/__fixtures__/textarea-dom";
import { editorInsertion } from "../../workspace/panels/import/composer/insertion";
import { clearAssetDataUrls } from "../../lib/cover-cache";
import { MarkdownEditor, MarkdownPreview, markdownHasText } from "./MarkdownEditor";

const t = createTranslator("pt-BR");
const preview = (markdown: string) =>
  renderToStaticMarkup(<MarkdownPreview markdown={markdown} emptyLabel="vazio" />);

describe("MarkdownPreview's blocks (D46 Preview)", () => {
  it("nests a list under its item, bullets in bullets and numbers in bullets", () => {
    const html = preview(
      "- um\n  - um.a\n  - um.b\n    1. fundo\n- dois\n\n- três depois de uma linha em branco"
    );
    expect(html).toMatch(
      /<ul[^>]*><li>um<ul[^>]*><li>um\.a<\/li><li>um\.b<ol[^>]*><li>fundo<\/li><\/ol><\/li><\/ul><\/li><li>dois<\/li><li>três/u
    );
  });

  it("shows task items with their state, among plain items too", () => {
    const html = preview("- [x] feito\n- [ ] a fazer\n- sem caixa");
    expect(html).toContain('data-task="done"');
    expect(html).toContain('data-task="open"');
    const boxes = html.match(/<input type="checkbox"[^>]*>/gu) ?? [];
    expect(boxes[0]).toContain('checked=""');
    expect(boxes[0]).toContain('disabled=""');
    expect(boxes[1]).not.toContain("checked");
    expect((html.match(/type="checkbox"/gu) ?? []).length).toBe(2);
    expect(html).toContain("<li>sem caixa</li>");
  });

  it("keeps an ordered list's first number", () => {
    expect(preview("3. três\n4. quatro")).toContain('<ol start="3"');
  });

  it("draws a pipe table with its header row", () => {
    const html = preview("| Medida | Valor |\n| --- | --- |\n| Itens | 7 ± 2 |");
    expect(html).toContain("<th");
    expect(html).toContain(">Medida</th>");
    expect(html).toContain(">7 ± 2</td>");
  });

  it("links only http and https addresses", () => {
    const html = preview("[ok](https://example.org) [no](javascript:alert(1)) [f](file:///etc)");
    expect(html).toContain('href="https://example.org"');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="file:');
    expect((html.match(/<a /gu) ?? []).length).toBe(1);
  });
});

describe("MarkdownEditor's keys (the Obsidian card's editor)", () => {
  let dom: TestDom;
  afterEach(async () => {
    vi.restoreAllMocks();
    await dom?.dispose();
  });

  /** The editor's value as its host holds it (this DOM's field does not report its own). */
  let latest = "";
  function Host({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    latest = value;
    return <MarkdownEditor id="md" t={t} label="Texto" value={value} onChange={setValue} />;
  }

  async function mount(initial: string) {
    dom = createTestDom();
    await dom.render(<Host initial={initial} />);
    const area = dom.document.getElementById("md") as HTMLTextAreaElement;
    return typingField(dom, area, initial.length).field;
  }

  it("bolds through the insertion helper on ⌘B", async () => {
    const apply = vi.spyOn(editorInsertion, "apply");
    const area = await mount("nota");
    expect(dom.key(area, "b", { metaKey: true })).toBe(false);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(latest).toBe(`nota**${t("markdown.placeholders.text")}**`);
  });

  it("continues a list on Enter and ends it on an empty item, each through the helper", async () => {
    const apply = vi.spyOn(editorInsertion, "apply");
    const area = await mount("- um");
    expect(dom.key(area, "Enter")).toBe(false);
    expect(latest).toBe("- um\n- ");
    // The caret follows the new value on the next frame.
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(dom.key(area, "Enter")).toBe(false);
    expect(latest).toBe("- um\n");
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("leaves Tab to the browser and does nothing during an IME composition", async () => {
    const area = await mount("- um");
    expect(dom.key(area, "Tab")).toBe(true);
    expect(dom.key(area, "Enter", { isComposing: true })).toBe(true);
    expect(dom.key(area, "Enter", { keyCode: 229 })).toBe(true);
    expect(latest).toBe("- um");
  });

  it("keeps plain paste: the browser pastes the clipboard's text", async () => {
    const area = await mount("");
    const uncancelled = await pasteInto(dom, area, { html: "<h1>Título</h1>", text: "Título" });
    expect(uncancelled).toBe(true);
  });
});

const id1 = "11111111-1111-4111-8111-111111111111";
const id2 = "22222222-2222-4222-8222-222222222222";
const id3 = "33333333-3333-4333-8333-333333333333";
const png = "data:image/png;base64,iVBORw0KGgo=";

describe("MarkdownPreview's stored images and display formulas", () => {
  let dom: TestDom;
  let getAssetDataUrl: ReturnType<typeof vi.fn<(id: string) => Promise<string | null>>>;

  afterEach(async () => {
    await dom?.dispose();
    clearAssetDataUrls();
  });

  async function show(markdown: string, urls: Record<string, string | null | "fail"> = {}) {
    clearAssetDataUrls();
    dom = createTestDom();
    getAssetDataUrl = vi.fn(async (assetId: string) => {
      const url = urls[assetId];
      if (url === "fail") throw new Error("boom");
      return url ?? null;
    });
    (dom.window as unknown as { app: unknown }).app = { knowledge: { getAssetDataUrl } };
    await dom.render(<MarkdownPreview markdown={markdown} emptyLabel="vazio" t={t} />);
    // The data URLs arrive on the next turn.
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }

  const images = () => [...dom.host.querySelectorAll("img")] as HTMLImageElement[];
  const button = (name: RegExp) =>
    [...dom.host.querySelectorAll("button")].find((item) => name.test(item.textContent ?? "")) as
      HTMLButtonElement | undefined;

  it("parses an image line as a block of its own, with its offsets", () => {
    const markdown = `Antes\n\n![Gráfico](memora-asset:${id1})\n\nDepois`;
    const html = preview(markdown);
    expect(html).toContain('data-markdown-image="loading"');
    expect(html).toContain("Antes");
    expect(html).toContain("Depois");
    // The highlight finds the image block by its offsets, like any other block.
    const start = markdown.indexOf("![");
    const marked = renderToStaticMarkup(
      <MarkdownPreview
        markdown={markdown}
        emptyLabel="vazio"
        highlight={{ start, end: start + 5, id: "cited" }}
      />
    );
    expect(marked).toMatch(/data-cited-passage="true"[\s\S]*data-markdown-image/u);
    expect(marked.indexOf("Antes")).toBeLessThan(marked.indexOf("data-cited-passage"));
    expect(marked.indexOf("Depois")).toBeGreaterThan(marked.indexOf("data-markdown-image"));
  });

  it("shows a quiet loading state, then the image with its alt text", async () => {
    clearAssetDataUrls();
    dom = createTestDom();
    let resolve: (url: string) => void = () => undefined;
    getAssetDataUrl = vi.fn(() => new Promise<string | null>((done) => (resolve = done)));
    (dom.window as unknown as { app: unknown }).app = { knowledge: { getAssetDataUrl } };
    await dom.render(
      <MarkdownPreview
        markdown={`![Curva de dose](memora-asset:${id1})`}
        emptyLabel="vazio"
        t={t}
      />
    );
    expect(dom.host.querySelector('[role="status"]')).not.toBeNull();
    expect(images()).toHaveLength(0);
    await dom.act(async () => resolve(png));
    expect(dom.host.querySelector('[role="status"]')).toBeNull();
    expect(images()).toHaveLength(1);
    expect(images()[0]!.getAttribute("src")).toBe(png);
    expect(images()[0]!.getAttribute("alt")).toBe("Curva de dose");
    expect(getAssetDataUrl).toHaveBeenCalledWith(id1);
  });

  it("names an image with no alt text by a generic label and keeps alt empty", async () => {
    await show(`![](memora-asset:${id1})`, { [id1]: png });
    expect(images()[0]!.getAttribute("alt")).toBe("");
    expect(dom.host.querySelector("figure")?.getAttribute("aria-label")).toBe(
      t("markdown.asset.figure")
    );
    expect(t("markdown.asset.figure")).toBe("Figura da fonte");
  });

  it("says once, quietly, that an image is unavailable (missing or failed)", async () => {
    await show(`![](memora-asset:${id1})\n\n![](memora-asset:${id2})`, {
      [id1]: null,
      [id2]: "fail"
    });
    expect(images()).toHaveLength(0);
    const lines = [...dom.host.querySelectorAll('[data-markdown-image="unavailable"]')];
    expect(lines).toHaveLength(2);
    expect(lines[0]!.textContent).toBe("Imagem indisponível");
  });

  it("asks for each image once while it is on screen and again after a miss", async () => {
    await show(`![](memora-asset:${id1})\n\n![](memora-asset:${id1})`, { [id1]: png });
    expect(getAssetDataUrl).toHaveBeenCalledTimes(1);
    expect(images()).toHaveLength(2);
  });

  it("keeps the original crop of a table under a disclosure, closed by default", async () => {
    await show(
      `| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![](memora-asset:${id2} "original")\n\nDepois`,
      { [id2]: png }
    );
    expect(dom.host.querySelector("table")).not.toBeNull();
    expect(images()).toHaveLength(0);
    expect(getAssetDataUrl).not.toHaveBeenCalled();
    const show$ = button(/Ver original/u)!;
    expect(show$.getAttribute("aria-expanded")).toBe("false");
    await dom.act(async () => {
      show$.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(images()).toHaveLength(1);
    expect(images()[0]!.getAttribute("alt")).toBe("");
    expect(button(/Ocultar original/u)?.getAttribute("aria-expanded")).toBe("true");
    await dom.act(async () => {
      button(/Ocultar original/u)!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(images()).toHaveLength(0);
    expect(button(/Ver original/u)).toBeDefined();
    expect(dom.host.textContent).toContain("Depois");
  });

  it("keeps the original crop of a display formula under a disclosure too", async () => {
    await show(`$$\\frac{a}{b}$$\n\n![](memora-asset:${id3} "original")`, { [id3]: png });
    expect(dom.host.querySelector('[data-markdown-math="rendered"]')).not.toBeNull();
    expect(images()).toHaveLength(0);
    expect(button(/Ver original/u)).toBeDefined();
  });

  it("shows an original crop in any other place inline, like a figure", async () => {
    await show(
      `<!-- formula-not-decoded -->\n\n![](memora-asset:${id3} "original")\n\nTexto\n\n![](memora-asset:${id1} "original")`,
      { [id3]: png, [id1]: png }
    );
    expect(images()).toHaveLength(2);
    expect(button(/Ver original/u)).toBeUndefined();
    expect(dom.host.querySelector("figure")?.getAttribute("aria-label")).toBe(
      t("markdown.asset.original")
    );
  });

  it("does not take a crop after a comment for the table before it", async () => {
    await show(
      `| A |\n| --- |\n| 1 |\n\n<!-- formula-not-decoded -->\n\n![](memora-asset:${id2} "original")`,
      { [id2]: png }
    );
    expect(button(/Ver original/u)).toBeUndefined();
    expect(images()).toHaveLength(1);
  });

  it("gives only the first crop to a table, the next one is shown inline", async () => {
    await show(
      `| A |\n| --- |\n| 1 |\n\n![](memora-asset:${id1} "original")\n\n![](memora-asset:${id2} "original")`,
      { [id1]: png, [id2]: png }
    );
    expect(button(/Ver original/u)).toBeDefined();
    expect(images()).toHaveLength(1);
  });

  it("never loads a remote image: only its alt text reads", () => {
    const html = preview(
      "![Foto](https://example.org/a.png)\n\n![](https://example.org/b.png)\n\nVeja ![gráfico](http://x.test/c.png) aqui."
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("example.org");
    expect(html).not.toContain("x.test");
    expect(html).toContain("Foto");
    expect(html).toContain("Veja gráfico aqui.");
    expect((html.match(/<p/gu) ?? []).length).toBe(2);
  });

  it("draws a display formula with KaTeX, on one line or on lines of its own", () => {
    const one = preview("$$x^2$$");
    expect(one).toContain('data-markdown-math="rendered"');
    expect(one).toContain("katex-display");
    expect(one).toContain("katex-html");
    const many = preview("$$\n\\frac{a}{b}\n+ c\n$$");
    expect(many).toContain("katex-display");
    expect(many).toContain("mfrac");
  });

  it("falls back to the raw LaTeX in the code style when it cannot be drawn", () => {
    const html = preview("$$\\frac{a$$");
    expect(html).toContain('data-markdown-math="raw"');
    expect(html).toContain("<pre");
    expect(html).toContain("\\frac{a");
    expect(html).not.toContain("katex-error");
  });

  it("does not let a formula make a link or run markup", () => {
    const html = preview("$$\\href{javascript:alert(1)}{x}$$");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("href=");
  });

  it("leaves an unclosed or empty $$ as text", () => {
    expect(preview("$$\n\\frac{a}{b}")).not.toContain("katex");
    expect(preview("$$$$")).not.toContain("katex");
  });

  it("counts an image or a formula as something to read; a lone marker is not", () => {
    expect(markdownHasText(`![](memora-asset:${id1})`)).toBe(true);
    expect(markdownHasText("$$x^2$$")).toBe(true);
    expect(markdownHasText("<!-- image -->")).toBe(false);
    expect(markdownHasText("<!-- formula-not-decoded -->")).toBe(false);
    expect(markdownHasText("![](https://example.org/a.png)")).toBe(false);
  });

  it("shows a picture's note under it with its own label, an AI description or the read text", () => {
    const withT = (markdown: string) =>
      renderToStaticMarkup(<MarkdownPreview markdown={markdown} emptyLabel="vazio" t={t} />);
    const described = withT(
      `![](memora-asset:${id1})\n\n> [!figure-description] Figure description (AI-generated)\n` +
        "> Um fluxograma das formas integrais.\n>\n> Segundo parágrafo.\n\nDepois"
    );
    expect(described).toContain('data-figure-note="description"');
    expect(described).toContain(t("markdown.asset.figureDescription"));
    // The title written in the text (the content language) gives way to the reader's own label.
    expect(described).not.toContain("Figure description (AI-generated)");
    expect(described).toContain('<p class="m-0">Um fluxograma das formas integrais.</p>');
    expect(described).toContain('<p class="m-0">Segundo parágrafo.</p>');
    expect(described).not.toContain("<blockquote");
    expect(described).toMatch(/<\/aside>[\s\S]*Depois/u);
    const read = withT("> [!figure-text] Texto da figura\n> Integral Forms · Bn1 = Bn2");
    expect(read).toContain('data-figure-note="text"');
    expect(read).toContain(t("markdown.asset.figureText"));
    expect(read).toContain("Integral Forms · Bn1 = Bn2");
    // A plain quote is still a quote.
    expect(withT("> Uma citação.")).toContain("<blockquote");
  });

  it("leaves an image link inside a code block as code", () => {
    const html = preview("```\n![](memora-asset:" + id1 + ")\n```");
    expect(html).toContain("<code>");
    expect(html).not.toContain("data-markdown-image");
  });
});
