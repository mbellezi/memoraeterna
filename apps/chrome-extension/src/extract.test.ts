import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildCapture } from "./capture.js";
import { captureLimits } from "./config.js";
import { extractPageInPage, type ExtractLimits } from "./extract.js";
import { extractedPageSchema } from "./extract-schema.js";

const limits: ExtractLimits = { ...captureLimits };

interface Scenario {
  html: string;
  /** The element the selection sits in, by id. */
  selectedIn?: string;
  selected?: string;
  url?: string;
  /** What `innerText` says (linkedom has no layout). */
  innerText?: string;
  activeInput?: {
    value: string;
    start: number;
    end: number;
    tag?: "textarea" | "input";
    type?: string;
  };
  /** The id of an element the selection's anchor sits in. */
  anchoredIn?: string;
  /** Own properties a hostile page puts on `document` (what `<img name=title>` does in a browser). */
  clobber?: Record<string, unknown>;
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
  for (const [name, value] of Object.entries(scenario.clobber ?? {}))
    Object.defineProperty(document, name, { value, configurable: true });
  const target = scenario.selectedIn ? document.getElementById(scenario.selectedIn) : null;
  const anchor = scenario.anchoredIn ? document.getElementById(scenario.anchoredIn) : null;
  const selection = {
    anchorNode: anchor,
    rangeCount: target ? 1 : 0,
    toString: () => scenario.selected ?? "",
    getRangeAt: () => ({ commonAncestorContainer: target?.firstChild ?? target })
  };
  const active = scenario.activeInput
    ? Object.assign(document.createElement(scenario.activeInput.tag ?? "textarea"), {
        type: scenario.activeInput.type ?? "text",
        value: scenario.activeInput.value,
        selectionStart: scenario.activeInput.start,
        selectionEnd: scenario.activeInput.end
      })
    : null;
  // The extractor reads the document through its prototype chain, so the fake page does too.
  Object.defineProperty(Object.getPrototypeOf(document), "activeElement", {
    get: () => active,
    configurable: true
  });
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

/** A logged-in page: every secret the audit found in the HTML a capture used to send. */
const formPage = `<html lang="en"><head><title>Account</title>
  <meta name="csrf-token" content="CSRFMETA-abcdef0123456789abcdef0123456789">
  <meta name="csrf-param" content="authenticity_token">
  <meta name="viewport" content="width=device-width">
  <meta name="description" content="Your account page">
  <meta name="app-session" content="Zm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg">
  <script>window.__STATE__ = {"jwt":"eyJhbGciOiJIUzI1NiJ9.SCRIPTJWT.sig"}</script>
  <style>.secret{color:red}</style>
  </head><body onload="stealCookies()">
  <!-- build 4711: internal comment -->
  <article><h1>Account settings</h1><p id="intro">The visible article text stays intact.</p></article>
  <form action="/save">
    <input type="hidden" name="authenticity_token" value="HIDDENCSRF123">
    <input type="password" name="pw" value="PASSWORDVALUE">
    <input type="PASSWORD" name="pw2" value="UPPERPASSWORD">
    <input type="text" name="card" value="4111 1111 1111 1111" onfocus="x()">
    <input name="untyped" value="UNTYPEDVALUE">
    <textarea name="note">TEXTAREATEXT private note</textarea>
    <noscript>NOSCRIPTTEXT</noscript>
    <template><p>TEMPLATETEXT</p></template>
    <iframe src="https://ads.example/frame"></iframe>
    <object data="x.swf"></object><embed src="y.swf">
  </form></body></html>`;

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
    expect(extractedPageSchema.safeParse(page).success).toBe(true);
  });

  it("sends no HTML for a page over the HTML cap, and caps the text", () => {
    const page = run({ html: article, innerText: "x".repeat(50) }, "page", {
      htmlMaxChars: 10,
      textMaxChars: 20
    });
    expect(page.html).toBe("");
    expect(page.textContent).toHaveLength(20);
  });

  it("sends a clone without scripts, secrets, form values, comments and handlers", () => {
    const page = run(
      { html: formPage, innerText: "Account settings\nThe visible article text stays intact." },
      "page"
    );
    const sent = JSON.stringify(buildCapture(page, "page").payload);
    for (const secret of [
      "SCRIPTJWT",
      "window.__STATE__",
      "HIDDENCSRF123",
      "PASSWORDVALUE",
      "UPPERPASSWORD",
      "4111 1111 1111 1111",
      "UNTYPEDVALUE",
      "TEXTAREATEXT",
      "NOSCRIPTTEXT",
      "TEMPLATETEXT",
      "CSRFMETA",
      "authenticity_token",
      "internal comment",
      "stealCookies",
      "onfocus",
      "ads.example",
      "x.swf",
      "y.swf",
      "Zm9vYmFy",
      ".secret{color:red}"
    ])
      expect(sent, secret).not.toContain(secret);
    // What a reader needs stays.
    expect(page.html).toContain("The visible article text stays intact.");
    expect(page.html).toContain("Account settings");
    expect(page.html).toContain('name="description"');
    expect(page.html).toContain('name="viewport"');
    expect(page.html).toContain("<form");
    expect(page.textContent).toBe("Account settings\nThe visible article text stays intact.");
  });

  it("keeps the text free of input values: innerText never includes them", () => {
    // A real browser's innerText holds no input value or textarea text; linkedom's would, so the
    // fixture supplies the rendered text and the assertion is on what the extractor passes on.
    const page = run({ html: formPage, innerText: "Account settings" }, "page");
    for (const secret of ["PASSWORDVALUE", "4111", "TEXTAREATEXT", "HIDDENCSRF123"])
      expect(page.textContent).not.toContain(secret);
  });

  it("does not touch the live document: it works on a clone", () => {
    const { document } = parseHTML(formPage);
    expect(document.querySelectorAll("script").length).toBe(1);
    run({ html: formPage }, "page");
    // (a fresh document per run) the live one keeps its script and its inputs
    expect(document.querySelectorAll("input").length).toBe(5);
  });

  it("refuses a page with too many elements or too much text before building any HTML", () => {
    const many = run({ html: article }, "page", { maxNodes: 5 });
    expect(many).toMatchObject({ refused: "too_large", html: "", textContent: "" });
    const long = run({ html: article, innerText: "x".repeat(30) }, "page", {
      textRefuseChars: 20
    });
    expect(long.refused).toBe("too_large");
  });

  it("is not fooled by DOM clobbering: <img name=title>, <img name=body>, <img name=querySelector>", () => {
    const page = run(
      {
        html: `<html lang="${"x".repeat(80)}"><head><title>Real title</title>
          <meta name="description" content="Real description"></head>
          <body><img name="title"><img name="body"><img name="querySelector"><img name="documentElement">
          <p>Visible</p></body></html>`,
        clobber: {
          title: {},
          querySelector: {},
          getElementsByTagName: {},
          activeElement: {}
        }
      },
      "page"
    );
    expect(page.refused).toBeUndefined();
    expect(page.title).toBe("Real title");
    expect(page.metadata.description).toBe("Real description");
    expect(String(page.metadata.language).length).toBeLessThanOrEqual(captureLimits.langMaxChars);
    expect(page.html).toContain("Visible");
  });
});

