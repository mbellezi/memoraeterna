// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { useEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { ToastViewport } from "../ui/toast";
import { anyLayerOpen, onLayerOpened } from "../../lib/page-layers";
import { chartPhase, FullWindow, FullWindowButton, useFullWindow } from "./full-window";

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
    // The focus lands on the chart's own first control, not on the exit.
    expect(dom.document.activeElement).toBe(byId("inside"));
    dom.focus(layer()!);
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
    expect(toggle().getAttribute("aria-label")).toBe("Exit full window");
    expect(toggle().getAttribute("title")).toBe("Exit full window (Esc)");
    expect(dom.document.body.style.overflow).toBe("hidden");
  });

  it("moves the focus to the chart's first control on open, not the exit, and back to what opened it on close", async () => {
    await dom.render(<Chart />);
    dom.focus(toggle());
    await dom.act(() => toggle().click());
    // The layer is a dialog with a container of its own (tabIndex -1); the focus is in the chart.
    expect(layer()!.getAttribute("tabindex")).toBe("-1");
    expect(dom.document.activeElement).not.toBe(close());
    expect(dom.document.activeElement).toBe(toggle());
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
    expect(close().getAttribute("aria-label")).toBe("Exit full window");
    // The one exit is labelled: the icon, the words and the key.
    expect(close().textContent).toContain("Exit full window");
    expect(close().querySelector("kbd")?.textContent).toBe("Esc");
    expect(close().getAttribute("aria-keyshortcuts")).toBe("Escape");
    expect(layer()!.contains(byId("state"))).toBe(true);
    // A chart with nothing to focus leaves the focus on the dialog itself, not on the page.
    expect(layer()!.contains(dom.document.activeElement)).toBe(true);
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
    expect(createTranslator("pt-BR")("viz.fullWindow.exit")).toBe("Sair da janela cheia");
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

  it("puts the toast's buttons in the layer's tab order, after its last control, and round again (F5)", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    const exit = closeOf(layers()[0]!);
    const dismiss = viewport().querySelector("button") as HTMLButtonElement;
    // The layer's last control is its exit (the chart here has none): Tab goes on to the toast.
    dom.focus(exit);
    dom.key(exit, "Tab");
    expect(dom.document.activeElement).toBe(dismiss);
    // The focus may rest on the toast: it is not pulled back into the layer.
    expect(layers()[0]!.contains(dom.document.activeElement)).toBe(false);
    // From the toast's last button, Tab goes back to the layer's first control; Shift+Tab the other way.
    dom.key(dismiss, "Tab");
    expect(dom.document.activeElement).toBe(exit);
    dom.focus(exit);
    dom.key(exit, "Tab", { shiftKey: true });
    expect(dom.document.activeElement).toBe(dismiss);
    dom.key(dismiss, "Tab", { shiftKey: true });
    expect(dom.document.activeElement).toBe(exit);
  });

  it("closes the layer on Esc from a focused toast, and after the focused toast was dismissed", async () => {
    await dom.render(<Pair />);
    await dom.act(() => byId("open-a").click());
    const dismiss = viewport().querySelector("button") as HTMLButtonElement;
    dom.focus(dismiss);
    await dom.act(() => {
      dom.key(dismiss, "Escape");
    });
    expect(layers()).toHaveLength(0);
    // Dismissed while focused: the focus fell to the body; Tab comes back into the layer, Esc closes it.
    await dom.act(() => byId("open-a").click());
    dom.focus(dom.document.body as unknown as HTMLElement);
    dom.key(dom.document.body as unknown as HTMLElement, "Tab");
    expect(layers()[0]!.contains(dom.document.activeElement)).toBe(true);
    dom.focus(dom.document.body as unknown as HTMLElement);
    await dom.act(() => {
      dom.key(dom.document.body as unknown as HTMLElement, "Escape");
    });
    expect(layers()).toHaveLength(0);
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

/** A chart whose surface re-renders (a counter) and keeps its layer state in `useFullWindow`. */
function Surface({
  status = "ready",
  scope = "a",
  onAncestorKey
}: {
  status?: string;
  scope?: string;
  onAncestorKey?: (key: string) => void;
}) {
  const full = useFullWindow(chartPhase(status), scope);
  const [count, setCount] = useState(0);
  return (
    <div onKeyDown={(event) => onAncestorKey?.(event.key)}>
      <FullWindow t={en} {...full.layer} title="Surface">
        <div id="surface">
          {full.corner ? <FullWindowButton t={en} {...full.button} /> : null}
          <button type="button" id="bump" onClick={() => setCount(count + 1)}>
            {`bumped ${count}`}
          </button>
        </div>
      </FullWindow>
    </div>
  );
}

describe("the page hold is taken once per opening (G1)", () => {
  it("leaves a dialog opened over the layer live through any number of re-renders of the surface", async () => {
    let announced = 0;
    const stop = onLayerOpened(() => void (announced += 1));
    dom.document.body.style.overflow = "scroll";
    await dom.render(<Surface />);
    await dom.act(() => toggle().click());
    expect(announced).toBe(1);
    // A dialog, portalled to the page, opens over the layer: it is not inert, however often the chart re-renders.
    const dialog = dom.document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dom.document.body.appendChild(dialog);
    for (let turn = 0; turn < 4; turn += 1) {
      await dom.act(() => byId("bump").click());
      expect(dialog.hasAttribute("inert")).toBe(false);
      expect(dom.host.hasAttribute("inert")).toBe(true);
      expect(dom.document.body.style.overflow).toBe("hidden");
    }
    expect(byId("bump").textContent).toBe("bumped 4");
    // The drawer's listener fired once for the opening, the scroll lock was taken once and given back once.
    expect(announced).toBe(1);
    await dom.act(() => close().click());
    expect(dom.document.body.style.overflow).toBe("scroll");
    expect(dom.host.hasAttribute("inert")).toBe(false);
    stop();
    dom.document.body.style.overflow = "";
  });
});

describe("what happens in the layer never reaches the page beneath it (G2)", () => {
  it("does not show an Esc pressed in the layer to a handler of the page, and closes it at once", async () => {
    const seen: string[] = [];
    await dom.render(<Surface onAncestorKey={(key) => void seen.push(key)} />);
    await dom.act(() => toggle().click());
    await dom.act(() => {
      dom.key(byId("bump"), "Escape");
    });
    expect(layer()).toBeNull();
    expect(seen).toEqual([]);
    // A key that is not Esc still reaches the page's handlers, as before.
    await dom.act(() => toggle().click());
    await dom.act(() => {
      dom.key(byId("bump"), "a");
    });
    expect(seen).toContain("a");
  });

  it("keeps a layer open over the chart's own loading, and ends it for an empty chart or another scope (G4)", async () => {
    await dom.render(<Surface />);
    await dom.act(() => toggle().click());
    await dom.render(<Surface status="loading" />);
    expect(layer()).not.toBeNull();
    // The corner button is not drawn in the layer, whatever the chart is doing.
    expect(dom.document.querySelector("[data-full-window-toggle]")).toBeNull();
    await dom.render(<Surface status="ready" />);
    expect(layer()).not.toBeNull();
    await dom.render(<Surface status="loading" scope="b" />);
    expect(layer()).toBeNull();
    await dom.render(<Surface status="ready" scope="b" />);
    await dom.act(() => toggle().click());
    await dom.render(<Surface status="empty" scope="b" />);
    expect(layer()).toBeNull();
    expect(dom.host.hasAttribute("inert")).toBe(false);
  });
});

/** A layer whose chart draws its first control later, and a toast that comes and goes. */
function Late({ late = false, toast = false }: { late?: boolean; toast?: boolean }) {
  const full = useFullWindow("ready", "a");
  return (
    <>
      <FullWindow t={en} {...full.layer} title="Late">
        <div>
          {full.corner ? <FullWindowButton t={en} {...full.button} /> : null}
          {late ? (
            <button type="button" id="late">
              late
            </button>
          ) : null}
          <button type="button" id="steady">
            steady
          </button>
        </div>
      </FullWindow>
      {toast ? (
        <ToastViewport
          toasts={[{ id: 1, text: "Saved", tone: "success" }]}
          dismissLabel="Dismiss"
          onDismiss={() => undefined}
        />
      ) : null}
    </>
  );
}

describe("a toast that goes while it has the focus (V3)", () => {
  it("gives the focus back to the layer's last focused control, else its first", async () => {
    await dom.render(<Late toast />);
    await dom.act(() => toggle().click());
    // The person had moved to the chart's second control, then went on to the toast.
    dom.focus(byId("steady"));
    dom.focus(viewport().querySelector("button") as unknown as HTMLElement);
    expect(layers()[0]!.contains(dom.document.activeElement)).toBe(false);
    // The toast goes (dismissed, or by itself): the focus is not left on the body.
    await dom.render(<Late />);
    await dom.act(() => Promise.resolve());
    expect(dom.document.activeElement).toBe(byId("steady"));
  });

  it("falls back to the first control when nothing in the layer had the focus", async () => {
    await dom.render(<Late toast />);
    await dom.act(() => toggle().click());
    dom.focus(viewport().querySelector("button") as unknown as HTMLElement);
    await dom.render(<Late />);
    await dom.act(() => Promise.resolve());
    expect(layers()[0]!.contains(dom.document.activeElement)).toBe(true);
    expect(dom.document.activeElement).not.toBe(dom.document.body);
  });
});

describe("the wait for a chart's late first control ends (V4)", () => {
  const control: { show: (shown: boolean) => void } = { show: () => undefined };
  /** A chart with no control at all until `control.show(true)`: loading, then its figure. */
  function Drawing() {
    const full = useFullWindow("ready", "a");
    const [late, setLate] = useState(false);
    useEffect(() => {
      control.show = setLate;
    }, []);
    return (
      <FullWindow t={en} {...full.layer} title="Drawing">
        <div>
          {full.corner ? <FullWindowButton t={en} {...full.button} /> : null}
          {late ? (
            <button type="button" id="late">
              late
            </button>
          ) : null}
        </div>
      </FullWindow>
    );
  }
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the control that appears within two seconds", async () => {
    await dom.render(<Drawing />);
    await dom.act(() => toggle().click());
    expect(dom.document.activeElement).toBe(layer());
    await dom.act(() => void vi.advanceTimersByTime(500));
    await dom.act(() => control.show(true));
    expect(dom.document.activeElement).toBe(byId("late"));
  });

  it("stops after two seconds: a control that comes later does not take the focus", async () => {
    await dom.render(<Drawing />);
    await dom.act(() => toggle().click());
    await dom.act(() => void vi.advanceTimersByTime(2100));
    await dom.act(() => control.show(true));
    expect(dom.document.activeElement).toBe(layer());
  });

  it("stops at the first focus move: a person who went to the exit is not taken from it", async () => {
    await dom.render(<Drawing />);
    await dom.act(() => toggle().click());
    dom.focus(close());
    await dom.act(() => control.show(true));
    expect(dom.document.activeElement).toBe(close());
  });
});

describe("Esc from the body or a toast reaches the layer before the page's handlers (V2)", () => {
  it("listens on the document in the capture phase, and closes the layer from the body", async () => {
    // (This DOM does not order capture and bubble, so the phase is read from the registration.)
    const added = vi.spyOn(dom.document, "addEventListener");
    await dom.render(<Late toast />);
    await dom.act(() => toggle().click());
    const capture = added.mock.calls.filter(
      ([type, , options]) => type === "keydown" && options === true
    );
    expect(capture).toHaveLength(1);
    dom.focus(dom.document.body as unknown as HTMLElement);
    await dom.act(() => {
      dom.key(dom.document.body as unknown as Element, "Escape");
    });
    expect(layers()).toHaveLength(0);
    added.mockRestore();
  });
});

describe("hardening (FULLW I5)", () => {
  it("opens the layer and takes the page even when a layer-opened listener throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stop = onLayerOpened(() => {
      throw new Error("a listener that fails");
    });
    let later = 0;
    const stopLater = onLayerOpened(() => void (later += 1));
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    // The page is held, the listener after the failing one still ran, and closing gives the page back.
    expect(dom.host.hasAttribute("inert")).toBe(true);
    expect(later).toBe(1);
    expect(quiet).toHaveBeenCalled();
    await dom.act(() => close().click());
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(anyLayerOpen()).toBe(false);
    stop();
    stopLater();
    quiet.mockRestore();
  });

  it("leaves Esc to a dialog open over the layer when the focus is on the body, and closes the layer once it is gone", async () => {
    await dom.render(<Late toast />);
    await dom.act(() => toggle().click());
    const dialog = dom.document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dom.document.body.appendChild(dialog);
    const body = dom.document.body as unknown as HTMLElement;
    dom.focus(body);
    // `key` is false when something called preventDefault: the dialog's Esc is left alone.
    expect(dom.key(body, "Escape")).toBe(true);
    expect(layers()).toHaveLength(1);
    dialog.remove();
    await dom.act(() => {
      dom.key(body, "Escape");
    });
    expect(layers()).toHaveLength(0);
  });
});

describe("the exit stays in view while the layer scrolls (FULLW I6)", () => {
  it("keeps the exit in a sticky header of a layer that scrolls as a whole, outside every inner scroller", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    const node = layer()!;
    expect(node.className).toContain("overflow-y-auto");
    const header = node.querySelector("[data-full-window-header]") as HTMLElement;
    expect(header.className).toContain("sticky");
    expect(header.className).toContain("top-0");
    expect(header.contains(close())).toBe(true);
    // The header is the layer's own child, not part of the chart's body that scrolls inside.
    expect(header.parentElement).toBe(node);
    expect(close().closest("[data-readout-scroll]")).toBeNull();
  });
});
