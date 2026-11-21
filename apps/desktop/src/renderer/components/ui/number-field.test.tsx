import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NumberField, parseDecimal } from "./number-field";

const noop = () => undefined;

describe("parseDecimal", () => {
  it("reads whole numbers and both decimal marks, and nothing else", () => {
    expect(parseDecimal("12")).toBe(12);
    expect(parseDecimal(" 12.5 ")).toBe(12.5);
    expect(parseDecimal("12,5")).toBe(12.5);
    expect(parseDecimal("-3")).toBe(-3);
    expect(parseDecimal(",5")).toBe(0.5);
    for (const bad of ["", "abc", "1,2,3", "12px", "1e3", "--1"])
      expect(parseDecimal(bad)).toBeNull();
  });
});

describe("number field markup", () => {
  it("is a spinbutton with its value, range and spoken value, the unit inside the box", () => {
    const html = renderToStaticMarkup(
      <NumberField
        aria-label="Páginas"
        value={24}
        onValueChange={noop}
        min={1}
        max={900}
        suffix="páginas"
        invalidMessage="Escreva só números."
        locale="pt-BR"
      />
    );
    expect(html).toContain('role="spinbutton"');
    expect(html).toContain('aria-valuenow="24"');
    expect(html).toContain('aria-valuemin="1"');
    expect(html).toContain('aria-valuemax="900"');
    expect(html).toContain('aria-valuetext="24 páginas"');
    expect(html).toContain('value="24"');
    expect(html).toContain('aria-label="Páginas"');
    expect(html).toContain("páginas");
    expect(html).toContain('inputMode="numeric"');
  });

  it("writes a decimal in the locale's mark and says it so", () => {
    const html = renderToStaticMarkup(
      <NumberField
        aria-label="Limite"
        value={0.35}
        onValueChange={noop}
        step={0.05}
        prefix="R$"
        invalidMessage="x"
        locale="pt-BR"
      />
    );
    expect(html).toContain('value="0,35"');
    expect(html).toContain('aria-valuetext="R$0,35"');
    expect(html).toContain('inputMode="decimal"');
  });

  it("a percent sign hugs the number and a unit word keeps its gap, in the spoken value too", () => {
    const render = (suffix: string) =>
      renderToStaticMarkup(
        <NumberField
          aria-label="Confiança"
          value={80}
          onValueChange={noop}
          suffix={suffix}
          invalidMessage="x"
        />
      );
    expect(render("%")).toContain('aria-valuetext="80%"');
    expect(render("%")).toContain("-ml-1.5");
    expect(render("\u202f%")).toContain('aria-valuetext="80\u202f%"');
    expect(render("\u202f%")).not.toContain("-ml-1.5");
    expect(render("pág.")).toContain('aria-valuetext="80 pág."');
    expect(render("pág.")).not.toContain("-ml-1.5");
  });

  it("an empty field has no value attributes", () => {
    const html = renderToStaticMarkup(
      <NumberField aria-label="Ano" value={null} onValueChange={noop} invalidMessage="x" />
    );
    expect(html).toContain('value=""');
    expect(html).not.toContain("aria-valuenow");
    expect(html).not.toContain("aria-invalid");
  });

  it("has the field's look: 36 px, the strong boundary, the outline focus around the box", () => {
    const html = renderToStaticMarkup(
      <NumberField aria-label="Ano" value={1} onValueChange={noop} invalidMessage="x" />
    );
    expect(html).toContain("h-9");
    expect(html).toContain("border-border-strong");
    expect(html).toContain("focus-within:outline-2");
    expect(html).toContain("focus-within:outline-offset-2");
    expect(html).toContain("focus-within:outline-accent");
  });

  it("disabled has no opacity: soft fill, dashed edge, secondary ink; read-only is soft with a solid edge", () => {
    const off = renderToStaticMarkup(
      <NumberField aria-label="Ano" value={1} onValueChange={noop} invalidMessage="x" disabled />
    );
    expect(off).toContain('disabled=""');
    expect(off).toContain("border-dashed");
    expect(off).toContain("bg-soft");
    expect(off).toContain("text-secondary-foreground");
    expect(off).not.toContain("opacity-");
    const readOnly = renderToStaticMarkup(
      <NumberField aria-label="Ano" value={1} onValueChange={noop} invalidMessage="x" readOnly />
    );
    expect(readOnly).toContain("bg-soft");
    expect(readOnly).not.toContain("border-dashed");
    expect(readOnly).toContain('readOnly=""');
  });

  it("an invalid field from the caller has the danger boundary and aria-invalid", () => {
    const html = renderToStaticMarkup(
      <NumberField aria-label="Ano" value={1} onValueChange={noop} invalidMessage="x" invalid />
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("border-danger");
  });
});

describe("number field behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  const input = () => dom.host.querySelector<HTMLInputElement>("input")!;
  // This DOM has no `oninput`: the handler React holds is called as the browser would.
  const handlers = () => {
    const key = Object.keys(input()).find((name) => name.startsWith("__reactProps$"))!;
    return (input() as unknown as Record<string, Record<string, (event: unknown) => void>>)[key]!;
  };
  const type = (text: string) =>
    dom.act(() => handlers().onChange!({ currentTarget: { value: text } }));
  const blur = () => dom.act(() => handlers().onBlur!({}));

  const mount = (props: Partial<Parameters<typeof NumberField>[0]> = {}) => {
    const onValueChange = vi.fn();
    const element = (value: number | null) => (
      <NumberField
        aria-label="Páginas"
        value={value}
        onValueChange={onValueChange}
        invalidMessage="Escreva só números."
        min={1}
        max={100}
        {...props}
      />
    );
    return { onValueChange, element };
  };

  it("does not report while typing, and commits on leaving the field", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("42");
    expect(onValueChange).not.toHaveBeenCalled();
    await blur();
    expect(onValueChange).toHaveBeenCalledWith(42);
  });

  it("commits on Enter and keeps Enter from submitting a form", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("7");
    const prevented = vi.fn();
    await dom.act(() => handlers().onKeyDown!({ key: "Enter", preventDefault: prevented }));
    expect(onValueChange).toHaveBeenCalledWith(7);
    expect(prevented).toHaveBeenCalled();
  });

  it("puts a number past the range at its nearest end", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("500");
    await blur();
    expect(onValueChange).toHaveBeenCalledWith(100);
    expect(input().value).toBe("100");
  });

  it("says in place when the text is not a number, reports nothing and clears when typing again", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("dez");
    await blur();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(input().getAttribute("aria-invalid")).toBe("true");
    const message = dom.host.textContent ?? "";
    expect(message).toContain("Escreva só números.");
    expect(input().getAttribute("aria-describedby")).toBeTruthy();
    expect(
      dom.host.querySelector(`#${input().getAttribute("aria-describedby")!.split(" ")[0]}`)
    ).not.toBeNull();
    await type("1");
    expect(input().getAttribute("aria-invalid")).toBeNull();
    expect(dom.host.textContent).not.toContain("Escreva só números.");
  });

  it("steps with the arrow keys by the step, ten with Shift or Page keys, and stays in range", async () => {
    const { onValueChange, element } = mount({ step: 2 });
    await dom.render(element(10));
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(12);
    await dom.act(() =>
      handlers().onKeyDown!({ key: "ArrowDown", shiftKey: true, preventDefault: noop })
    );
    // 12 - 20 is below the range: the nearest end.
    expect(onValueChange).toHaveBeenLastCalledWith(1);
    await dom.act(() => handlers().onKeyDown!({ key: "PageUp", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(21);
    await dom.act(() => handlers().onKeyDown!({ key: "Home", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(1);
    await dom.act(() => handlers().onKeyDown!({ key: "End", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(100);
  });

  it("steps a decimal without float noise", async () => {
    const { onValueChange, element } = mount({ step: 0.1, min: 0, max: 1, locale: "en" });
    await dom.render(element(0.2));
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(0.3);
  });

  it("puts the committed number back on Escape, and lets Escape through when nothing changed", async () => {
    const { element } = mount();
    await dom.render(element(10));
    await type("55");
    const stopped = vi.fn();
    await dom.act(() =>
      handlers().onKeyDown!({ key: "Escape", preventDefault: noop, stopPropagation: stopped })
    );
    expect(input().value).toBe("10");
    expect(stopped).toHaveBeenCalled();
    const second = vi.fn();
    await dom.act(() =>
      handlers().onKeyDown!({ key: "Escape", preventDefault: noop, stopPropagation: second })
    );
    expect(second).not.toHaveBeenCalled();
  });

  it("an empty field commits null; a value from outside replaces the text", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("  ");
    await blur();
    expect(onValueChange).toHaveBeenCalledWith(null);
    await dom.render(element(33));
    expect(input().value).toBe("33");
  });

  it("changes nothing on a read-only field", async () => {
    const { onValueChange, element } = mount({ readOnly: true });
    await dom.render(element(10));
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: noop }));
    await blur();
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
