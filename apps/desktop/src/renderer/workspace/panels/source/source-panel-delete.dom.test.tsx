// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { Component } from "../source.panel";
import { sourceFixtureAddress, sourcePanelFixtures } from "./source-panel-fixtures";

/**
 * The real Source panel host (`source.panel.tsx`), over a fake `window.app`: the overflow is in
 * the real panel, choosing "Delete source…" and confirming calls the deletion once, and the panel
 * asks the stack to close (`onClose`) when it worked. The dialog and the model have their own
 * tests; this one proves the host's wiring, which they do not reach.
 */

const en = createTranslator("en");
const done = {
  deletedSources: 1,
  deletedAtomicNotes: 7,
  deletedFiles: 2,
  failedFiles: 0,
  graphCleanupFailed: false
};
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

/** `window.app.<area>.<method>(...)` answers with the fixture keyed "<area>.<method>". */
function installApp(deleteSource: () => Promise<typeof done>) {
  const answers: Record<string, (...args: never[]) => unknown> = {
    ...sourcePanelFixtures(false),
    "knowledge.deleteSource": deleteSource
  };
  const events = createFakeAppEvents();
  const app = new Proxy(
    { onAppEvent: events.api.onAppEvent },
    {
      get: (target, area: string) =>
        area in target
          ? target[area as keyof typeof target]
          : new Proxy(
              {},
              {
                get: (_, method: string) => (args: never) => {
                  const answer = answers[`${area}.${method}`];
                  if (!answer) throw new Error(`no fixture for ${area}.${method}`);
                  return Promise.resolve(answer(args));
                }
              }
            )
    }
  );
  (globalThis.window as unknown as { app: unknown }).app = app;
}

const buttons = () => Array.from(dom.document.querySelectorAll("button"));
const named = (text: string) =>
  buttons().find((button) => button.textContent?.trim() === text) as HTMLButtonElement;
const settle = () =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));

async function renderPanel(onClose: () => void) {
  await dom.render(
    <Component
      t={en}
      address={sourceFixtureAddress}
      mode="full"
      active
      onState={vi.fn()}
      onPlace={vi.fn()}
      onOpen={vi.fn()}
      onClose={onClose}
    />
  );
  await settle();
}

async function chooseDelete() {
  const trigger = dom.document.querySelector("[data-source-menu]") as HTMLElement;
  expect(trigger, "the real panel has the overflow beside the title").toBeTruthy();
  dom.key(trigger, "Enter");
  const item = Array.from(dom.document.querySelectorAll('[role="menuitem"]')).find((candidate) =>
    candidate.textContent?.includes("Delete source…")
  ) as HTMLElement;
  expect(item, "the overflow offers Delete source…").toBeTruthy();
  await click(item);
  await settle();
}

describe("the Source panel host's delete wiring", () => {
  it("closes the panel once after the overflow, the confirmation and a successful call", async () => {
    const deleteSource = vi.fn(async () => done);
    installApp(deleteSource);
    const onClose = vi.fn();
    await renderPanel(onClose);
    await chooseDelete();
    expect(onClose).not.toHaveBeenCalled();
    await click(named("Delete source"));
    await settle();
    expect(deleteSource).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the panel open when the confirmation is cancelled", async () => {
    const deleteSource = vi.fn(async () => done);
    installApp(deleteSource);
    const onClose = vi.fn();
    await renderPanel(onClose);
    await chooseDelete();
    await click(named("Cancel"));
    expect(deleteSource).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
