import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { topicCellKey } from "./icicle-layout";
import type { ShapeSnapshot } from "./shape-controller";
import { sample, sampleNodes, sampleShape, shapeId } from "./shape-fixtures";
import { ShapeView, useChartTop, type ShapeDisplay } from "./ShapeView";

/**
 * The Árvore in a real DOM (round 3, §5): keys, focus and pointer events, which static markup cannot
 * prove. The view is driven as the Map drives it: the selection and the display live above it.
 */

const t = createTranslator("en");
const noop = () => undefined;

/** The sample, or a refresh of it without "Irony and sacrifice" (a part the chart then drops). */
const fresh = sampleShape();
const refreshed = sampleShape({
  nodes: sampleNodes().filter((node) => node.id !== shapeId(sample.irony))
});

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

function Harness({
  initial = null,
  shape = fresh
}: {
  initial?: string | null;
  shape?: ReturnType<typeof sampleShape>;
}) {
  const [selected, setSelected] = useState<string | null>(initial);
  const [display, setDisplay] = useState<ShapeDisplay>("chart");
  return (
    <ShapeView
      t={t}
      snapshot={snapshot(selected, shape)}
      display={display}
      onDisplay={setDisplay}
      onRetry={noop}
      onSelect={setSelected}
      onZoomInto={noop}
      onZoomTo={noop}
      onOpenTopic={noop}
      onReview={noop}
      onUndo={noop}
      onToggleDetails={noop}
      onRetryDetails={noop}
    />
  );
}

enableFocus();
let dom: TestDom;
const forgetting = topicCellKey(shapeId(sample.forgetting));
const memory = topicCellKey(shapeId(sample.memory));
const irony = topicCellKey(shapeId(sample.irony));
const drawnParts = () =>
  [...dom.document.querySelectorAll("[data-part]")].map((each) => each.getAttribute("data-part"));

