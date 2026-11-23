import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";

import type { LibrarySourceProgress } from "../../../../shared/ipc-library";
import { ContextDockContext } from "../../context-dock";
import { matchPanel, panelRegistry } from "../../PanelStack";
import { kind, loadStateOf, match, title } from "../source.panel";
import { openInMapAddress } from "./open-in-map";
import type { NotePath, SourceSnapshot } from "./source-controller";
import {
  doneProgress,
  noteIds,
  paperAddress,
  paperFixture,
  paperListedAddress,
  runningProgress,
  sourceFixture,
  sourceFixtureAddress,
  sourcePart
} from "./source-panel-fixtures";
import pageView from "./SourcePanelView.tsx?raw";
import { SourcePanelView } from "./SourcePanelView";
import tabBodies from "./source-tab-bodies.tsx?raw";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const now = new Date(2026, 10, 12, 9, 30).getTime();
const detail = sourceFixture(now);
const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const topicChip = (title: string): NotePath => ({
  status: "placed",
  crumbs: [{ id: "00000000-0000-4000-8000-000000000101", title }]
});

function snapshot(overrides: Partial<SourceSnapshot> = {}): SourceSnapshot {
  return {
    load: { status: "ready", detail },
    strip: { status: "ready", progress: runningProgress(now) },
    paths: new Map<string, NotePath>([
      [noteIds[0] as string, { status: "unplaced" }],
      [noteIds[1] as string, topicChip("Active mobility")]
    ]),
    parts: new Map([[sourcePart.id, sourcePart.title]]),
    cost: { status: "ready", estimate: { billing: "local" } },
    action: { status: "idle" },
    firstSource: false,
    readAt: now,
    relationsEpoch: 0,
    ...overrides
  };
}

function page(
  state: SourceSnapshot,
  options: { t?: Translator; address?: string; mode?: "full" | "compact"; current?: string } = {}
) {
  return renderToString(
    <SourcePanelView
      t={options.t ?? en}
      address={options.address ?? sourceFixtureAddress}
      mode={options.mode ?? "full"}
      current={options.current}
      detail={detail}
      snapshot={state}
      handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
    />
  );
}

const stripOf = (progress: LibrarySourceProgress | null): Partial<SourceSnapshot> => ({
  strip: progress ? { status: "ready", progress } : { status: "loading" }
});

describe("the panel module", () => {
  it("is the one for a source address, with or without an anchor, and for nothing else", () => {
    expect(kind).toBe("source");
    expect(match(sourceFixtureAddress)).toBe(true);
    expect(match(`${sourceFixtureAddress}#passage=${noteIds[0]}`)).toBe(true);
    expect(match(`${sourceFixtureAddress}#relation=${noteIds[0]}`)).toBe(true);
    expect(match(`memora://note/${noteIds[0]}`)).toBe(false);
    expect(match("memora://library")).toBe(false);
    expect(matchPanel(panelRegistry, sourceFixtureAddress)?.kind).toBe("source");
  });

  it("titles the spine with the summary's title", () => {
    expect(title({ title: "Complete streets" } as never)).toBe("Complete streets");
    expect(title(null)).toBe("");
  });

  it("reports one of the four states for each read", () => {
    expect(loadStateOf(snapshot({ load: { status: "loading" } }))).toBe("loading");
    expect(loadStateOf(snapshot({ load: { status: "error" } }))).toBe("error");
    expect(loadStateOf(snapshot({ load: { status: "missing" } }))).toBe("empty");
    expect(loadStateOf(snapshot())).toBe("success");
  });

  it("opens the Map on the source's relations, scoped to it (the stub T152 completes)", () => {
    expect(openInMapAddress(detail.id)).toBe(
      `memora://map/relations?scope=${encodeURIComponent(`memora://source/${detail.id}`)}`
    );
  });
});

