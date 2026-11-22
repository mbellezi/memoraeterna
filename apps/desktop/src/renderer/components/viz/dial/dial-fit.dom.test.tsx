// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { dialNeighbourhood, dialSet } from "./__fixtures__/dial-fixtures";
import { figureMaxGrow } from "./dial-layout";
import { DialView } from "./Dial";
import { figureHeight } from "./use-figure-fit";

/**
 * The dial's figure is never drawn below its natural size, so its 12 px labels stay 12 px or more, at
 * rest and in a full window (FULLW V1): where the room is short the host scrolls, where it is ample
 * the figure grows, text with it, up to `figureMaxGrow` and the slot's width.
 */
const pt = createTranslator("pt-BR");
let dom: TestDom;

describe("the figure's height (pure)", () => {
  const base = { natural: 520, naturalWidth: 832, room: 900, chrome: 290, slotWidth: 1200 };
  it("is never under the natural height, whatever the room", () => {
    for (const room of [0, 100, 300, 600, 809, 810]) {
      expect(figureHeight({ ...base, room })).toBeGreaterThanOrEqual(base.natural);
    }
    expect(figureHeight({ ...base, room: 100 })).toBe(520);
  });

  it("grows with the room, not past the dial's maximum nor the slot's width", () => {
    expect(figureHeight({ ...base, room: 3000 })).toBe(Math.round(520 * figureMaxGrow));
    expect(figureHeight({ ...base, room: 3000, slotWidth: 900 })).toBe(
      Math.round((520 * 900) / 832)
    );
    expect(figureHeight({ ...base, room: 290 + 546 })).toBe(546);
  });
});

describe("the figure in a scrolling host, measured on the page", () => {
  beforeEach(() => {
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {
      objects: { relationDetail: () => Promise.resolve({ relations: [] }) },
      onAppEvent: () => () => undefined
    };
  });
  afterEach(async () => {
    await dom.dispose();
  });

  /** A host `room` px tall that scrolls, a card 400 px with a 300 px slot, and a slot `width` px wide. */
  function layoutOf(room: number, width: number) {
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.getComputedStyle = (element: Element) => ({
      animationName: "none",
      display: "block",
      overflowY: element.hasAttribute("data-scroller") ? "auto" : "visible",
      paddingBottom: "0px"
    });
    for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype]) {
      Object.defineProperty(proto, "getBoundingClientRect", {
        value() {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 900,
            bottom: room,
            width: 900,
            height: room
          };
        },
        configurable: true,
        writable: true
      });
      Object.defineProperty(proto, "offsetHeight", {
        get(this: Element) {
          return this.hasAttribute("data-dial-slot") ? 300 : 400;
        },
        configurable: true
      });
      Object.defineProperty(proto, "clientWidth", { get: () => width, configurable: true });
    }
  }

  const figure = () => dom.document.querySelector('svg[role="group"]') as SVGElement;
  async function mount(fit: boolean) {
    const answer = dialNeighbourhood(dialSet("neighbours-11"));
    await dom.render(
      <div data-scroller="">
        <DialView
          t={pt}
          load={{ status: "ready", answer }}
          onRetry={() => undefined}
          onOpenNote={() => undefined}
          view="chart"
          onViewChange={() => undefined}
          fit={fit}
        />
      </div>
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
  }
  const naturalOf = (svg: SVGElement) => Number(svg.getAttribute("height"));
  const heightOf = (svg: SVGElement) => Number.parseFloat(svg.style.height);

  it("keeps the natural size when the room is short, however short (the host scrolls)", async () => {
    layoutOf(200, 2000);
    await mount(true);
    expect(figure().style.height === "" || heightOf(figure()) >= naturalOf(figure())).toBe(true);
    expect(heightOf(figure()) || naturalOf(figure())).toBeGreaterThanOrEqual(naturalOf(figure()));
  });

  it("grows in an ample room, by at most the dial's maximum, and never above the slot's width", async () => {
    layoutOf(4000, 2000);
    await mount(true);
    expect(heightOf(figure())).toBe(Math.round(naturalOf(figure()) * figureMaxGrow));
  });

  it("is drawn at its own size at rest: no fit, no style, nothing scaled", async () => {
    layoutOf(4000, 2000);
    await mount(false);
    expect(figure().style.height).toBe("");
    expect(figure().getAttribute("class")).toContain("h-auto");
  });
});
