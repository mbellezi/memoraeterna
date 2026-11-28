import { createTestDom, enableFocus, heightChainBreaks, type TestDom } from "../../../test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { topicCellKey } from "./icicle-layout";
import type { ShapeSnapshot } from "./shape-controller";
import { sample, sampleShape, shapeId } from "./shape-fixtures";
import { ShapeView, type ShapeDisplay } from "./ShapeView";

/**
 * The Árvore's full window (FULLW): the button in the card's corner, the layer around the card and the
 * inspector, Esc in the order the chart's own step then close, the way out, and what a navigation
 * does to the layer and the focus.
 */

const t = createTranslator("en");
const noop = () => undefined;
const fresh = sampleShape();
const calls: string[] = [];
const layerAtCall: boolean[] = [];

function snapshot(selectedKey: string | null, shape = fresh): ShapeSnapshot {
  return {
    load: { status: "ready", shape },
    growth: { status: "ready", byTopic: new Map(), own: new Map(), daily: new Map() },
    zoom: [{ id: null, title: null, depth: 0 }],
    selectedKey,
    actions: {},
    details: {},
    announcement: "",
    readAt: Date.UTC(2026, 9, 15, 18, 0, 0)
  };
}

function Harness({ initial = null, back = false }: { initial?: string | null; back?: boolean }) {
  const [selected, setSelected] = useState<string | null>(initial);
  const [display, setDisplay] = useState<ShapeDisplay>("chart");
  return (
    <ShapeView
      t={t}
      snapshot={snapshot(selected)}
      display={display}
      onDisplay={setDisplay}
      onRetry={noop}
      onSelect={setSelected}
      onZoomInto={noop}
      onZoomTo={noop}
      onOpenTopic={(id) => {
        layerAtCall.push(layer() !== null);
        calls.push(`topic:${id}`);
      }}
      onReview={noop}
      onUndo={noop}
      onToggleDetails={noop}
      onRetryDetails={noop}
      {...(back
        ? {
            origin: { topicId: shapeId(sample.forgetting), title: "Forgetting curve" },
            onBack: () => void calls.push("back")
          }
        : {})}
    />
  );
}

enableFocus();
let dom: TestDom;
const memory = topicCellKey(shapeId(sample.memory));

beforeEach(() => {
  calls.length = 0;
  layerAtCall.length = 0;
  dom = createTestDom();
  Object.assign(dom.window, { innerWidth: 1440, innerHeight: 900 });
  for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
    Object.defineProperty(proto, "getBoundingClientRect", {
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 600,
        width: 900,
        height: 600
      }),
      configurable: true,
      writable: true
    });
});
afterEach(async () => {
  await dom.dispose();
});

const $ = <T extends Element = HTMLElement>(selector: string) =>
  dom.document.querySelector(selector) as T | null;
const layer = () => $("[data-full-window]");
const toggle = () => $("[data-full-window-toggle]");
const closeButton = () => $("[data-full-window-close]")!;
const part = (key: string) => $(`[data-part="${key}"]`);
const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1) await dom.act(() => Promise.resolve());
};
/** The Árvore opened alone on an area (Enter on it): one level down. */
const zoomIn = async () => {
  dom.focus(part(memory)!);
  await dom.act(() => {
    dom.key($("[data-arvore]")!, "Enter");
  });
  await settle();
};

