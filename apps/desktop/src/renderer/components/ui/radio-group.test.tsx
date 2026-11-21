// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RadioGroup, type RadioOption } from "./radio-group";

type Mode = "fast" | "full" | "local" | "custom";
const noop = () => undefined;
const options: RadioOption<Mode>[] = [
  { value: "fast", label: "Rápido", description: "Só o texto, em segundos." },
  { value: "full", label: "Completo" },
  { value: "local", label: "Neste Mac", disabled: true },
  { value: "custom", label: "Personalizado" }
];

describe("radio group markup", () => {
  it("is a radiogroup named by its label, each choice a radio with its own label", () => {
    const html = renderToStaticMarkup(
      <RadioGroup label="Processamento" value="full" onValueChange={noop} options={options} />
    );
    const labelId = /<span id="([^"]+)"[^>]*>Processamento<\/span>/u.exec(html)?.[1];
    expect(labelId).toBeDefined();
    expect(html).toContain(`role="radiogroup"`);
    expect(html).toContain(`aria-labelledby="${labelId}"`);
    expect(html.match(/role="radio"/gu)).toHaveLength(4);
    expect(html.match(/aria-checked="true"/gu)).toHaveLength(1);
    for (const option of ["Rápido", "Completo", "Neste Mac", "Personalizado"])
      expect(html).toMatch(new RegExp(`<label for="[^"]+"[^>]*>${option}</label>`, "u"));
    expect(html).toMatch(/aria-describedby="[^"]+-description"/u);
  });

  it("chooses nothing while the value is null, and says so when that fails a check", () => {
    const html = renderToStaticMarkup(
      <RadioGroup
        label="Visibilidade"
        value={null}
        invalid
        onValueChange={noop}
        options={options}
      />
    );
    expect(html).not.toContain('aria-checked="true"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("border-danger");
  });

  it("disables one choice or the whole group: quieter labels, readable reasons, no opacity", () => {
    const described: RadioOption<Mode>[] = options.map((option) =>
      option.value === "local"
        ? { ...option, description: "Instale um modelo local primeiro." }
        : option
    );
    const one = renderToStaticMarkup(
      <RadioGroup label="Processamento" value="full" onValueChange={noop} options={described} />
    );
    expect(one.match(/<button[^>]*\sdisabled=""/gu)).toHaveLength(1);
    expect(one).not.toContain("opacity-");
    // Only the disabled choice's label steps down; its reason keeps the description's own ink.
    expect(one.match(/<label[^>]*text-secondary-foreground/gu)).toHaveLength(1);
    expect(one).toMatch(/<label[^>]*text-secondary-foreground[^>]*>Neste Mac<\/label>/u);
    expect(one).toMatch(
      /class="[^"]*text-secondary-foreground[^"]*">Instale um modelo local primeiro\.<\/span>/u
    );
    expect(one).toContain("disabled:bg-soft");
    expect(one).toContain("group-disabled:bg-border-strong");
    const all = renderToStaticMarkup(
      <RadioGroup
        label="Processamento"
        value="full"
        disabled
        onValueChange={noop}
        options={options}
      />
    );
    expect(all.match(/<button[^>]*\sdisabled=""/gu)).toHaveLength(4);
    expect(all).not.toContain("opacity-");
    expect(all.match(/<label[^>]*text-secondary-foreground/gu)).toHaveLength(4);
  });

  it("keeps each label on top of its description when a horizontal row stretches the choices", () => {
    const html = renderToStaticMarkup(
      <RadioGroup
        label="Processamento"
        orientation="horizontal"
        value="full"
        onValueChange={noop}
        options={options}
      />
    );
    expect(html.match(/class="inline-grid[^"]*\bcontent-start\b/gu)).toHaveLength(4);
  });

  it("passes the caller's error id to the group, and keeps danger on a chosen ring", () => {
    const html = renderToStaticMarkup(
      <RadioGroup
        label="Visibilidade"
        invalid
        aria-describedby="visibility-error"
        value="full"
        onValueChange={noop}
        options={options}
      />
    );
    expect(html).toMatch(
      /role="radiogroup"[^>]*aria-describedby="visibility-error"|aria-describedby="visibility-error"[^>]*role="radiogroup"/u
    );
    expect(html).toContain("data-[state=checked]:border-danger");
    expect(html).not.toContain("data-[state=checked]:border-accent");
  });

  it("can keep its name for assistive technology only", () => {
    const html = renderToStaticMarkup(
      <RadioGroup
        label="Processamento"
        hideLabel
        value="full"
        onValueChange={noop}
        options={options}
      />
    );
    expect(html).toMatch(/<span id="[^"]+" class="sr-only">Processamento<\/span>/u);
  });

  it("uses tokens only and draws the focus ring outside each ring", () => {
    const html = renderToStaticMarkup(
      <RadioGroup label="Processamento" value="full" onValueChange={noop} options={options} />
    );
    expect(html).toContain("focus-visible:outline-accent");
    // 1 px off the ring: the +2 gap around a chosen dot read as a target.
    expect(html).toContain("focus-visible:outline-offset-1");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\b(?:slate|gray|cyan|teal|red|rose)-\d/u);
  });
});

describe("radio group keyboard", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
    // Radix's radio asks whether it sits in a form; this DOM has no form constructor of its own.
    Object.defineProperty(globalThis, "HTMLFormElement", {
      value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
      configurable: true,
      writable: true
    });
    // Radix moves focus with `element.focus()`: route it to the page's focus, as a browser would.
    Object.defineProperty(dom.window.HTMLElement.prototype, "focus", {
      value(this: HTMLElement) {
        dom.focus(this);
      },
      configurable: true,
      writable: true
    });
  });
  afterEach(async () => {
    await dom.dispose();
  });

  const radio = (name: string) => {
    const label = [...dom.host.querySelectorAll("label")].find(
      (entry) => entry.textContent === name
    );
    return dom.host.querySelector<HTMLButtonElement>(`[id="${label?.getAttribute("for")}"]`)!;
  };

  it("is one tab stop that lands on the chosen choice", async () => {
    await dom.render(
      <RadioGroup label="Processamento" value="full" onValueChange={noop} options={options} />
    );
    const group = dom.host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(group.getAttribute("tabindex")).toBe("0");
    for (const choice of ["Rápido", "Completo", "Personalizado"])
      expect(radio(choice).getAttribute("tabindex")).toBe("-1");
    dom.focus(group);
    expect(dom.document.activeElement).toBe(radio("Completo"));
  });

  it("moves and chooses with the arrows, skipping a disabled choice", async () => {
    const onValueChange = vi.fn();
    await dom.render(
      <RadioGroup
        label="Processamento"
        value="full"
        onValueChange={onValueChange}
        options={options}
      />
    );
    dom.focus(radio("Completo"));
    dom.key(radio("Completo"), "ArrowDown");
    // Radix moves the focus on the next task.
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(dom.document.activeElement).toBe(radio("Personalizado"));
    expect(onValueChange).toHaveBeenLastCalledWith("custom");
  });

  it("chooses on a press", async () => {
    const onValueChange = vi.fn();
    await dom.render(
      <RadioGroup
        label="Processamento"
        value="full"
        onValueChange={onValueChange}
        options={options}
      />
    );
    await dom.act(() => radio("Rápido").click());
    expect(onValueChange).toHaveBeenCalledWith("fast");
  });
});
