import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { captureLimits } from "./config.js";
import { extractPageInPage, type ExtractLimits } from "./extract.js";

const limits: ExtractLimits = { ...captureLimits };

interface Scenario {
  html: string;
  /** The element the selection sits in, by id. */
  selectedIn?: string;
  selected?: string;
  url?: string;
  /** What `innerText` says (linkedom has no layout). */
  innerText?: string;
  activeInput?: { value: string; start: number; end: number; tag?: "textarea" | "input" };
}

/**
 * Runs the extractor as Chrome does: its source text is evaluated alone in a fresh scope that
 * holds only the page's globals, so any reference to something outside the function fails here.
 */
function run(
  scenario: Scenario,
  mode: "page" | "selection",
  override: Partial<ExtractLimits> = {}
) {
  const { window, document } = parseHTML(scenario.html);
  if (scenario.innerText !== undefined)
    Object.defineProperty(document.body, "innerText", {
      value: scenario.innerText,
      configurable: true
    });
  const target = scenario.selectedIn ? document.getElementById(scenario.selectedIn) : null;
  const selection = {
    rangeCount: target ? 1 : 0,
    toString: () => scenario.selected ?? "",
    getRangeAt: () => ({ commonAncestorContainer: target?.firstChild ?? target })
  };
  const active = scenario.activeInput
    ? Object.assign(document.createElement(scenario.activeInput.tag ?? "textarea"), {
        value: scenario.activeInput.value,
        selectionStart: scenario.activeInput.start,
        selectionEnd: scenario.activeInput.end
      })
    : null;
  Object.defineProperty(document, "activeElement", { value: active, configurable: true });
  const globals = {
    document,
    window: { getSelection: () => selection },
    location: { href: scenario.url ?? "https://example.com/a" },
    Element: window.Element,
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLInputElement: window.HTMLInputElement
  };
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
  const injected = new Function(
    `return (${extractPageInPage.toString()})`
  )() as typeof extractPageInPage;
  return injected(mode, { ...limits, ...override });
}

afterEach(() => vi.unstubAllGlobals());

const article = `<html lang="pt-BR"><head><title>  A title  </title>
  <meta name="description" content="About it"><meta property="article:published_time" content="2026-01-02">
  </head><body><nav>menu</nav><article>
  <p id="p1">First paragraph with the quoted words inside it.</p>
  <p id="p2">Second paragraph.</p></article></body></html>`;

describe("page mode", () => {
  it("reads the address, title, language, metadata, HTML and visible text, and no selection", () => {
    const page = run({ html: article, innerText: "menu\nFirst paragraph" }, "page");
    expect(page).toMatchObject({
      url: "https://example.com/a",
      title: "A title",
      selection: "",
      textContent: "menu\nFirst paragraph",
      metadata: { description: "About it", published: "2026-01-02", language: "pt-BR" }
    });
    expect(page.html).toContain("<article>");
    expect(page.metadata).not.toHaveProperty("author");
  });

  it("sends no HTML for a page over the HTML cap, and caps the text", () => {
    const page = run({ html: article, innerText: "x".repeat(50) }, "page", {
      htmlMaxChars: 10,
      textMaxChars: 20
    });
    expect(page.html).toBe("");
    expect(page.textContent).toHaveLength(20);
  });
});

describe("selection mode", () => {
  it("reads the selection and the paragraph it is in, not the page", () => {
    const page = run(
      { html: article, selectedIn: "p1", selected: "the quoted words" },
      "selection"
    );
    expect(page.selection).toBe("the quoted words");
    expect(page.surroundingText).toBe("First paragraph with the quoted words inside it.");
    expect(page.surroundingText).not.toContain("Second paragraph");
    expect(page.html).toBe("");
    expect(page.textContent).toBe("");
  });

  it("never takes the whole body: a selection in a bare container has no surrounding text", () => {
    const page = run(
      {
        html: '<html><body><div id="box">just the quoted words</div><p>elsewhere</p></body></html>',
        selectedIn: "box",
        selected: "just the quoted words"
      },
      "selection"
    );
    expect(page.selection).toBe("just the quoted words");
    expect(page.surroundingText).toBeUndefined();
  });

  it("cuts a long paragraph to a window around the selection, on word boundaries", () => {
    const words = Array.from({ length: 2_000 }, (_, index) => `word${index}`);
    words[1_000] = "NEEDLE";
    const page = run(
      {
        html: `<html><body><p id="long">${words.join(" ")}</p></body></html>`,
        selectedIn: "long",
        selected: "NEEDLE"
      },
      "selection"
    );
    const text = page.surroundingText!;
    expect(text.length).toBeLessThanOrEqual(captureLimits.surroundingMaxChars);
    expect(text).toContain("NEEDLE");
    expect(text).toMatch(/^word\d+/);
    expect(text).toMatch(/word\d+$/);
  });

  it("reads a selection inside a text field", () => {
    const page = run(
      {
        html: "<html><body><textarea></textarea></body></html>",
        activeInput: { value: "say hello world now", start: 4, end: 15 }
      },
      "selection"
    );
    expect(page.selection).toBe("hello world");
  });

  it("returns an empty selection when nothing is selected", () => {
    expect(run({ html: article }, "selection").selection).toBe("");
  });
});
