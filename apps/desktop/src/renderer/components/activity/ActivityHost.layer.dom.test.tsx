// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { FullWindow } from "../viz/full-window";
import { ActivityHost } from "./ActivityHost";
import { TopicNoticeCenter } from "../topics/ops/topic-notice-center";

const en = createTranslator("en", { missingKeyBehavior: "throw" });
let dom: TestDom;

/** A `window.app` whose reads never answer: the drawer opens in its loading state. */
function fakeApp() {
  const never = () => new Promise<never>(() => undefined);
  return {
    gardener: { status: never },
    knowledgeControls: { update: never },
    budget: { snapshot: never, continue: never },
    changes: { list: never, undo: never },
    inbox: { counts: never },
    jobs: { list: never },
    onAppEvent: () => () => undefined
  };
}

beforeEach(() => {
  enableFocus();
  Object.defineProperty(globalThis.window, "app", {
    value: fakeApp(),
    configurable: true,
    writable: true
  });
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActivityHost
        t={en}
        onNavigate={vi.fn()}
        notices={
          new TopicNoticeCenter(() => ({ undo: async () => ({ status: "undone" }) }) as never)
        }
      />
      <button type="button" id="open-layer" onClick={() => setOpen(true)}>
        open
      </button>
      <FullWindow t={en} open={open} onOpenChange={setOpen} title="A chart">
        <p>chart</p>
      </FullWindow>
    </>
  );
}

const pill = () => dom.document.querySelector("[aria-controls], [aria-expanded]") as HTMLElement;
const drawer = () => dom.document.querySelector("aside") as HTMLElement | null;

describe("the activity drawer under a full-window layer (FULLW gap 3)", () => {
  it("closes when a layer opens, and cannot be opened while the layer stands", async () => {
    await dom.render(<Page />);
    await dom.act(() => pill().click());
    expect(drawer()).not.toBeNull();
    // A layer opens: the drawer steps aside through its own state.
    await dom.act(() => (dom.document.getElementById("open-layer") as HTMLElement).click());
    expect(dom.document.querySelector("[data-full-window]")).not.toBeNull();
    expect(drawer()).toBeNull();
    // Its toggle is in the inert app; and even a click that reaches it opens nothing.
    expect(dom.host.hasAttribute("inert")).toBe(true);
    await dom.act(() => pill().click());
    expect(drawer()).toBeNull();
    // The layer closes: the drawer can be opened again.
    await dom.act(() =>
      (dom.document.querySelector("[data-full-window-close]") as HTMLElement).click()
    );
    await dom.act(() => pill().click());
    expect(drawer()).not.toBeNull();
  });
});
