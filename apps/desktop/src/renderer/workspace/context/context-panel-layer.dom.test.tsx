// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { dialRelationDetail, dialSet } from "../../components/viz/dial/__fixtures__/dial-fixtures";
import { toObjectNeighborhood } from "../../components/viz/__fixtures__/neighbours-fixtures";
import { ContextPanel } from "../ContextPanel";
import { focusedNote } from "./context-fixtures";

/**
 * The context panel in its strip mode (under 1280 px: an overlay over the top panel's edge) with the
 * Grafo tab's full window open over it (FULLW, G2): what happens in the layer never reaches the page
 * beneath it, so Esc closes the layer only and a click in the layer is not a click outside the panel.
 */
const t = createTranslator("en");
const input = dialSet("neighbours-24");
let dom: TestDom;
const onOpenChange = vi.fn();

beforeEach(() => {
  enableFocus();
  onOpenChange.mockReset();
  dom = createTestDom();
  const never = () => new Promise<never>(() => undefined);
  (dom.window as unknown as { app: unknown }).app = {
    objects: {
      neighborhood: () =>
        Promise.resolve(
          toObjectNeighborhood({ ...input, center: { ...input.center, id: focusedNote.id } })
        ),
      relationDetail: (request: { relationIds: readonly string[]; noteId?: string }) =>
        Promise.resolve(dialRelationDetail(input, request)),
      locate: never,
      resolveMany: never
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

const panel = () => (
  <>
    <button type="button" id="outside">
      the page beside
    </button>
    <ContextPanel
      t={t}
      focus={focusedNote}
      tab="graph"
      onTab={() => undefined}
      mode="strip"
      open
      onOpenChange={onOpenChange}
      onOpen={() => undefined}
    />
  </>
);

async function openLayer() {
  await dom.render(panel());
  await settle();
  expect(toggle()).not.toBeNull();
  dom.focus(toggle()!);
  await dom.act(() => toggle()!.click());
  await settle();
  expect(layer()).not.toBeNull();
}

describe("the Grafo tab's full window over the strip's overlay (G2)", () => {
  it("closes the layer only on the first Esc with nothing to undo, and the overlay stays on its tab", async () => {
    await openLayer();
    const mark = $('svg [data-dial-item][tabindex="0"]') ?? $("svg [data-dial-item]")!;
    await dom.act(() => {
      dom.key(mark, "Escape");
    });
    expect(layer()).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    // The overlay is still open on the same tab: its dial is there, the layer's opener has the focus.
    expect($("[data-small-dial]")).not.toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    // From the layer's own exit it is the same.
    await dom.act(() => toggle()!.click());
    await settle();
    await dom.act(() => {
      dom.key($("[data-full-window-close]")!, "Escape");
    });
    expect(layer()).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("does not take a click in the layer for a click outside the panel", async () => {
    await openLayer();
    const press = (target: Element) =>
      dom.act(() => {
        target.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
      });
    const mark = $("svg [data-dial-item]")!;
    await press(mark);
    await press($("[data-full-window-close]")!);
    await press(layer()!);
    expect(onOpenChange).not.toHaveBeenCalled();
    await dom.act(() => $("[data-full-window-close]")!.click());
    expect(layer()).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    // The handler is live: a click on the page beside the open overlay does close it.
    await press($("#outside")!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
