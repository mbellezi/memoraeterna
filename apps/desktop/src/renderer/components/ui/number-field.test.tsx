import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTranslator } from "@app/i18n";
import { Dialog, DialogContent } from "./dialog";
import { NumberField, parseNumber } from "./number-field";

const noop = () => undefined;

describe("parseNumber", () => {
  it("reads pt-BR: the comma is the decimal mark and the dot groups by three", () => {
    expect(parseNumber("12", "pt-BR")).toBe(12);
    expect(parseNumber("12,5", "pt-BR")).toBe(12.5);
    expect(parseNumber("1.000", "pt-BR")).toBe(1000);
    expect(parseNumber("1.234,5", "pt-BR")).toBe(1234.5);
    expect(parseNumber(",5", "pt-BR")).toBe(0.5);
    expect(parseNumber("-3", "pt-BR")).toBe(-3);
    expect(parseNumber("\u22123,5", "pt-BR")).toBe(-3.5);
    expect(parseNumber(" +7 ", "pt-BR")).toBe(7);
    // The other language's mark, a group that is not of three, and anything else are unreadable.
    for (const bad of [
      "12.5",
      "1.23",
      "1.2345",
      "1,2,3",
      "1.000.00",
      "",
      "abc",
      "12px",
      "1e3",
      "--1",
      ",",
      "-"
    ])
      expect(parseNumber(bad, "pt-BR"), bad).toBeNull();
  });

  it("reads en: the dot is the decimal mark and the comma groups by three", () => {
    expect(parseNumber("1,234.5", "en")).toBe(1234.5);
    expect(parseNumber("1,000", "en")).toBe(1000);
    expect(parseNumber("12.5", "en")).toBe(12.5);
    expect(parseNumber("\u22122", "en")).toBe(-2);
    for (const bad of ["12,5", "1,23", "1,234,56", "1 234"])
      expect(parseNumber(bad, "en"), bad).toBeNull();
  });

  it("reads fr: the narrow no-break space groups (a no-break space or a space too), the comma is decimal", () => {
    expect(parseNumber("12\u202f345,6", "fr")).toBe(12345.6);
    expect(parseNumber("12 345,6", "fr")).toBe(12345.6);
    expect(parseNumber("12\u00a0345,6", "fr")).toBe(12345.6);
    expect(parseNumber("1\u202f000", "fr")).toBe(1000);
    expect(parseNumber("12,5", "fr")).toBe(12.5);
    for (const bad of ["12.5", "12 34,5", "1,234.5"])
      expect(parseNumber(bad, "fr"), bad).toBeNull();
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

  it("an Escape inside the app's Dialog restores the draft first, from a capture listener on the window that is gone when there is no draft", async () => {
    const onOpenChange = vi.fn();
    // This DOM has no key event path through the window: the registrations are recorded and the
    // registered handler is called as the browser's capture phase would call it, before the document's.
    const added: Array<[string, (event: unknown) => void, unknown]> = [];
    const removed: Array<[string, (event: unknown) => void, unknown]> = [];
    const addEventListener = dom.window.addEventListener.bind(dom.window);
    const removeEventListener = dom.window.removeEventListener.bind(dom.window);
    dom.window.addEventListener = ((...args: Parameters<typeof addEventListener>) => {
      added.push(args as never);
      return addEventListener(...args);
    }) as typeof addEventListener;
    dom.window.removeEventListener = ((...args: Parameters<typeof removeEventListener>) => {
      removed.push(args as never);
      return removeEventListener(...args);
    }) as typeof removeEventListener;
    await dom.render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent t={createTranslator("pt-BR")} title="Páginas" portal={false}>
          <NumberField
            aria-label="Páginas"
            value={10}
            onValueChange={noop}
            invalidMessage="x"
            locale="pt-BR"
          />
        </DialogContent>
      </Dialog>
    );
    // No draft: nothing is listening, Escape goes on to the dialog.
    expect(added.filter(([type]) => type === "keydown")).toHaveLength(0);
    await type("55");
    const [, handler, capture] = added.find(([type]) => type === "keydown")!;
    expect(capture).toBe(true);
    const event = {
      key: "Escape",
      target: input(),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    await dom.act(() => handler(event));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(input().value).toBe("10");
    expect(onOpenChange).not.toHaveBeenCalled();
    // The draft is gone: the listener is removed, the next Escape is the dialog's.
    expect(removed).toContainEqual(["keydown", handler, true]);
    // Another element's Escape is not the field's.
    await type("56");
    const other = added.filter(([type]) => type === "keydown").at(-1)![1];
    const stray = {
      key: "Escape",
      target: dom.host,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    await dom.act(() => other(stray));
    expect(stray.preventDefault).not.toHaveBeenCalled();
  });

  it("ignores Enter that ends an IME composition, and commits a real Enter", async () => {
    const { onValueChange, element } = mount();
    await dom.render(element(10));
    await type("42");
    await dom.act(() =>
      handlers().onKeyDown!({
        key: "Enter",
        nativeEvent: { isComposing: true },
        preventDefault: noop
      })
    );
    await dom.act(() =>
      handlers().onKeyDown!({ key: "Enter", keyCode: 229, preventDefault: noop })
    );
    expect(onValueChange).not.toHaveBeenCalled();
    await dom.act(() =>
      handlers().onKeyDown!({ key: "Enter", nativeEvent: {}, preventDefault: noop })
    );
    expect(onValueChange).toHaveBeenCalledWith(42);
  });

  it("steps by an exponent-form step without losing it", async () => {
    const { onValueChange, element } = mount({ step: 1e-7, min: 0, max: 1, locale: "en" });
    await dom.render(element(0.0000001));
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: noop }));
    expect(onValueChange).toHaveBeenLastCalledWith(0.0000002);
  });

  it("with no locale prop writes and reads in the interface language (<html lang>)", async () => {
    const root = dom.document.documentElement;
    const before = root.lang;
    try {
      root.lang = "pt-BR";
      const { onValueChange, element } = mount({ max: 100000 });
      await dom.render(element(0.35));
      expect(input().value).toBe("0,35");
      await type("1.000");
      await blur();
      expect(onValueChange).toHaveBeenLastCalledWith(1000);
      root.lang = "en";
      await dom.render(element(0.5));
      expect(input().value).toBe("0.5");
    } finally {
      root.lang = before;
    }
  });

  it("reads what is typed in the field's own locale", async () => {
    const { onValueChange, element } = mount({ locale: "pt-BR", max: 100000 });
    await dom.render(element(10));
    await type("1.000");
    await blur();
    expect(onValueChange).toHaveBeenLastCalledWith(1000);
    await type("12.5");
    await blur();
    expect(input().getAttribute("aria-invalid")).toBe("true");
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

  it("with commitOnKeys off the step keys move the number in the box, clamped, and write nothing; Home and End are the caret's", async () => {
    const { onValueChange, element } = mount({ commitOnKeys: false, step: 2 });
    await dom.render(element(10));
    const prevented = vi.fn();
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: prevented }));
    expect(input().value).toBe("12");
    await dom.act(() => handlers().onKeyDown!({ key: "PageDown", preventDefault: prevented }));
    // 12 - 20 is below the range: the nearest end, still only in the box.
    expect(input().value).toBe("1");
    prevented.mockClear();
    await dom.act(() => handlers().onKeyDown!({ key: "Home", preventDefault: prevented }));
    await dom.act(() => handlers().onKeyDown!({ key: "End", preventDefault: prevented }));
    expect(prevented).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
    // The number is written on leaving the field.
    await blur();
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("with allowEmpty off an emptied box goes through parse like any text, and is not a value", async () => {
    const { onValueChange, element } = mount({
      allowEmpty: false,
      parse: (text: string) => (text.trim() === "" ? null : Number(text))
    });
    await dom.render(element(10));
    await type("  ");
    await blur();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(dom.host.textContent).toContain("Escreva só números.");
  });

  it("changes nothing on a read-only field", async () => {
    const { onValueChange, element } = mount({ readOnly: true });
    await dom.render(element(10));
    await dom.act(() => handlers().onKeyDown!({ key: "ArrowUp", preventDefault: noop }));
    await blur();
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
