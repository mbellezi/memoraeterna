import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { uuid } from "../../../components/inbox/inbox-fixtures";
import { homeDigest, unsortedShape } from "./home-fixtures";
import type { HomeData } from "./home-model";
import type { HomeSnapshot } from "./home-store";
import { HomeView, homeActions, homeState } from "./HomeRoot";
import { countText } from "./home-text";
import { ShapeStrip } from "./HomeShape";

describe("Home's strip: one bar and ONE legend in its order (T233 round 4b)", () => {
  const ptT = createTranslator("pt-BR");
  const strip = (shape: typeof unsortedShape) =>
    renderToString(
      <ShapeStrip t={ptT} shape={shape} onOpenRoot={() => {}} onOpenUnsorted={() => {}} />
    );
  const legendNames = (html: string) =>
    [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/gu)]
      .map((match) => match[1]!.replace(/&#x27;/gu, "'"))
      .filter((label) => label !== "");

  it("lists every topic once, largest first, with its whole name and count, and 'Sem lugar' last", () => {
    const html = strip(unsortedShape);
    const byNotes = [...unsortedShape.roots]
      .map((root, index) => ({ root, index }))
      .sort((a, b) => b.root.notes - a.root.notes || a.index - b.index)
      .map(({ root }) => root);
    const legend = html.slice(html.indexOf("data-shape-legend="));
    const labels = legendNames(legend);
    // The topics' buttons, then "Sem lugar"; the "Ver no Mapa" button is above the bar.
    expect(labels).toHaveLength(byNotes.length + 1);
    byNotes.forEach((root, at) => expect(labels[at]).toContain(`${root.title} · `));
    expect(labels.at(-1)).toMatch(/^Sem lugar · 3\snotas/u);
    // Whole names: no ellipsis anywhere on the strip.
    expect(legend).not.toContain("…");
    for (const root of byNotes) expect(legend).toContain(`>${root.title}</span>`);
  });

  it("draws one piece per topic in the same order, hidden from screen readers and from the tab order", () => {
    const html = strip(unsortedShape);
    const bar = html.slice(html.indexOf("data-shape-bar="), html.indexOf("data-shape-legend="));
    expect(html).toMatch(/<ul[^>]*aria-hidden="true"[^>]*data-shape-bar=""/u);
    expect(bar.match(/data-shape-segment=""/gu)).toHaveLength(unsortedShape.roots.length);
    expect(bar).toContain('data-shape-unsorted=""');
    expect(bar).not.toContain("<button");
    // No captions under individual pieces: the names live in the legend only.
    expect(bar).not.toContain("data-piece-name");
  });

  it("still lists every topic above eight first-level topics (the legend wraps; nothing folds)", () => {
    const roots = Array.from({ length: 11 }, (_, index) => ({
      ...unsortedShape.roots[0]!,
      id: uuid(900 + index),
      title: `Tópico ${index + 1}`,
      notes: 30 - index
    }));
    const html = strip({ ...unsortedShape, roots, unsorted: 0 });
    expect(html.match(/data-shape-legend-item=""/gu)).toHaveLength(11);
    expect(html.match(/data-shape-segment=""/gu)).toHaveLength(11);
    expect(html).not.toContain("mais ");
  });
});

const now = new Date(2026, 10, 11, 9, 0).getTime();
const en = createTranslator("en");
const pt = createTranslator("pt-BR");

const data = (
  options: Parameters<typeof homeDigest>[1] = {},
  rest: Partial<HomeData> = {}
): HomeData => ({
  digest: homeDigest(now, options),
  generating: { total: 1, ids: [uuid(101)] },
  progress: { [uuid(101)]: { done: 7, estimate: 18 } },
  lastVisit: new Date(2026, 10, 10, 22, 40).toISOString(),
  topicTitles: { [uuid(12)]: "Fermentação lática" },
  readAt: now,
  ...rest
});

const ready = (value: HomeData, undo: HomeSnapshot["undo"] = {}): HomeSnapshot => ({
  read: { status: "ready", data: value },
  undo
});

const view = (
  t: typeof en,
  snapshot: HomeSnapshot,
  width = 1440,
  actions: Parameters<typeof HomeView>[0]["actions"] = {}
) =>
  renderToString(<HomeView t={t} snapshot={snapshot} width={width} now={now} actions={actions} />);

/** The text of the html, with tags removed and no-break spaces as plain spaces. */
const text = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/gu, "")
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&quot;|&#x27;/gu, "'")
    .replace(/[\u00a0\s]+/gu, " ")
    .replace(/ ([;.,:])/gu, "$1");

