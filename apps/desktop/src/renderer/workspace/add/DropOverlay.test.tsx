import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { DropOverlay } from "./DropOverlay";
import type { ImportMode, Readiness } from "./add-model";

const draw = (readiness: Readiness, mode: ImportMode, locale = "en") =>
  renderToString(
    <DropOverlay t={createTranslator(locale as "en")} count={2} mode={mode} readiness={readiness} />
  ).replaceAll("<!-- -->", "");

describe("the drop card says why no notes will be written (W3T L29)", () => {
  it("adds a muted line when the mode is known and no model is ready to write", () => {
    const html = draw({ status: "ready", writer: false }, "searchable");
    expect(html).toContain("data-drop-needs-model");
    expect(html).toContain("Second brain needs a model that is ready to write.");
    expect(html).toContain("text-muted-foreground");
  });

  it("says it in Portuguese with its accents", () => {
    expect(draw({ status: "ready", writer: false }, "searchable", "pt-BR")).toContain(
      "Segundo cérebro precisa de um modelo pronto para escrever."
    );
  });

  it("stays silent when a model is ready, while the mode is read and when it could not be", () => {
    for (const readiness of [
      { status: "ready", writer: true },
      { status: "loading" },
      { status: "error" }
    ] as const)
      expect(draw(readiness, "secondBrain")).not.toContain("data-drop-needs-model");
  });

  it("is in every language", () => {
    for (const locale of supportedLanguageCodes)
      expect(draw({ status: "ready", writer: false }, "searchable", locale)).not.toContain(
        "[[missing"
      );
  });
});