describe("the live generation strip", () => {
  it("shows the header, six steps with their values, and the section ruler while it runs", () => {
    const html = page(snapshot());
    expect(html).toContain('data-strip="running"');
    expect(html).toContain("Generating knowledge from this source");
    for (const word of ["Read", "Passages", "Notes", "In the tree", "Summary", "Connections"])
      expect(html).toContain(`>${word}</b>`);
    expect(html).toContain("24 pages");
    expect(html).toContain("142 searchable");
    expect(html).toContain("7 of ~18");
    expect(html).toContain("6 placed");
    expect(html).toContain("after the notes");
    expect(html).toContain("Notes by section of the text");
    expect(html).toContain("Medellín");
    expect(html).toContain("local model, no cost");
    expect(html).toMatch(/about 8\u00a0min left/u);
    expect(html).toContain("ask this source");
  });

  it("lays the six steps out 3 by 2 in a compact strip and 6 across in a roomy one", () => {
    const html = page(snapshot());
    expect(html).toContain("grid-cols-3");
    expect(html).toContain("@md:grid-cols-6");
    expect(html).toContain("@max-md:nth-3:before:hidden");
  });

  it("says no time left, no money, when it knows neither", () => {
    const noEstimate = runningProgress(now);
    noEstimate.steps.notes = { state: "running", soFar: 0, estimate: null };
    const html = page(snapshot({ ...stripOf(noEstimate), cost: { status: "idle" } }));
    expect(html).not.toContain("min left");
    expect(html).not.toContain("no cost");
    expect(html).toContain("since ");
  });

  it("collapses to one line when the run is done", () => {
    const html = page(snapshot(stripOf(doneProgress(now))));
    expect(html).toContain('data-strip="done"');
    expect(html).toMatch(/Ready in 4\u00a0min/u);
    expect(html).toContain("18 notes");
    expect(html).toContain("1\u00a0connection");
    expect(html).toContain("1\u00a0suggestion");
    expect(html).not.toContain("Generating knowledge");
    // With no context panel to show, the line offers no way there.
    expect(html).not.toContain("See in History");
  });

  it("ends the done line with 'Ver no Hist\u00f3rico', which shows the context panel's Hist\u00f3rico", () => {
    // Design record 6.2: "Pronta em 4 min \u00b7 18 notas \u00b7 12 conex\u00f5es \u00b7 Ver no Hist\u00f3rico".
    const shown: string[] = [];
    const html = renderToString(
      <ContextDockContext.Provider
        value={{ docked: false, onLink: null, onShowTab: (tab) => shown.push(tab) }}
      >
        <SourcePanelView
          t={pt}
          address={sourceFixtureAddress}
          mode="full"
          detail={detail}
          snapshot={snapshot(stripOf(doneProgress(now)))}
          handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      </ContextDockContext.Provider>
    );
    const line = /data-strip="done"[\s\S]*?<\/section>/u.exec(html)?.[0] ?? "";
    expect(line).toMatch(
      /<button type="button" class="[^"]*text-accent[^"]*">Ver no Hist\u00f3rico</u
    );
    expect(line.indexOf("Ver no Hist\u00f3rico")).toBeGreaterThan(line.indexOf("sugest\u00e3o"));
  });

  it("names the failed stage in words, keeps what is saved, and offers one retry", () => {
    const failed = runningProgress(now);
    failed.run = {
      ...(failed.run as NonNullable<typeof failed.run>),
      status: "failed",
      failedStage: "atomicNotes"
    };
    const html = page(snapshot(stripOf(failed)));
    expect(html).toContain('data-strip="error"');
    expect(html).toContain("Could not finish the notes.");
    expect(html).toContain("What is already done stays saved.");
    expect(html.match(/Retry|Try again/gu)?.length).toBe(1);
    expect(html).not.toContain("atomicNotes");
  });

  it("says a model is needed, with one way to choose it", () => {
    const html = page(
      snapshot(stripOf({ ...runningProgress(now), needsYou: "no_model.no_route" }))
    );
    expect(html).toContain('data-strip="needsYou"');
    expect(html).toContain("A model is needed to write the notes.");
    expect(html).toContain("Choose the model");
  });

  it("says paused, with no control that does nothing", () => {
    const html = page(snapshot(stripOf({ ...runningProgress(now), paused: true })));
    expect(html).toContain('data-strip="paused"');
    expect(html).toContain("Paused by you.");
    const strip = html.slice(html.indexOf('data-strip="paused"'));
    expect(strip.slice(0, strip.indexOf("</section>"))).not.toContain("<button");
  });

  it("offers 'Generate notes' for a source stored on purpose", () => {
    const searchOnly = doneProgress(now);
    searchOnly.steps.notes = { state: "notApplicable", soFar: 0, estimate: null };
    searchOnly.steps.summary = { state: "notApplicable" };
    searchOnly.steps.relations = { state: "notApplicable", count: 0 };
    const html = page(snapshot(stripOf(searchOnly)));
    expect(html).toContain('data-strip="searchable"');
    expect(html).toContain("Stored and searchable, without notes.");
    expect(html).toContain("Generate notes");
  });

  it("draws the strip's own loading and failure in place, without taking the panel down", () => {
    const loading = page(snapshot({ strip: { status: "loading" } }));
    expect(loading).toContain('aria-hidden="true"');
    expect(loading).not.toContain("data-strip");
    const failed = page(snapshot({ strip: { status: "error" } }));
    expect(failed).toContain("The progress could not be read just now.");
    expect(failed.match(/Retry|Try again/gu)?.length).toBe(1);
    expect(failed).toContain("<h1");
  });
});

