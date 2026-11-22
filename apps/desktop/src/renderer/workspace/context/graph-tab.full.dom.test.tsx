// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../test-dom";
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
        onCentre={(id) => {
          layerAtCall.push(layer() !== null);
          calls.push(`centre:${id}`);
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
    expect(button.parentElement!.className).toContain("right-2");
    expect(button.parentElement!.className).toContain("top-2");
    expect(button.closest("[data-small-dial-figure]")!.querySelector("svg")).not.toBeNull();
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
    expect(toggle()!.getAttribute("aria-label")).toBe(pt("viz.fullWindow.exit"));
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(dom.host.hasAttribute("inert")).toBe(true);
    // Back to the small dial in the panel.
    await dom.act(() => toggle()!.click());
    expect(layer()).toBeNull();
    expect($("[data-small-dial]")).not.toBeNull();
  });

  it("closes by the corner button and by the layer's close button, the focus back on the opener", async () => {
    await dom.render(<Panel initial={ready} />);
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => toggle()!.click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => closeButton().click());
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

  it("opening a note, the Map or a centre closes the layer first and restores no focus over the target's", async () => {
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
    // "Centrar nesta nota" from the dial's readout opens the Map on that note.
    await dom.act(() => toggle()!.click());
    await settle();
    await click(marks()[2]!);
    const centre = [...layer()!.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(pt("map.grafo.center.readout.centre"))
    ) as HTMLButtonElement | undefined;
    expect(centre).toBeDefined();
    await dom.act(() => centre!.click());
    expect(calls.at(-1)).toMatch(/^centre:/u);
    expect(layerAtCall.at(-1)).toBe(false);
    expect(layer()).toBeNull();
  });

  it("closes when the read starts again, and the focus goes to the panel body's own root, never body", async () => {
    await dom.render(<Panel initial={ready} />);
    dom.focus(toggle()!);
    await dom.act(() => toggle()!.click());
    await settle();
    // The panel's note changed: its graph is read again and is not drawn while it loads.
    await dom.act(() => (dom.document.getElementById("reload") as HTMLElement).click());
    await settle();
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).not.toBe(dom.document.body);
    expect((dom.document.activeElement as HTMLElement).getAttribute("tabindex")).toBe("-1");
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });
});
