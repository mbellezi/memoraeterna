// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../../workspace/test-dom";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ObjectNeighborhood, RelationDetailResult } from "@app/domain";

import { dialNeighbourhood, dialRelationDetail, dialSet } from "./__fixtures__/dial-fixtures";
import { DialView } from "./Dial";
import { SmallDial } from "./SmallDial";
import { buildDialModel } from "./dial-model";

// The dial in a real DOM (round 2, item 9): the reads, the keyboard, the selection and the live
// region run their effects here.

const pt = createTranslator("pt-BR");
let dom: TestDom;
const relationDetail = vi.fn();
const opened: string[] = [];

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  relationDetail.mockReset();
  opened.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    objects: { relationDetail },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const view = (answer: ObjectNeighborhood) => (
  <StrictMode>
    <DialView
      t={pt}
      load={{ status: "ready", answer }}
      onRetry={() => undefined}
      onOpenNote={(id) => void opened.push(id)}
      onCentre={() => undefined}
      view="chart"
      onViewChange={() => undefined}
    />
  </StrictMode>
);

const items = () => [...dom.document.querySelectorAll("svg [data-dial-item]")] as Element[];
const selected = () =>
  dom.document.querySelector("svg [data-dial-selected]")?.getAttribute("data-dial-item") ?? null;
const readoutTitle = () =>
  dom.document.querySelector("[data-dial-inspector] [data-viz-readout] h2")?.textContent ?? null;
const live = () => dom.document.querySelector("[data-viz-announcer]")?.textContent ?? "";
const ordered = () => {
  // The keyboard's order is the sweep's: the tab stop first, then the arrows.
  const stop = dom.document.querySelector('svg [data-dial-item][tabindex="0"]')!;
  return stop;
};

describe("the readout's details", () => {
  it("shows the percentage and who decided, under StrictMode's double effects", async () => {
    const input = dialSet("neighbours-11");
    relationDetail.mockImplementation((request) =>
      Promise.resolve(dialRelationDetail(input, request))
    );
    await dom.render(view(dialNeighbourhood(input)));
    await settle();
    const line = dom.document.querySelector("[data-dial-readout-line]")?.textContent ?? "";
    expect(line).toMatch(/\(\d+%\)/u);
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBeTruthy();
  });

  it("reads the details again when the neighbourhood answer changes (no stale decider)", async () => {
    const input = dialSet("neighbours-11");
    let kept: string | null = null;
    relationDetail.mockImplementation((request) => {
      const result: RelationDetailResult = dialRelationDetail(input, request);
      return Promise.resolve({
        ...result,
        relations: result.relations.map((each) => ({
          ...each,
          ownerVerdictAt: kept,
          decider: { kind: "model" as const, key: "m" }
        }))
      });
    });
    const first = dialNeighbourhood(input);
    await dom.render(view(first));
    await settle();
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBe(
      "decidida pelo Jardineiro"
    );
    kept = "2026-11-03T10:00:00.000Z";
    await dom.render(view({ ...first, edges: [...first.edges] }));
    await settle();
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBe(
      "mantida por você em 3 de nov."
    );
  });
});

describe("selection and the keyboard", () => {
  beforeEach(() => {
    relationDetail.mockResolvedValue({ relations: [], missing: [] });
  });

  it("opens with the first neighbour selected at 11 and nothing at 24", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    expect(selected()).toBe(ordered().getAttribute("data-dial-item"));
    expect(readoutTitle()).toBeTruthy();
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    expect(selected()).toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeTruthy();
    expect(dom.document.querySelector("[data-dial-reading]")).toBeTruthy();
    expect(dom.document.querySelector("[data-dial-list]")).toBeTruthy();
  });

  it("moves the selection with the arrows, says it once, and Enter opens it", async () => {
    const input = dialSet("neighbours-11");
    await dom.render(view(dialNeighbourhood(input)));
    await settle();
    const first = ordered();
    const before = selected();
    dom.key(first, "ArrowRight");
    await settle();
    const after = selected();
    expect(after).not.toBe(before);
    const title = input.neighbours.find((each) => after?.endsWith(each.id.slice(-12)))?.title;
    expect(readoutTitle()).toBe(title);
    expect(live()).toContain(title!);
    expect(live()).toMatch(/2 de 11/u);
    const now = dom.document.querySelector(`svg [data-dial-item="${after}"]`)!;
    dom.key(now, "Enter");
    expect(opened).toEqual([after]);
  });

  it("jumps a sector with Page Down", async () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-11")));
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const stop = ordered();
    const kindOf = (id: string | null) => model.neighbours.find((each) => each.id === id)?.kind;
    const start = stop.getAttribute("data-dial-item");
    dom.key(stop, "PageDown");
    await settle();
    expect(kindOf(selected())).not.toBe(kindOf(start));
  });

  it("keeps a selection at 11 when Esc is pressed, and goes back to Leitura at 24", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const before = selected();
    dom.key(ordered(), "Escape");
    await settle();
    expect(selected()).toBe(before);

    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    dom.key(ordered(), "ArrowRight");
    await settle();
    expect(selected()).not.toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeNull();
    const now = dom.document.querySelector(`svg [data-dial-item="${selected()}"]`)!;
    dom.key(now, "Escape");
    await settle();
    expect(selected()).toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeTruthy();
  });

  it("selects on click; hover never rewrites the readout", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const title = readoutTitle();
    const other = items().find((each) => !each.hasAttribute("data-dial-selected"))!;
    await dom.act(() => {
      other.dispatchEvent(new dom.window.Event("pointerover", { bubbles: true }));
    });
    expect(readoutTitle()).toBe(title);
    await dom.act(() => {
      other.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(selected()).toBe(other.getAttribute("data-dial-item"));
    expect(readoutTitle()).not.toBe(title);
  });

  it("falls back to the opening selection when a revision removes the selected neighbour", async () => {
    const input = dialSet("neighbours-11");
    const answer = dialNeighbourhood(input);
    await dom.render(view(answer));
    await settle();
    const opening = selected();
    dom.key(ordered(), "ArrowRight");
    await settle();
    const gone = selected()!;
    expect(gone).not.toBe(opening);
    const next: ObjectNeighborhood = {
      ...answer,
      nodes: answer.nodes.filter((node) => node.id !== gone),
      edges: answer.edges.filter((edge) => edge.lo !== gone && edge.hi !== gone),
      neighbourTotal: answer.neighbourTotal - 1
    };
    await dom.render(view(next));
    await settle();
    expect(items().some((each) => each.getAttribute("data-dial-item") === gone)).toBe(false);
    expect(selected()).toBe(opening);
    // Focus never lands on body: the tab stop is a drawn mark.
    expect(ordered()).toBeTruthy();
  });

  it("keeps the marks where they are when the selection moves", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    const positions = () =>
      [...dom.document.querySelectorAll("svg [data-viz-mark]")].map(
        (mark) => `${mark.getAttribute("cx")},${mark.getAttribute("cy")}`
      );
    const before = positions();
    dom.key(ordered(), "ArrowRight");
    await settle();
    expect(selected()).not.toBeNull();
    expect(positions()).toEqual(before);
  });
});

describe("the small dial", () => {
  it("says how many related notes are not drawn, the truncated total included", async () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-40")));
    await dom.render(<SmallDial t={pt} model={model} onOpenNote={() => undefined} />);
    expect(dom.document.body.textContent).toContain("e mais 45");
    const row = dom.document.querySelector("[data-small-dial] ol button")!;
    expect(row.getAttribute("title")).toContain("confiança");
    expect(row.querySelector(".sr-only")?.textContent).toContain("confiança");
  });
});
