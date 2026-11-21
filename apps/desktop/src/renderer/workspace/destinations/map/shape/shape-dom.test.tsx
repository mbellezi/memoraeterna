import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { topicCellKey } from "./icicle-layout";
import type { ShapeSnapshot } from "./shape-controller";
import { sample, sampleNodes, sampleShape, shapeId } from "./shape-fixtures";
import {
  arvoreChartHeight,
  chartReserve,
  chartTail,
  ShapeView,
  useChartTop,
  type ShapeDisplay
} from "./ShapeView";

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

describe("the inspector and the card scroll inside the page (F6 OVF)", () => {
  const tokens = (node: Element | null | undefined) =>
    new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));

  it("puts the inspector's table in its own scroller under a heading that stays, with its column heads sticky", async () => {
    await dom.render(<Harness />);
    await settle();
    const table = $("aside [data-map-table]");
    expect(table).not.toBeNull();
    const scroller = table!.closest("[data-readout-scroll]");
    expect(scroller!.getAttribute("role")).toBe("group");
    expect(scroller!.getAttribute("aria-label")).toBe(t("map.inspector.table"));
    // The section holds the heading and the scroller only; it takes the room the readout leaves.
    const section = scroller!.parentElement!.parentElement!;
    expect(section.querySelector("h3")?.textContent).toBe(t("map.inspector.table"));
    for (const name of ["flex-1", "min-h-48"]) expect(tokens(section)).toContain(name);
    for (const head of table!.querySelectorAll("thead th"))
      expect(tokens(head)).toContain("sticky");
    // The inspector is bounded by its row; the whole of it is a scroller of the same kind.
    expect(tokens($("aside"))).toContain("min-h-0");
    expect($("aside > div > [data-readout-scroll]")?.getAttribute("aria-label")).toBe(
      t("topics.shape.panel.label")
    );
  });

  /** A box that holds more than it shows: the scroll sizes the scrollers read (no layout in a DOM). */
  function scrollMetrics(scrollHeight: number, clientHeight: number) {
    const top = new WeakMap<Element, number>();
    Object.defineProperties(dom.window.HTMLElement.prototype, {
      scrollHeight: { get: () => scrollHeight, configurable: true },
      clientHeight: { get: () => clientHeight, configurable: true },
      scrollTop: {
        get(this: Element) {
          return top.get(this) ?? 0;
        },
        set(this: Element, value: number) {
          top.set(this, value);
        },
        configurable: true
      }
    });
  }

  it("cues a panel that scrolls whole: the thumb, a fade at the foot and a focusable, named scroller", async () => {
    scrollMetrics(1000, 400);
    await dom.render(<Harness />);
    await settle();
    const scroller = $<HTMLElement>("aside > div > [data-readout-scroll]")!;
    const cue = scroller.parentElement!;
    expect(scroller.getAttribute("role")).toBe("group");
    expect(scroller.getAttribute("aria-label")).toBe(t("topics.shape.panel.label"));
    // It scrolls: it can take focus, and the 4 px thumb and the 24 px fade are drawn.
    expect(scroller.getAttribute("tabindex")).toBe("0");
    expect(cue.querySelector(":scope > [data-thumb]")).not.toBeNull();
    const fade = cue.querySelector(":scope > [data-fade]");
    expect(fade).not.toBeNull();
    expect(fade!.getAttribute("aria-hidden")).toBe("true");
    expect(tokens(fade)).toContain("h-6");
    // The thumb's 12 px gutter is taken only while it scrolls.
    expect(tokens(scroller)).toContain("pr-3");
    // At the end the fade goes; the thumb stays.
    scroller.scrollTop = 600;
    await dom.act(() => {
      scroller.dispatchEvent(new dom.window.Event("scroll"));
    });
    expect(cue.querySelector(":scope > [data-fade]")).toBeNull();
    expect(cue.querySelector(":scope > [data-thumb]")).not.toBeNull();
  });

  it("draws no cue, takes no focus and keeps its width while the panel fits", async () => {
    scrollMetrics(400, 400);
    await dom.render(<Harness />);
    await settle();
    const scroller = $<HTMLElement>("aside > div > [data-readout-scroll]")!;
    expect(scroller.hasAttribute("tabindex")).toBe(false);
    expect(
      scroller.parentElement!.querySelector(":scope > [data-fade], :scope > [data-thumb]")
    ).toBeNull();
    expect(tokens(scroller)).not.toContain("pr-3");
  });

  it('scrolls the card on "Só tabela", and the table there keeps its plain heads', async () => {
    await dom.render(<Harness />);
    await settle();
    const card = $("[data-arvore]")!.closest(".rounded-lg");
    expect(tokens(card)).toContain("@3xl:max-h-full");
    expect(tokens(card)).not.toContain("@3xl:overflow-y-auto");
    const only = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === t("map.display.table")
    );
    await click(only!);
    await settle();
    expect($("aside [data-map-table]")).toBeNull();
    const table = $("[data-map-table]")!;
    const tableCard = table.closest(".rounded-lg");
    expect(tokens(tableCard)).toContain("@3xl:overflow-y-auto");
    expect(tokens(tableCard)).toContain("relative");
    for (const head of table.querySelectorAll("thead th"))
      expect(tokens(head)).not.toContain("sticky");
  });
});

describe("the drawing's height (round 5, §3; bounded by its host, F6 OVF)", () => {
  it("is the window less the fixed reserve before the page is measured", () => {
    expect(arvoreChartHeight(900)).toBe(900 - chartReserve);
  });

  it("is sized to the host's bottom when it is bounded, the window's less the margin when it is not", () => {
    // The page above the drawing is 168 px, the key two lines of 20 px.
    const key = [20, 40] as const;
    const unbounded = arvoreChartHeight(900, 168, ...key);
    // The window's edge less the page's margin (16) is what the unbounded sum always used.
    expect(unbounded).toBe(900 - 168 - chartTail - 40);
    // A host that ends at the window's edge less its own padding (884 - 20) leaves the card the rest.
    expect(arvoreChartHeight(900, 168, ...key, 864)).toBe(864 - 168 - (chartTail - 16) - 40);
    // A host as low as the margin line gives what the window did.
    expect(arvoreChartHeight(900, 168, ...key, 884)).toBe(unbounded);
  });

  it("keeps the whole key under the drawing and never goes under 320 or over 900 px", () => {
    expect(arvoreChartHeight(900, 168, 20, 60, 864)).toBe(864 - 168 - 57 - 60);
    expect(arvoreChartHeight(640, 400, 20, 60, 600)).toBe(320);
    expect(arvoreChartHeight(4000, 100, 20, 20, 4000)).toBe(900);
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
