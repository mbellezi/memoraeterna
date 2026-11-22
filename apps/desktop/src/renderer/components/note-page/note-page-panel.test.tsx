import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { ContextDockContext } from "../../workspace/context-dock";
import { evidenceItem, fixtureId, notePage, relationItem, viewProps } from "./note-page-fixtures";
import { NotePageView } from "./NotePageView";

const render = (load: Parameters<typeof viewProps>[0], overrides = {}) =>
  renderToString(
    <NotePageView {...viewProps(load, { embedded: true, ...overrides })} />
  ).replaceAll("<!-- -->", "");

describe("the Note page in a panel (design record 6.3)", () => {
  it("puts the title and the meta first, then the status and the actions, then the prose", () => {
    const page = notePage();
    const html = render({ status: "ready", page });
    const title = html.indexOf("<h1");
    const meta = html.indexOf("Written by");
    const actions = html.indexOf("Mark as reviewed");
    const prose = html.indexOf("The curve is steep at first.");
    expect(title).toBeGreaterThan(-1);
    expect(meta).toBeGreaterThan(title);
    expect(actions).toBeGreaterThan(meta);
    expect(prose).toBeGreaterThan(actions);
  });

  it("says AI authorship once: the meta's 'Written by AI', no chip, the status beside the actions", () => {
    const html = render({ status: "ready", page: notePage() });
    expect(html).toContain("Written by <span");
    expect(html).not.toContain("AI generated");
    // The status and the actions are one row: one flex-wrap line, nothing between them.
    const status = html.indexOf("not reviewed by you yet");
    const actions = html.indexOf("Mark as reviewed");
    expect(status).toBeGreaterThan(-1);
    expect(html.slice(status, actions)).not.toContain("</header>");
    expect(html.slice(html.lastIndexOf("<div", status), status)).toContain("flex-wrap");
  });

  it("holds the prose to the reading measure and drops the protection sentence", () => {
    const html = render({ status: "ready", page: notePage() });
    expect(html).toContain("max-w-(--measure)");
    expect(html).not.toContain("protected from automatic changes");
  });

  it("becomes the wide sheet from 760 px: a 600 px column and a 264 px margin for Evidence", () => {
    const html = render({ status: "ready", page: notePage() });
    expect(html).toContain("@container");
    expect(html).toContain("@min-[760px]:grid-cols-[minmax(0,600px)_264px]");
    expect(html).toContain("@min-[760px]:gap-x-12");
    // Evidence is a numbered quote, not a box.
    expect(html).toContain("italic");
    expect(html).not.toContain("rounded-lg border border-border px-4 py-3");
  });

  it("offers one way on from a note that is gone: closing the panel", () => {
    const html = render({ status: "missing" });
    expect(html).toContain("This note is no longer in your library.");
    expect(html).toContain(">Close panel<");
    // The previous panel says it once: a neutral word, no second sentence and no close.
    const quiet = render({ status: "missing" }, { compact: true });
    expect(quiet).toContain("No longer here");
    expect(quiet).not.toContain("no longer in your library");
    expect(quiet).not.toContain(">Close panel<");
  });

  it("keeps the previous panel quiet when the read failed: one caption, no glyph, no retry", () => {
    const html = render({ status: "error" }, { compact: true });
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("Retry");
    expect(html).not.toContain('role="alert"');
  });

  it("draws quiet text actions and moves a note that already has a place", () => {
    const html = render(
      { status: "ready", page: notePage() },
      { place: { active: true, onPlaced: () => undefined } }
    );
    expect(html).toContain("Move to…");
    expect(html).not.toContain("Place in topic");
    expect(html).not.toContain("border-border-strong bg-surface text-foreground");
  });

  it("shows [n] of the prose as an accent numeral when Evidence lists that quote", () => {
    const base = notePage();
    const page = notePage({
      note: { ...base.note, bodyMarkdown: "A claim [1] and a stray [9]." }
    });
    const html = render({ status: "ready", page });
    expect(html).toContain('<sup class="ml-px text-xs font-semibold text-accent">1</sup>');
    expect(html).toContain("[9]");
  });

  it("calls the relations Connections, says the direction and offers a suggestion's answers", () => {
    const base = notePage();
    const page = notePage({
      relations: {
        total: 2,
        items: [
          relationItem({ id: fixtureId(60), type: "supports", direction: "incoming" }),
          relationItem({
            id: fixtureId(64),
            type: "extends",
            state: "suggested",
            probability: 0.7,
            other: { ...base.relations.items[0]!.other, id: fixtureId(65) }
          })
        ]
      }
    });
    const html = render({ status: "ready", page });
    expect(html).toContain(">Connections<");
    expect(html).toContain("supports this note");
    expect(html).toContain("border-dashed");
    expect(html).toContain(">Keep<");
    expect(html).toContain(">Remove<");
    // The graph belongs to the context panel: no List and Graph tabs here.
    expect(html).not.toContain('role="tablist"');
  });

  it("heads the page with the title the lists show, the idea statement as its lead line", () => {
    const html = render({ status: "ready", page: notePage() });
    const heading = /<h1[^>]*>([^<]*)<\/h1>/u.exec(html);
    expect(heading?.[1]).toBe("Forgetting curve");
    expect(html.indexOf("Forgetting is fastest right after learning")).toBeGreaterThan(
      html.indexOf("<h1")
    );
    // A title that says the idea itself has no lead line repeating it.
    const base = notePage().note;
    const same = render({
      status: "ready",
      page: notePage({ note: { ...base, title: base.ideaStatement } })
    });
    expect(same).toContain(`>${base.ideaStatement}</h1>`);
    expect(same).not.toContain(`>${base.ideaStatement}</p>`);
    // The heading takes focus when the page opens and draws no ring for it.
    expect(heading?.[0]).toContain("outline-none");
    expect(heading?.[0]).not.toContain("focus-visible");
  });

  it("says who wrote it in words and one plain status, never a model's ID", () => {
    const html = render({ status: "ready", page: notePage() });
    expect(html).toContain('title="writer-model"');
    expect(html).toMatch(/Written by <span[^>]*>AI<\/span>/u);
    expect(html).toContain("not reviewed by you yet");
    expect(html).not.toContain("active since creation");
    // A meta line ends on its date, with no full stop (gate U2, 11-17: "12 nov, 01:26.").
    expect(html).toMatch(/Written by <span[^>]*>AI<\/span>[^<]*\d{2}:\d{2}\s?(?:[AP]M)?</u);
  });

  it("names a related note by its title, and binds its stance phrase so no short word stands alone", () => {
    const base = notePage();
    const page = notePage({
      relations: {
        total: 1,
        items: [relationItem({ id: fixtureId(60), type: "related", direction: "unknown" })]
      }
    });
    const pt = renderToString(
      <NotePageView
        {...viewProps({ status: "ready", page }, { embedded: true }, createTranslator("pt-BR"))}
      />
    ).replaceAll("<!-- -->", "");
    expect(pt).toContain(">Spacing<");
    expect(pt).not.toContain(base.relations.items[0]?.other.ideaStatement ?? "never");
    // Narrower than the wide sheet the row stacks, so the phrase reads on one caption line above
    // the note ("está" stood alone in a 104 px column at 960, gate U2 fifth reading).
    const stance = /<span class="([^"]*)"><span class="inline-flex[^"]*"/u.exec(pt)?.[1] ?? "";
    expect(stance).toContain("basis-full");
    expect(stance).toContain("@min-[760px]:basis-44");
    expect(stance).not.toContain("basis-26");
    expect(pt).toContain("está relacionada a esta nota");
  });

  it("counts connections and suggestions apart, as the context panel does", () => {
    const other = notePage().relations.items[0]!.other;
    const items = [60, 62, 64].map((n) =>
      relationItem({
        id: fixtureId(n),
        state: "suggested",
        probability: 0.7,
        other: { ...other, id: fixtureId(n + 1) }
      })
    );
    const html = renderToString(
      <NotePageView
        {...viewProps(
          { status: "ready", page: notePage({ relations: { total: 3, items } }) },
          { embedded: true },
          createTranslator("pt-BR")
        )}
      />
    ).replaceAll("<!-- -->", "");
    expect(html).toMatch(/0\sconexões · 3\ssugestões/u);
    expect(html).not.toMatch(/0\sconexão\b/u);
    // Docked (gate U2, 11-17, finding 24): the chips are the count, the heading says it no more.
    const docked = renderToString(
      <NotePageView
        {...viewProps(
          { status: "ready", page: notePage({ relations: { total: 3, items } }) },
          { embedded: true, relationsView: "summary" },
          createTranslator("pt-BR")
        )}
      />
    ).replaceAll("<!-- -->", "");
    expect(docked.match(/3\ssugestões/gu)).toHaveLength(1);
    // With no connection yet the chips still say "0 conexões" beside the suggestions, once
    // (gate U2, fifth reading: the docked summary showed "19 sugestões" alone).
    expect(docked.match(/0\sconexões/gu)).toHaveLength(1);
    expect(docked).toMatch(/0\sconexões<\/li>/u);
  });

  it("heads Evidência and Conexões at one size, as two sections of one page (finding 59)", () => {
    const html = render({ status: "ready", page: notePage() });
    const heading = (word: string) => {
      const at = html.indexOf(`>${word}</h2>`);
      return html.slice(html.lastIndexOf("<h2", at), at);
    };
    const size = (classes: string) => classes.match(/text-(?:sm|base|lg|xl)/u)?.[0];
    expect(size(heading("Evidence"))).toBe("text-sm");
    expect(size(heading("Connections"))).toBe(size(heading("Evidence")));
  });

  it("teaches an empty Conexões: the record's sentence, the six stances and one next step", () => {
    const page = notePage({ relations: { total: 0, items: [] } });
    const quiet = render({ status: "ready", page });
    expect(quiet).toContain("No connections yet.");
    expect(quiet).toContain("border-dashed");
    expect(quiet).not.toContain("No relations to other notes");
    // With a way to link (the shell's), the empty box offers it.
    const link = vi.fn();
    const html = renderToString(
      <ContextDockContext.Provider value={{ docked: false, onLink: link }}>
        <NotePageView {...viewProps({ status: "ready", page }, { embedded: true })} />
      </ContextDockContext.Provider>
    );
    expect(html).toContain("Link to another note");
  });

  it("quotes the other note by its title in the card's explanation too, as its sentence does", () => {
    const relation = relationItem({
      explanation: {
        text: `<note-ref id="${fixtureId(1)}" /> is spaced like <note-ref id="${fixtureId(61)}" />.`,
        writtenBy: "writer-x"
      }
    });
    const html = render(
      { status: "ready", page: notePage({ relations: { total: 1, items: [relation] } }) },
      { openCard: relation.id }
    );
    const card = html.slice(html.indexOf('role="group"')).replace(/<[^>]*>/g, "");
    expect(card).toContain("is spaced like “Spacing”");
    expect(card).not.toContain(relation.other.ideaStatement);
  });

  it("lets a long section title wrap in Evidence while its passage and page marks stay whole", () => {
    const section =
      "Limitações e vantagens do desenho de sujeito único na replicação de Ebbinghaus";
    const page = notePage({
      evidence: {
        total: 1,
        items: [
          evidenceItem({ workTitle: "Replication of Ebbinghaus", sourceTitle: section, page: 7 })
        ]
      }
    });
    const html = render({ status: "ready", page });
    expect(html).toContain(`<span class="[overflow-wrap:anywhere]">${section}</span>`);
    expect(html).not.toContain(`whitespace-nowrap">${section}`);
    expect(html).toContain('<span class="whitespace-nowrap">passage\u00a018</span>');
    expect(html).toContain('<span class="whitespace-nowrap">p.\u00a07</span>');
  });

  it("quotes Evidence without the importer's Markdown; a heading-only passage is named, not quoted", () => {
    const page = notePage({
      evidence: {
        total: 2,
        items: [
          evidenceItem({
            workTitle: "Replication of Ebbinghaus",
            sourceTitle: "Abstract",
            excerpt: "## Abstract\n\nWe present a successful replication."
          }),
          evidenceItem({
            chunkId: fixtureId(43),
            workTitle: "Replication of Ebbinghaus",
            sourceTitle: "Method",
            excerpt: "### Method\n<!-- image -->"
          })
        ]
      }
    });
    const html = render({ status: "ready", page });
    expect(html).not.toContain("##");
    expect(html).not.toContain("&lt;!--");
    expect(html).toMatch(/whitespace-pre-line[^"]*">We present a successful replication.<\/div>/u);
    // One quote for two passages: the heading-only one keeps its numeral and its locator.
    expect(html.match(/<blockquote/gu)).toHaveLength(1);
    expect(html).toContain('<span class="[overflow-wrap:anywhere]">Method</span>');
  });

  it("only points to the docked context panel from an empty Conexões: it teaches once, beside", () => {
    const page = notePage({ relations: { total: 0, items: [] } });
    const html = renderToString(
      <ContextDockContext.Provider value={{ docked: true, onLink: vi.fn() }}>
        <NotePageView
          {...viewProps({ status: "ready", page }, { embedded: true, relationsView: "summary" })}
        />
      </ContextDockContext.Provider>
    ).replaceAll("<!-- -->", "");
    expect(html).toContain("The context panel beside it shows how to link this note.");
    // The teaching box, the stance legend and the link are the context panel's, not twice.
    expect(html).not.toContain("No connections yet. The Gardener");
    expect(html).not.toContain("border-dashed");
    expect(html).not.toContain("Link to another note");
  });

  it("says a suggestion's confidence and who suggested it in the row's words, in the card", () => {
    const relation = relationItem({
      id: fixtureId(60),
      state: "suggested",
      band: "suggest",
      calibration: "frozen",
      probability: 0.7,
      decidedBy: { model: "Qwen/Qwen3-Reranker-0.6B", kind: "local" }
    });
    const html = render(
      { status: "ready", page: notePage({ relations: { total: 1, items: [relation] } }) },
      { openCard: relation.id }
    );
    const card = html.slice(html.indexOf('role="group"')).replace(/<[^>]*>/g, " ");
    expect(card).toContain("medium confidence");
    expect(card).not.toContain("Possible");
    expect(card).not.toContain("Confidence:");
    expect(card).toMatch(/Suggested\s+local AI, on this computer/u);
    expect(card).not.toContain("Decided");
    // The model's ID is the tooltip, never the text.
    expect(html).toContain('title="Qwen/Qwen3-Reranker-0.6B"');
    expect(card).not.toContain("Qwen/Qwen3-Reranker-0.6B");
  });

  it("says a connection's confidence in the context panel's words (one vocabulary)", () => {
    const other = notePage().relations.items[0]!.other;
    const row = (n: number, overrides: Parameters<typeof relationItem>[0]) =>
      relationItem({ id: fixtureId(n), other: { ...other, id: fixtureId(n + 100) }, ...overrides });
    const meta = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    const render1 = (item: ReturnType<typeof relationItem>) =>
      meta(render({ status: "ready", page: notePage({ relations: { total: 1, items: [item] } }) }));
    // An applied relation with a calibrated probability: "Gardener · high confidence".
    const high = render1(row(70, { band: "apply", calibration: "frozen", probability: 0.9 }));
    expect(high).toContain("Gardener · high confidence");
    expect(high).not.toContain("strong");
    // A row says the word alone: the percentage is for the card (D42).
    expect(high).not.toMatch(/\d\s*%/);
    // An applied relation nobody calibrated says no word at all.
    expect(
      render1(row(71, { band: "apply", calibration: "uncalibrated", probability: null }))
    ).not.toMatch(/confidence/);
    // A suggestion has a word when its confidence is known; unknown, the row says nothing (its card does).
    expect(
      render1(row(72, { state: "suggested", band: "suggest", probability: null }))
    ).not.toMatch(/confidence/);
    expect(render1(row(73, { state: "suggested", band: "suggest", probability: 0.7 }))).toContain(
      "Gardener · medium confidence"
    );
  });

  it("draws a suggestion in the body as the context panel does: its words, Keep A and Remove ⌫", () => {
    // Gate U2, sixth reading: the body's rows said "Suggested" in a pill and plain Keep / Remove.
    const other = notePage().relations.items[0]!.other;
    const item = relationItem({
      id: fixtureId(80),
      type: "related",
      state: "suggested",
      band: "suggest",
      probability: 0.7,
      other: { ...other, id: fixtureId(180) }
    });
    const html = render({
      status: "ready",
      page: notePage({ relations: { total: 1, items: [item] } })
    });
    const words = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(words).toContain("suggestion · Gardener · medium confidence · also in the Inbox");
    expect(words).not.toContain("Suggested");
    expect(html).toMatch(/aria-keyshortcuts="a"[^>]*>.*Keep<kbd[^>]*>A<\/kbd>/);
    expect(html).toContain('aria-keyshortcuts="Backspace"');
  });
});