describe("the frame's state", () => {
  it("is loading, error, empty (first run) or success", () => {
    expect(homeState({ read: { status: "loading" }, undo: {} })).toBe("loading");
    expect(homeState({ read: { status: "error", unavailable: false }, undo: {} })).toBe("error");
    expect(homeState(ready(data({ firstRun: true })))).toBe("empty");
    expect(homeState(ready(data()))).toBe("success");
    expect(homeState(ready(data({ calm: true }, { generating: { total: 0, ids: [] } })))).toBe(
      "success"
    );
  });

  it("writes the surface and the state on its frame", () => {
    const html = view(en, ready(data()));
    expect(html).toContain('data-surface="destination-home"');
    expect(html).toContain('data-state="success"');
    expect(view(en, { read: { status: "loading" }, undo: {} })).toContain('data-state="loading"');
  });
});

describe("the briefing as the person reads it", () => {
  it("is true to the digest on the design's day, in Portuguese", () => {
    const words = text(view(pt, ready(data())));
    expect(words).toContain("Quarta-feira, 11 de novembro");
    expect(words).toContain("última visita ontem, 22:40");
    expect(words).toContain("Bom dia. Enquanto você esteve fora:");
    expect(words).toContain("Chegaram 3 fontes e já geraram 30 notas;");
    expect(words).toContain("29 já têm lugar na árvore e 1 ainda está sem lugar.");
    expect(words).toContain("Uma fonte ainda está gerando notas.");
    expect(words).toContain("O Jardineiro fez 9 mudanças;");
    expect(words).toContain("4 decisões esperam por você, entre elas");
    expect(words).toContain("Nada foi apagado.");
  });

  it("drops each clause whose count is zero", () => {
    const base = data();
    const words = text(
      view(
        pt,
        ready({
          ...base,
          generating: { total: 0, ids: [] },
          digest: {
            ...base.digest,
            gardener: { count: 0, top: [] },
            inbox: { total: 0, top: [] }
          }
        })
      )
    );
    expect(words).toContain("Chegaram 3 fontes");
    expect(words).not.toContain("gerando notas.");
    expect(words).not.toContain("Jardineiro fez");
    expect(words).not.toContain("esperam por você");
  });

  it("says all notes have a place when none looks for one", () => {
    const base = data();
    const words = text(
      view(
        pt,
        ready({
          ...base,
          digest: {
            ...base.digest,
            new: { ...base.digest.new, notes: { total: 30, placed: 30, unplaced: 0, items: [] } }
          }
        })
      )
    );
    expect(words).toContain("todas com lugar na árvore.");
  });

  it("uses the singular for one source", () => {
    const base = data();
    const words = text(
      view(
        pt,
        ready({
          ...base,
          digest: {
            ...base.digest,
            new: {
              sources: { total: 1, items: base.digest.new.sources.items.slice(0, 1) },
              notes: { total: 7, placed: 6, unplaced: 1, items: [] }
            }
          }
        })
      )
    );
    expect(words).toContain("Chegou 1 fonte e já gerou 7 notas;");
    expect(words).toContain("6 já têm lugar na árvore e 1 ainda está sem lugar.");
  });

  it("links the counts where there is somewhere to go; the Jardineiro's count takes you to its column", () => {
    const html = view(en, ready(data()), 1440, { go: vi.fn() });
    expect(html).toMatch(/<button[^>]*>3\u00a0sources<\/button>/u);
    expect(html).toMatch(/<button[^>]*>4\u00a0decisions<\/button>/u);
    expect(html).toMatch(/<button[^>]*>9\u00a0changes<\/button>/u);
    const bare = view(en, ready(data()));
    expect(bare).not.toMatch(/<button[^>]*>3\u00a0sources<\/button>/u);
  });

  it("says the calm day plainly and offers the questions and the trail", () => {
    const calm = ready(data({ calm: true }, { generating: { total: 0, ids: [] } }));
    const words = text(view(pt, calm));
    expect(words).toContain("Nada mudou desde a sua última visita.");
    expect(words).toContain(
      "Sem fontes novas, sem mudanças do Jardineiro e nada esperando por você."
    );
    expect(words).toContain("Perguntas recentes");
    expect(words).toContain("Continuar de onde parou");
    expect(words).not.toContain("Precisa de você");
    expect(words).not.toContain("Nada foi apagado.");
  });

  it("looks back a week when Home was never opened", () => {
    const words = text(view(pt, ready(data({}, { lastVisit: null }))));
    expect(words).toContain("Nos últimos 7 dias:");
    expect(words).not.toContain("última visita");
    expect(words).toContain("9 mudanças nos últimos 7 dias");
  });
});

