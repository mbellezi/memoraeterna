import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { id } from "../../../components/topics/topic-fixtures";
import { screenTranslator } from "../../screen-locale";
import { Areas } from "./ExploreRoot";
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
        tree={{ topics, total: 86, unsorted: 0 }}
        onOpen={() => undefined}
      />
    );
    const drawn = [...html.matchAll(/<button[^>]*title="([^"]+)"/gu)].map((match) => match[1]);
    expect(drawn).toEqual(topics.map((topic) => topic.title));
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
