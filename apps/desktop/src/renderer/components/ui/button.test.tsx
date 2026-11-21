import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Button } from "./button";

describe("button markup", () => {
  it("is the height of a field: 36 px by default, 28 px small", () => {
    expect(renderToStaticMarkup(<Button>Salvar</Button>)).toContain("min-h-9");
    expect(renderToStaticMarkup(<Button size="sm">Salvar</Button>)).toContain("min-h-7");
    expect(renderToStaticMarkup(<Button>Salvar</Button>)).not.toContain("min-h-[34px]");
  });

  it("wraps at words and breaks a longer one with hyphens, not anywhere", () => {
    const html = renderToStaticMarkup(<Button>Apagar tudo e recomeçar</Button>);
    expect(html).toContain("break-words");
    expect(html).toContain("hyphens-auto");
    // Only a long word is hyphenated: "anexos" moves to the next line whole.
    expect(html).toContain("hyphenate-limit-chars:9_4_4");
    expect(html).toContain("whitespace-normal");
    expect(html).not.toContain("overflow-wrap:anywhere");
  });

  it("types by variant: a submit is primary, the rest secondary", () => {
    expect(renderToStaticMarkup(<Button type="submit">Ok</Button>)).toContain("bg-accent");
    expect(renderToStaticMarkup(<Button>Ok</Button>)).toContain("border-border-strong");
  });

  it("the danger variant is the solid danger token on its on-solid text", () => {
    const html = renderToStaticMarkup(<Button variant="danger">Apagar</Button>);
    expect(html).toContain("bg-danger");
    expect(html).toContain("text-accent-foreground");
  });

  it("a chip is bounded by the strong boundary at rest and rings it a second time when pressed", () => {
    const html = renderToStaticMarkup(
      <Button variant="chip" aria-pressed="true">
        Livros
      </Button>
    );
    expect(html).toMatch(/class="[^"]*\bborder-border-strong\b/u);
    expect(html).not.toMatch(/(?<![\w-])border-border(?![\w-])/u);
    expect(html).toContain("aria-pressed:[box-shadow:0_0_0_1px_var(--border-strong)]");
    expect(html).toContain("aria-pressed:font-semibold");
  });

  it("hovers to the hover surface, never to the soft one a disabled control rests on", () => {
    for (const variant of ["secondary", "ghost", "link", "chip"] as const) {
      const html = renderToStaticMarkup(<Button variant={variant}>x</Button>);
      expect(html, variant).toContain("hover:bg-surface-hover");
      expect(html, variant).not.toContain("hover:bg-soft");
    }
  });

  it("a native disabled button has the disabled look, with no opacity and nothing that hovers", () => {
    for (const variant of [
      "primary",
      "secondary",
      "ghost",
      "link",
      "danger",
      "danger-outline",
      "chip"
    ] as const) {
      const html = renderToStaticMarkup(
        <Button variant={variant} disabled>
          Salvar
        </Button>
      );
      expect(html, variant).toContain('disabled=""');
      expect(html, variant).toContain("border-dashed");
      expect(html, variant).toContain("border-border-strong");
      expect(html, variant).toContain("bg-soft");
      expect(html, variant).toContain("text-secondary-foreground");
      expect(html, variant).toContain("cursor-not-allowed");
      expect(html, variant).not.toContain("opacity");
      expect(html, variant).not.toContain("hover:");
      // The variant's colours are replaced whole, so none races the disabled ones by stylesheet order.
      expect(html, variant).not.toMatch(/\b(?:bg-accent|bg-danger|bg-surface|bg-transparent)\b/u);
    }
  });

  it("unavailable is the same look with aria-disabled and no disabled attribute, so it stays focusable", () => {
    const html = renderToStaticMarkup(<Button unavailable>Apagar</Button>);
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("border-dashed");
    expect(html).toContain("bg-soft");
    expect(html).not.toContain("opacity");
  });

  it("busy keeps full strength and says so with aria-disabled, the wait cursor and a flag", () => {
    const html = renderToStaticMarkup(
      <Button busy variant="primary">
        Apagar
      </Button>
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('data-busy="true"');
    expect(html).toContain("cursor-wait");
    expect(html).toContain("bg-accent");
    expect(html).not.toContain("border-dashed");
    expect(html).not.toContain('disabled=""');
  });

  it("leaves a caller's own aria-disabled alone: it changes no look and the press goes through", () => {
    const html = renderToStaticMarkup(<Button aria-disabled="true">Manter</Button>);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("bg-surface");
    expect(html).not.toContain("border-dashed");
  });
});

describe("button behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  const button = () => dom.host.querySelector<HTMLButtonElement>("button")!;

  it("presses through when it is available", async () => {
    const onClick = vi.fn();
    await dom.render(<Button onClick={onClick}>Salvar</Button>);
    await dom.act(() => button().click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("a press does nothing while unavailable or busy, and the button keeps focus", async () => {
    const onClick = vi.fn();
    await dom.render(
      <Button unavailable onClick={onClick}>
        Salvar
      </Button>
    );
    dom.focus(button());
    await dom.act(() => button().click());
    expect(onClick).not.toHaveBeenCalled();
    expect(dom.document.activeElement).toBe(button());
    await dom.render(
      <Button busy onClick={onClick}>
        Salvar
      </Button>
    );
    await dom.act(() => button().click());
    expect(onClick).not.toHaveBeenCalled();
  });
});
