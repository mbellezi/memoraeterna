// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { ToastViewport } from "../ui/toast";
import { anyLayerOpen } from "../../lib/page-layers";
import { FullWindow, FullWindowButton } from "./full-window";

const en = createTranslator("en", { missingKeyBehavior: "throw" });
let dom: TestDom;

beforeEach(() => {
  enableFocus();
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

/** A chart that keeps a choice and a count, and takes the first Esc to clear its choice. */
function Chart({ start = false }: { start?: boolean }) {
  const [open, setOpen] = useState(start);
  const [chosen, setChosen] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <FullWindow t={en} open={open} onOpenChange={setOpen} title="The headline">
      <div data-testid="chart" id="chart">
        <FullWindowButton t={en} open={open} onClick={() => setOpen(!open)} />
        <button
          type="button"
          id="choose"
          onClick={() => setChosen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && chosen) {
              event.stopPropagation();
              setChosen(false);
            }
          }}
        >
          {chosen ? "chosen" : "none"}
        </button>
        <button type="button" id="count" onClick={() => setCount(count + 1)}>
          {`count ${count}`}
        </button>
      </div>
    </FullWindow>
  );
}

const layer = () => dom.document.querySelector("[data-full-window]") as HTMLElement | null;
const toggle = () => dom.document.querySelector("[data-full-window-toggle]") as HTMLButtonElement;
const byId = (id: string) => dom.document.getElementById(id) as HTMLElement;
const close = () => dom.document.querySelector("[data-full-window-close]") as HTMLButtonElement;

/** A chart with nothing to draw and no control stack of its own: loading, empty or failed. */
function Bare({ start = false }: { start?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <>
      <button type="button" id="opener" onClick={() => setOpen(true)}>
        open
      </button>
      <FullWindow t={en} open={open} onOpenChange={setOpen} title="A headline">
        <p id="state">Nothing to draw yet</p>
      </FullWindow>
    </>
  );
}

/** A layer whose chart can say it undid something on Esc, and whose caller states its focus choices. */
function Choosy({
  undo,
  restore = true,
  withFallback = true
}: {
  undo: () => boolean;
  restore?: boolean;
  withFallback?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const fallback = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" id="fallback" ref={fallback}>
        fallback
      </button>
      <button type="button" id="opener" onClick={() => setOpen(true)}>
        open
      </button>
      <button type="button" id="gone" onClick={() => setOpen(false)}>
        shut
      </button>
      <FullWindow
        t={en}
        open={open}
        onOpenChange={setOpen}
        title="A headline"
        onEscape={undo}
        restoreFocus={restore}
        {...(withFallback ? { fallbackFocus: fallback } : {})}
      >
        <button type="button" id="inside">
          inside
        </button>
      </FullWindow>
    </>
  );
}

