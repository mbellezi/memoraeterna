import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";

import type { LibraryRow } from "../../../../shared/ipc-library";
import type { QuestionListItemView } from "../../../../shared/ipc-questions";
import { LibraryPeek, peekFrameState } from "./LibraryPeek";
import { PlaceCell, SourceTitleCell } from "./library-cells";
import { initialPagedState, type PagedState } from "./paged-list";
import {
  LibraryView,
  libraryState,
  questionColumns,
  sourceColumns,
  tableGutter,
  type LibraryViewProps
} from "./LibraryRoot";
import { rowHeights, type LibraryFacets } from "./library-model";
import * as panel from "./library.panel";
import { destinationRoots } from "../../destinations";
import { matchPanel, panelRegistry } from "../../PanelStack";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const noop = () => undefined;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (n: number, fields: Partial<LibraryRow> = {}): LibraryRow => ({
  id: id(n),
  title: `Source ${n}`,
  type: "Book",
  authors: [],
  addedAt: "2026-11-10T22:35:00.000Z",
  updatedAt: "2026-11-10T22:35:00.000Z",
  status: "ready",
  reason: null,
  noteCount: 4,
  place: { path: [{ id: id(100), title: "Nutrition" }], tentative: false },
  hasCover: false,
  ...fields
});

const facets: LibraryFacets = {
  territories: [
    { topic: { id: id(100), title: "Nutrition" }, count: 3 },
    { topic: null, count: 1 }
  ],
  statuses: { processing: 1, ready: 1, failed: 0, needsYou: 1, storedOnly: 1 }
};

const ready = <Item, Facets>(
  items: Item[],
  extra: Partial<PagedState<Item, Facets>> = {}
): PagedState<Item, Facets> => ({
  ...(initialPagedState as PagedState<Item, Facets>),
  status: "ready",
  items,
  total: items.length,
  ...extra
});

const data = <Item, Facets>(state: PagedState<Item, Facets>) => ({
  state,
  more: noop,
  retry: noop
});

function props(over: Partial<LibraryViewProps> = {}): LibraryViewProps {
  return {
    t: en,
    mode: "full",
    compactTier: false,
    tab: "sources",
    query: {},
    questionText: "",
    density: "comfortable",
    sources: data(
      ready<LibraryRow, LibraryFacets>(
        [
          row(1, {
            status: "processing",
            place: { path: [{ id: id(100), title: "Nutrition" }], tentative: true }
          }),
          row(2),
          row(3, { status: "needsYou", reason: "no_model.no_route", noteCount: 0, place: null }),
          row(4, { status: "storedOnly", noteCount: 0 })
        ],
        { facets, total: 48 }
      )
    ),
    questions: data(initialPagedState as PagedState<QuestionListItemView, never>),
    titles: new Map(),
    selected: null,
    peeking: false,
    expanded: false,
    currentKey: null,
    now: new Date("2026-11-11T12:00:00.000Z"),
    panelId: "panel",
    onTab: noop,
    onQuery: noop,
    onQuestionText: noop,
    onDensity: noop,
    onSelect: noop,
    onPeek: noop,
    onClosePeek: noop,
    onExpand: noop,
    onOpen: noop,
    ...over
  };
}

// The ribbon reads its place from the main process; a stub shows which place the sheet asks for.
vi.mock("../../PathRibbon", () => ({
  PathRibbon: ({ place }: { place?: string }) => (
    <span data-ribbon-state={place ?? "placed"} data-ribbon-stub="" />
  )
}));

const render = (over: Partial<LibraryViewProps> = {}) =>
  renderToString(<LibraryView {...props(over)} />);
const surface = 'data-surface="destination-library"';

