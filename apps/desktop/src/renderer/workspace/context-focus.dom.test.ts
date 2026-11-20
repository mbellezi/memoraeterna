// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, type TestDom } from "./test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { focusWhenDrawn } from "./ContextPanel";
import { contextToggle } from "./use-context-panel";

// Gate U2, fifth reading: ⌘⇧\ focused the prefilled Perguntar field in the 960 overlay but left it
// idle in the docked panel at 1440. Docked, the panel now waits for the field to be drawn (it
// comes once the Ask's scope is read) and focuses it, as the overlay's opening does.

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const tick = () => new Promise((done) => setTimeout(done, 0));

describe("focusing the docked panel once it is drawn", () => {
  it("focuses Perguntar's field when it arrives after the panel", async () => {
    const root = dom.document.createElement("div") as unknown as HTMLElement;
    dom.host.appendChild(root);
    const done = vi.fn();
    const stop = focusWhenDrawn(root, ['[role="tabpanel"] textarea'], done);
    expect(done).not.toHaveBeenCalled();
    const panel = dom.document.createElement("div") as unknown as HTMLElement;
    panel.setAttribute("role", "tabpanel");
    const field = dom.document.createElement("textarea") as unknown as HTMLTextAreaElement;
    const focus = vi.fn();
    field.focus = focus;
    panel.appendChild(field);
    root.appendChild(panel);
    await tick();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
    stop();
  });

  it("focuses at once what is already drawn, the first selector first", () => {
    const root = dom.document.createElement("div") as unknown as HTMLElement;
    root.innerHTML = '<button role="tab" aria-selected="true">Conexões</button>';
    dom.host.appendChild(root);
    const tab = root.querySelector("button") as HTMLButtonElement;
    const focus = vi.fn();
    tab.focus = focus;
    const done = vi.fn();
    focusWhenDrawn(root, ["textarea", '[role="tab"][aria-selected="true"]'], done);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("is the caller's toggle, docked: the panel shown by ⌘⇧\\ is the one that takes focus", () => {
    // Docked, ⌘⇧\ is not the panel's to handle (the caller shows or hides it).
    expect(
      contextToggle({
        mode: "docked",
        context: false,
        stackShown: true,
        focusMode: false,
        open: false
      })
    ).toBeNull();
  });
});