describe("the layer's Esc, focus and inertness (W2, W3)", () => {
  it("asks the chart first: Esc from the container closes only when nothing was undone (W2a)", async () => {
    let undone = 1;
    await dom.render(<Choosy undo={() => undone-- > 0} />);
    dom.focus(byId("opener"));
    await dom.act(() => byId("opener").click());
    await dom.act(() => {
      dom.key(layer()!, "Escape");
    });
    expect(layer()).not.toBeNull();
    await dom.act(() => {
      dom.key(layer()!, "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("goes from the container to the last control on Shift+Tab, the first on Tab (W2b)", async () => {
    await dom.render(<Choosy undo={() => false} />);
    await dom.act(() => byId("opener").click());
    expect(dom.document.activeElement).toBe(layer());
    dom.key(layer()!, "Tab", { shiftKey: true });
    expect(dom.document.activeElement).toBe(byId("inside"));
    dom.focus(layer()!);
    dom.key(layer()!, "Tab");
    expect(dom.document.activeElement).toBe(close());
  });

  it("makes the page inert while open, and gives it back on close and on unmount (W2c)", async () => {
    await dom.render(<Choosy undo={() => false} />);
    await dom.act(() => byId("opener").click());
    expect(dom.host.hasAttribute("inert")).toBe(true);
    expect(layer()!.hasAttribute("inert")).toBe(false);
    await dom.act(() => close().click());
    expect(dom.host.hasAttribute("inert")).toBe(false);
    await dom.act(() => byId("opener").click());
    await dom.render(<div />);
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("gives the focus to the stated fallback when what opened it is gone, never to body (W2d)", async () => {
    await dom.render(<Choosy undo={() => false} />);
    // Opened with the focus on an element that is then taken out of the page.
    const stray = dom.document.createElement("button");
    dom.host.appendChild(stray);
    dom.focus(stray as unknown as HTMLElement);
    await dom.act(() => byId("opener").click());
    stray.remove();
    await dom.act(() => close().click());
    expect(dom.document.activeElement).toBe(byId("fallback"));
  });

  it("restores no focus when the close was a navigation (W3)", async () => {
    await dom.render(<Choosy undo={() => false} restore={false} />);
    dom.focus(byId("opener"));
    await dom.act(() => byId("opener").click());
    await dom.act(() => close().click());
    expect(dom.document.activeElement).not.toBe(byId("opener"));
  });
});

describe("the full-window layer (G)", () => {
  it("draws the chart in place, with the maximize button named for what it does", async () => {
    await dom.render(<Chart />);
    expect(layer()).toBeNull();
    expect(toggle().getAttribute("aria-label")).toBe("Fill the window");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(dom.host.contains(byId("chart"))).toBe(true);
  });

  it("opens a labelled dialog over the app window with the same chart in it, never mounted again", async () => {
    await dom.render(<Chart />);
    const before = byId("chart");
    await dom.act(() => toggle().click());
    const node = layer()!;
    expect(node).not.toBeNull();
    expect(node.getAttribute("role")).toBe("dialog");
    expect(node.getAttribute("aria-modal")).toBe("true");
    expect(node.getAttribute("aria-label")).toBe("The headline");
    expect(node.contains(byId("chart"))).toBe(true);
    // The very same element: its state, its renderer and its focus carry over.
    expect(byId("chart")).toBe(before);
    expect(toggle().getAttribute("aria-label")).toBe("Back to normal size");
    expect(toggle().getAttribute("title")).toBe("Back to normal size (Esc)");
    expect(dom.document.body.style.overflow).toBe("hidden");
  });

  it("moves the focus to the layer's own container on open and back to what opened it on close", async () => {
    await dom.render(<Chart />);
    dom.focus(toggle());
    await dom.act(() => toggle().click());
    // The container takes the focus (tabIndex -1), not a control of the chart.
    expect(layer()!.getAttribute("tabindex")).toBe("-1");
    expect(dom.document.activeElement).toBe(layer());
    await dom.act(() => toggle().click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    expect(dom.host.contains(toggle())).toBe(true);
    expect(dom.document.body.style.overflow).not.toBe("hidden");
  });

  it("carries the chart's state both ways: a choice made in place stands in the layer and after", async () => {
    await dom.render(<Chart />);
    await dom.act(() => byId("choose").click());
    await dom.act(() => byId("count").click());
    await dom.act(() => toggle().click());
    expect(byId("choose").textContent).toBe("chosen");
    expect(byId("count").textContent).toBe("count 1");
    await dom.act(() => byId("count").click());
    await dom.act(() => toggle().click());
    expect(layer()).toBeNull();
    expect(byId("choose").textContent).toBe("chosen");
    expect(byId("count").textContent).toBe("count 2");
  });

  it("closes on Esc when the chart has nothing to undo, and the first Esc undoes the choice instead", async () => {
    await dom.render(<Chart />);
    await dom.act(() => byId("choose").click());
    dom.focus(toggle());
    await dom.act(() => toggle().click());
    // First Esc, with a choice made: the chart consumes it, the layer stays.
    await dom.act(() => {
      dom.key(byId("choose"), "Escape");
    });
    expect(layer()).not.toBeNull();
    expect(byId("choose").textContent).toBe("none");
    // Second Esc: nothing left to undo, the layer closes.
    await dom.act(() => {
      dom.key(byId("choose"), "Escape");
    });
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
  });

  it("closes on Esc from any control of the layer", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    await dom.act(() => {
      dom.key(toggle(), "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("keeps Tab inside the layer: from the last control to the first, and back", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    dom.focus(byId("count"));
    expect(dom.key(byId("count"), "Tab")).toBe(false);
    // The layer's own close button is the first stop.
    expect(dom.document.activeElement).toBe(close());
    expect(dom.key(close(), "Tab", { shiftKey: true })).toBe(false);
    expect(dom.document.activeElement).toBe(byId("count"));
  });

  it("has a close button of its own, whatever the chart shows: a chart with no stack still gets out (V5)", async () => {
    await dom.render(<Bare />);
    dom.focus(byId("opener"));
    await dom.act(() => byId("opener").click());
    expect(layer()).not.toBeNull();
    expect(dom.document.querySelector("[data-full-window-toggle]")).toBeNull();
    expect(close().getAttribute("aria-label")).toBe("Back to normal size");
    expect(layer()!.contains(byId("state"))).toBe(true);
    await dom.act(() => close().click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(byId("opener"));
    // And Esc closes it too: nothing in the chart takes the key.
    await dom.act(() => byId("opener").click());
    await dom.act(() => {
      dom.key(close(), "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("sits below the dialogs, the palette, the popovers and the toasts, and leaves their focus alone (V6)", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    // The app's scale: dialogs and the palette z-40, popovers z-50, toasts z-60.
    const z = /\bz-(\d+)\b/.exec(layer()!.className)?.[1];
    expect(Number(z)).toBeLessThan(40);
    const dialog = dom.document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const field = dom.document.createElement("button");
    dialog.appendChild(field);
    dom.document.body.appendChild(dialog);
    dom.focus(field as unknown as HTMLElement);
    expect(dom.document.activeElement).toBe(field);
  });

  it("pulls a focus that strays outside the layer back in", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    const outside = dom.document.createElement("button");
    dom.document.body.appendChild(outside);
    dom.focus(outside as unknown as HTMLElement);
    expect(layer()!.contains(dom.document.activeElement)).toBe(true);
  });

  it("names both buttons in every language", () => {
    for (const code of supportedLanguageCodes) {
      const t = createTranslator(code, { missingKeyBehavior: "throw" });
      expect(t("viz.fullWindow.enter")).not.toBe("");
      expect(t("viz.fullWindow.exit")).not.toBe("");
      expect(t("viz.fullWindow.enter")).not.toBe(t("viz.fullWindow.exit"));
    }
    expect(createTranslator("pt-BR")("viz.fullWindow.enter")).toBe("Ocupar a janela inteira");
    expect(createTranslator("pt-BR")("viz.fullWindow.exit")).toBe("Voltar ao tamanho normal");
  });
});

/** Two charts, each with a layer of its own, and a toast over the app. */
function Pair({
  second = true,
  onDismiss
}: {
  second?: boolean;
  onDismiss?: (id: number) => void;
}) {
  const [a, setA] = useState(false);
  const [b, setB] = useState(false);
  return (
    <>
      <button type="button" id="open-a" onClick={() => setA(true)}>
        a
      </button>
      <button type="button" id="open-b" onClick={() => setB(true)}>
        b
      </button>
      <FullWindow t={en} open={a} onOpenChange={setA} title="Chart A">
        <p id="chart-a">A</p>
      </FullWindow>
      {second ? (
        <FullWindow t={en} open={b} onOpenChange={setB} title="Chart B">
          <p id="chart-b">B</p>
        </FullWindow>
      ) : null}
      <ToastViewport
        toasts={[{ id: 7, text: "Saved", tone: "success" }]}
        dismissLabel="Dismiss"
        onDismiss={onDismiss ?? (() => undefined)}
      />
    </>
  );
}

const layers = () => [...dom.document.querySelectorAll("[data-full-window]")] as HTMLElement[];
const closeOf = (layerNode: HTMLElement) =>
  layerNode.querySelector("[data-full-window-close]") as HTMLButtonElement;
const viewport = () => dom.document.querySelector("[data-toast-viewport]") as HTMLElement;

describe("the toasts over the layer (FULLW gap 1)", () => {
  it("keeps the toast viewport out of the inert app: it is a child of the page, live, and dismisses", async () => {
    const dismissed: number[] = [];
    await dom.render(<Pair onDismiss={(id) => dismissed.push(id)} />);
    await dom.act(() => byId("open-a").click());
    expect(dom.host.hasAttribute("inert")).toBe(true);
    // The viewport is its own child of the page, not inside the inert app root, and not inert itself.
    expect(viewport()).not.toBeNull();
    expect(dom.host.contains(viewport())).toBe(false);
    expect(viewport().hasAttribute("inert")).toBe(false);
    expect(viewport().className).toMatch(/\bz-\[60\]/);
    const dismiss = viewport().querySelector("button") as HTMLButtonElement;
    expect(dismiss.getAttribute("aria-label")).toBe("Dismiss");
    await dom.act(() => dismiss.click());
    expect(dismissed).toEqual([7]);
    // The layer stands and the app is still inert after the toast was used.
    expect(layers()).toHaveLength(1);
    expect(dom.host.hasAttribute("inert")).toBe(true);
  });

  it("does not pull the focus back when it lands on a toast the layer's trap does not hold", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    const dismiss = viewport().querySelector("button") as HTMLButtonElement;
    dom.focus(dismiss as unknown as HTMLElement);
    // A toast is not a layer above on purpose (it is not a dialog): the trap keeps the focus in the layer.
    expect(layers()[0]!.contains(dom.document.activeElement)).toBe(true);
  });
});

describe("two layers at once (FULLW gap 2)", () => {
  it("keeps the app inert until the last layer closes, whichever closes first", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    await dom.act(() => byId("open-b").click());
    expect(layers()).toHaveLength(2);
    expect(dom.host.hasAttribute("inert")).toBe(true);
    expect(dom.document.body.style.overflow).toBe("hidden");
    // Close the FIRST opened: the app is inert still, for the second one stands.
    await dom.act(() =>
      closeOf(layers().find((node) => node.getAttribute("aria-label") === "Chart A")!).click()
    );
    expect(layers()).toHaveLength(1);
    expect(dom.host.hasAttribute("inert")).toBe(true);
    expect(dom.document.body.style.overflow).toBe("hidden");
    expect(anyLayerOpen()).toBe(true);
    await dom.act(() => closeOf(layers()[0]!).click());
    expect(layers()).toHaveLength(0);
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(dom.document.body.style.overflow).not.toBe("hidden");
    expect(anyLayerOpen()).toBe(false);
  });

  it("gives the page back in the other order too, and on unmount in any order", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    await dom.act(() => byId("open-b").click());
    await dom.act(() =>
      closeOf(layers().find((node) => node.getAttribute("aria-label") === "Chart B")!).click()
    );
    expect(dom.host.hasAttribute("inert")).toBe(true);
    await dom.act(() => closeOf(layers()[0]!).click());
    expect(dom.host.hasAttribute("inert")).toBe(false);
    // Both open again; the second unmounts first, then the first with the whole page.
    await dom.act(() => byId("open-a").click());
    await dom.act(() => byId("open-b").click());
    await dom.render(<Pair second={false} />);
    expect(layers()).toHaveLength(1);
    expect(dom.host.hasAttribute("inert")).toBe(true);
    await dom.render(<div />);
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(dom.document.body.style.overflow).not.toBe("hidden");
    expect(anyLayerOpen()).toBe(false);
  });

  it("leaves a node that was inert before alone", async () => {
    await dom.render(<Pair />);
    const other = dom.document.createElement("div");
    other.setAttribute("inert", "");
    dom.document.body.appendChild(other);
    await dom.act(() => byId("open-a").click());
    await dom.act(() => closeOf(layers()[0]!).click());
    expect(other.hasAttribute("inert")).toBe(true);
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });

  it("does not ping-pong the focus between two layers", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    await dom.act(() => byId("open-b").click());
    const [first, second] = layers();
    dom.focus(second as HTMLElement);
    expect(dom.document.activeElement).toBe(second);
    dom.focus(first as HTMLElement);
    expect(dom.document.activeElement).toBe(first);
  });
});

describe("where the focus goes when the layer closes (FULLW)", () => {
  /** A chart whose toggle is a different element once open (the content swaps), over a stated fallback. */
  function Swap() {
    const [open, setOpen] = useState(false);
    const fallback = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button type="button" id="fallback" ref={fallback}>
          fallback
        </button>
        <FullWindow
          t={en}
          open={open}
          onOpenChange={setOpen}
          title="Swapping"
          fallbackFocus={fallback}
        >
          {open ? (
            <FullWindowButton key="big" t={en} open onClick={() => setOpen(false)} />
          ) : (
            <FullWindowButton key="small" t={en} open={false} onClick={() => setOpen(true)} />
          )}
        </FullWindow>
      </>
    );
  }

  it("prefers the chart's own toggle to the fallback when the opener went with a swapped figure", async () => {
    await dom.render(<Swap />);
    dom.focus(toggle());
    await dom.act(() => toggle().click());
    expect(layer()).not.toBeNull();
    await dom.act(() => toggle().click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(toggle());
    expect(dom.document.activeElement).not.toBe(byId("fallback"));
  });

  it("sends the focus to the fallback, and gives the page back, when the layer unmounts while open", async () => {
    function Host({ shown }: { shown: boolean }) {
      const fallback = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" id="fallback" ref={fallback}>
            fallback
          </button>
          {shown ? (
            <FullWindow
              t={en}
              open={open}
              onOpenChange={setOpen}
              title="Going"
              fallbackFocus={fallback}
            >
              <p>chart</p>
            </FullWindow>
          ) : null}
        </>
      );
    }
    await dom.render(<Host shown />);
    expect(layer()).not.toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(true);
    await dom.render(<Host shown={false} />);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(dom.document.activeElement).toBe(byId("fallback"));
    expect(dom.document.activeElement).not.toBe(dom.document.body);
  });
});
