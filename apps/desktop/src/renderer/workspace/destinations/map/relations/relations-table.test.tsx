import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { branchId, branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import { DisplayToggle, GroupLinks, OutsideTopics } from "./lens-controls";
import { connectionColumnPx, RelationsTable, TableKeys } from "./RelationsTable";
import { branchNotices } from "./table-model";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
const built = (t = en, answer = sampleBranch()) =>
  buildBranchModel(answer, { scope, colourDepth: 1, t });
const noop = () => undefined;
const nbsp = "\u00a0";

const table = (props: Partial<Parameters<typeof RelationsTable>[0]> = {}, t = en) =>
  renderToString(
    <RelationsTable
      t={t}
      model={built(t)}
      selected={null}
      onSelect={noop}
      onOpenNote={noop}
      {...props}
    />
  );

describe("the relations table", () => {
  it("is a grid named for its rows, with the columns De, Conexão and Para", () => {
    const html = table({}, pt);
    expect(html).toContain('role="grid"');
    expect(html).toContain("As mesmas conexões do grafo, uma linha por conexão");
    for (const word of ["De", "Conexão", "Para"]) expect(html).toContain(`>${word}</th>`);
    expect(html.match(/data-row-id=/g)).toHaveLength(7);
    // Connections and suggestions apart, never one sum (gate U2): 5 kept or applied, 2 suggested.
    expect(html).toContain("5\u00a0conexões e 2\u00a0sugestões");
    expect(html).not.toContain("7\u00a0conexões");
  });

  it("wraps a title instead of truncating it, and shows the stance as glyph and word", () => {
    const html = table();
    expect(html).not.toContain("truncate");
    expect(html).toContain("break-words");
    expect(html).toContain(branchNotes.acid.title);
    expect(html).toContain("supports");
    expect(html).toContain("suggested");
  });

  it("names each row by its sentence, so a screen reader hears the connection whole", () => {
    const html = table();
    expect(html.match(/<tr[^>]*aria-label="[^"]+"/g)).toHaveLength(7);
    expect(html).toMatch(/<tr[^>]*aria-label="[^"]*supports/);
  });

  it("holds one tab stop, on the first row when nothing is selected", () => {
    const html = table();
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(6);
  });

  it("marks the selected row with the accent bar and moves the tab stop to it", () => {
    const html = table({ selected: { type: "edge", id: branchId("edge:yeast-kombucha") } });
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      new RegExp(
        `data-row-id="${branchId("edge:yeast-kombucha")}"[^>]*aria-selected="true"[^>]*tabindex="0"`
      )
    );
    expect(html).toContain("var(--accent)");
  });

  it("marks the rows of a note selected on the canvas, apart from a selected row", () => {
    const html = table({ selected: { type: "node", id: branchNotes.acid.id } });
    expect(html).not.toContain('aria-selected="true"');
    // The topic swatches' own outline (option B) is not a selection mark.
    expect(html.match(/(?<!1px )var\(--border-strong\)/g)).toHaveLength(4);
  });

  it("splits the width as FU-13 says: the connection column about 104 px, De and Para sharing the rest", () => {
    expect(connectionColumnPx).toBe(104);
    const narrow = table();
    expect(narrow).toContain('<col style="width:104px"/>');
    // De and Para have no width of their own, so a fixed table gives them the same share.
    expect(narrow.match(/<col\/>/g)).toHaveLength(2);
    const wide = table({ wide: true });
    expect(wide).toContain('<col style="width:12rem"/>');
    expect(wide.match(/<col\/>/g)).toHaveLength(2);
  });

  it("says a suggestion as a word of its own under the kind, never after a dot a wrap could strand", () => {
    const html = table({}, pt);
    expect(html).toContain("sugerida");
    expect(html).not.toContain("·&#x27; ");
    expect(html).not.toMatch(/>· <\/span>sugerida|aria-hidden="true">· </u);
    // The word stands in its own line of the cell, apart from the kind's glyph and word.
    expect(html).toMatch(
      /<span class="text-xs font-normal text-muted-foreground">sugerida<\/span>/u
    );
    expect(html.match(/>sugerida<\/span>/g)).toHaveLength(2);
  });

  it("names the topic of every note: under the title beside the drawing, in its own column when wide", () => {
    const narrow = table({}, pt);
    expect(narrow).not.toContain(">Tópico</th>");
    // Each note's topic stands under its title with its swatch (the colour is never alone).
    expect(narrow).toContain("Fermentação lática");
    expect(narrow).toContain("var(--graph-topic-2)");
    const wide = table({ wide: true }, pt);
    expect(wide).toContain(">Tópico</th>");
    expect(wide).toContain("Fermentação lática");
    // The wide table does not repeat the topic under each title.
    expect(wide.match(/data-topic-swatch/g)!.length).toBeLessThan(
      narrow.match(/data-topic-swatch/g)!.length
    );
  });

  it("reads De before Para as the subject and the object when a direction was given (ND17)", () => {
    const answer = sampleBranch();
    const supports = answer.edges.find((entry) => entry.type === "supports")!;
    // `hours-acid` is stored with the lower id first: the fixture gives it as `hours` supports `acid`.
    const row = (html: string, id: string) =>
      new RegExp(`data-row-id="${id}"[\\s\\S]*?</tr>`, "u").exec(html)![0];
    const html = table({}, pt);
    const text = row(html, supports.id);
    const first = text.indexOf(branchNotes.hours.title);
    const second = text.indexOf(branchNotes.acid.title);
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    // Flip the stored direction: the order flips with it.
    const flipped = built(pt, {
      ...answer,
      edges: answer.edges.map((entry) =>
        entry.id === supports.id
          ? {
              ...entry,
              direction:
                entry.direction === "lo_to_hi" ? ("hi_to_lo" as const) : ("lo_to_hi" as const)
            }
          : entry
      )
    });
    const after = renderToString(
      <RelationsTable t={pt} model={flipped} selected={null} onSelect={noop} onOpenNote={noop} />
    );
    const turned = row(after, supports.id);
    expect(turned.indexOf(branchNotes.acid.title)).toBeLessThan(
      turned.indexOf(branchNotes.hours.title)
    );
  });

  it("says a directed kind nobody gave a direction to without an order, and in words", () => {
    const answer = sampleBranch();
    const extends_ = answer.edges.find((entry) => entry.type === "extends")!;
    const model = built(pt, {
      ...answer,
      edges: answer.edges.map((entry) =>
        entry.id === extends_.id ? { ...entry, direction: "unknown" as const } : entry
      )
    });
    const html = renderToString(
      <RelationsTable t={pt} model={model} selected={null} onSelect={noop} onOpenNote={noop} />
    );
    expect(html).toContain("sem direção dada");
    expect(html).toContain("uma estende a outra");
  });

  it("stacks De over Para in a panel too narrow for a column each, the connection keeping its 104 px", () => {
    const html = table({ stacked: true }, pt);
    expect(html).toContain('<col style="width:104px"/>');
    expect(html.match(/<col\/>/g)).toHaveLength(1);
    // Two heads, not three: the connection, then "De e Para".
    expect(html.match(/<th /g)).toHaveLength(2);
    expect(html).toContain(">De e Para</th>");
    // Each note stands with its word and its topic; a row names the connection whole.
    expect(html.match(/data-row-id=/g)).toHaveLength(7);
    expect(html).toContain(">De</span>");
    expect(html).toContain(">Para</span>");
    expect(html).toContain("Fermentação lática");
    // No title is broken inside a word to fit.
    expect(html).not.toContain("break-words");
  });

  it("says how its keys work, each key a unit with its words, as a pair of keycaps where it has two", () => {
    const html = renderToString(<TableKeys t={pt} />);
    expect(html).toContain("abrir a primeira nota ao lado");
    const units = [
      ...html.matchAll(
        /<span data-key-unit="" class="([^"]*)">(.*?)<\/span>(?=<span data-key-unit|<\/p>)/gu
      )
    ];
    expect(units).toHaveLength(3);
    for (const [, classes] of units) expect(classes).toContain("whitespace-nowrap");
    // The move keys and the shifted open are pairs of keycaps in one unit (gate U2).
    expect(units[0]![2]).toContain("↑");
    expect(units[0]![2]).toContain("↓");
    expect(units[2]![2]).toContain("⇧");
    expect(units[2]![2]).toContain("abrir a segunda nota ao lado");
    // No separator between the units: a wrapped line would end on it.
    expect(html).not.toContain(">·<");
  });
});