describe("the notes", () => {
  it("list newest first with the path chip, the section and the new-dot, and no fill on the newest", () => {
    const html = page(snapshot());
    expect(html).toContain("data-path-chip");
    expect(html).toContain('data-path="Active mobility"');
    expect(html).toContain("just now");
    expect(html).toContain("Looking for a place in the tree…");
    expect(html.indexOf("Protected bike lanes")).toBeLessThan(html.indexOf("A bus-only lane"));
    expect(html).toContain("7 so far · newest first");
    expect(html).toContain(`data-address="memora://note/${noteIds[1]}"`);
    // Space peeks: the quick-look reads `data-quick-look`, so every row carries it (and says the truth).
    expect(html).toContain(`data-quick-look="memora://note/${noteIds[1]}"`);
    expect(html.match(/data-quick-look=/gu)?.length).toBe(html.match(/data-address=/gu)?.length);
    expect(html).toContain("section Introduction");
    expect(html).toContain("section Bogotá");
    // The "·" before the section stays with the place: a wrapped section never starts on it.
    // Its left margin is the row's gap, so the space around it is even (eighth reading).
    expect(html).toMatch(
      /<\/span><span aria-hidden="true" class="ml-1\.5 [^"]*">·<\/span><\/span>/u
    );
    expect(html).not.toContain("\u00a0·");
    // Only the newest row carries the new-dot.
    expect(html.match(/just now/gu)?.length).toBe(1);
    expect(html).not.toMatch(/<span aria-hidden="true">·<\/span>/u);
  });

  it("say a place is being chosen for a topic the Gardener has not named yet, never a glyph alone", () => {
    // Gate U2, the interactions' first reading: five chips read "Tópico sem nome" at the first
    // import; the chip now says the place is being chosen.
    const paths = new Map<string, NotePath>([[noteIds[1] as string, topicChip("")]]);
    const html = page(snapshot({ paths }), { t: pt });
    expect(html).toContain('data-path="Lugar em definição"');
    expect(html).toMatch(
      /<span data-unnamed="" class="[^"]*italic[^"]*">Lugar em definição<\/span>/u
    );
    expect(html).not.toContain("Tópico sem nome");
    // A named crumb beside it keeps its own words and no italic.
    const deeper = new Map<string, NotePath>([
      [
        noteIds[1] as string,
        {
          status: "placed",
          crumbs: [
            { id: uuidOf(101), title: "" },
            { id: uuidOf(102), title: "Mobilidade ativa" }
          ]
        }
      ]
    ]);
    expect(page(snapshot({ paths: deeper }), { t: pt })).toContain(
      'data-path="Lugar em definição › Mobilidade ativa"'
    );
  });

  it("list the notes of the source's parts on a finished source, the part named as their section", () => {
    const html = page(snapshot(stripOf(doneProgress(now))), { t: pt });
    expect(html).not.toContain("Ainda sem notas desta fonte");
    expect(html).toContain("Fewer car lanes did not increase congestion");
    expect(html).toContain(`seção ${sourcePart.title}`);
    expect(html).toContain("Ver as 7 notas");
  });

  it("shows only the first six in the Overview, with a way to see all of them", () => {
    const html = page(snapshot());
    expect(html).toContain("See all 7 notes");
    expect(html).not.toContain("Short blocks lengthen the routes people walk");
  });

  it("holds one skeleton row for the next note while the notes are being written", () => {
    expect(page(snapshot())).toContain('<li aria-hidden="true"');
    expect(page(snapshot(stripOf(doneProgress(now))))).not.toContain('<li aria-hidden="true"');
  });

  it("introduces the Gardener on the first source, and teaches the row gestures otherwise", () => {
    expect(page(snapshot())).toContain("peeks without opening");
    const first = page(snapshot({ firstSource: true }));
    expect(first).toContain("the Gardener tidies the tree");
    expect(first).not.toContain("peeks without opening");
    expect(page(snapshot(stripOf(doneProgress(now))))).not.toContain("peeks without opening");
  });

  it("says what an empty source is and what to do, never a blank", () => {
    const bare = { ...detail, atomicNotes: [] };
    const html = renderToString(
      <SourcePanelView
        t={en}
        address={sourceFixtureAddress}
        mode="full"
        detail={bare}
        snapshot={snapshot({ ...stripOf({ ...doneProgress(now), run: null }) })}
        handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
      />
    );
    expect(html).toContain("No notes from this source yet");
    expect(html).toContain("Generate notes");
  });
});

