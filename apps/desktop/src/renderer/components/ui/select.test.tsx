// A real DOM for the change event; keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Select, type SelectOption, type SelectOptionGroup } from "./select";

type Kind = "book" | "article" | "page";
const noop = () => undefined;
const kinds: SelectOption<Kind>[] = [
  { value: "book", label: "Livro" },
  { value: "article", label: "Artigo" },
  { value: "page", label: "Página da web", disabled: true }
];

describe("select markup", () => {
  it("is a native select with its choices, the chosen one selected, named by its label's id", () => {
    const html = renderToStaticMarkup(
      <Select id="kind" value="article" onValueChange={noop} options={kinds} />
    );
    expect(html).toMatch(/<select id="kind"/u);
    expect(html).toContain('<option value="book">Livro</option>');
    expect(html).toContain('<option value="article" selected="">Artigo</option>');
    expect(html).toContain('<option value="page" disabled="">Página da web</option>');
    expect(html).not.toContain('<option value=""');
    // The chevron is decoration.
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/u);
  });

  it("shows the placeholder while nothing is chosen, and it cannot be chosen back", () => {
    const html = renderToStaticMarkup(
      <Select value={null} placeholder="Escolha uma licença" onValueChange={noop} options={kinds} />
    );
    expect(html).toContain('<option value="" disabled="" selected="">Escolha uma licença</option>');
    expect(html).toContain("text-muted-foreground");
  });

  it("groups choices under their names", () => {
    const groups: SelectOptionGroup<Kind>[] = [
      { label: "Texto", options: kinds.slice(0, 2) },
      { label: "Web", options: kinds.slice(2) }
    ];
    const html = renderToStaticMarkup(
      <Select aria-label="Tipo" value="book" onValueChange={noop} options={groups} />
    );
    expect(html).toMatch(/<optgroup label="Texto"><option value="book" selected="">Livro/u);
    expect(html).toContain('<optgroup label="Web">');
    expect(html).toContain('aria-label="Tipo"');
  });

  it("marks an invalid value with aria-invalid and the danger boundary", () => {
    const html = renderToStaticMarkup(
      <Select
        value={null}
        invalid
        aria-describedby="license-error"
        onValueChange={noop}
        options={kinds}
      />
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="license-error"');
    expect(html).toContain("border-danger");
    expect(html).not.toContain("border-border-strong");
  });

  it("shows a locked value in secondary ink on the soft fill, a lock for the chevron, the strong boundary kept", () => {
    const html = renderToStaticMarkup(
      <Select disabled value="book" onValueChange={noop} options={kinds} />
    );
    expect(html).toMatch(/<select[^>]*disabled=""/u);
    expect(html).not.toContain("opacity-50");
    expect(html).toContain("disabled:bg-soft");
    expect(html).toContain("text-secondary-foreground");
    expect(html).toContain("border-border-strong");
    expect(html).toContain("lucide-lock");
    expect(html).not.toContain("lucide-chevron-down");
  });

  it("gives each state one text colour: placeholder, locked value, value", () => {
    const colour = (html: string) =>
      /<select[^>]*class="([^"]*)"/u
        .exec(html)?.[1]
        ?.split(" ")
        .filter((name) =>
          /^text-(?:foreground|secondary-foreground|muted-foreground)$/u.test(name)
        );
    expect(
      colour(renderToStaticMarkup(<Select value={null} onValueChange={noop} options={kinds} />))
    ).toEqual(["text-muted-foreground"]);
    expect(
      colour(
        renderToStaticMarkup(<Select value={null} disabled onValueChange={noop} options={kinds} />)
      )
    ).toEqual(["text-muted-foreground"]);
    expect(
      colour(
        renderToStaticMarkup(<Select value="book" disabled onValueChange={noop} options={kinds} />)
      )
    ).toEqual(["text-secondary-foreground"]);
    expect(
      colour(renderToStaticMarkup(<Select value="book" onValueChange={noop} options={kinds} />))
    ).toEqual(["text-foreground"]);
  });

  it("uses tokens only, at 13 px, with the focus ring outside", () => {
    const html = renderToStaticMarkup(<Select value="book" onValueChange={noop} options={kinds} />);
    expect(html).toContain("text-sm");
    expect(html).toContain("focus-visible:outline-offset-2");
    expect(html).toContain("focus-visible:outline-accent");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\b(?:slate|gray|cyan|teal|red|rose)-\d|text-\[/u);
  });
});

describe("select behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  it("reports the chosen value on change", async () => {
    const onValueChange = vi.fn();
    await dom.render(
      <Select aria-label="Tipo" value="book" onValueChange={onValueChange} options={kinds} />
    );
    const select = dom.host.querySelector("select")!;
    await dom.act(() => {
      Object.defineProperty(select, "value", { value: "article", configurable: true });
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    expect(onValueChange).toHaveBeenCalledWith("article");
  });
});