describe("the lens controls", () => {
  it("switches between the chart with its table and the table alone, as the Árvore does", () => {
    const html = renderToString(<DisplayToggle t={pt} value="table" onChange={noop} />);
    expect(html).toContain("Gráfico e tabela");
    expect(html).toContain("Só tabela");
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<button).)*Só tabela/s);
  });

  it("tells what the read left out as notices, one for each, never as a warning", () => {
    expect(branchNotices(built(pt, sampleBranch({ truncated: true })))).toEqual(["truncated"]);
    expect(branchNotices(built(pt))).toEqual([]);
  });

  it("names the outside topics with their counts, each a way to its branch, and says when the list is capped", () => {
    const html = renderToString(<OutsideTopics t={pt} model={built(pt)} onChoose={noop} />);
    expect(html).toContain("Fora do ramo");
    expect(html).toContain("História da ciência");
    expect(html).toContain("2\u00a0conexões");
    expect(html).toContain("Ver o ramo História da ciência");
    // A topic reached by suggestions says them apart from its connections (gate U2).
    const suggested = built(
      pt,
      sampleBranch({
        outside: [
          { topicId: branchTopics.history, title: "História", edgeCount: 28, suggestedCount: 28 }
        ]
      })
    );
    const apart = renderToString(<OutsideTopics t={pt} model={suggested} onChoose={noop} />);
    expect(apart).toContain(`28${nbsp}sugestões`);
    expect(apart).not.toContain(`28${nbsp}conexões`);
    expect(html).not.toContain("mais conectados");
    expect(html).not.toContain("truncate");
    const capped = built(
      pt,
      sampleBranch({
        outside: Array.from({ length: 40 }, (_, index) => ({
          topicId: branchId(`topic:o${index}`),
          title: `Tópico ${index}`,
          edgeCount: 1,
          suggestedCount: 0
        }))
      })
    );
    expect(renderToString(<OutsideTopics t={pt} model={capped} onChoose={noop} />)).toContain(
      "Os 40 tópicos mais conectados."
    );
    expect(
      renderToString(
        <OutsideTopics t={pt} model={built(pt, sampleBranch({ outside: [] }))} onChoose={noop} />
      )
    ).toBe("");
  });

  it("lists the lines between groups only for a branch whose canvas has the groups' view", () => {
    // A branch of one topic has no topic view and no list.
    const single = built(pt);
    single.groups = single.groups.slice(0, 1);
    expect(renderToString(<GroupLinks t={pt} model={single} />)).toBe("");
    const html = renderToString(<GroupLinks t={pt} model={built(pt)} />);
    expect(html).toContain("Entre os tópicos");
    // One connection between the first two topics; between the second pair only a suggestion.
    expect(html).toContain("1\u00a0conexão");
    expect(html).toContain("1\u00a0sugestão");
  });
});
