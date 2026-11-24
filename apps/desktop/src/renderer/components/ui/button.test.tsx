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

  it("wraps at word boundaries only: no automatic hyphenation, a single long word breaks anywhere", () => {
    const html = renderToStaticMarkup(<Button>Apagar tudo e recomeçar</Button>);
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).not.toContain("break-words");
    expect(html).toContain("hyphens-manual");
    expect(html).not.toContain("hyphens-auto");
    expect(html).not.toContain("hyphenate-limit-chars");
    expect(html).toContain("whitespace-normal");
  });

  it("sizes: default 36, compact 32, sm 28, icon 32 square, iconSm 24 square; none passes a caller's class", () => {
    const html = (size: "default" | "compact" | "sm" | "icon" | "iconSm") =>
      renderToStaticMarkup(<Button size={size}>x</Button>);
    expect(html("default")).toContain("min-h-9");
    expect(html("compact")).toContain("min-h-8");
    expect(html("sm")).toContain("min-h-7");
    expect(html("icon")).toMatch(/size-8 shrink-0 p-0/u);
    expect(html("iconSm")).toMatch(/size-6 shrink-0 p-0/u);
    for (const size of ["icon", "iconSm"] as const) expect(html(size)).not.toContain("min-h-");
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

  it("a disabled or unavailable link takes the one disabled look: it stops looking like a link (T243)", () => {
    const ghost = renderToStaticMarkup(
      <Button variant="ghost" disabled>
        Mostrar mais
      </Button>
    );
    expect(ghost).toContain("border-dashed");
    expect(ghost).toContain("bg-soft");
    for (const link of [
      renderToStaticMarkup(
        <Button variant="link" disabled>
          Saiba mais
        </Button>
      ),
      renderToStaticMarkup(
        <Button variant="link" unavailable>
          Renomear
        </Button>
      )
    ]) {
      expect(link).toContain("border-dashed");
      expect(link).toContain("border-border-strong");
      expect(link).toContain("bg-soft");
      expect(link).toContain("text-secondary-foreground");
      expect(link).toContain("cursor-not-allowed");
      // Nothing of the live link stays: no accent ink, no underline, no transparent ground.
      expect(link).not.toMatch(/\btext-accent\b/u);
      expect(link).not.toContain("underline");
      expect(link).not.toContain("bg-transparent");
      expect(link).not.toContain("opacity");
      expect(link).not.toContain("hover:");
    }
  });

  it("a selected chip draws a 12 px check before its label, in any state; an unselected one does not", () => {
    const pressed = renderToStaticMarkup(
      <Button variant="chip" aria-pressed="true">
        Livros
      </Button>
    );
    expect(pressed).toMatch(
      /<span aria-hidden="true" class="[^"]*size-3[^"]*"><svg[^>]*lucide-check/u
    );
    expect(pressed.indexOf("<svg")).toBeLessThan(pressed.indexOf("Livros"));
    const pressedOff = renderToStaticMarkup(
      <Button variant="chip" aria-pressed={true} disabled>
        Livros
      </Button>
    );
    expect(pressedOff).toContain("lucide-check");
    for (const unselected of [
      <Button key="a" variant="chip" aria-pressed="false">
        Livros
      </Button>,
      <Button key="b" variant="chip">
        Livros
      </Button>,
      <Button key="c" variant="secondary" aria-pressed="true">
        Livros
      </Button>
    ])
      expect(renderToStaticMarkup(unselected)).not.toContain("<svg");
  });

  it("a disabled or unavailable button draws every icon in its own ink, whatever colour the caller gave the icon", () => {
    const coloured = (props: object, variant?: "link" | "chip" | "primary") =>
      renderToStaticMarkup(
        <Button variant={variant ?? "secondary"} {...props}>
          <svg className="text-warning" />
          Podcasts
        </Button>
      );
    for (const props of [{ disabled: true }, { unavailable: true }])
      for (const variant of ["primary", "chip", "link"] as const)
        expect(coloured(props, variant), `${JSON.stringify(props)} ${variant}`).toContain(
          "[&amp;_svg]:text-secondary-foreground"
        );
    // An available or a busy button leaves the caller's colour alone.
    expect(coloured({})).not.toContain("[&amp;_svg]:text-secondary-foreground");
    expect(coloured({ busy: true })).not.toContain("[&amp;_svg]:text-secondary-foreground");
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

  // The platform turns Enter (on keydown) and Space (on keyup) into a click on a focused button: the
  // keys are dispatched, then that click, as the browser does.
  const press = async (key: "Enter" | " ") => {
    dom.key(button(), key);
    dom.keyUp(button(), key);
    await dom.act(() => button().click());
  };

  it("Enter and Space on an unavailable or a busy button call nothing", async () => {
    for (const flag of [{ unavailable: true }, { busy: true }] as const) {
      const onClick = vi.fn();
      await dom.render(
        <Button {...flag} onClick={onClick}>
          Salvar
        </Button>
      );
      await press("Enter");
      await press(" ");
      expect(onClick, JSON.stringify(flag)).not.toHaveBeenCalled();
    }
  });

  it("Enter and Space on an available button call it, once each", async () => {
    const onClick = vi.fn();
    await dom.render(<Button onClick={onClick}>Salvar</Button>);
    await press("Enter");
    await press(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("a submit button in a form does not submit while busy or unavailable: the click's default is prevented", async () => {
    for (const flag of [{ busy: true }, { unavailable: true }] as const) {
      await dom.render(
        <form>
          <Button type="submit" {...flag}>
            Salvar
          </Button>
        </form>
      );
      const click = new dom.window.Event("click", { bubbles: true, cancelable: true });
      await dom.act(() => {
        button().dispatchEvent(click);
      });
      expect(click.defaultPrevented, JSON.stringify(flag)).toBe(true);
    }
    // An available one leaves the click's default alone, so the form submits.
    await dom.render(
      <form>
        <Button type="submit">Salvar</Button>
      </form>
    );
    const free = new dom.window.Event("click", { bubbles: true, cancelable: true });
    await dom.act(() => {
      button().dispatchEvent(free);
    });
    expect(free.defaultPrevented).toBe(false);
  });
});