describe("the page's content grid", () => {
  it("sits in the 912 px grid (600 + 48 + 264) that focus mode centres, text column inside it", () => {
    const html = page(snapshot());
    // The fixture is a paper, a container: its page is the workbench's grid, text and margin (D47).
    expect(html).toMatch(
      /data-source-grid=""[^>]*>\s*<div class="@container[^>]*>\s*<div[^>]*grid-cols-\[minmax\(0,600px\)_264px\][^>]*>\s*<article[^>]*data-source-page=""/u
    );
    expect(html).toContain("max-w-[57rem]");
    expect(html).toContain("data-source-margin");
  });

  it("hands the Connections list its epoch, so a promoted relation is read again in place", () => {
    expect(tabBodies).toContain("refreshToken={relationsEpoch}");
    expect(pageView).toContain("relationsEpoch={snapshot.relationsEpoch}");
  });
});

describe("the tabs", () => {
  const tabs = (html: string) =>
    [...html.matchAll(/data-tab="([a-z]+)"/gu)].map((match) => match[1]);

  it("are Overview, Notes, Connections, Content and Details, with counts on the lists", () => {
    const html = page(snapshot());
    // A paper is a container (D47), but one imported with its own text, no plan and no section
    // shows no sections tab (T241 round 2, D1): it opens on the Overview and keeps "Conteúdo".
    expect(tabs(html)).toEqual(["overview", "notes", "connections", "content", "details"]);
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(
      /aria-selected="true"[^>]*data-tab="overview"|data-tab="overview"[^>]*aria-selected="true"/u
    );
  });

  it("opens Connections for a relation anchor and Content for a passage anchor", () => {
    const relation = page(snapshot(), {
      address: `${sourceFixtureAddress}#relation=${noteIds[0]}`
    });
    expect(relation).toMatch(
      /aria-selected="true"[^>]*data-tab="connections"|data-tab="connections"[^>]*aria-selected="true"/u
    );
    expect(relation).toContain("Connections between this source");
    const chunk = detail.documents[0]?.chunks[2]?.id as string;
    const passage = page(snapshot(), { address: `${sourceFixtureAddress}#passage=${chunk}` });
    expect(passage).toMatch(
      /aria-selected="true"[^>]*data-tab="content"|data-tab="content"[^>]*aria-selected="true"/u
    );
    expect(passage).toContain("Showing the cited passage");
    expect(passage).toContain('id="cited-passage"');
    expect(passage).toContain("Traffic did not worsen");
  });

  it("counts the connections in the strip and the Conexões tab with the same numbers", () => {
    const html = page(snapshot(stripOf(doneProgress(now))), {
      t: pt,
      address: `${sourceFixtureAddress}#relation=${detail.relations[0]?.id}`
    });
    // Once in the strip's done line, once over the tab's list; the tab counts the kept connection
    // and says the suggestion apart in words, never their sum (gate U2 b, 22/36).
    expect(html).toContain(">1\u00a0conexão</span>");
    expect(html).toContain(">1\u00a0sugestão</span>");
    expect(html).toContain("1\u00a0conexão · 1\u00a0sugestão");
    expect(html).toMatch(
      /data-tab="connections"[^>]*>Conexões(?:<!-- -->)?<span[^>]*>1<\/span><span[^>]*>· (?:<!-- -->)?1\u00a0sugestão<\/span>/u
    );
    expect(html).not.toMatch(/data-tab="connections"[^>]*>Conexões(?:<!-- -->)?<span[^>]*>2</u);
  });

  it("says the strip's and the tab heading's counts in the app's one wording, at 1,234 too", () => {
    const done = doneProgress(now);
    const progress = {
      ...done,
      steps: { ...done.steps, relations: { state: "done" as const, count: 1234, suggested: 1234 } }
    };
    const [applied, suggested] = detail.relations;
    const many = {
      ...detail,
      relations: [
        ...Array.from({ length: 1234 }, (_, n) => ({ ...applied!, id: uuidOf(1000 + n) })),
        ...Array.from({ length: 1234 }, (_, n) => ({ ...suggested!, id: uuidOf(5000 + n) }))
      ]
    };
    const html = renderToString(
      <SourcePanelView
        t={pt}
        address={`${sourceFixtureAddress}#relation=${applied!.id}`}
        mode="full"
        detail={many}
        snapshot={snapshot({ load: { status: "ready", detail: many }, ...stripOf(progress) })}
        handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
      />
    ).replace(/\u00a0/gu, " ");
    // The strip's parts and the tab heading's line, both from connectionCountParts/Words.
    expect(html).toContain(">1.234 conexões</span>");
    expect(html).toContain(">1.234 sugestões</span>");
    expect(html).toContain("1.234 conexões · 1.234 sugestões");
    expect(html).toMatch(
      /data-tab="connections"[^>]*>Conexões(?:<!-- -->)?<span[^>]*>1.234<\/span>/u
    );
  });

  it("pages a long Conexões list as the Notes tab does, keeping the named relation on the page", () => {
    const many = Array.from({ length: 70 }, (_, index) => ({
      ...detail.relations[1]!,
      id: `00000000-0000-4000-8000-${String(900 + index).padStart(12, "0")}`
    }));
    const long = { ...detail, relations: many };
    const render = (address: string) =>
      renderToString(
        <SourcePanelView
          t={pt}
          address={address}
          mode="full"
          detail={long}
          snapshot={snapshot({ load: { status: "ready", detail: long } })}
          handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      );
    const rows = (html: string) => html.match(/<li class="border-t border-border py-3/gu)?.length;
    const first = render(`${sourceFixtureAddress}#relation=${many[0]!.id}`);
    expect(rows(first)).toBe(30);
    expect(first).toContain("Mostrar mais 30");
    expect(first).toContain("0\u00a0conexões · 70\u00a0sugestões");
    expect(rows(render(`${sourceFixtureAddress}#relation=${many[44]!.id}`))).toBe(45);
  });

  it("lands on a cited passage of a converted paper: captioned, tables drawn, no markup shown", () => {
    const paper = paperFixture(now);
    const html = renderToString(
      <SourcePanelView
        t={pt}
        address={paperAddress}
        mode="full"
        detail={paper}
        snapshot={snapshot({
          load: { status: "ready", detail: paper },
          ...stripOf(doneProgress(now))
        })}
        handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
      />
    );
    expect(html).toMatch(/data-cited-rule=""[^>]*><p data-cited-label=""[^>]*>Trecho citado<\/p>/u);
    expect(html).toContain("<table");
    expect(html).not.toContain("&lt;!--");
    expect(html).not.toContain("|---");
    expect(html).not.toContain("## ");
    // The passage lands by its start, below the sticky ribbon.
    expect(tabBodies).toContain('block: "start"');
    expect(html.match(/<div id="cited-passage"[^>]*>/u)?.[0]).toContain("scroll-mt-14");
    // A quiet mark (gate U2 b, 41): the 2 px bar and its caption, no focus ring on the landing
    // target, which the reader focuses for a screen reader only, and no fill: a whole chunk
    // painted with the selection tint was a 30-line block (gate U2, the interactions' reading).
    // The wrapper is the landing's target (no rule, no ring, no fill); the accent rule is the
    // ruled block inside it, so a band above the passage sits outside the rule.
    const passage = html.match(/<div id="cited-passage"[^>]*>/u)?.[0] ?? "";
    expect(passage).toContain("outline-none");
    expect(passage).not.toContain("border-l-2");
    expect(passage).not.toMatch(
      /ring-|focus-visible:outline-2|bg-accent-soft|bg-surface-selected/u
    );
    const rule = html.match(/<div data-cited-rule=""[^>]*>/u)?.[0] ?? "";
    expect(rule).toContain("border-l-2 border-accent");
    expect(rule).not.toMatch(/ring-|bg-accent-soft|bg-surface-selected/u);
  });

  it("says which Question's citation opened the passage, with the way back to the answer", () => {
    const paper = paperFixture(now);
    const onBack = vi.fn();
    const render = (origin: { question: string; number: number | null } | null) =>
      renderToString(
        <SourcePanelView
          t={pt}
          address={paperAddress}
          mode="full"
          detail={paper}
          snapshot={snapshot({
            load: { status: "ready", detail: paper },
            ...stripOf(doneProgress(now))
          })}
          handlers={{
            onOpen: vi.fn(),
            onRetryStrip: vi.fn(),
            onRun: vi.fn(),
            want: vi.fn(),
            onBack
          }}
          origin={origin}
        />
      );
    const question = "How does what we remember fade as time passes after learning something new?";
    const landed = render({ question, number: 2 });
    expect(landed).toContain('data-landing="citation"');
    // The marks J6 reads: the citation's number and the way back.
    expect(landed).toContain('data-citation-number="2"');
    expect(landed).toContain("data-back-to-answer");
    // Drawn before it is measured, the sentence is whole and closes its quote.
    expect(landed).toContain(
      "Aberto pela citação 2 de “How does what we remember fade as time passes after learning something new?”"
    );
    // The band sits above the ruled passage, inside the landing's target and outside its rule; the
    // quiet caption is only for a landing that no Question opened.
    const wrapper = landed.indexOf('id="cited-passage"');
    const band = landed.indexOf("data-origin-band");
    const rule = landed.indexOf("data-cited-rule");
    expect(wrapper).toBeGreaterThan(-1);
    expect(band).toBeGreaterThan(wrapper);
    expect(rule).toBeGreaterThan(band);
    expect(landed).not.toContain("data-cited-label");
    expect(landed).toContain(`title="${question}"`);
    expect(landed).toMatch(/Voltar à resposta(?:<!-- -->)?<kbd[^>]*>⌘\[<\/kbd>/u);
    expect(landed).not.toContain("Mostrando o trecho citado");
    // An answer still being written has no stored number yet: the Question alone.
    expect(render({ question, number: null })).toContain("Aberto por uma citação de “");
    // From anywhere else (a note's "Ver o trecho"), the plain line and no way back.
    const plain = render(null);
    expect(plain).toContain('data-landing="passage"');
    expect(plain).toContain("Mostrando o trecho citado");
    expect(plain).not.toContain("Voltar à resposta");
  });

  it("lists passages at the list's size: a heading is a line, a marker-only passage says so", () => {
    const paper = paperFixture(now);
    const html = renderToString(
      <SourcePanelView
        t={pt}
        address={paperListedAddress}
        mode="full"
        detail={paper}
        snapshot={snapshot({
          load: { status: "ready", detail: paper },
          ...stripOf(doneProgress(now))
        })}
        handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
      />
    );
    const list = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    expect(list).toContain('<details class="mt-6 rounded-lg border border-border" open=""');
    // "## Method" opens the cited passage: a semibold line of the card's size, never text-2xl.
    expect(list).toMatch(
      /<h2 class="m-0 text-sm leading-6 font-semibold text-foreground">Method<\/h2>/u
    );
    expect(list).not.toMatch(/text-(?:xl|2xl|3xl)|text-reading/u);
    expect(list).toContain("Este trecho não tem texto para ler.");
    expect(list).not.toContain("Comece a escrever");
    expect(list).not.toContain("&lt;!--");
  });

  it("draws the origin of a listed passage as a band of its own above the passage", () => {
    const paper = paperFixture(now);
    const html = renderToString(
      <SourcePanelView
        t={pt}
        address={paperListedAddress}
        mode="full"
        detail={paper}
        snapshot={snapshot({
          load: { status: "ready", detail: paper },
          ...stripOf(doneProgress(now))
        })}
        handlers={{
          onOpen: vi.fn(),
          onRetryStrip: vi.fn(),
          onRun: vi.fn(),
          want: vi.fn(),
          onBack: vi.fn()
        }}
        origin={{ question: "What fades?", number: 1 }}
      />
    );
    const list = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    const band = list.match(
      /<div data-landing="citation" data-origin-band=""[^>]*class="([^"]*)"/u
    );
    // A soft ground, never the passage's accent rule, and the way back as a button with its key.
    expect(band?.[1]).toContain("bg-soft");
    expect(band?.[1]).not.toContain("border-l");
    expect(list).toContain("Aberto pela citação 1 de “What fades?”");
    expect(list).toMatch(/data-back-to-answer=""[^>]*>Voltar à resposta/u);
    expect(list.indexOf("data-origin-band")).toBeLessThan(list.indexOf("Method"));
  });

  it("opens Content on a span too, and says so when the passage is no longer there", () => {
    const span = detail.documents[0]?.chunks[1]?.sourceSpanId as string;
    expect(page(snapshot(), { address: `${sourceFixtureAddress}#span=${span}` })).toContain(
      'id="cited-passage"'
    );
    const gone = page(snapshot(), {
      address: `${sourceFixtureAddress}#passage=00000000-0000-4000-8000-0000000000ff`
    });
    expect(gone).toContain("not in the current version of the source");
    expect(gone).not.toContain('id="cited-passage"');
  });

  it("show no graph in Connections (the Map owns it, D19)", () => {
    const html = page(snapshot(), { address: `${sourceFixtureAddress}#relation=${noteIds[0]}` });
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("SourceConnectionGraph");
  });
});

