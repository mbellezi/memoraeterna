import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Textarea } from "./textarea";

describe("textarea", () => {
  it("is a native textarea, four rows by default, resizable in height only", () => {
    const html = renderToStaticMarkup(<Textarea id="description" defaultValue="Um guia" />);
    expect(html).toMatch(/<textarea[^>]*id="description"/u);
    expect(html).toContain('rows="4"');
    expect(html).toContain("resize-y");
    expect(html).toContain(">Um guia</textarea>");
    expect(html).not.toContain("aria-invalid");
  });

  it("marks an invalid text with aria-invalid and the danger boundary", () => {
    const html = renderToStaticMarkup(<Textarea invalid aria-describedby="note-error" rows={2} />);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="note-error"');
    expect(html).toContain('rows="2"');
    expect(html).toContain("border-danger");
    expect(html).not.toContain("border-border-strong");
  });

  it("shows disabled text in secondary ink on the soft fill, draws the strong boundary dashed, and stops resizing", () => {
    const html = renderToStaticMarkup(<Textarea disabled defaultValue="Feita depois" />);
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("opacity-50");
    expect(html).toContain("disabled:text-secondary-foreground");
    expect(html).toContain("disabled:bg-soft");
    expect(html).toContain("border-border-strong");
    expect(html).toContain("disabled:resize-none");
    // The non-colour cue that tells it from read-only: a dashed edge, still in `--border-strong`.
    expect(html).toContain("disabled:border-dashed");
  });

  it("keeps read-only text primary on the soft fill", () => {
    const html = renderToStaticMarkup(<Textarea readOnly defaultValue="Importada de" />);
    expect(html).toContain('readOnly=""');
    expect(html).toContain("read-only:bg-soft");
    expect(html).toContain("text-foreground");
    // Read-only keeps a solid edge: the dash belongs to disabled alone.
    expect(html).not.toMatch(/(?<!disabled:)border-dashed/u);
    expect(html).toContain("resize-y");
  });

  it("uses tokens only, at 13 px, with the focus ring outside", () => {
    const html = renderToStaticMarkup(<Textarea aria-label="Nota" />);
    expect(html).toContain('aria-label="Nota"');
    expect(html).toContain("text-sm");
    expect(html).toContain("border-border-strong");
    expect(html).toContain("focus-visible:outline-offset-2");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\b(?:slate|gray|cyan|teal|red|rose)-\d|text-\[/u);
  });
});
