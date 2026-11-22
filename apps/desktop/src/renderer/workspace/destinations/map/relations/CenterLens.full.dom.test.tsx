// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, heightChainBreaks, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  dialNeighbourhood,
  dialRelationDetail,
  dialSet
} from "../../../../components/viz/dial/__fixtures__/dial-fixtures";
import { skeletonDelayMs } from "../../../../components/ui/skeleton";
import { RelationsLens, type RelationsLensProps } from "./RelationsLens";

/**
 * The dial's full window (FULLW), mounted as the Map mounts it ("Centro: uma nota"): the button in the
 * card's corner, the layer around the dial and its inspector, Esc in the order the dial's own step
 * (back to "Leitura") then close, the way out, and what a navigation or a vanished chart does.
 */
const pt = createTranslator("pt-BR");
const input = dialSet("neighbours-24");
const answer = dialNeighbourhood(input);
let dom: TestDom;
const opened: string[] = [];
const layerAtCall: boolean[] = [];
const neighborhood = vi.fn();

beforeEach(() => {
  enableFocus();
  opened.length = 0;
  layerAtCall.length = 0;
  neighborhood.mockReset();
  neighborhood.mockImplementation(() => Promise.resolve(answer));
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    objects: {
      neighborhood,
      relationDetail: (request: { relationIds: readonly string[]; noteId?: string }) =>
        Promise.resolve(dialRelationDetail(input, request)),
      locate: () => Promise.reject(new Error("not needed"))
    },
    onAppEvent: () => () => undefined
  };
});
afterEach(async () => {
  await dom.dispose();
});

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const lens = (overrides: Partial<RelationsLensProps> = {}) => (
  <RelationsLens
    t={pt}
    active
    scope={{ kind: "note", id: input.center.id }}
    onOpenNote={(id) => {
      layerAtCall.push(layer() !== null);
      opened.push(id);
    }}
    onShowTree={() => undefined}
    frame={{ surface: "map-dial" }}
    {...overrides}
  />
);
const $ = <T extends Element = HTMLElement>(selector: string) =>
  dom.document.querySelector(selector) as T | null;
const layer = () => $("[data-full-window]");
const toggle = () => $("[data-full-window-toggle]");
const closeButton = () => $("[data-full-window-close]")!;
const marks = () => [...dom.document.querySelectorAll("svg [data-dial-item]")] as Element[];
const selected = () => $("svg [data-dial-selected]")?.getAttribute("data-dial-item") ?? null;
const click = (target: Element) =>
  dom.act(() => {
    target.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });

async function ready() {
  await dom.render(lens());
  await settle();
  expect(marks().length).toBeGreaterThan(0);
}

