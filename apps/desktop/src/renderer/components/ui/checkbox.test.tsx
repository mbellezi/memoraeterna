// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Checkbox } from "./checkbox";

const noop = () => undefined;

describe("checkbox markup", () => {
  it("is a checkbox named by its own label, its description linked", () => {
    const html = renderToStaticMarkup(
      <Checkbox
        id="summary"
        checked
        onCheckedChange={noop}
        label="Escrever um resumo"
        description="Um parágrafo no topo."
      />
    );
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toMatch(/<label for="summary"[^>]*>Escrever um resumo<\/label>/u);
    expect(html).toContain('aria-describedby="summary-description"');
    expect(html).toMatch(/id="summary-description"[^>]*>Um parágrafo no topo\.</u);
    expect(html).toContain('type="button"');
  });

  it("says mixed for a partly checked parent, and false when clear", () => {
    expect(
      renderToStaticMarkup(
        <Checkbox checked="indeterminate" onCheckedChange={noop} aria-label="Todos" />
      )
    ).toContain('aria-checked="mixed"');
    expect(
      renderToStaticMarkup(<Checkbox checked={false} onCheckedChange={noop} aria-label="Todos" />)
    ).toContain('aria-checked="false"');
  });

  it("marks an invalid box with aria-invalid and the danger boundary", () => {
    const html = renderToStaticMarkup(
      <Checkbox checked={false} invalid onCheckedChange={noop} label="Posso importar" />
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("border-danger");
    expect(html).not.toContain("border-border-strong");
  });

  it("rests a disabled row at half strength once, words included", () => {
    const html = renderToStaticMarkup(
      <Checkbox checked disabled onCheckedChange={noop} label="Transcrever o áudio" />
    );
    expect(html).toContain('disabled=""');
    expect(html.match(/opacity-50/gu)).toHaveLength(1);
    const alone = renderToStaticMarkup(
      <Checkbox checked disabled onCheckedChange={noop} aria-label="Transcrever o áudio" />
    );
    expect(alone).toContain("disabled:opacity-50");
  });

  it("uses tokens only and draws the focus ring outside the box", () => {
    const html = renderToStaticMarkup(
      <Checkbox checked onCheckedChange={noop} label="Escrever um resumo" />
    );
    expect(html).toContain("focus-visible:outline-accent");
    expect(html).toContain("focus-visible:outline-offset-2");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\b(?:slate|gray|cyan|teal|red|rose)-\d/u);
  });
});

describe("checkbox behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  const box = () => dom.host.querySelector<HTMLButtonElement>('[role="checkbox"]')!;

  it("toggles on a press (what Space does on the button) and reports a boolean", async () => {
    const onCheckedChange = vi.fn();
    await dom.render(
      <Checkbox checked={false} onCheckedChange={onCheckedChange} label="Extrair citações" />
    );
    await dom.act(() => box().click());
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("checks a mixed parent on a press", async () => {
    const onCheckedChange = vi.fn();
    await dom.render(
      <Checkbox checked="indeterminate" onCheckedChange={onCheckedChange} label="Todos" />
    );
    await dom.act(() => box().click());
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("ignores Enter, as a checkbox should", async () => {
    const onCheckedChange = vi.fn();
    await dom.render(<Checkbox checked={false} onCheckedChange={onCheckedChange} label="Notas" />);
    expect(dom.key(box(), "Enter")).toBe(false);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
