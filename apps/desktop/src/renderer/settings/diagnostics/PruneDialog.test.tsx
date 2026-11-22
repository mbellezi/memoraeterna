// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { PruneDialog } from "./PruneDialog";

const t = createTranslator("en");
let dom: TestDom;
let deletions: number;

beforeEach(() => {
  dom = createTestDom();
  deletions = 0;
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "focus", {
    value(this: HTMLElement) {
      dom.focus(this);
    },
    configurable: true,
    writable: true
  });
  (dom.window as unknown as { app: unknown }).app = {
    monitoring: {
      // The count answers; the deletion itself fails.
      prune: (request: { preview: boolean }) =>
        request.preview
          ? Promise.resolve({ count: 12, cutoff: "2026-10-01T00:00:00.000Z" })
          : ((deletions += 1), Promise.reject(new Error("closed")))
    }
  };
});
afterEach(async () => {
  await dom.dispose();
});

const wait = (ms: number) =>
  dom.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const button = (name: string) =>
  [...dom.host.querySelectorAll("button")].find((entry) => entry.textContent === name) as
    HTMLButtonElement | undefined;
const alertText = () => dom.host.querySelector('[role="alert"]')?.textContent ?? null;

describe("the prune dialog", () => {
  it("says a failed deletion removed nothing, and clears that sentence when the form is edited", async () => {
    await dom.render(
      <PruneDialog
        t={t}
        open
        portal={false}
        onOpenChange={() => undefined}
        onDeleted={() => undefined}
      />
    );
    // The count follows the form once the person stops typing.
    await wait(400);
    expect(dom.host.textContent).toContain("12 records from before");
    await dom.act(() => {
      button("Delete records")?.click();
    });
    await wait(20);
    expect(deletions).toBe(1);
    expect(alertText()).toBe("The records could not be deleted. Nothing was removed.");
    // Editing the form: the sentence was about the last form.
    const amount = dom.host.querySelector("input") as HTMLInputElement;
    await dom.act(() => {
      const key = Object.keys(amount).find((name) => name.startsWith("__reactProps$"));
      (amount as unknown as Record<string, Record<string, (event: object) => void>>)[
        key ?? ""
      ]?.onChange?.({ target: { value: "60" }, currentTarget: { value: "60" } });
    });
    expect(alertText()).toBeNull();
  });
});
