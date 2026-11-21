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

  it("draws a disabled box in the soft well with a neutral fill, quiets the label, keeps the reason", () => {
    const html = renderToStaticMarkup(
      <Checkbox
        id="audio"
        checked
        disabled
        onCheckedChange={noop}
        label="Transcrever o áudio"
        description="Sem áudio no arquivo."
      />
    );
    expect(html).toContain('disabled=""');
    // No opacity anywhere: the words never fade under AA, the reason least of all.
    expect(html).not.toContain("opacity-");
    expect(html).toContain("disabled:bg-soft");
    expect(html).toContain("disabled:data-[state=checked]:bg-border-strong");
    expect(html).toContain("disabled:data-[state=checked]:border-border-strong");
    expect(html).toMatch(/<label for="audio" class="[^"]*text-secondary-foreground[^"]*"/u);
    expect(html).toMatch(/id="audio-description" class="[^"]*text-secondary-foreground[^"]*"/u);
    expect(html).toMatch(/^<span class="[^"]*cursor-not-allowed/u);
    const alone = renderToStaticMarkup(
      <Checkbox checked disabled onCheckedChange={noop} aria-label="Transcrever o áudio" />
    );
    expect(alone).not.toContain("opacity-");
    expect(alone).toMatch(/^<span class="[^"]*cursor-not-allowed/u);
  });

  it("keeps its label and description together at the top when a row stretches it", () => {
    const html = renderToStaticMarkup(
      <Checkbox
        checked
        onCheckedChange={noop}
        label="Transcrever o áudio"
        description="Sem áudio."
      />
    );
    // Without `content-start` a taller neighbour's row would share its height out between the two lines.
    expect(html).toMatch(/^<span class="inline-grid[^"]*\bcontent-start\b/u);
  });

  it("keeps a caller's description ids first, then its own description", () => {
    const both = renderToStaticMarkup(
      <Checkbox
        id="rights"
        checked={false}
        invalid
        aria-describedby="rights-error"
        onCheckedChange={noop}
        label="Posso importar este arquivo"
        description="Só o que você tem direito de guardar."
      />
    );
    expect(both).toContain('aria-describedby="rights-error rights-description"');
    const callerOnly = renderToStaticMarkup(
      <Checkbox
        checked={false}
        aria-describedby="rights-error"
        onCheckedChange={noop}
        label="Posso importar"
      />
    );
    expect(callerOnly).toContain('aria-describedby="rights-error"');
    const none = renderToStaticMarkup(
      <Checkbox checked={false} onCheckedChange={noop} label="Posso importar" />
    );
    expect(none).not.toContain("aria-describedby");
  });

  it("keeps the danger boundary on an invalid box that is checked or mixed", () => {
    for (const checked of [true, "indeterminate"] as const) {
      const html = renderToStaticMarkup(
        <Checkbox checked={checked} invalid onCheckedChange={noop} aria-label="Anexos" />
      );
      expect(html).toContain("data-[state=checked]:border-danger");
      expect(html).toContain("data-[state=indeterminate]:border-danger");
      expect(html).not.toContain("border-accent");
    }
  });

  it("puts className on the outermost element, with or without a label", () => {
    const bare = renderToStaticMarkup(
      <Checkbox checked onCheckedChange={noop} aria-label="Linha" className="mt-1" />
    );
    expect(bare).toMatch(/^<span class="inline-flex h-5 items-center mt-1"><button/u);
    const row = renderToStaticMarkup(
      <Checkbox checked onCheckedChange={noop} label="Linha" className="mt-1" />
    );
    expect(row).toMatch(/^<span class="[^"]*\bmt-1"/u);
    expect(row.match(/mt-1/gu)).toHaveLength(1);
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
