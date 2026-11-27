import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { dialNeighbourhood, dialSet } from "./__fixtures__/dial-fixtures";
import { DialList, DialView } from "./Dial";
import { SmallDial, SmallDialCounts } from "./SmallDial";
import { buildDialModel } from "./dial-model";

const pt = createTranslator("pt-BR");
const noop = () => undefined;

const view = (load: Parameters<typeof DialView>[0]["load"]) =>
  renderToString(
    <DialView
      t={pt}
      load={load}
      onRetry={noop}
      onOpenNote={noop}
      onCentre={noop}
      view="chart"
      onViewChange={noop}
    />
  );

describe("the dial's view", () => {
  it("draws the record's eleven with one tab stop, one live region and the list twin", () => {
    const html = view({ status: "ready", answer: dialNeighbourhood(dialSet("neighbours-11")) });
    expect(html).toContain('data-dial-state="success"');
    // The headline is the focus note's full title.
    expect(html).toContain(dialSet("neighbours-11").center.title);
    expect(html.match(/tabindex="0"/gu)).toHaveLength(1);
    expect(html.match(/aria-live=/gu)).toHaveLength(1);
    expect(html.match(/role="button"/gu)?.length).toBeGreaterThanOrEqual(11);
  });

  it("keeps the frame for loading, empty and error", () => {
    // Loading is reported only once the skeleton's delay has passed; the frame is there at once.
    const loading = view({ status: "loading" });
    expect(loading).toContain('data-viz-state="loading"');
    expect(loading).not.toContain("data-dial-state=");
    expect(view({ status: "error" })).toContain('data-dial-state="error"');
    const input = dialSet("neighbours-5");
    expect(
      view({ status: "ready", answer: dialNeighbourhood({ ...input, neighbours: [] }) })
    ).toContain('data-dial-state="empty"');
  });
});

describe("the error and the list twin (round 4)", () => {
  it("keeps the note's topic and title when only its neighbourhood failed", () => {
    const html = renderToString(
      <DialView
        t={pt}
        load={{ status: "error" }}
        known={{ title: "A curva cai rápido", topicTitle: "Medida de savings" }}
        onRetry={noop}
        onOpenNote={noop}
        onCentre={noop}
        view="chart"
        onViewChange={noop}
      />
    );
    expect(html).toContain("A curva cai rápido");
    expect(html).toContain("GRAFO · NOTA DO TÓPICO MEDIDA DE SAVINGS");
    expect(html).toContain("A leitura por tipo aparece quando o desenho carregar.");
    expect(html).not.toContain("Use Tentar de novo");
    // The note itself unknown: the kicker stays the lens's word.
    expect(view({ status: "error" })).not.toContain("TÓPICO");
  });

  it("heads a list sector on one line, its suggestions after the count", () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-11")));
    const html = renderToString(<DialList t={pt} model={model} selectedId={null} />).replace(
      /<!-- -->/gu,
      ""
    );
    expect(html).toMatch(
      /apoiam esta nota ·\s4<\/span><span[^>]*data-dial-subheader="">· 1 sugerida/u
    );
  });
});

describe("the small dial's rows", () => {
  it("numbers the twelve strongest of 40; the figure says how many are drawn", () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-40")));
    const html = renderToString(<SmallDial t={pt} model={model} onOpenNote={noop} />);
    expect(html).toContain(">12<");
    expect(html).not.toContain(">13<");
    // 57 related, 12 drawn: the figure says it ("12 de 57 no desenho", T233 round 3), the heading
    // only the total; no "e mais" (round 4).
    expect(html).not.toContain("e mais");
    expect(html).toContain("12 de 57 no desenho");
    expect(renderToString(<SmallDialCounts t={pt} model={model} />)).not.toContain("no desenho");
  });

  it("draws the record's sets without a layout defect", () => {
    for (const name of ["neighbours-5", "neighbours-11", "neighbours-24", "neighbours-40"] as const)
      expect(view({ status: "ready", answer: dialNeighbourhood(dialSet(name)) })).not.toContain(
        "data-layout-defects"
      );
  });
});
