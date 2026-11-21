import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { dialNeighbourhood, dialSet } from "./__fixtures__/dial-fixtures";
import { DialView } from "./Dial";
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

describe("the small dial's rows", () => {
  it("numbers the twelve strongest of 40; the caption says how many are drawn", () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-40")));
    const html = renderToString(<SmallDial t={pt} model={model} onOpenNote={noop} />);
    expect(html).toContain(">12<");
    expect(html).not.toContain(">13<");
    // 57 related, 12 drawn: the caption says how many are drawn; the dial adds no "e mais" (round 4).
    expect(html).not.toContain("e mais");
    expect(renderToString(<SmallDialCounts t={pt} model={model} />)).toContain("12 no desenho");
  });

  it("draws the record's sets without a layout defect", () => {
    for (const name of ["neighbours-5", "neighbours-11", "neighbours-24", "neighbours-40"] as const)
      expect(view({ status: "ready", answer: dialNeighbourhood(dialSet(name)) })).not.toContain(
        "data-layout-defects"
      );
  });
});