describe("the parts of the day's page", () => {
  const html = view(pt, ready(data()), 1440, { go: vi.fn(), openObject: vi.fn(), resume: vi.fn() });
  const words = text(html);

  it("offers Retomar with the trail and the one primary button", () => {
    expect(words).toContain("Continuar de onde parou");
    expect(words).toContain("Microbiologia dos alimentos, cap. 3");
    expect(words).toContain("3 painéis em Explorar");
    expect(html.match(/border-accent bg-accent/gu)).toHaveLength(1);
    expect(words).toContain("Retomar ↵");
  });

  it("draws the Shape strip with the topic that is too big and the way to the Map", () => {
    expect(words).toContain("Sua árvore");
    expect(words).toContain("412 notas em 38 tópicos");
    // The tree's size alone (T213 round 3): no depth, and no week's count over tiles that show no
    // growth per area.
    expect(words).not.toContain("níveis de profundidade");
    expect(words).not.toContain("notas novas esta semana");
    expect(words).toContain("1 tópico grande demais");
    expect(words).toContain("Ver no Mapa");
    expect(words).toContain("Nutrição 96");
  });

  it("names the biggest root in one sentence, as the Map's Árvore does", () => {
    expect(words).toContain("Ciências da vida é a maior área, com 128 notas.");
  });

  it("says 'sem lugar' for notes on the tree's root, and the strip adds up to its total", () => {
    // The deep live capture (T233 V2): 72 notes arrived, three of them on the tree's root.
    const base = data();
    const digest = {
      ...base.digest,
      new: {
        ...base.digest.new,
        notes: { ...base.digest.new.notes, total: 72, placed: 69, unplaced: 3 }
      },
      shape: unsortedShape
    };
    const words = text(view(pt, ready({ ...base, digest })));
    expect(words).toContain("69 já têm lugar na árvore e 3 ainda estão sem lugar.");
    expect(words).not.toContain("todas com lugar");
    expect(words).toContain("72 notas: 69 em 8 tópicos e 3 sem lugar");
    expect(words).toContain("Curva do esquecimento é a maior área, com 40 notas.");
    expect(words).toContain("Sem lugar 3");
    // The number check: the roots' notes and the notes with no place are the total printed.
    const placed = unsortedShape.roots.reduce((sum, root) => sum + root.notes, 0);
    expect(placed + unsortedShape.unsorted).toBe(unsortedShape.notes);
    expect(placed).toBe(69);
    expect(text(view(en, ready({ ...base, digest })))).toContain(
      "72 notes: 69 in 8 topics and 3 unplaced"
    );
  });

  it("warns about a topic too big deep in the tree although every root is healthy", () => {
    const base = data();
    const shape = {
      ...base.digest.shape,
      outOfBounds: 2,
      roots: base.digest.shape.roots.map((root) => ({ ...root, health: "good" as const }))
    };
    const words = text(view(pt, ready({ ...base, digest: { ...base.digest, shape } })));
    expect(words).toContain("2 tópicos grandes demais");
    const calm = { ...shape, outOfBounds: 0 };
    expect(
      text(view(pt, ready({ ...base, digest: { ...base.digest, shape: calm } })))
    ).not.toContain("grande");
  });

  it("draws the four columns with one header pattern", () => {
    for (const title of [
      "Precisa de você",
      "O que o Jardineiro fez",
      "Chegou",
      "Perguntas recentes"
    ])
      expect(words).toContain(title);
    // The Inbox's own words for its order (gate U2): one order, one phrase.
    expect(words).toContain("4 decisões · a mais arriscada primeiro");
    expect(words).toContain(pt("inbox.summary", { values: { count: "4" } }));
    expect(words).toContain("9 mudanças desde a sua última visita");
    expect(words).toContain("3 fontes · 30 notas");
  });

  it("shows the decisions by risk, the Jardineiro's rows with Desfazer, and the arrivals with their paths", () => {
    // The risk says what it measures, in the Inbox's words (gate U2): never a bare "Médio".
    expect(words).toContain("Risco alto");
    expect(words).toContain("Risco médio");
    expect(words).toContain("Risco baixo");
    expect(words).toContain("Desfazer");
    expect(words).toContain("Não dá para desfazer agora");
    expect(words).toContain("gerando notas");
    expect(words).toContain("7 de ~18");
    // The arrival's progress is the one Meter: a progressbar named for the work, with its value in words.
    const bar = view(pt, ready(data()));
    expect(bar).toContain('role="progressbar"');
    expect(bar).toContain('aria-valuenow="7"');
    expect(bar).toContain('aria-valuemax="18"');
    expect(bar).toMatch(/aria-valuetext="7\s+de\s+~18"/u);
    expect(words).toContain("Teoria musical › Ritmo");
    expect(words).toContain("… › Fermentação › Fermentação lática");
  });

  it("says the kind and the impact under each decision, and the titles of what it is about above them", () => {
    expect(words).toContain("Estrutura · 85 notas com caminho novo");
    expect(words).toContain("Contradição · 2 notas");
    expect(words).toContain("Duplicata · 2 notas");
    expect(words).not.toContain("Contradições ·");
    // A title that does not say what about keeps the names line under it.
    expect(words).toContain("“Nutrição”");
    expect(words).toContain("“Kefir de água” · “Kefir de água em casa”");
  });

  it("leads a connection with its two notes, as the Inbox row does, not the question every one asks (gate U2)", () => {
    const html = view(pt, ready(data()));
    // The lead is the row's second line, after the risk: "Risco médio" then "A ↔ B".
    expect(words).toContain(
      "Risco médio A acidez inibe patógenos ↔ · Fermentação conserva alimentos Conexão sugerida"
    );
    expect(words).toContain(
      "Risco médio Gordura saturada eleva o LDL (2014) ↔ · Gordura saturada e coração (2020) Contradição"
    );
    // The arrow is muted and breaks before itself only: a no-break space after it.
    expect(html).toMatch(
      /A acidez inibe patógenos(<!-- -->)? <span aria-hidden="true" class="font-normal text-muted-foreground">↔<\/span>/u
    );
    expect(html.match(/data-need-lead=""/gu)).toHaveLength(4);
    expect(words).not.toContain("Manter esta conexão?");
    // The pair is the lead, so its quoted names line is not repeated under it.
    expect(words).not.toContain("“A acidez inibe patógenos” · “Fermentação conserva alimentos”");
    // The kind and the impact stay as the meta line.
    expect(words).toContain("Conexão sugerida · 2 notas");
  });

  it("quotes a proposal in the briefing by what it does, without the counts its row carries (gate U2)", () => {
    const html = view(pt, ready(data()));
    const paragraph =
      /<p aria-label="O que mudou enquanto você esteve fora"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1];
    const brief = text(paragraph ?? "");
    expect(brief).toContain("entre elas “Reorganização de tópicos proposta”.");
    expect(brief).not.toContain("85 itens");
    // The column's row keeps the whole title, counts included.
    expect(text(html)).toContain("Reorganização de tópicos proposta · 85 itens");
  });

  it("quotes the two notes of a suggestion in the briefing, not the question every suggestion asks", () => {
    const base = data();
    const suggestion = base.digest.inbox.top.find((row) => row.kind === "suggestion")!;
    const lead = { ...base.digest, inbox: { total: 1, top: [suggestion] } };
    const brief = text(view(pt, ready({ ...base, digest: lead })));
    // The decision in words, not two titles joined by a dot (gate U2).
    expect(brief).toContain(
      "1 decisão espera por você: manter ou não a conexão entre “A acidez inibe patógenos” e “Fermentação conserva alimentos”."
    );
    expect(brief).not.toContain("“Manter esta conexão?”");
    expect(brief).not.toContain("patógenos · Fermentação");
    const many = { ...base.digest, inbox: { total: 235, top: [suggestion] } };
    expect(text(view(pt, ready({ ...base, digest: many })))).toContain(
      "235 decisões esperam por você, entre elas manter ou não a conexão entre “A acidez inibe patógenos” e"
    );
  });

  it("never promises Desfazer for every change of the Jardineiro: some rows say it cannot be undone now", () => {
    const words = text(view(pt, ready(data())));
    expect(words).toContain("O Jardineiro fez 9 mudanças; revise o que quiser.");
    expect(words).not.toContain("desfaça o que quiser");
  });

  it("names the notes of each arrival with its noun, never a bare number (gate U2)", () => {
    const html = view(pt, ready(data()));
    const counts = [...html.matchAll(/data-arrived-notes=""[^>]*>([^<]*)</gu)].map((match) =>
      (match[1] ?? "").replace(/\u00a0/gu, " ")
    );
    expect(counts.length).toBeGreaterThan(0);
    for (const count of counts) expect(count).toMatch(/^\d+ notas?$/u);
  });

  it("lays an arrival on two rows: title and count above, place and date below, the title wrapped for reading (W3T L35)", () => {
    const html = view(pt, ready(data()));
    const rows = [
      ...html.matchAll(/<button[^>]*grid-cols-\[1rem_minmax\(0,1fr\)_auto\][^>]*>[^]*?<\/button>/gu)
    ];
    expect(rows.length).toBeGreaterThan(0);
    for (const [row] of rows) {
      // The count stands in column 3 of row 1 with the title; the date in column 3 of row 2.
      expect(row).toMatch(/col-start-2 row-start-1[^"]*\[text-wrap:pretty\]/u);
      expect(row).not.toContain("[text-wrap:balance]");
      expect(row).toMatch(/col-start-3 row-start-2 justify-self-end whitespace-nowrap/u);
      expect(row).toMatch(/col-start-2 row-start-2 min-w-0/u);
      // The count and the date are separate cells, never one stacked cell beside a taller title.
      if (row.includes("data-arrived-notes"))
        expect(row).toMatch(/data-arrived-notes="" class="[^"]*col-start-3 row-start-1/u);
    }
  });

  it("keeps the brief band's two columns before there is a trail: a quiet card points to Explore", () => {
    const base = data();
    const noTrail = { ...base, digest: { ...base.digest, continue: [] } };
    const go = vi.fn();
    const html = view(pt, ready(noTrail), 1440, { go });
    const words = text(html);
    expect(html).toContain('data-resume="empty"');
    expect(words).toContain("Continuar de onde parou");
    expect(words).toContain("Nada aberto em Explorar ainda.");
    expect(words).toContain("Ir para Explorar");
    expect(html).toContain("minmax(0,7fr)_minmax(0,5fr)");
    // Retomar stays the only primary button: this one is secondary.
    expect(html.match(/border-accent bg-accent/gu) ?? []).toHaveLength(0);
  });

  it("names the topic a question was asked in", () => {
    expect(words).toContain("Fermentação lática · ontem");
    expect(words).not.toContain("Um tópico");
    const unknown = text(view(pt, ready(data({}, { topicTitles: {} }))));
    expect(unknown).toContain("Um tópico");
  });

  it("offers Ver todas and Por quê? on the Jardineiro's column only when something opens the Activity", () => {
    expect(words).not.toContain("Por quê?");
    const linked = text(view(pt, ready(data()), 1440, { openActivity: vi.fn() }));
    expect(linked).toContain("Ver todas");
    expect(linked.match(/Por quê\?/gu)).toHaveLength(1);
  });

  it("draws the date line above a failed read", () => {
    const failed = text(
      renderToString(
        <HomeView
          t={pt}
          snapshot={{ read: { status: "error", unavailable: false }, undo: {} }}
          width={1440}
          now={now}
          actions={{ retry: vi.fn() }}
        />
      )
    );
    expect(failed).toContain("Quarta-feira, 11 de novembro");
    expect(failed).toContain("Tentar de novo");
  });

  it("shows no English chrome in pt-BR", () => {
    for (const english of [
      "Needs you",
      "Arrived",
      "Recent questions",
      "Continue where",
      "Resume",
      "See in Map"
    ])
      expect(words).not.toContain(english);
  });
});