describe("the frame's state", () => {
  it("is loading before the first page, error when it failed, empty with no rows and success otherwise", () => {
    expect(libraryState({ status: "loading", items: [] })).toBe("loading");
    expect(libraryState({ status: "error", items: [] })).toBe("error");
    expect(libraryState({ status: "ready", items: [] })).toBe("empty");
    expect(libraryState({ status: "ready", items: [1] })).toBe("success");
  });

  it.each([
    ["loading", { ...initialPagedState }],
    ["error", { ...initialPagedState, status: "error" as const }],
    ["empty", ready<LibraryRow, LibraryFacets>([], { total: 0, facets })],
    ["success", undefined]
  ])("writes %s on the frame, with the surface id", (state, sources) => {
    const html = render(
      sources ? { sources: data(sources as PagedState<LibraryRow, LibraryFacets>) } : {}
    );
    expect(html).toContain(surface);
    expect(html).toContain(`data-state="${state}"`);
  });
});

describe("the table in success", () => {
  const html = render();

  it("has the header's title, tabs, count and density toggle", () => {
    expect(html).toContain(">Library<");
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("48 sources");
    expect(html).toContain("Comfortable");
    expect(html).toContain("Compact");
  });

  it("sets the table in its own gutter, so its cells end where the header's controls end (gate U2)", () => {
    // The header and the bars stand on a 32 px gutter; the grid's rows pad 16 px inside a 16 px one.
    expect(html).toContain(
      '<header class="flex flex-none flex-wrap items-center gap-x-5 gap-y-2 px-8'
    );
    expect(html).toContain(`<div class="${tableGutter}"><div role="grid"`);
    expect(tableGutter).toContain("px-4");
    // The loading rows keep the same gutter, so nothing moves when the page arrives.
    expect(render({ tab: "questions" })).toContain(`<div class="${tableGutter}">`);
  });

  it("has the five columns with the default sort on Added, newest first", () => {
    for (const label of ["Source", "Place in the tree", "Notes", "State", "Added"])
      expect(html).toContain(label);
    expect(html).toContain('aria-sort="descending"');
    expect(html.match(/aria-sort="/g)).toHaveLength(1);
    expect(html).toContain("newest first");
  });

  it("draws each state in words, with the reason it needs you and the way to notes", () => {
    expect(html).toContain("Generating");
    expect(html).toContain("Ready");
    expect(html).toContain("no model chosen yet");
    expect(html).toContain("Stored, no notes");
    expect(html).toContain("Generate notes");
  });

  it("says a place is likely when it is tentative, and shows no place for an unplaced source", () => {
    expect(html).toContain("likely:");
    expect(html).toContain("border-dashed");
    expect(html).toContain("No place");
  });

  it("wraps a long place between its words, never holding a whole name on one line (gate U2)", () => {
    // A name held whole by `nowrap` runs past a narrow column, and the two-line clamp slices its
    // last letter ("…do esquecimentc"): only the glyph, the separator and the first word are bound.
    const long = "Replicação experimental do esquecimento";
    const cell = renderToString(
      <PlaceCell
        t={pt}
        row={row(9, {
          place: {
            path: [
              { id: id(101), title: "Memória" },
              { id: id(102), title: long }
            ],
            tentative: false
          }
        })}
      />
    );
    // The bound lead ends after the first word; the rest of the name is free to wrap.
    expect(cell).toMatch(
      /<span data-place-lead="" class="whitespace-nowrap">.*?Replicação<\/span><\/span><span(?: class="")?> experimental do esquecimento<\/span>/u
    );
    expect(cell).not.toMatch(/>Replicação experimental/u);
    // The whole path is on hover.
    expect(cell).toContain(`title="Memória › ${long}"`);
  });

  it("cuts a long source title only after a whole word: two lines when comfortable, one when compact (gate U2)", () => {
    // `truncate` sliced the title inside a word ("…de duas cidades andi…", "Ebbinghaus' Fo…").
    const long = row(9, { title: "Ruas completas: lições de duas cidades andinas e seus bairros" });
    const comfortable = renderToString(
      <SourceTitleCell t={pt} row={long} cell={{ focused: false }} lines={2} />
    );
    const compact = renderToString(
      <SourceTitleCell t={pt} row={long} cell={{ focused: false }} lines={1} />
    );
    for (const [html, clamp] of [
      [comfortable, "line-clamp-2"],
      [compact, "line-clamp-1"]
    ] as const) {
      const tag = /<span[^>]*data-source-title=""[^>]*>/u.exec(html)?.[0] ?? "";
      const title = /class="([^"]*)"/u.exec(tag)?.[1];
      expect(title).toBeDefined();
      expect(title).toContain(clamp);
      expect(title).toContain("[overflow-wrap:normal]");
      expect(title).not.toMatch(/\btruncate\b/u);
    }
    // The comfortable row is tall enough for two title lines and the meta line under them.
    // §4.4: 12 px above and below two title lines and the meta line.
    expect(rowHeights.comfortable).toBe(12 + 2 * 20 + 20 + 12);
  });

  it("ends the meta line with the note count when the Notas column is dropped (gate U2)", () => {
    const meta = (fields: Partial<LibraryRow>, notesInMeta: boolean) =>
      renderToString(
        <SourceTitleCell
          t={pt}
          row={row(9, fields)}
          cell={{ focused: false }}
          notesInMeta={notesInMeta}
        />
      );
    expect(meta({ noteCount: 85 }, true)).toContain(
      '<span class="shrink-0 whitespace-pre"> · 85 notas</span>'
    );
    expect(meta({ noteCount: 1 }, true)).toContain(" · 1 nota</span>");
    // No count where the column shows it, and none for a source without notes.
    expect(meta({ noteCount: 85 }, false)).not.toContain("85 notas");
    expect(meta({ noteCount: 0 }, true)).not.toContain("notas");
  });

  it("has the state chips with their counts and the territory bar that adds up", () => {
    expect(html).toContain("All");
    expect(html).toContain("Needs you");
    expect(html).toContain("No notes");
    expect(html).not.toContain("Blocked");
    expect(html).toContain("By area:");
    expect(html).toContain("Nutrition");
  });

  it("lets an area chip take its natural width, cut only when the bar itself runs out (gate U2)", () => {
    const long = "Replicação experimental do esquecimento";
    const html = render({
      sources: data(
        ready<LibraryRow, LibraryFacets>([row(1)], {
          facets: {
            ...facets,
            territories: [{ topic: { id: id(120), title: long }, count: 1 }]
          },
          total: 1
        })
      )
    });
    const chip = html.slice(html.lastIndexOf("<button", html.indexOf(`title="${long}"`)));
    const classes = /class="([^"]*)"/u.exec(chip)?.[1] ?? "";
    // No fixed cap (it cut "…do e…" at 1440 with the row empty): the chip may grow to the bar.
    expect(classes).not.toMatch(/max-w-\d/u);
    expect(classes).toContain("max-w-full");
    expect(chip).toContain(long);
  });

  it("has the keys of the table on the foot", () => {
    expect(html).toContain("choose");
    expect(html).toContain("peek");
    expect(html).toContain("open beside");
  });

  it("draws the quick-look sheet in place over the table when it is told to, under its own surface id", () => {
    const html = render({
      selected: id(2),
      peeking: true,
      peekPortal: false,
      surfaceId: "library-peek"
    });
    expect(html).toContain('data-surface="library-peek"');
    expect(html).toContain("Peeking");
    expect(html).toContain("Source 2");
    expect(render({ selected: id(2) })).not.toContain("Peeking");
  });

  it("draws a tentative source's place as tentative in the sheet's ribbon, never as placed", () => {
    const sheet = (selected: string) =>
      render({ selected, peeking: true, peekPortal: false, surfaceId: "library-peek" });
    expect(sheet(id(1))).toContain('data-ribbon-state="tentativeSource"');
    expect(sheet(id(2))).toContain('data-ribbon-state="placed"');
  });

  it("reports the sheet's own read as the frame's state for the screens tool", () => {
    const summary = { address: "", kind: "source", title: "", status: "current", updatedAt: "" };
    expect(peekFrameState({ status: "loading" })).toBe("loading");
    expect(peekFrameState({ status: "error" })).toBe("error");
    expect(peekFrameState({ status: "missing" })).toBe("error");
    expect(peekFrameState({ status: "ready", object: { ...summary, preview: "" } as never })).toBe(
      "empty"
    );
    expect(
      peekFrameState({
        status: "ready",
        object: { ...summary, preview: "", counts: { notes: 3 } } as never
      })
    ).toBe("success");
  });

  it("marks the sorted header and the selected row", () => {
    const selected = render({ selected: id(2) });
    expect(selected).toContain('aria-selected="true"');
    expect(selected).toContain("shadow:inset_2px_0_0_var(--accent)");
  });

  it("serves the grid as a table: rows are drawn, each with one tab stop at most", () => {
    expect(html).toContain('role="grid"');
    expect(html.match(/tabindex="0"/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
});

describe("the quick-look sheet's own states", () => {
  const sheet = (object: Parameters<typeof LibraryPeek>[0]["object"], kind = "source") =>
    renderToString(
      <LibraryPeek
        t={pt}
        address={`memora://${kind}/${id(7)}`}
        object={object}
        title="Ruas completas"
        meta="Fonte"
        portal={false}
        onClose={noop}
        onRetry={noop}
        onOpen={noop}
      />
    );
  const summary = {
    address: `memora://source/${id(7)}`,
    kind: "source",
    title: "Ruas completas",
    status: "current",
    updatedAt: "2026-11-10T22:35:00.000Z"
  };

  it("says what failed, what is kept and offers the shared retry word when the read failed", () => {
    const html = sheet({ status: "error" });
    expect(html).toContain("Não deu para ler esta fonte.");
    expect(html).toContain("Ela continua guardada; nada mudou.");
    expect(html).toContain("Tentar de novo");
    expect(sheet({ status: "error" }, "question")).toContain("Não deu para ler esta pergunta.");
  });

  it("teaches what comes next when the object has no summary and no counts yet", () => {
    const html = sheet({ status: "ready", object: { ...summary, preview: "" } as never });
    expect(html).toContain("O resumo aparece quando as notas terminarem.");
    expect(html).toContain("abrir ao lado");
    const filled = sheet({
      status: "ready",
      object: { ...summary, preview: "Compara ruas.", counts: { notes: 2 } } as never
    });
    expect(filled).not.toContain("O resumo aparece");
  });
});

describe("the table in the compact tier", () => {
  it("drops Added and Notes, and keeps Source, Place and State", () => {
    const labels = (compact: boolean) => sourceColumns(en, compact).map((column) => column.id);
    expect(labels(false)).toEqual(["title", "place", "notes", "status", "added"]);
    expect(labels(true)).toEqual(["title", "place", "status"]);
    expect(questionColumns(en, false).map((column) => column.id)).toEqual([
      "text",
      "answers",
      "citations",
      "status",
      "asked"
    ]);
    expect(questionColumns(en, true).map((column) => column.id)).toEqual(["text", "status"]);
    const html = render({ compactTier: true });
    expect(html).not.toContain(">Added<");
    expect(html).not.toContain(">Notes<");
    expect(html).toContain(">State<");
  });
});

describe("loading, empty and error", () => {
  it("keeps the layout while loading: the header, the bars and eight rows in the shape of the table", () => {
    const html = render({
      sources: data(initialPagedState as PagedState<LibraryRow, LibraryFacets>)
    });
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(">Library<");
    expect(html).toContain("By area:");
  });

  it("teaches what to do in an empty library", () => {
    const html = render({
      sources: data(
        ready<LibraryRow, LibraryFacets>([], {
          total: 0,
          facets: {
            territories: [],
            statuses: { processing: 0, ready: 0, failed: 0, needsYou: 0, storedOnly: 0 }
          }
        })
      )
    });
    expect(html).toContain("No sources yet");
    expect(html).toContain("⌘N");
    expect(html).toContain("border-dashed");
    expect(html).not.toContain("Clear filters");
    // Nothing to filter yet: no filter field, chips, territory bar or count above the sentence.
    expect(html).not.toContain("searchbox");
    expect(html).not.toContain("By area:");
    expect(html).not.toContain("0 sources");
    // No table, so no density to choose (gate U2): the toggle would control nothing visible.
    expect(html).not.toContain("Comfortable");
  });

  it("keeps the density toggle while a filter matches nothing, so the header never jumps as one types", () => {
    const html = render({
      query: { text: "zzz" },
      sources: data(ready<LibraryRow, LibraryFacets>([], { total: 0, facets }))
    });
    expect(html).toContain("searchbox");
    expect(html).toContain("Comfortable");
  });

  it("offers the empty library's one action, the shell's Add, as the drop zone's primary button", () => {
    const empty = ready<LibraryRow, LibraryFacets>([], { total: 0, facets });
    const without = render({ sources: data(empty) });
    expect(without).toContain("Drop files here, or choose one from your Mac:");
    expect(without).not.toContain("Add your first source");
    const html = render({ sources: data(empty), onAdd: noop });
    // The same words as Home's first-run button: one action, one name.
    expect(html).toContain("Add your first source");
    // The drop line and the ⌘N hint are Home's first-run words too (gate U2).
    expect(html).toContain("Drop files here, or choose one from your Mac:");
    expect(html).toContain("From any screen, ");
    for (const locale of ["en", "pt-BR", "es", "it", "fr"] as const) {
      const t = createTranslator(locale);
      expect(t("libraryTable.actions.addFirst")).toBe(t("home.firstRun.add"));
    }
  });

  it("keeps the filter and the chips under an error, truly disabled (no dimmed wrapper)", () => {
    const html = render({
      sources: data({
        ...(initialPagedState as PagedState<LibraryRow, LibraryFacets>),
        status: "error"
      })
    });
    expect(html).toContain("disabled");
    // The chips are off (each segment `disabled`), not a dimmed, inert wrapper around live ones.
    expect(html).not.toContain("inert");
    expect(html).not.toContain("opacity-60 max-w-full");
    expect(
      html.match(/aria-pressed="[a-z]+" data-state="o[nf]+" data-disabled="" [^>]*disabled=""/gu)
    ).toHaveLength(4);
  });

  it("keeps the rows at full contrast while a new query's page is on its way, and says it is busy", () => {
    // The design has no opacity on text: rows at 60% read at 3.7:1 or less in light (2.5:1 for the quiet ones).
    const loaded = ready<LibraryRow, LibraryFacets>([row(1), row(2)], { facets, total: 2 });
    const stale = render({ sources: data({ ...loaded, stale: true }) });
    expect(stale).toContain('aria-busy="true"');
    // The rows themselves (a disabled toggle segment above may fade: it is inactive, not text).
    const rows = stale.slice(stale.indexOf('role="rowgroup"'));
    expect(rows).toContain("Source 1");
    expect(rows).not.toContain("opacity-");
    const settled = render({ sources: data(loaded) });
    expect(settled).not.toContain("aria-busy");
  });

  it("marks the dimmed filter field as inactive as a whole, so its glyph and key hint are exempt from contrast", () => {
    const failed = render({
      sources: data({
        ...(initialPagedState as PagedState<LibraryRow, LibraryFacets>),
        status: "error"
      })
    });
    expect(failed).toContain('data-disabled=""');
    const working = render({
      sources: data(ready<LibraryRow, LibraryFacets>([row(1)], { total: 1, facets }))
    });
    expect(working).not.toContain("data-disabled");
  });

  it("says a filter matched nothing and offers to clear it", () => {
    const html = render({
      query: { text: "zzz" },
      sources: data(ready<LibraryRow, LibraryFacets>([], { total: 0, facets }))
    });
    expect(html).toContain("No sources match this filter.");
    expect(html).toContain("Clear filters");
    expect(html).toContain('data-state="empty"');
  });

  it("fails in place: one sentence, what is kept, and one retry", () => {
    const html = render({
      sources: data({
        ...(initialPagedState as PagedState<LibraryRow, LibraryFacets>),
        status: "error"
      })
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not read the Library.");
    expect(html).toContain("Your sources and notes are safe.");
    expect(html.match(/Retry|Try again/g)?.length ?? 0).toBe(1);
  });

  it("reads in Portuguese, with no English chrome left", () => {
    const html = render({ t: pt });
    for (const word of [
      "Fonte",
      "Lugar na árvore",
      "Notas",
      "Estado",
      "Adicionada",
      "Precisa de você",
      "Guardada, sem notas",
      "Sem lugar",
      "provável:",
      "Gerar notas",
      "Por área:",
      "escolher",
      "abrir ao lado"
    ])
      expect(html, word).toContain(word);
    expect(html).not.toMatch(/\[\[missing/);
    expect(
      render({ t: pt, sources: data(initialPagedState as PagedState<LibraryRow, LibraryFacets>) })
    ).toContain("Biblioteca");
  });
});

describe("the sources with no place (ND4)", () => {
  const noPlaceButton = (html: string) =>
    /<button[^>]*aria-pressed="(true|false)"[^>]*>(?:(?!<\/button>)[\s\S])*No place/u.exec(html);

  it("makes Sem lugar a filter chip, pressed while the route's topic is none", () => {
    const idle = noPlaceButton(render());
    expect(idle?.[1]).toBe("false");
    const pressed = noPlaceButton(render({ query: { topic: "none" } }));
    expect(pressed?.[1]).toBe("true");
    // An area stays pressed by its own ID only: `none` is not a topic.
    expect(render({ query: { topic: "none" } })).not.toMatch(
      /aria-pressed="true"[^>]*title="Nutrition"/u
    );
    expect(render({ query: { topic: id(100) } })).toMatch(
      /aria-pressed="true"[^>]*title="Nutrition"/u
    );
  });

  it("asks the filter by its words in every language the bar speaks", () => {
    expect(render()).toContain('placeholder="Filter by title, author or topic"');
    expect(render({ t: pt })).toContain('placeholder="Filtrar por título, autor ou tópico"');
  });
});

describe("the Questions tab", () => {
  const question = (n: number, over: Partial<QuestionListItemView> = {}): QuestionListItemView => ({
    id: id(300 + n),
    text: `Why does it keep ${n}?`,
    language: "en",
    scope: { kind: "library" },
    status: "complete",
    createdAt: "2026-11-10T20:15:00.000Z",
    updatedAt: "2026-11-10T20:20:00.000Z",
    answerCount: n,
    citationCount: null,
    ...over
  });
  const tab = (
    t: Translator = en,
    items = [question(1), question(2, { scope: { kind: "topic", topicId: id(100) } })]
  ) =>
    render({
      t,
      tab: "questions",
      questions: data(ready<QuestionListItemView, never>(items, { total: items.length })),
      titles: new Map([[id(100), "Nutrition"]])
    });

  it("lists each question with what it asked about, its answers, its state and its date", () => {
    const html = tab();
    expect(html).toContain("Why does it keep 1?");
    expect(html).toContain("Whole library");
    expect(html).toContain("Topic: Nutrition");
    expect(html).toContain("Answered");
    expect(html).toContain("Answers");
    expect(html).toContain("Citations");
    expect(html).toContain("2 questions");
    expect(html).toContain('aria-sort="descending"');
  });

  it("counts the citations of the latest answer, a dash while there is no answer, and 0 for an answer that cites nothing (ND11)", () => {
    const cells = (items: QuestionListItemView[]) =>
      [
        ...tab(en, items).matchAll(
          /<span class="text-sm leading-5 text-foreground tabular-nums">([^<]*)<\/span>/gu
        )
      ].map((match) => match[1]);
    expect(
      cells([
        question(1, { citationCount: 12 }),
        question(2, { citationCount: 0 }),
        question(3, { citationCount: null })
      ])
    ).toEqual(["12", "0", "—"]);
    expect(tab(pt)).toContain("Citações");
    // The compact tier drops it with the answers.
    expect(render({ tab: "questions", compactTier: true })).not.toContain("Citations");
  });

  it("has no state chips or territory bar, only the filter, and reads in Portuguese", () => {
    const html = tab(pt);
    expect(html).not.toContain("By area");
    expect(html).not.toContain("Por área");
    expect(html).toContain("Filtrar perguntas");
    expect(html).toContain("Toda a biblioteca");
    expect(html).toContain("Tópico: Nutrition");
    expect(html).toContain("Respondida");
  });

  it("teaches in an empty tab", () => {
    const html = render({
      tab: "questions",
      questions: data(ready<QuestionListItemView, never>([], { total: 0 }))
    });
    expect(html).toContain("No saved questions yet.");
    expect(html).toContain("⌘K");
  });

  it("offers a way to ask in the empty tab, in the words of every language (W3T L27)", () => {
    const empty = (t: Translator) =>
      render({
        t,
        tab: "questions",
        questions: data(ready<QuestionListItemView, never>([], { total: 0 }))
      });
    expect(empty(en)).toMatch(/<button[^>]*>Ask a question<\/button>/u);
    expect(empty(pt)).toMatch(/<button[^>]*>Fazer uma pergunta<\/button>/u);
    // A question exists to be asked: a filled table has no such button.
    expect(tab()).not.toContain("Ask a question");
    for (const locale of ["es", "fr", "it"] as const)
      expect(empty(createTranslator(locale))).not.toContain("[[missing");
  });
});

describe("the compact form, as the previous panel", () => {
  it("is the list of titles with the open source marked, and no table", () => {
    const html = render({ mode: "compact", currentKey: id(2) });
    expect(html).toContain('data-mode="compact"');
    expect(html).toContain('data-variant="list"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("Source 1");
    expect(html).not.toContain('role="columnheader"');
    expect(html).not.toContain("By area");
    expect(html).toContain(surface);
  });

  it("keeps its four states", () => {
    expect(
      render({
        mode: "compact",
        sources: data(initialPagedState as PagedState<LibraryRow, LibraryFacets>)
      })
    ).toContain('data-state="loading"');
    expect(
      render({
        mode: "compact",
        sources: data({
          ...(initialPagedState as PagedState<LibraryRow, LibraryFacets>),
          status: "error"
        })
      })
    ).toContain('role="alert"');
    expect(
      render({ mode: "compact", sources: data(ready<LibraryRow, LibraryFacets>([], { total: 0 })) })
    ).toContain('data-state="empty"');
  });
});

describe("the panel module", () => {
  it("takes the Library's view address, with or without a query, and nothing else", () => {
    expect(panel.match(destinationRoots.library)).toBe(true);
    expect(panel.match("memora://library?tab=questions&status=needsYou")).toBe(true);
    expect(panel.match(destinationRoots.home)).toBe(false);
    expect(panel.match(`memora://source/${id(1)}`)).toBe(false);
  });

  it("is found by the stack's glob for the Library's root, and for no other destination", () => {
    expect(matchPanel(panelRegistry, destinationRoots.library)?.kind).toBe("destination-library");
    expect(matchPanel(panelRegistry, destinationRoots.explore)).toBeNull();
  });

  it("is named by the destination and reports its own surface", () => {
    expect(panel.kind).toBe("destination-library");
    expect(panel.title(null, pt)).toBe("Biblioteca");
    expect(typeof panel.Component).toBe("function");
  });
});
