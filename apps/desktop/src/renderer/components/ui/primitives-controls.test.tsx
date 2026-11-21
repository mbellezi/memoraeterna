import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { PrimitivesControls } from "./primitives-controls";
import { english, portuguese, recordsFor } from "./primitives-controls-copy";
import { PrimitivesFeedback } from "./primitives-feedback";

const never = () => new Promise<never>(() => undefined);

describe("the controls gallery", () => {
  const html = renderToStaticMarkup(
    <PrimitivesControls t={createTranslator("pt-BR")} copy={portuguese} load={never} />
  );

  it("shows every control it names, each in its states", () => {
    expect(html).toContain('data-surface="primitives-controls"');
    // The tag field is live: until its load answers, the frame says loading.
    expect(html).toContain('data-state="loading"');
    expect(html).toContain('role="spinbutton"');
    // Buttons: rest and disabled for every variant, the working one and the unavailable one.
    expect(html.match(/ disabled=""/g)!.length).toBeGreaterThanOrEqual(10);
    expect(html).toContain('data-busy="true"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("speaks one language: pt-BR carries no English sample word", () => {
    for (const word of ["Primary", "Cancel", "Delete", "Disabled", "Rest", "Working"])
      expect(html, word).not.toContain(`>${word}<`);
    expect(html).toContain("Principal");
    expect(html).toContain("Informe um ano entre 1500 e 2026.");
  });

  it("every invalid control is followed by its sentence", () => {
    // Two invalid fields (the summary and the year) each name their error.
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(html).toContain("Escreva um resumo para continuar.");
    expect(html).toContain("Informe um ano entre 1500 e 2026.");
  });

  it("a disabled control carries its reason as a description", () => {
    for (const reason of ["Definido pela fonte.", "Definido pelo modo de importação."])
      expect(html).toContain(reason);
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
    expect(html).not.toContain("<table");
  });

  it("shows the meters, the sliders, the switches and the toasts", () => {
    expect(html).toContain('role="meter"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('type="range"');
    expect(html).toContain('role="switch"');
    expect(html).toContain("7 · limit 6");
    expect(html).toContain("Over the limit");
    expect(html).toContain("Source imported.");
  });

  it("names the sample records in the language of its copy", () => {
    expect(recordsFor(english).map((row) => row.name)).toContain("Lactic fermentation");
    expect(recordsFor(portuguese).map((row) => row.name)).toContain("Fermentação lática");
  });
});