describe("the compact form (the previous panel)", () => {
  it("lists the notes with the one that is open marked", () => {
    const html = page(snapshot(), { mode: "compact", current: `memora://note/${noteIds[1]}` });
    expect(html).toContain("data-compact");
    expect(html).toContain(`data-quick-look="memora://note/${noteIds[1]}"`);
    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain("data-strip");
    expect(html.match(/aria-current="true"/gu)?.length).toBe(1);
  });
});

describe("pt-BR", () => {
  const english = [
    "Generating",
    "Notes by section",
    "Read<",
    "In the tree",
    "so far",
    "Open in Map",
    "Overview",
    "Details",
    "Connections",
    "Summary",
    "Looking for",
    "just now",
    "peeks"
  ];

  it("has no English chrome and no missing key on the page in any strip form", () => {
    const failed = runningProgress(now);
    failed.run = {
      ...(failed.run as NonNullable<typeof failed.run>),
      status: "failed",
      failedStage: "embedding"
    };
    const forms = [
      runningProgress(now),
      doneProgress(now),
      failed,
      { ...runningProgress(now), needsYou: "no_model.no_route" },
      { ...runningProgress(now), paused: true }
    ];
    for (const progress of forms) {
      const html = page(snapshot(stripOf(progress)), { t: pt });
      expect(html).not.toContain("[[missing");
      for (const word of english) expect(html, word).not.toContain(word);
    }
    const running = page(snapshot(), { t: pt });
    expect(running).toContain("Gerando conhecimento desta fonte");
    expect(running).toContain("Procurando lugar na árvore…");
    expect(running).toContain("agora mesmo");
    expect(running).toContain("Abrir no Mapa");
    expect(running).toContain("modelo local, sem custo");
    expect(running).toMatch(/faltam cerca de 8\u00a0min/u);
    expect(running).toContain("7 de ~18");
    expect(running).toContain("Visão geral");
  });

  it("draws one accent line on a focused current tab: the outline, with no underline beside it", () => {
    const html = page(snapshot());
    const current = html.match(/<button[^>]*aria-selected="true"[^>]*>/u)?.[0] ?? "";
    expect(current).toContain("border-accent");
    expect(current).toContain("focus-visible:border-transparent");
    expect(html.match(/<button[^>]*aria-selected="false"[^>]*>/gu)?.join("")).not.toContain(
      "focus-visible:border-transparent"
    );
  });

  it("keeps every tab in the one row in pt-BR: the labels are whole words", () => {
    const html = page(snapshot(), { t: pt });
    for (const label of ["Visão geral", "Notas", "Conexões", "Conteúdo", "Detalhes"])
      expect(html).toContain(label);
  });
});