describe("the Árvore's full window (FULLW)", () => {
  it('heads the columns below the first level "Subtopics · N", never a second "Topics" (T233 round 4)', async () => {
    await dom.render(<Harness />);
    await settle();
    // The column heads; the ruler's own head ("notes", anchored at the end) is left out.
    const heads = [...dom.document.querySelectorAll("[data-heads] text:not([text-anchor])")].map(
      (each) => each.textContent ?? ""
    );
    expect(heads.length).toBeGreaterThan(1);
    expect(heads[0]).not.toMatch(/^Subtopics/u);
    for (const head of heads.slice(1)) expect(head).toMatch(/^Subtopics · \d+$/u);
  });

  it("shows the button while the chart is on screen, in the card's corner, named for what it does", async () => {
    await dom.render(<Harness />);
    await settle();
    const button = toggle()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe(t("viz.fullWindow.enter"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("title")).toBe(t("viz.fullWindow.enter"));
    expect(button.parentElement!.className).toContain("right-2");
    expect(button.parentElement!.className).toContain("top-2");
    expect(button.closest(".relative")!.querySelector("[data-arvore]")).not.toBeNull();
    // A table alone is not a chart: no button.
    const only = [...dom.document.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(t("map.display.table"))
    ) as HTMLElement;
    await dom.act(() => only.click());
    expect(toggle()).toBeNull();
  });

  it("opens the layer around the card and the inspector, the same chart in it, the button the way back", async () => {
    await dom.render(<Harness />);
    await settle();
    const chart = $("[data-arvore]");
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    expect(layer()).not.toBeNull();
    expect(layer()!.getAttribute("role")).toBe("dialog");
    expect(layer()!.contains($("[data-arvore]"))).toBe(true);
    expect($("[data-arvore]")).toBe(chart);
    expect(layer()!.querySelector("aside")).not.toBeNull();
    expect(layer()!.textContent).toContain(t("viz.howToRead.label"));
    // One exit in the layer, the layer's own, labelled with the key; the corner toggle is not drawn in it.
    expect(toggle()).toBeNull();
    expect(closeButton().getAttribute("aria-label")).toBe(t("viz.fullWindow.exit"));
    expect(closeButton().querySelector("kbd")?.textContent).toBe("Esc");
    expect(dom.host.hasAttribute("inert")).toBe(true);
  });

  it("closes by the layer's one exit and by Esc, the focus back on the opener", async () => {
    await dom.render(<Harness />);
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

  it("takes Esc in the order: the branch opened alone steps back first, then the layer closes", async () => {
    await dom.render(<Harness />);
    await settle();
    await dom.act(() => toggle()!.click());
    await zoomIn();
    const zoomed = $("[data-arvore]")!.querySelectorAll("[data-part]").length;
    // From the layer's close button (not the chart): the step back is asked of the chart.
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).not.toBeNull();
    expect($("[data-arvore]")!.querySelectorAll("[data-part]").length).toBeGreaterThan(zoomed);
    // Nothing left to undo: the next Esc closes it.
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
    // From a part of the chart it is the same, one step each.
    await dom.act(() => toggle()!.click());
    await zoomIn();
    await dom.act(() => {
      dom.key(dom.document.activeElement ?? $("[data-arvore]")!, "Escape");
    });
    expect(layer()).not.toBeNull();
    await dom.act(() => {
      dom.key(dom.document.activeElement ?? $("[data-arvore]")!, "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("never leaves the Map on Esc in the layer: the last Esc only closes it", async () => {
    await dom.render(<Harness back />);
    await settle();
    await dom.act(() => toggle()!.click());
    dom.focus(part(memory)!);
    await dom.act(() => {
      dom.key(part(memory)!, "Escape");
    });
    expect(layer()).toBeNull();
    expect(calls).toEqual([]);
  });

  it("opening a topic from the readout closes the layer first and restores no focus over the topic's", async () => {
    await dom.render(<Harness initial={memory} />);
    await settle();
    await dom.act(() => toggle()!.click());
    const open = [...layer()!.querySelectorAll("[data-viz-readout] button")].find((each) =>
      each.textContent?.includes("Open area")
    ) as HTMLButtonElement;
    expect(open).toBeDefined();
    dom.focus(open);
    await dom.act(() => open.click());
    expect(calls).toEqual([`topic:${shapeId(sample.memory)}`]);
    expect(layerAtCall).toEqual([false]);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
    // The close restored nothing: the focus did not go back to the (gone) opener of the layer.
    expect(dom.document.activeElement).not.toBe(toggle());
  });

  it("closes when the chart goes (the table alone), and the focus goes to the lens's root, never body", async () => {
    await dom.render(<Harness />);
    await settle();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    // The display switch is in the Map's header, in the inert page; here it is the lens's own.
    const only = [...dom.document.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(t("map.display.table"))
    ) as HTMLElement;
    await dom.act(() => only.click());
    await settle();
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).not.toBe(dom.document.body);
    expect((dom.document.activeElement as HTMLElement).getAttribute("tabindex")).toBe("-1");
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("hands the layer's whole height down to the card and the inspector, and lands the focus on the chart", async () => {
    await dom.render(<Harness />);
    await settle();
    await dom.act(() => toggle()!.click());
    // The grid of the card and the inspector: the card's column's parent.
    const grid = $("[data-arvore]")!.closest(".rounded-lg")!.parentElement!.parentElement!;
    expect(heightChainBreaks(layer()!, grid)).toEqual([]);
    expect($("[data-arvore]")!.contains(dom.document.activeElement)).toBe(true);
    expect(layer()!.querySelector("[data-full-window-toggle]")).toBeNull();
  });

  it("says no Esc of its own in the layer at either width: the exit's tag is the only one (F4)", async () => {
    for (const width of [1440, 960]) {
      Object.assign(dom.window, { innerWidth: width });
      await dom.render(<Harness key={width} back />);
      await settle();
      await dom.act(() => toggle()!.click());
      const body = layer()!.cloneNode(true) as HTMLElement;
      body.querySelector("[data-full-window-close]")!.remove();
      expect(body.textContent, `${width}`).not.toMatch(/\bEsc\b/u);
      // At 960 the whole tree is drawn too (T233 round 3: no hoist below the wide tier), so no
      // band says it does not fit.
      if (width === 960) expect(layer()!.textContent).not.toContain("does not fit this width");
      await dom.act(() => closeButton().click());
    }
  });
});
