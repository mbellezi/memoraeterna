import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Input } from "./input";
import { Field, FieldDescription, FieldError, TextField } from "./text-field";

const noop = () => undefined;

describe("field error", () => {
  it("is the solid danger triangle and a sentence in primary ink", () => {
    const html = renderToStaticMarkup(<FieldError id="e">Escolha uma opção.</FieldError>);
    expect(html).toContain('id="e"');
    expect(html).toContain("text-danger");
    expect(html).toContain("<svg");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/text-foreground/u);
    expect(html).toContain("Escolha uma opção.");
    // The sentence is not drawn in the danger hue: the hue is the triangle's alone.
    expect(html).not.toMatch(/<span class="[^"]*text-danger/u);
  });

  it("insets under a checkbox's or a radio's words", () => {
    expect(renderToStaticMarkup(<FieldError inset>x</FieldError>)).toContain("pl-6");
    expect(renderToStaticMarkup(<FieldError>x</FieldError>)).not.toContain("pl-6");
  });
});

describe("input", () => {
  it("is 36 px tall at 13 px with the strong boundary and the outline focus", () => {
    const html = renderToStaticMarkup(<Input aria-label="Título" />);
    expect(html).toContain("h-9");
    expect(html).toContain("text-sm");
    expect(html).not.toContain("text-xs");
    expect(html).toContain("border-border-strong");
    expect(html).toContain("focus-visible:outline-2");
    expect(html).toContain("focus-visible:outline-offset-2");
    expect(html).toContain("focus-visible:outline-accent");
    expect(html).not.toContain("ring-");
    expect(html).not.toContain("outline-none");
  });

  it("swaps the boundary for danger when invalid and says so with aria-invalid", () => {
    const html = renderToStaticMarkup(<Input aria-label="Título" invalid />);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("border-danger");
    expect(html).not.toContain("border-border-strong");
  });

  it("disabled has no opacity: the soft fill, a dashed edge and secondary ink; read-only keeps a solid edge", () => {
    const off = renderToStaticMarkup(<Input aria-label="Título" disabled />);
    expect(off).toContain('disabled=""');
    expect(off).not.toContain("opacity");
    expect(off).toContain("disabled:border-dashed");
    expect(off).toContain("disabled:bg-soft");
    expect(off).toContain("disabled:text-secondary-foreground");
    const readOnly = renderToStaticMarkup(<Input aria-label="Título" readOnly value="x" />);
    expect(readOnly).toContain("read-only:bg-soft");
    expect(readOnly).not.toContain("read-only:border-dashed");
  });
});

describe("field", () => {
  it("names the control with a label, 6 px above it, and the aside sits at the line's end", () => {
    const html = renderToStaticMarkup(
      <Field id="f" label="Descrição" aside="92 de 300">
        {({ id }) => <Input id={id} />}
      </Field>
    );
    expect(html).toMatch(/<label for="f"[^>]*>Descrição<\/label>/u);
    expect(html).toContain("gap-1.5");
    expect(html).toContain("92 de 300");
    expect(html).toContain('id="f"');
  });

  it("with an error, makes the control invalid and links the sentence, read before the description", () => {
    let seen: { describedBy?: string; invalid?: boolean } = {};
    const html = renderToStaticMarkup(
      <Field id="f" label="Licença" error="Escolha uma licença." description="Vale para o arquivo.">
        {(control) => {
          seen = control;
          return <Input id={control.id} />;
        }}
      </Field>
    );
    expect(seen).toMatchObject({ describedBy: "f-error f-description", invalid: true });
    expect(html).toMatch(/id="f-error"[^>]*>.*Escolha uma licença\./su);
    expect(html).toMatch(/id="f-description"[^>]*>Vale para o arquivo\./u);
  });

  it("without error or description passes no describedby and no invalid", () => {
    let seen: object = {};
    renderToStaticMarkup(
      <Field label="Nome">
        {(control) => {
          seen = control;
          return <Input id={control.id} />;
        }}
      </Field>
    );
    expect(Object.keys(seen)).toEqual(["id"]);
  });

  it("can keep the label for assistive technology only", () => {
    const html = renderToStaticMarkup(
      <Field id="f" label="Buscar" hideLabel aside="3">
        {({ id }) => <Input id={id} />}
      </Field>
    );
    expect(html).toMatch(/<label for="f" class="sr-only">Buscar<\/label>/u);
    expect(html).not.toContain(">3<");
  });

  it("a description is the quiet secondary line", () => {
    expect(renderToStaticMarkup(<FieldDescription id="d">Motivo.</FieldDescription>)).toMatch(
      /id="d" class="[^"]*text-secondary-foreground[^"]*">Motivo\./u
    );
  });
});

describe("text field", () => {
  it("is a labelled input holding the value", () => {
    const html = renderToStaticMarkup(
      <TextField
        id="title"
        label="Título"
        value="A salmoura"
        onValueChange={noop}
        placeholder="Dê um título"
      />
    );
    expect(html).toMatch(/<label for="title"[^>]*>Título<\/label>/u);
    expect(html).toContain('id="title"');
    expect(html).toContain('value="A salmoura"');
    expect(html).toContain('type="text"');
    expect(html).toContain('placeholder="Dê um título"');
    expect(html).not.toContain("aria-describedby");
  });

  it("with an error is invalid, described by the sentence, which is shown", () => {
    const html = renderToStaticMarkup(
      <TextField
        id="title"
        label="Título"
        value=""
        onValueChange={noop}
        error="Escreva um título."
        description="Aparece na lista."
      />
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="title-error title-description"');
    expect(html).toContain("border-danger");
    expect(html).toContain("Escreva um título.");
    expect(html).toContain("Aparece na lista.");
  });

  it("keeps a caller's aria-describedby after its own lines", () => {
    const html = renderToStaticMarkup(
      <TextField
        id="title"
        label="Título"
        value=""
        onValueChange={noop}
        description="Ajuda."
        aria-describedby="outside"
      />
    );
    expect(html).toContain('aria-describedby="title-description outside"');
  });

  it("disabled carries its reason as the description and has no opacity", () => {
    const html = renderToStaticMarkup(
      <TextField
        id="t"
        label="Idioma"
        value="Português"
        onValueChange={noop}
        disabled
        description="Definido pela fonte."
      />
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain("Definido pela fonte.");
    expect(html).not.toContain("opacity");
  });
});

describe("text field behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  it("reports what is typed", async () => {
    const onValueChange = vi.fn();
    await dom.render(<TextField label="Título" value="" onValueChange={onValueChange} />);
    const input = dom.host.querySelector<HTMLInputElement>("input")!;
    // This DOM has no `oninput`: the handler React holds is called as the browser would.
    const key = Object.keys(input).find((name) => name.startsWith("__reactProps$"))!;
    const handlers = (input as unknown as Record<string, Record<string, (event: unknown) => void>>)[
      key
    ]!;
    await dom.act(() => handlers.onChange!({ currentTarget: { value: "Nova" } }));
    expect(onValueChange).toHaveBeenCalledWith("Nova");
  });
});
