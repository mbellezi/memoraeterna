// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { resolvePassage } from "../../../lib/object-navigation";
import { sourceFixture } from "./source-panel-fixtures";
import { readingModeStorageKey } from "./source-reading-mode";
import { ContentTab } from "./source-tab-bodies";

// The Content tab's "Modo leitura": on by default (the rendered reading), off shows the text as
// Markdown, read-only; one choice for the tab, kept on this device; a citation's landing turns the
// reading on because the cited passage is marked in the rendered text only.

const t = createTranslator("pt-BR");
const detail = sourceFixture(new Date(2026, 10, 22, 23, 0).getTime());
const document0 = detail.documents[0]!;
const markdown = "# Título\n\nUm texto com **ênfase** e `código`.\n\n![](memora-asset:bad)";
const withMarkdown = { ...detail, documents: [{ ...document0, canonicalMarkdown: markdown }] };

let dom: TestDom;
let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value)
    }
  });
  dom = createTestDom();
  // A citation's landing scrolls (`landOnCitation`); the test DOM draws nothing to scroll.
  Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: () => undefined
  });
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis, "localStorage");
  Reflect.deleteProperty(window.HTMLElement.prototype, "scrollIntoView");
});

const toggle = () =>
  [...dom.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Modo leitura"
  ) as HTMLButtonElement;
const raw = () => dom.host.querySelector('[data-reading="markdown"]');
const press = () =>
  dom.act(async () => {
    toggle().dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
const mount = (props: { cited?: ReturnType<typeof resolvePassage> | null } = {}) =>
  dom.render(<ContentTab t={t} detail={withMarkdown} cited={props.cited ?? null} asked={null} />);

describe("the Content tab's reading mode", () => {
  it("reads the rendered text by default, with the toggle pressed", async () => {
    await mount();
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(raw()).toBeNull();
    expect(dom.host.querySelector("h1")?.textContent).toBe("Título");
    expect(dom.host.querySelectorAll("strong")).toHaveLength(1);
  });

  it("shows the Markdown as stored, read-only and in one block, when it is turned off", async () => {
    await mount();
    await press();
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(raw()?.textContent).toBe(markdown);
    expect(raw()?.tagName).toBe("PRE");
    expect(dom.host.querySelector("h1")).toBeNull();
    expect(dom.host.querySelector("textarea")).toBeNull();
    // The passages list stays the same in both modes.
    expect(dom.host.querySelector("details")).not.toBeNull();
    await press();
    expect(raw()).toBeNull();
    expect(dom.host.querySelector("h1")).not.toBeNull();
  });

  it("keeps the choice on this device, under a memora key", async () => {
    await mount();
    await press();
    expect(readingModeStorageKey.startsWith("memora.")).toBe(true);
    expect(store.get(readingModeStorageKey)).toBe("markdown");
    await dom.dispose();
    dom = createTestDom();
    await mount();
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(raw()).not.toBeNull();
    await press();
    expect(store.get(readingModeStorageKey)).toBe("rendered");
  });

  it("falls back to the reading when the stored value is not one of the two", async () => {
    store.set(readingModeStorageKey, "{nope");
    await mount();
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
  });

  it("turns the reading on when a citation lands, whatever was chosen, and lets it be turned off", async () => {
    store.set(readingModeStorageKey, "markdown");
    const cited = resolvePassage(withMarkdown.documents, {
      chunkId: document0.chunks[0]!.id,
      sourceSpanId: null,
      documentId: null
    });
    await mount({ cited });
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(raw()).toBeNull();
    // The landing did not overwrite the person's choice.
    expect(store.get(readingModeStorageKey)).toBe("markdown");
    await press();
    expect(raw()).not.toBeNull();
  });

  it("offers no toggle when the source has no text to read", async () => {
    await dom.render(
      <ContentTab t={t} detail={{ ...detail, documents: [] }} cited={null} asked={null} />
    );
    expect(toggle()).toBeUndefined();
    expect(dom.host.textContent).toContain(t("sourcePage.reader.empty"));
  });
});