describe("Desfazer", () => {
  it("says it is under way, then that the change is undone, then names what blocks it", () => {
    const base = data();
    const key = `topic:${uuid(801)}`;
    const body = (undo: HomeSnapshot["undo"]) =>
      text(view(en, ready(base, undo), 1440, { undo: vi.fn() }));
    expect(body({})).toContain("Undo");
    expect(body({ [key]: { status: "pending" } })).toContain("Undoing...");
    expect(body({ [key]: { status: "undone" } })).toContain("Change undone.");
    expect(
      body({ [key]: { status: "blocked", messageKey: "changes.blockers.later_change" } })
    ).toContain("later");
  });

  it("offers no Desfazer on a proposal and says where it is decided", () => {
    const base = data();
    const proposed = {
      ...base,
      digest: {
        ...base.digest,
        gardener: {
          count: 1,
          top: [{ ...base.digest.gardener.top[0]!, status: "pending_review" as const }]
        }
      }
    };
    const words = text(view(en, ready(proposed), 1440, { undo: vi.fn() }));
    expect(words).toContain("proposal · decide in the Inbox");
    expect(words).not.toContain("Undo");
  });
});

describe("the compact form", () => {
  it("is two columns, `need arr` over `gard back`, below 1180 px", () => {
    const compact = view(en, ready(data()), 960);
    expect(compact).toContain("grid-template-areas:&quot;need arr&quot; &quot;gard back&quot;");
    expect(compact).toContain("repeat(2, minmax(0, 1fr))");
    const wide = view(en, ready(data()), 1440);
    expect(wide).toContain(
      "grid-template-areas:&quot;need gard arr&quot; &quot;need gard back&quot;"
    );
    expect(wide).toContain("repeat(3, minmax(0, 1fr))");
  });

  it("changes tier at the layout's compact width", () => {
    expect(view(en, ready(data()), 1179)).toContain("&quot;need arr&quot;");
    expect(view(en, ready(data()), 1180)).toContain("&quot;need gard arr&quot;");
  });
});