describe("the dial's full window (FULLW)", () => {
  it("shows the button in the card's corner while the dial is on screen, and not on the table alone", async () => {
    await ready();
    const button = toggle()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe(pt("viz.fullWindow.enter"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("title")).toBe(pt("viz.fullWindow.enter"));
    expect(button.parentElement!.className).toContain("right-2");
    expect(button.parentElement!.className).toContain("top-2");
    expect(button.closest(".relative")!.querySelector("svg [data-dial-item]")).not.toBeNull();
    const only = [...dom.document.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(pt("map.display.table"))
    ) as HTMLElement;
    await dom.act(() => only.click());
    await settle();
    expect(toggle()).toBeNull();
  });

  it("has no button while the read is loading", async () => {
    neighborhood.mockImplementation(() => new Promise(() => undefined));
    await dom.render(lens());
    await settle();
    expect(marks()).toHaveLength(0);
    expect(toggle()).toBeNull();
  });

  it("opens the layer around the dial and its inspector, the same figure, the button the way back", async () => {
    await ready();
    const figure = marks()[0];
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    expect(layer()).not.toBeNull();
    expect(layer()!.getAttribute("role")).toBe("dialog");
    expect(layer()!.contains(figure!)).toBe(true);
    expect(marks()[0]).toBe(figure);
    expect(layer()!.querySelector("[data-dial-inspector]")).not.toBeNull();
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

  it("takes Esc in the order: back to the reading (13-40 neighbours), then close, from the mark or the layer", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    expect(selected()).toBeNull();
    // A chosen mark: Esc from the layer's close button undoes it first (the dial is asked), then closes.
    await click(marks()[3]!);
    expect(selected()).not.toBeNull();
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).not.toBeNull();
    expect(selected()).toBeNull();
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
    // The same from the mark itself: the dial's own handler takes the first Esc, the layer the second.
    await dom.act(() => toggle()!.click());
    await click(marks()[2]!);
    const mark = $('svg [data-dial-item][tabindex="0"]') ?? marks()[2]!;
    await dom.act(() => {
      dom.key(mark, "Escape");
    });
    expect(layer()).not.toBeNull();
    expect(selected()).toBeNull();
    await dom.act(() => {
      dom.key(mark, "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("opening a note from the dial closes the layer first and restores no focus over the note's", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    await dom.act(() => {
      dom.key(marks()[1]!, "Enter");
    });
    expect(opened).toHaveLength(1);
    expect(layerAtCall).toEqual([false]);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(dom.document.activeElement).not.toBe(toggle());
  });

  it("closes when the chart goes (another note is read), and the focus goes to the lens's own wrapper, never body", async () => {
    await ready();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    neighborhood.mockImplementation(() => new Promise(() => undefined));
    await dom.render(lens({ scope: { kind: "note", id: input.neighbours[0]!.id } }));
    // The dial reports "loading" once its skeleton's delay has passed (a quick read never flashes it).
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, skeletonDelayMs + 60)));
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).not.toBe(dom.document.body);
    expect((dom.document.activeElement as HTMLElement).getAttribute("tabindex")).toBe("-1");
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("scrolls as a whole when short, the figure at its own size, the list in its column beside the card (V1)", async () => {
    await ready();
    await dom.act(() => toggle()!.click());
    const scroller = $("[data-readout-scroll]")!;
    // The layer's body hands its height to the scroller, which holds the dial: nothing collapses.
    expect(heightChainBreaks(layer()!, scroller.parentElement!)).toEqual([]);
    const tokens = (node: Element | null) =>
      new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));
    const root = $("[data-dial-state]")!;
    expect(scroller.contains(root)).toBe(true);
    // The card is never a row of the layer's height (that is what collapsed at 960): in flow, it keeps its figure.
    expect(tokens(root)).not.toContain("h-full");
    expect(tokens(root)).not.toContain("grid-rows-[minmax(0,1fr)]");
    const card = root.firstElementChild as HTMLElement;
    expect(tokens(card)).not.toContain("h-full");
    // The figure is drawn at its own size or larger, never scaled down (its labels stay 12 px).
    const svg = card.querySelector('svg[role="group"]') as SVGElement;
    expect(tokens(svg)).toContain("h-auto");
    expect(tokens(svg)).not.toContain("h-full");
    expect(
      svg.style.height === "" ||
        Number.parseFloat(svg.style.height) >= Number(svg.getAttribute("height"))
    ).toBe(true);
    // Beside the card the inspector takes no height of its own and scrolls its list in its column.
    const aside = root.querySelector("aside")!;
    expect(tokens(aside)).toContain("overflow-y-auto");
    expect(tokens(aside)).toContain("[contain:size]");
    // The focus is on the dial's own stop, not on the exit.
    expect(svg.contains(dom.document.activeElement)).toBe(true);
    // At rest: the same scroller holds the dial (the host scrolls, with its fade), nothing scaled.
    await dom.act(() => closeButton().click());
    const resting = $('svg[role="group"]') as SVGElement;
    expect(resting.style.height).toBe("");
    expect($("[data-readout-scroll]")!.contains(resting)).toBe(true);
  });
});
