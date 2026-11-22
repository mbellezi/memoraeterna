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
import { MarkdownEditor, MarkdownPreview } from "./MarkdownEditor";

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