describe("first run", () => {
  it("teaches what this is and offers the one action", () => {
    const html = view(pt, ready(data({ firstRun: true })), 1440, { addSource: vi.fn() });
    const words = text(html);
    expect(words).toContain("Pronto para a primeira fonte");
    expect(words).toContain("Adicionar a primeira fonte");
    expect(words).toContain("O que acontece depois");
    expect(words).toContain("Combinado");
    expect(words).toContain("⌘N");
    expect(html).toContain("border-dashed");
    // The file glyph is on the page icon and the shared button only: the drop line is words.
    expect(html.match(/lucide-file-plus/gu)).toHaveLength(2);
    expect(html).not.toContain("lucide-file-down");
    expect(html.match(/border-accent bg-accent/gu)).toHaveLength(1);
    expect(words).not.toContain("Continuar de onde parou");
  });

  it("says its dashed frame takes a drop, and sits centred in Home's column (gate U2)", () => {
    const html = view(pt, ready(data({ firstRun: true })), 1440, { addSource: vi.fn() });
    expect(text(html)).toContain("Solte arquivos aqui, ou escolha um no seu Mac:");
    expect(html).toMatch(/data-first-run="" class="mx-auto [^"]*max-w-3xl/u);
  });

  it("reads drop, choose, then what happens next (design record §7.7)", () => {
    const words = text(view(pt, ready(data({ firstRun: true })), 1440, { addSource: vi.fn() }));
    const at = (phrase: string) => {
      const index = words.indexOf(phrase);
      expect(index, phrase).toBeGreaterThanOrEqual(0);
      return index;
    };
    const lead = at("Um PDF, um artigo");
    const drop = at("Solte arquivos aqui");
    const add = at("Adicionar a primeira fonte");
    const next = at("Depois de escolher");
    expect(lead).toBeLessThan(drop);
    expect(drop).toBeLessThan(add);
    expect(add).toBeLessThan(next);
  });
});

