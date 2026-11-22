// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { ObsidianEditorialCard } from "./ObsidianEditorialCard";

const t = createTranslator("en");
let dom: TestDom;

const receipt = {
  operationId: "6f1f8b2e-1c10-4d3a-9a39-3a9c2b1d7e78",
  targetId: "6f1f8b2e-1c10-4d3a-9a39-3a9c2b1d7e79",
  status: "conflict",
  revision: "r1",
  syncVersion: 1,
  contentHash: "a".repeat(64),
  projection: "conflict",
  content: "x",
  reason: null,
  comparison: { base: "base text", local: "local text", app: "app text" }
};
const row = {
  id: "6f1f8b2e-1c10-4d3a-9a39-3a9c2b1d7e77",
  path: "Memora/Notes/Attention.md",
  receipt
};

beforeEach(() => {
  dom = createTestDom();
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
    obsidian: { editorialComparison: () => Promise.resolve(receipt) }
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
  [...dom.document.querySelectorAll("button")].find((entry) => entry.textContent === name) as
    HTMLButtonElement | undefined;
const dialog = () => dom.document.querySelector('[role="dialog"]');

describe("the editorial comparison", () => {
  it("asks before an edited merge is dropped by Esc, and closes at once when nothing was edited", async () => {
    await dom.render(
      <ObsidianEditorialCard
        t={t as never}
        feed={{ rows: [row] as never, failed: false, refresh: () => undefined }}
        heading="Plugin edits"
      />
    );
    await dom.act(() => {
      button("Review changes")?.click();
    });
    await wait(50);
    expect(dialog()).not.toBeNull();
    // Each choice says what it keeps and what it discards.
    expect(dialog()?.textContent).toContain("Keeps the Obsidian text and discards Memora’s.");
    expect(dialog()?.textContent).toContain("Last version both sides agreed on");

    // Nothing edited: Esc closes it.
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    await wait(20);
    expect(dialog()).toBeNull();

    // Edited: Esc asks first.
    await dom.act(() => {
      button("Review changes")?.click();
    });
    await wait(50);
    const editor = dom.document.querySelector("textarea") as HTMLTextAreaElement;
    await dom.act(() => {
      const key = Object.keys(editor).find((name) => name.startsWith("__reactProps$"));
      (editor as unknown as Record<string, Record<string, (event: object) => void>>)[
        key ?? ""
      ]?.onChange?.({ target: { value: "my merge" }, currentTarget: { value: "my merge" } });
    });
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    await wait(20);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.textContent).toContain("Discard the text you edited?");
    await dom.act(() => {
      button("Keep editing")?.click();
    });
    expect(dialog()?.textContent).not.toContain("Discard the text you edited?");
    expect(dialog()).not.toBeNull();
  });
});