describe("a page whose root cannot be read", () => {
  it("reports clobbered, which the worker turns into a true message", () => {
    const page = run({ html: article, clobber: { documentElement: {} } }, "page");
    expect(page.refused).toBe("clobbered");
    expect(page.html).toBe("");
    expect(extractedPageSchema.safeParse(page).success).toBe(true);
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
    expect(page.iframes).toBe(0);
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

  it("never reads a selection inside a password field", () => {
    const html =
      '<html><body><p id="p">words</p><div id="box"><input type="password" id="pw" value="PASSWORDVALUE"></div></body></html>';
    // The active element is the password field.
    const active = run(
      {
        html,
        activeInput: { value: "PASSWORDVALUE", start: 0, end: 8, tag: "input", type: "password" }
      },
      "selection"
    );
    expect(active).toMatchObject({ selection: "", selectionBlocked: true });
    // The page's selection falls through to getSelection(): its anchor is inside the field.
    const anchored = run(
      { html, selectedIn: "pw", anchoredIn: "pw", selected: "PASSWORDVALUE" },
      "selection"
    );
    expect(anchored).toMatchObject({ selection: "", selectionBlocked: true });
    expect(JSON.stringify(anchored)).not.toContain("PASSWORDVALUE");
  });

  it("counts the iframes of the page", () => {
    const page = run(
      { html: '<html><body><iframe src="a"></iframe><iframe src="b"></iframe></body></html>' },
      "selection"
    );
    expect(page.iframes).toBe(2);
  });

  it("returns an empty selection when nothing is selected", () => {
    expect(run({ html: article }, "selection").selection).toBe("");
  });

  it("refuses a selection longer than the text budget", () => {
    const page = run({ html: article, selectedIn: "p1", selected: "w".repeat(50) }, "selection", {
      textMaxChars: 10
    });
    expect(page.refused).toBe("too_large");
  });
});

describe("the result schema", () => {
  const good = {
    url: "https://example.com/",
    title: "T",
    html: "",
    textContent: "t",
    selection: "",
    metadata: { language: "en" }
  };

  it("accepts the extractor's shape and refuses unknown keys, long strings and non-string metadata", () => {
    expect(extractedPageSchema.safeParse(good).success).toBe(true);
    expect(extractedPageSchema.safeParse({ ...good, extra: 1 }).success).toBe(false);
    expect(extractedPageSchema.safeParse({ ...good, title: "t".repeat(1_001) }).success).toBe(
      false
    );
    expect(extractedPageSchema.safeParse({ ...good, metadata: { a: { b: 1 } } }).success).toBe(
      false
    );
    expect(
      extractedPageSchema.safeParse({
        ...good,
        metadata: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"]))
      }).success
    ).toBe(false);
    expect(
      extractedPageSchema.safeParse({ ...good, surroundingText: "s".repeat(1_501) }).success
    ).toBe(false);
    expect(extractedPageSchema.safeParse("nonsense").success).toBe(false);
  });
});