describe("count words", () => {
  it("says a zero count in the plural in pt-BR, as Brazilian Portuguese does", () => {
    expect(countText(pt, "notes", 0).replace(/\u00a0/gu, " ")).toBe("0 notas");
    expect(countText(pt, "notes", 1).replace(/\u00a0/gu, " ")).toBe("1 nota");
    expect(countText(en, "notes", 0).replace(/\u00a0/gu, " ")).toBe("0 notes");
  });
});

describe("the first run's Add", () => {
  const store = { undo: vi.fn(), retry: vi.fn() };

  it("is the app's own Add command, and opens nothing in Home's stack", () => {
    const addSource = vi.fn();
    const onOpen = vi.fn();
    const actions = homeActions({ bridge: null, addSource, onOpen, store });
    actions.addSource?.();
    expect(addSource).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("does nothing where the app gives no Add command, rather than opening a panel that is not there", () => {
    const onOpen = vi.fn();
    const actions = homeActions({ bridge: null, addSource: null, onOpen, store });
    expect(actions.addSource).toBeUndefined();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("the states", () => {
  it("keeps the layout while it loads, with a status region and no spinner", () => {
    const html = view(en, { read: { status: "loading" }, undo: {} });
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("animate-spin");
  });

  it("says what failed once, what is kept, and offers one retry", () => {
    const retry = vi.fn();
    const html = view(pt, { read: { status: "error", unavailable: true }, undo: {} }, 1440, {
      retry
    });
    const words = text(html);
    expect(html).toContain('role="alert"');
    expect(words).toContain("Não deu para carregar o Início.");
    expect(words).toContain("Suas fontes e notas continuam como estavam.");
    expect(html.match(/Tentar de novo/gu)).toHaveLength(1);
    expect(words).toContain("Detalhes");
  });
});
