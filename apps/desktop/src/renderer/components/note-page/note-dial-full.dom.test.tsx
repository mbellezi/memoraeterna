// The DOM globals must exist before Radix loads: keep this import first.
import {
  createTestDom,
  enableFocus,
  heightChainBreaks,
  type TestDom
} from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  dialNeighbourhood,
  dialRelationDetail,
  dialSet
} from "../viz/dial/__fixtures__/dial-fixtures";
import { NoteDial } from "./NoteRelations";

/**
 * The Note page's graph is a graph too (FULLW): the same header-row button as the context panel's and
 * the same layer, with the Map's dial of the note in it. The page has no Map to centre, so the dial's
 * "Centrar nesta nota" is not offered there.
 */
const pt = createTranslator("pt-BR");
const input = dialSet("neighbours-24");
let dom: TestDom;
const opened: string[] = [];

beforeEach(() => {
  enableFocus();
  opened.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    objects: {
      neighborhood: () => Promise.resolve(dialNeighbourhood(input)),
      relationDetail: (request: { relationIds: readonly string[]; noteId?: string }) =>
        Promise.resolve(dialRelationDetail(input, request))
    },
    onAppEvent: () => () => undefined
  };
});
afterEach(async () => {
  await dom.dispose();
});

const $ = <T extends Element = HTMLElement>(selector: string) =>
  dom.document.querySelector(selector) as T | null;
const layer = () => $("[data-full-window]");
const toggle = () => $("[data-full-window-toggle]");
const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
const dial = () => (
  <NoteDial
    t={pt}
    noteId={input.center.id}
    revision={0}
    active
    onOpenNote={(id) => void opened.push(id)}
    onUnavailable={() => undefined}
  />
);

describe("the Note page's graph full window (FULLW)", () => {
  it("shows the button at the right end of the dial's header row, named for what it does", async () => {
    await dom.render(dial());
    await settle();
    const button = toggle()!;
    expect(button.getAttribute("aria-label")).toBe(pt("viz.fullWindow.enter"));
    expect(button.parentElement!.className).toContain("ml-auto");
    expect(button.parentElement!.parentElement!.tagName).toBe("P");
    expect($("[data-small-dial]")).not.toBeNull();
  });

  it("opens the Map's dial of the note, one exit, no Centrar, focus on the figure; and closes by the exit and by Esc", async () => {
    await dom.render(dial());
    await settle();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    expect(layer()).not.toBeNull();
    expect(layer()!.getAttribute("aria-label")).toBe(input.center.title);
    expect(layer()!.querySelector("[data-dial-inspector]")).not.toBeNull();
    expect(toggle()).toBeNull();
    expect(layer()!.querySelector("[data-full-window-close] kbd")?.textContent).toBe("Esc");
    expect($('svg[role="group"]')!.contains(dom.document.activeElement)).toBe(true);
    expect(heightChainBreaks(layer()!, $("[data-readout-scroll]")!.parentElement!)).toEqual([]);
    // Select a neighbour, then open the one Centrar-less readout: no button that goes to a Map that is not here.
    const mark = $("svg [data-dial-item]")!;
    await dom.act(() => {
      mark.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    const words = (button: Element) => button.textContent ?? "";
    expect(
      [...layer()!.querySelectorAll("button")].some((button) =>
        words(button).includes(pt("map.grafo.center.readout.centre"))
      )
    ).toBe(false);
    // The exit, then Esc (a chosen mark is undone first, then the layer closes).
    await dom.act(() => $<HTMLElement>("[data-full-window-close]")!.click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => {
      dom.key($("[data-full-window-close]")!, "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("opens a note from the dial with the layer already closed", async () => {
    await dom.render(dial());
    await settle();
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => {
      dom.key($("svg [data-dial-item]")!, "Enter");
    });
    expect(opened).toHaveLength(1);
    expect(layer()).toBeNull();
  });
});
