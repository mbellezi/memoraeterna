import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { createTranslator } from "@app/i18n";

import { id } from "../../../components/topics/topic-fixtures";
import { screenTranslator } from "../../screen-locale";
import { Areas, areaFacts, Nothing } from "./ExploreRoot";
import { render } from "./explore.screen";

describe("Explore's areas", () => {
  it("list the areas in the tree's own order, as the navigator beside them does", () => {
    // The six areas of the live test library in the tree's order (screens 27/28, gate U2 11-17):
    // the cards ran largest first beside a tree that does not, so the same names read in two orders.
    const topics = [
      ["Modelagem matemática do esquecimento", 11],
      ["Método da economia na memória", 6],
      ["Dinâmica temporal e serial do esquecimento", 14],
      ["Procedimentos de aprendizagem e reprodução", 17],
      ["Desenho experimental da retenção", 14],
      ["Replicação experimental do esquecimento", 24]
    ].map(([title, items], n) => ({
      id: id(2 + n),
      title: title as string,
      items: items as number,
      children: 0,
      health: "good" as const
    }));
    const html = renderToString(
      <Areas
        t={screenTranslator()}
        tree={{ topics, total: 86, unsorted: 0, unsortedNotes: 0, rootId: null }}
        onOpen={() => undefined}
      />
    );
    const drawn = [...html.matchAll(/<button[^>]*title="([^"]+)"/gu)].map((match) => match[1]);
    expect(drawn).toEqual(topics.map((topic) => topic.title));
  });
});

describe("Explore in an empty library", () => {
  it("leads with the first source and puts the keys after it, under their own heading", () => {
    const html = renderToString(<Nothing t={createTranslator("pt-BR")} />);
    const at = (words: string) => html.indexOf(words);
    expect(at("Comece pela primeira fonte")).toBeGreaterThan(-1);
    expect(at("os tópicos nascem sozinhos a partir do que você adicionar")).toBeGreaterThan(
      at("Comece pela primeira fonte")
    );
    expect(at("Depois, para navegar")).toBeGreaterThan(at("os tópicos nascem"));
    // The keys come last: their list follows the heading that names them.
    expect(at("<ul")).toBeGreaterThan(at("Depois, para navegar"));
    expect(html).not.toContain("Nada aberto ainda");
    // The list is named by the heading over it, once: no second label of its own.
    const heading = html.match(/<h3 id="([^"]+)"[^>]*>Depois, para navegar<\/h3>/u);
    expect(heading).not.toBeNull();
    expect(html).toContain(`<ul aria-labelledby="${heading?.[1]}"`);
    expect(html).not.toMatch(/<ul[^>]*aria-label="/u);
    expect(html.indexOf("↵")).toBeGreaterThan(at("Depois, para navegar"));
  });
});

describe("the Explore screen", () => {
  it("draws its tree in the shell's own navigator column, so a capture has the live widths", () => {
    // Gate U2 (11-17): a copied column without the shell's scroller gave the names about 16 px the
    // live app does not, and the 960 captures read whole names the app cut.
    const html = renderToString(render());
    expect(html).toContain('data-region="navigator"');
    expect(html).toContain("overscroll-contain");
  });
});

describe("an area's facts", () => {
  it("count its notes, as Home and the Map do, never its items (a placed source)", () => {
    const pt = createTranslator("pt-BR");
    expect(areaFacts(pt, { items: 41, noteItems: 40, children: 3 })).toEqual([
      "40 notas",
      "3 subtópicos"
    ]);
    expect(areaFacts(pt, { items: 2, noteItems: 1, children: 0 })).toEqual(["1 nota"]);
  });
});
