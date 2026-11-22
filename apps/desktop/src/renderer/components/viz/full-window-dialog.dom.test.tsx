// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { ConfirmDialog } from "../ui/confirm-dialog";
import { FullWindow } from "./full-window";

const t = createTranslator("en", { missingKeyBehavior: "throw" });
let dom: TestDom;

beforeEach(() => {
  enableFocus();
  dom = createTestDom();
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
});
afterEach(async () => {
  await dom.dispose();
});

/** A chart in the full-window layer with a button that opens a confirmation (a portaled dialog, as in the app). */
function Chart() {
  const [asking, setAsking] = useState(false);
  return (
    <FullWindow t={t} open onOpenChange={() => undefined} title="The headline">
      <button type="button" id="ask" onClick={() => setAsking(true)}>
        Remove the mark
      </button>
      <ConfirmDialog
        t={t}
        open={asking}
        onOpenChange={setAsking}
        title="Remove the mark?"
        confirmLabel="Remove"
        onConfirm={() => null}
      />
    </FullWindow>
  );
}

const settle = () =>
  dom.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

describe("a dialog opened from inside a full-window layer", () => {
  it("gives the focus back into the layer, to the control that opened it, when it closes", async () => {
    await dom.render(<Chart />);
    await settle();
    const layer = dom.document.querySelector("[data-full-window]") as HTMLElement;
    const ask = dom.document.getElementById("ask") as HTMLButtonElement;
    expect(layer.contains(ask)).toBe(true);
    dom.focus(ask);
    await dom.act(() => {
      ask.click();
    });
    await settle();
    const dialog = dom.document.querySelector('[role="dialog"]:not([data-full-window])');
    expect(dialog).not.toBeNull();
    expect(dialog?.contains(dom.document.activeElement)).toBe(true);
    const cancel = [...dom.document.querySelectorAll("button")].find(
      (entry) => entry.textContent === "Cancel"
    ) as HTMLButtonElement;
    await dom.act(() => {
      cancel.click();
    });
    await settle();
    expect(dom.document.activeElement).toBe(ask);
    expect(layer.contains(dom.document.activeElement)).toBe(true);
  });
});
