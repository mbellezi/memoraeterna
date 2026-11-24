import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "@app/i18n";

import { PreviousNotes } from "./previous-notes";
import type { NoteRow } from "./source-panel-model";

/**
 * V8 (T243's last round): "Citam a versão de {data} do texto" and "Ver essa versão do texto" are one
 * choice: the newest of this source's own versions the page can open. A date only a part's row
 * cites is never named, so the link opens the text the sentence names, or the sentence names none.
 */
describe("the previous notes' line names only a version it can open (V8)", () => {
  const t = createTranslator("pt-BR");
  const own = "00000000-0000-4000-8000-0000000000d1";
  const part = "00000000-0000-4000-8000-0000000000e1";
  const row = (id: string, documentId: string, at: string, sourceItemId: string): NoteRow =>
    ({
      id,
      address: `memora://note/${id}`,
      title: `Nota ${id}`,
      createdAt: at,
      section: null,
      fresh: false,
      cited: { documentId, at, sourceItemId }
    }) as NoteRow;
  const render = (rows: NoteRow[], versions: ReadonlySet<string>) =>
    renderToStaticMarkup(
      <PreviousNotes
        t={t}
        rows={rows}
        now={Date.parse("2026-11-20T12:00:00.000Z")}
        open={false}
        paths={new Map()}
        onOpen={() => undefined}
        versions={versions}
        onShowVersion={() => undefined}
      />
    );
  const named = (html: string) =>
    /Citam a versão de (.+?) do texto/u.exec(html)?.[1]?.replace(/\s/gu, " ") ?? null;

  it("a part's newer cited text never dates the line: the date is the book's own, which the link opens", () => {
    const html = render(
      [
        row("a", own, "2026-11-01T12:00:00.000Z", "book"),
        row("b", part, "2026-11-15T12:00:00.000Z", "chapter")
      ],
      new Set([own])
    );
    expect({ named: named(html), button: html.includes("data-previous-version") }).toEqual({
      named: "1 nov",
      button: true
    });
  });

  it("with no version of its own it can open, the line names no date and offers no link", () => {
    const html = render([row("b", part, "2026-11-15T12:00:00.000Z", "chapter")], new Set([own]));
    expect(named(html)).toBeNull();
    expect(html).toContain("Citam uma versão anterior do texto");
    expect(html.includes("data-previous-version")).toBe(false);
  });

  it("the link sits on its own line, apart from the sentence (A6)", () => {
    const html = render([row("a", own, "2026-11-01T12:00:00.000Z", "book")], new Set([own]));
    expect(html).toMatch(/busca\.<\/p><p[^>]*><button[^>]*data-previous-version/u);
  });
});
