// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, heightChainBreaks, type TestDom } from "../test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  dialNeighbourhood,
  dialRelationDetail,
  dialSet
} from "../../components/viz/dial/__fixtures__/dial-fixtures";
import type { NeighbourhoodLoad } from "../../components/viz/dial/dial-reads";
import { NoteGraphView } from "./graph-tab";

/**
 * The context panel's dial full window (FULLW): the dial in the panel is 304 px and does not grow, so
 * its full window shows the Map's own dial of the same note and the same read. The button in the
 * figure's corner, the layer, Esc in the order the dial's own step then close, the way out, and what
 * a navigation, the Map or a vanished chart does.
 */
const pt = createTranslator("pt-BR");
const input = dialSet("neighbours-24");
const answer = dialNeighbourhood(input);
let dom: TestDom;
const calls: string[] = [];
const layerAtCall: boolean[] = [];

beforeEach(() => {
  enableFocus();
  calls.length = 0;
  layerAtCall.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    objects: {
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
const closeButton = () => $("[data-full-window-close]")!;
const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const marks = () => [...dom.document.querySelectorAll("svg [data-dial-item]")] as Element[];
const selected = () => $("svg [data-dial-selected]")?.getAttribute("data-dial-item") ?? null;
const click = (target: Element) =>
  dom.act(() => {
    target.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });

function Panel({ initial }: { initial: NeighbourhoodLoad }) {
  const [load, setLoad] = useState<NeighbourhoodLoad>(initial);
  return (
    <>
      <button type="button" id="reload" onClick={() => setLoad({ status: "loading" })}>
        reload
      </button>
      <button type="button" id="again" onClick={() => setLoad(initial)}>
        again
      </button>
      <button type="button" id="fail" onClick={() => setLoad({ status: "error" })}>
        fail
      </button>
      <NoteGraphView
        t={pt}
        load={load}
        onRetry={() => undefined}
        onOpenNote={(id) => {
          layerAtCall.push(layer() !== null);
          calls.push(`note:${id}`);
        }}
        onOpenMap={() => {
          layerAtCall.push(layer() !== null);
          calls.push("map");
        }}
        onShowList={() => void calls.push("list")}
      />
    </>
  );
}

const ready: NeighbourhoodLoad = { status: "ready", answer };

describe("the context panel's graph full window (FULLW)", () => {
  it("shows the button in the figure's corner, named for what it does, only while there is a dial", async () => {
    await dom.render(<Panel initial={ready} />);
    const button = toggle()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe(pt("viz.fullWindow.enter"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("title")).toBe(pt("viz.fullWindow.enter"));
    // In the header row of the dial, at its right end, level with its links, never over the figure.
    const row = button.parentElement!.parentElement!;
    expect(button.parentElement!.className).toContain("ml-auto");
    expect(row.tagName).toBe("P");
    expect(row.textContent).toContain(pt("context.graph.openMap"));
    expect(row.nextElementSibling!.querySelector("svg")).not.toBeNull();
    // Loading, empty and failed reads draw no dial: no button.
    await dom.render(<Panel key="loading" initial={{ status: "loading" }} />);
    expect(toggle()).toBeNull();
    await dom.render(
      <Panel
        key="empty"
        initial={{ status: "ready", answer: dialNeighbourhood({ ...input, neighbours: [] }) }}
      />
    );
    expect(toggle()).toBeNull();
    await dom.render(<Panel key="error" initial={{ status: "error" }} />);
    expect(toggle()).toBeNull();
  });

  it("opens a layer with the Map's dial of the same note: its inspector and its key, the button the way back", async () => {
    await dom.render(<Panel initial={ready} />);
    expect($("[data-small-dial]")).not.toBeNull();
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    expect(layer()).not.toBeNull();
    expect(layer()!.getAttribute("role")).toBe("dialog");
    expect(layer()!.getAttribute("aria-label")).toBe(input.center.title);
    expect(layer()!.querySelector("[data-dial-inspector]")).not.toBeNull();
    expect(layer()!.textContent).toContain(pt("viz.howToRead.label"));
    expect(marks().length).toBeGreaterThan(0);
    // One exit in the layer, the layer's own, labelled with the key; the corner toggle is not drawn in it.
    expect(toggle()).toBeNull();
    expect(closeButton().getAttribute("aria-label")).toBe(pt("viz.fullWindow.exit"));
    expect(closeButton().querySelector("kbd")?.textContent).toBe("Esc");
    expect(dom.host.hasAttribute("inert")).toBe(true);
    // Back to the small dial in the panel.
    await dom.act(() => closeButton().click());
    expect(layer()).toBeNull();
    expect($("[data-small-dial]")).not.toBeNull();
  });

  it("closes by the layer's one exit and by Esc, the focus back on the opener", async () => {
    await dom.render(<Panel initial={ready} />);
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => closeButton().click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("takes Esc in the order: the dial's reading (a chosen mark), then close", async () => {
    await dom.render(<Panel initial={ready} />);
    await dom.act(() => toggle()!.click());
    await settle();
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
  });

  it("opening a note closes the layer first and restores no focus over the target's", async () => {
    await dom.render(<Panel initial={ready} />);
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => {
      dom.key(marks()[1]!, "Enter");
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^note:/u);
    expect(layerAtCall).toEqual([false]);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(dom.document.activeElement).not.toBe(toggle());
    // No "Centrar nesta nota" in the layer: the Note page's layer has none (it has no route to the
    // Map), and the two are the same layer, so neither offers it.
    await dom.act(() => toggle()!.click());
    await settle();
    await click(marks()[2]!);
    expect(
      [...layer()!.querySelectorAll("button")].some((each) =>
        (each.textContent ?? "").includes(pt("map.grafo.center.readout.centre"))
      )
    ).toBe(false);
    // The readout's "Abrir ao lado" still opens the note, with the layer already closed.
  });

  it("keeps the layer over a read of the same note again, and ends it on a failed read, the focus on the panel body's root", async () => {
    await dom.render(<Panel initial={ready} />);
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    // The same note is read again (a relation was kept): the layer stays over the dial's own loading
    // state, with its one exit, and the dial is back when the read lands.
    await dom.act(() => (dom.document.getElementById("reload") as HTMLElement).click());
    await settle();
    expect(layer()).not.toBeNull();
    expect(marks()).toHaveLength(0);
    expect(closeButton()).not.toBeNull();
    await dom.act(() => (dom.document.getElementById("again") as HTMLElement).click());
    await settle();
    expect(layer()).not.toBeNull();
    expect(marks().length).toBeGreaterThan(0);
    // A failed read is no chart: the layer ends.
    await dom.act(() => (dom.document.getElementById("fail") as HTMLElement).click());
    await settle();
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).not.toBe(dom.document.body);
    expect((dom.document.activeElement as HTMLElement).getAttribute("tabindex")).toBe("-1");
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("fills the layer's height with the Map's dial, and lands the focus on its figure, not on the exit", async () => {
    await dom.render(<Panel initial={ready} />);
    await dom.act(() => toggle()!.click());
    await settle();
    // The layer's body hands its height to the dial's scroller (the layer scrolls as a whole when short).
    expect(heightChainBreaks(layer()!, $("[data-readout-scroll]")!.parentElement!)).toEqual([]);
    expect($("[data-readout-scroll]")!.contains($("[data-dial-state]"))).toBe(true);
    expect($('svg[role="group"]')!.contains(dom.document.activeElement)).toBe(true);
  });
});
