import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { percent, percentUnit } from "./gallery-format";
import { PrimitivesControls } from "./primitives-controls";
import { english, portuguese, recordsFor } from "./primitives-controls-copy";
import { PrimitivesFeedback } from "./primitives-feedback";
import { PrimitivesSettings } from "./primitives-settings";

const never = () => new Promise<never>(() => undefined);

describe("the controls gallery", () => {
  const ptT = createTranslator("pt-BR");
  const html = renderToStaticMarkup(<PrimitivesControls t={ptT} copy={portuguese} load={never} />);
  const en = renderToStaticMarkup(
    <PrimitivesControls t={createTranslator("en")} copy={english} load={never} />
  );

  it("shows the buttons in each state and the fields, the frame following the tag load", () => {
    expect(html).toContain('data-surface="primitives-controls"');
    expect(html).toContain('data-state="loading"');
    expect(html.match(/ disabled=""/g)!.length).toBeGreaterThanOrEqual(10);
    expect(html).toContain('data-busy="true"');
    expect(html).toContain('aria-disabled="true"');
  });

  it("labels each chip's state, and the selected ones carry the check", () => {
    for (const word of ["selecionado", "repouso", "desativado", "desativado, selecionado"])
      expect(html, word).toContain(`>${word}<`);
    // The selected chip and the disabled selected one draw the check; two others do not.
    expect(html.match(/lucide-check/g)).toHaveLength(2);
  });

  it("puts only default buttons beside a field", () => {
    const row = html.slice(html.indexOf('data-sample="field-row"'));
    expect(row.slice(0, row.indexOf("</section>"))).not.toContain("min-h-7");
  });

  it("names the tag field with the import screen's word, in the person's language", () => {
    expect(html).toContain(">Tags</label>");
    expect(html).toContain("Tags da fonte");
    expect(en).toContain(">Tags</label>");
    expect(en).toContain("Source tags");
    expect(html).not.toContain("Etiquetas");
    // The disabled field hides its hint and removal; only the live one (loading here) has neither yet.
    expect(html).not.toContain("Pressione Tab");
  });

  it("speaks one language: pt-BR carries no English sample word", () => {
    for (const word of ["Primary", "Cancel", "Delete", "Disabled", "Rest", "Working"])
      expect(html, word).not.toContain(`>${word}<`);
    expect(html).toContain("Principal");
  });

  it("captions a disabled and a read-only field with words", () => {
    expect(html).toContain("Definido pela fonte.");
    expect(html).toContain("Somente leitura.");
    expect(en).toContain("Read-only.");
  });

  it("every invalid control is followed by its sentence", () => {
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1);
    expect(html).toContain("Escreva um resumo para continuar.");
  });
});

describe("the settings gallery", () => {
  const html = renderToStaticMarkup(
    <PrimitivesSettings t={createTranslator("pt-BR")} copy={portuguese} load={never} />
  );

  it("follows the load of the count: loading until it answers", () => {
    expect(html).toContain('data-surface="primitives-settings"');
    expect(html).toContain('data-state="loading"');
    expect(html).not.toContain("Notas no tópico");
  });

  it("shows the numbers, sliders, switches and toasts", () => {
    expect(html.match(/role="spinbutton"/g)!.length).toBeGreaterThanOrEqual(6);
    expect(html).toContain('type="range"');
    expect(html).toContain('role="switch"');
    expect(html).toContain("Proteger a biblioteca");
    expect(html).toContain("Fonte importada.");
    expect(html).toContain("Informe um ano entre 1500 e 2026.");
    expect(html).toContain("Definido pelo modo de importação.");
  });

  it("writes percents with the formatter, not a typed string", () => {
    expect(percent("pt-BR", 0.35)).toBe("35%");
    expect(percent("en", 0.35)).toBe("35%");
    expect(percentUnit("pt-BR")).toBe("%");
    expect(percentUnit("fr")).toMatch(/^\s?%$/u);
    expect(percent("fr", 0.35)).toMatch(/^35\s%$/u);
    expect(html).toContain(">35%<");
    expect(html).toContain('aria-valuetext="80%"');
  });
});

describe("the feedback gallery", () => {
  const html = renderToStaticMarkup(
    <PrimitivesFeedback t={createTranslator("en")} copy={english} load={never} />
  );

  it("starts in the loading state of its load: the unknown-share meter and no table yet", () => {
    expect(html).toContain('data-surface="primitives-feedback"');
    expect(html).toContain('data-state="loading"');
    expect(html).toContain("Counting…");
    // One phrase, not the same thing twice.
    expect(html).not.toMatch(/Counting…[^<]*<span[^>]*> · In progress/u);
    expect(html).not.toContain("<table");
  });

  it("shows the meters in their states, the shares as formatted percents", () => {
    expect(html).toContain('role="meter"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("7 · limit 6");
    expect(html).toContain("Over the limit");
    expect(html).toContain("100%");
  });

  it("names the sample records in the language of its copy, their ages from the formatter", () => {
    expect(recordsFor(english).map((row) => row.name)).toContain("Lactic fermentation");
    expect(recordsFor(portuguese).map((row) => row.name)).toContain("Fermentação lática");
    for (const row of recordsFor(english)) expect(Date.parse(row.updatedAt)).not.toBeNaN();
  });
});
