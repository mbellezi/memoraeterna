// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, heightChainBreaks, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  ramoFrame40,
  ramoNeighbourhood,
  ramoNotesPage,
  toRamoReads
} from "./__fixtures__/ramo-fixtures";
import { RamoLens, type RamoLensProps } from "./RamoLens";

// The Ramo's full window (FULLW): the button in the card's corner, the layer, Esc in the order the
// chart's own undo then close, the way out, and what a navigation or a vanished chart does to the focus.
const pt = createTranslator("pt-BR");
const reads = toRamoReads(ramoFrame40("pt-BR"), "pt-BR");
let dom: TestDom;
const opened: string[] = [];
const seenLayer: boolean[] = [];
const toTree: string[] = [];

beforeEach(() => {
  enableFocus();
  opened.length = 0;
  seenLayer.length = 0;
  toTree.length = 0;
  dom = createTestDom();
  Object.assign(dom.window, { innerWidth: 1440, innerHeight: 900 });
  for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
    Object.defineProperty(proto, "getBoundingClientRect", {
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 893,
        bottom: 600,
        width: 893,
        height: 600
      }),
      configurable: true,
      writable: true
    });
  const app = {
    topics: {
      shape: () => Promise.resolve(reads.shape),
      notes: (input: { id: string; limit?: number }) => Promise.resolve(ramoNotesPage(reads, input))
    },
    objects: {
      neighborhood: (input: { objectId: string }) =>
        Promise.resolve(ramoNeighbourhood(reads, input))
    },
    onAppEvent: () => () => undefined
  };
  (dom.window as unknown as { app: unknown }).app = app;
});
afterEach(async () => {
  await dom.dispose();
});

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
const lens = (overrides: Partial<RamoLensProps> = {}) => (
  <RamoLens
    t={pt}
    active
    scope={{ kind: "note", id: reads.selectedId }}
    onOpenNote={(id) => {
      seenLayer.push(layer() !== null);
      opened.push(id);
    }}
    onOpenTopic={() => undefined}
    onShowTree={() => void toTree.push("tree")}
    {...overrides}
  />
);
const layer = () => dom.document.querySelector("[data-full-window]") as HTMLElement | null;
const toggle = () => dom.document.querySelector("[data-full-window-toggle]") as HTMLElement | null;
const closeButton = () => dom.document.querySelector("[data-full-window-close]") as HTMLElement;
const tree = () => dom.document.querySelector('svg[role="tree"]') as SVGSVGElement;
const current = () => tree().querySelector('[role="treeitem"][tabindex="0"]') as SVGGElement;
const label = () => current().getAttribute("aria-label") ?? "";

async function ready() {
  await dom.render(lens());
  await settle();
  expect(tree()).not.toBeNull();
}

describe("the Ramo's full window (FULLW)", () => {
  it("always shows the button while the chart is on screen, named for what it does, and none otherwise", async () => {
    await ready();
    const button = toggle()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe(pt("viz.fullWindow.enter"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("title")).toBe(pt("viz.fullWindow.enter"));
    // In the corner of the card that holds the chart.
    expect(button.parentElement!.className).toContain("right-2");
    expect(button.parentElement!.className).toContain("top-2");
    expect(button.closest(".relative")!.querySelector('svg[role="tree"]')).not.toBeNull();
    // A table alone is not a chart: no button.
    const table = [...dom.document.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(pt("map.display.table"))
    ) as HTMLElement;
    await dom.act(() => table.click());
    expect(toggle()).toBeNull();
  });

  it("has no button while the branch is loading", async () => {
    (
      dom.window as unknown as { app: { topics: { shape: () => Promise<never> } } }
    ).app.topics.shape = () => new Promise(() => undefined);
    await dom.render(lens());
    await settle();
    expect(tree()).toBeNull();
    expect(toggle()).toBeNull();
  });

  it("opens the layer with the same chart, the readout and the key, and the button becomes the way back", async () => {
    await ready();
    const before = tree();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    expect(layer()).not.toBeNull();
    expect(layer()!.getAttribute("role")).toBe("dialog");
    expect(layer()!.getAttribute("aria-label")).toBeTruthy();
    expect(layer()!.contains(tree())).toBe(true);
    // Never mounted again: the same drawing, laid out for the larger frame.
    expect(tree()).toBe(before);
    expect(layer()!.querySelector("aside")).not.toBeNull();
    expect(layer()!.textContent).toContain(pt("viz.howToRead.label"));
    // One exit in the layer, the layer's own, labelled with the key; the corner toggle is not drawn in it.
    expect(toggle()).toBeNull();
    expect(closeButton().getAttribute("aria-label")).toBe(pt("viz.fullWindow.exit"));
    expect(closeButton().querySelector("kbd")?.textContent).toBe("Esc");
    expect(dom.host.hasAttribute("inert")).toBe(true);
  });

  it("closes by the layer's one exit and by Esc, the focus back on the opener", async () => {
    await ready();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await dom.act(() => closeButton().click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("takes Esc in the order: the outline's own step (to the parent row), then close, never the tree", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    // The selected note sits below a topic: Esc goes to its parent row, the layer stays.
    (current() as unknown as HTMLElement).focus();
    const first = label();
    await dom.act(() => {
      dom.key(current(), "Escape");
    });
    expect(layer()).not.toBeNull();
    expect(label()).not.toBe(first);
    // To the first level: the next Esc steps up each time, the last one closes the layer.
    for (let step = 0; step < 6 && layer() !== null; step += 1)
      await dom.act(() => {
        dom.key(current(), "Escape");
      });
    expect(layer()).toBeNull();
    // Leaving for the Árvore is a navigation: Esc in the layer never did it.
    expect(toTree).toEqual([]);
    // And from the layer's close button nothing is left to undo: it closes.
    await dom.act(() => toggle()!.click());
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("opening a note closes the layer first and restores no focus over the note's", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    (current() as unknown as HTMLElement).focus();
    await dom.act(() => {
      dom.key(current(), "Enter");
    });
    expect(opened).toHaveLength(1);
    // The layer was already gone when the navigation ran.
    expect(seenLayer).toEqual([false]);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("changing the scope while open closes the layer, and the focus goes to the lens's own root, never body", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    expect(layer()).not.toBeNull();
    // Another scope starts over: the tree is read again and is not on screen while it loads.
    (
      dom.window as unknown as { app: { topics: { shape: () => Promise<unknown> } } }
    ).app.topics.shape = () => new Promise(() => undefined);
    await dom.render(lens({ scope: { kind: "topic", id: "elsewhere" } }));
    await settle();
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).not.toBe(dom.document.body);
    expect((dom.document.activeElement as HTMLElement).getAttribute("tabindex")).toBe("-1");
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("hands the layer's whole height down to the card and the readout, and lands the focus on the outline", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    expect(heightChainBreaks(layer()!, dom.document.querySelector("[data-ramo-host]")!)).toEqual(
      []
    );
    // The focus is on the tree's tab stop, not on the exit.
    expect(tree().contains(dom.document.activeElement)).toBe(true);
    // No room is kept for a corner button in there, and none is drawn.
    expect(layer()!.querySelector("[data-full-window-toggle]")).toBeNull();
    expect(layer()!.querySelector("[data-ramo-host] .\\[\\&_header\\]\\:pr-10")).toBeNull();
  });
});
