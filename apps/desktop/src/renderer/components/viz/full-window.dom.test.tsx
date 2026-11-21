// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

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

  it("moves the focus into the layer on open and back to the maximize button on close", async () => {
    await dom.render(<Chart />);
    await dom.act(() => toggle().click());
    expect(dom.document.activeElement).toBe(toggle());
    expect(layer()!.contains(dom.document.activeElement)).toBe(true);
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
    expect(dom.document.activeElement).toBe(toggle());
    expect(dom.key(toggle(), "Tab", { shiftKey: true })).toBe(false);
    expect(dom.document.activeElement).toBe(byId("count"));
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