beforeEach(() => {
  dom = createTestDom();
  // The page's size: the drawing reads its width from its box and its height from the window.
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
// A chart part is an SVG `g`; the page's focus helpers take it as any focusable element.
const part = (key: string) => $(`[data-part="${key}"]`);
const readoutTitle = () => $("[data-viz-readout] h2")?.textContent ?? null;
const tableSelected = () =>
  [...dom.document.querySelectorAll("button[data-row][aria-pressed='true']")].map((button) =>
    button.getAttribute("data-row")
  );
const chartSelected = () =>
  [...dom.document.querySelectorAll("[data-part][data-selected]")].map((each) =>
    each.getAttribute("data-part")
  );
const click = async (target: Element) =>
  dom.act(() => {
    target.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
const pointer = async (target: Element) =>
  dom.act(() => {
    target.dispatchEvent(new dom.window.Event("pointermove", { bubbles: true }));
  });

async function settle() {
  // The measure falls back (no canvas here) and the box is read: a few turns of effects.
  for (let turn = 0; turn < 4; turn += 1) await dom.act(() => Promise.resolve());
}

describe("the Árvore in a DOM", () => {
  it("never writes the readout on hover: the pointer darkens an edge, the readout keeps the selection", async () => {
    await dom.render(<Harness />);
    await settle();
    expect(part(forgetting)).not.toBeNull();
    expect(readoutTitle()).toBe("Whole tree");
    await pointer(part(forgetting)!);
    expect(readoutTitle()).toBe("Whole tree");
    await click(part(forgetting)!);
    expect(readoutTitle()).toBe("Forgetting curve");
    await pointer(part(memory)!);
    expect(readoutTitle()).toBe("Forgetting curve");
  });

  it("keeps one selection in the readout, the chart and the table across zoom in, out and back", async () => {
    await dom.render(<Harness />);
    await settle();
    await click(part(forgetting)!);
    const same = () => {
      expect(readoutTitle()).toBe("Forgetting curve");
      expect(chartSelected()).toEqual([forgetting]);
      expect(tableSelected()).toContain(forgetting);
      expect(tableSelected()).toHaveLength(1);
    };
    same();
    // Zoom in: Enter on the area that holds the selection opens it alone; the selection stays.
    dom.focus(part(memory)!);
    dom.key($("[data-arvore]")!, "Enter");
    await settle();
    expect($("[data-arvore]")).not.toBeNull();
    same();
    // Zoom out with Esc, then back in.
    dom.key(part(forgetting) ?? $("[data-arvore]")!, "Escape");
    await settle();
    same();
    dom.focus(part(memory)!);
    dom.key($("[data-arvore]")!, "Enter");
    await settle();
    same();
  });

  it("keeps the focus in the chart through Enter and Esc", async () => {
    await dom.render(<Harness />);
    await settle();
    dom.focus(part(memory)!);
    dom.key($("[data-arvore]")!, "Enter");
    await settle();
    const svg = $("[data-arvore]")!;
    expect(svg.contains(dom.document.activeElement)).toBe(true);
    expect(dom.document.activeElement?.getAttribute("data-part")).not.toBeNull();
    dom.key(dom.document.activeElement!, "Escape");
    await settle();
    expect($("[data-arvore]")!.contains(dom.document.activeElement)).toBe(true);
  });

  it("does not pull the focus back after a click on the page when a refresh arrives", async () => {
    await dom.render(<Harness initial={forgetting} />);
    await settle();
    dom.focus(part(memory)!);
    // A click on the page: the focus leaves the chart for the body.
    await dom.act(() => {
      (dom.document.activeElement as HTMLElement).blur();
    });
    expect(drawnParts()).toContain(irony);
    // The refresh arrives: a new read, a new layout (a part is gone).
    await dom.render(<Harness initial={forgetting} shape={refreshed} />);
    await settle();
    expect(drawnParts()).not.toContain(irony);
    expect(dom.document.activeElement).toBe(dom.document.body);
  });

  it("keeps the focus in the chart when its part unmounts under a new read (a server zoom)", async () => {
    await dom.render(<Harness />);
    await settle();
    dom.focus(part(irony)!);
    expect(dom.document.activeElement?.getAttribute("data-part")).toBe(irony);
    // The new read drops the focused part: its element is detached, the focus is found lost.
    await dom.render(<Harness shape={refreshed} />);
    await settle();
    expect(drawnParts()).not.toContain(irony);
    const svg = $("[data-arvore]")!;
    expect(svg.contains(dom.document.activeElement)).toBe(true);
    expect(dom.document.activeElement?.getAttribute("data-part")).not.toBeNull();
  });

  it("moves the focus into the chart only for the keyboard: the readout's Open leaves it", async () => {
    await dom.render(<Harness initial={memory} />);
    await settle();
    const button = [...dom.document.querySelectorAll("[data-viz-readout] button")].find((each) =>
      each.textContent?.includes("Open area")
    ) as HTMLButtonElement | undefined;
    expect(button).toBeDefined();
    dom.focus(button!);
    await click(button!);
    await settle();
    expect($("[data-arvore]")!.contains(dom.document.activeElement)).toBe(false);
  });
});

describe("the chart's top (round 5, C)", () => {
  /** A stand-in header whose height flips with the chart's: the measured top only grows per view. */
  function TopProbe({ view }: { view: string }) {
    const [top, ref] = useChartTop(view);
    return (
      <figure>
        <div ref={ref} data-top={top ?? ""} />
      </figure>
    );
  }

  it("latches per view, so a headline that follows the chart's height cannot swing it", async () => {
    let at = 100;
    const observers: (() => void)[] = [];
    Object.defineProperty(globalThis, "ResizeObserver", {
      value: class {
        constructor(run: () => void) {
          observers.push(run);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      configurable: true,
      writable: true
    });
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", {
      value: () => ({
        x: 0,
        y: at,
        top: at,
        left: 0,
        right: 900,
        bottom: at,
        width: 900,
        height: 0
      }),
      configurable: true,
      writable: true
    });
    const top = () => $("[data-top]")!.getAttribute("data-top");
    const flip = async (next: number) => {
      at = next;
      await dom.act(() => {
        for (const run of observers) run();
      });
    };
    await dom.render(<TopProbe view="a" />);
    expect(top()).toBe("100");
    // The headline gains its second clause: the drawing starts lower.
    await flip(122);
    expect(top()).toBe("122");
    // The shorter chart drops the clause again: the top keeps its place, no loop.
    await flip(100);
    expect(top()).toBe("122");
    await flip(122);
    expect(top()).toBe("122");
    // A new view (root or width) measures afresh.
    await dom.render(<TopProbe view="b" />);
    await flip(100);
    expect(top()).toBe("100");
  });
});
