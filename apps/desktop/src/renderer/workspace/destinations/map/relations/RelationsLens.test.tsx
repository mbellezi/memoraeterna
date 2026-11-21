import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { RelationsLens } from "./RelationsLens";

// The header is read as a window that draws the canvas has it ("Group by"); without
// WebGL the same control says "Group by" (the table's tests hold that wording).
vi.mock("../../../../components/graph/webgl", () => ({ isWebGLAvailable: () => true }));

const t = createTranslator("en");
const noop = () => undefined;

/** The lens before its first answer, as the server renders it (no effect runs). */
function loadingLens(): string {
  return renderToStaticMarkup(
    <RelationsLens
      t={t}
      active={false}
      scope={{ kind: "topic", id: "00000000-0000-4000-8000-000000000001" }}
      onOpenNote={noop}
      onShowTree={noop}
    />
  );
}

/** The opening tag of the first element carrying `marker`, and what follows it up to `end`. */
function slice(html: string, marker: string, end: string): string {
  const at = html.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<", at);
  return html.slice(start, html.indexOf(end, at) + end.length);
}

describe("the Grafo lens header", () => {
  it("never asks to choose a branch it cannot open: before the first answer the chip holds a bar", () => {
    const html = loadingLens();
    expect(html).toContain('data-state="loading"');
    const menu = t("mapRelations.scope.menu");
    const chip = slice(html, `aria-label="${menu}"`, "</button>");
    expect(chip).toContain("disabled");
    // The instruction stays the chip's name; its face shows no words until the branch is known.
    expect(chip.replace(/<[^>]*>/gu, "")).toBe("");
    expect(chip).toMatch(/aria-hidden="true" class="[^"]*w-28/u);
  });

  it("draws no grouping control before the first answer: it waits for the levels the branch has", () => {
    const html = loadingLens();
    expect(html).not.toContain(`aria-label="${t("mapRelations.depth.label")}"`);
    expect(html).not.toContain(t("mapRelations.depth.help"));
  });
});
