import { describe, expect, it } from "vitest";

import {
  bodyBytes,
  buildCapture,
  buildWebCapture,
  createSelectionCapture,
  createWebCapture,
  createYouTubeCapture,
  parseYouTubeVideoId,
  sanitiseAddress,
  type ExtractedPage
} from "./capture.js";
import { captureBodyBudgetBytes, captureLimits, gatewayBodyLimitBytes } from "./config.js";
import { ExtensionError } from "./errors.js";

const page: ExtractedPage = {
  url: "https://example.com/article",
  title: "Article",
  html: "<main>Content</main>",
  textContent: "Content",
  selection: "",
  metadata: { language: "en" }
};

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ExtensionError);
    return (error as ExtensionError).code;
  }
  throw new Error("expected a failure");
}

describe("Chrome capture payloads", () => {
  it("extracts supported YouTube video URLs", () => {
    expect(parseYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=10")).toBe("dQw4w9WgXcQ");
    expect(parseYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("builds a valid web capture", () => {
    const payload = createWebCapture(page);
    expect(payload.url).toBe("https://example.com/article");
    expect(payload.html).toContain("Content");
    expect(payload.textContent).toBe("Content");
  });
});

describe("a web page", () => {
  it("leaves an empty or blank text out instead of sending it", () => {
    for (const textContent of ["", "   \n"]) {
      const payload = createWebCapture({ ...page, textContent });
      expect("textContent" in payload).toBe(false);
      expect(payload.html).toBeDefined();
    }
  });

  it("leaves an empty HTML out and sends the text", () => {
    const payload = createWebCapture({ ...page, html: "" });
    expect("html" in payload).toBe(false);
    expect(payload.textContent).toBe("Content");
  });

  it("has nothing to send without HTML and text: no_text", () => {
    expect(codeOf(() => createWebCapture({ ...page, html: " ", textContent: "" }))).toBe("no_text");
  });

  it("measures bytes of the JSON, not characters, and drops the HTML first", () => {
    // 5.3 million two-byte characters: under the 6 million character cap, over the byte budget.
    const heavy = "é".repeat(5_300_000);
    expect(heavy.length).toBeLessThan(captureLimits.htmlMaxChars);
    expect(new TextEncoder().encode(heavy).length).toBeGreaterThan(captureBodyBudgetBytes);
    const built = buildWebCapture({ ...page, html: heavy });
    expect(built.textOnly).toBe(true);
    expect("html" in built.payload).toBe(false);
    expect(built.payload.textContent).toBe("Content");
    expect(bodyBytes(built.payload)).toBeLessThanOrEqual(captureBodyBudgetBytes);
  });

  it("keeps the HTML when it fits, with the margin below the gateway's limit", () => {
    expect(captureBodyBudgetBytes).toBeLessThan(gatewayBodyLimitBytes);
    const built = buildWebCapture({ ...page, html: "a".repeat(9_000_000) });
    expect(built.textOnly).toBe(false);
    expect(built.payload.html).toHaveLength(9_000_000);
  });

  it("is too_large when the text alone is over the budget, or when only HTML exists", () => {
    expect(codeOf(() => createWebCapture({ ...page, textContent: "é".repeat(5_300_000) }))).toBe(
      "too_large"
    );
    expect(
      codeOf(() => createWebCapture({ ...page, textContent: "", html: "é".repeat(5_300_000) }))
    ).toBe("too_large");
  });

  it("cuts a long title to the contract's bound without splitting a character", () => {
    expect(createWebCapture({ ...page, title: "t".repeat(5_000) }).title).toHaveLength(1_000);
    const split = createWebCapture({ ...page, title: `${"a".repeat(999)}😀` }).title;
    expect(split).toBe("a".repeat(999));
  });

  it("uses the address when the page has no title", () => {
    expect(createWebCapture({ ...page, title: "  " }).title).toBe(page.url);
  });

  it("captures web addresses only", () => {
    for (const url of ["file:///tmp/a.html", "chrome://extensions", "about:blank", "nonsense"])
      expect(codeOf(() => createWebCapture({ ...page, url }))).toBe("cannot_capture_page");
  });
});

describe("a selection", () => {
  const selected = { ...page, selection: "  the quoted words  " };

  it("is no_selection when nothing is selected", () => {
    expect(codeOf(() => createSelectionCapture({ ...page, selection: "" }))).toBe("no_selection");
    expect(codeOf(() => createSelectionCapture({ ...page, selection: " \n " }))).toBe(
      "no_selection"
    );
  });

  it("sends the trimmed selection and its surrounding paragraph", () => {
    const payload = createSelectionCapture({
      ...selected,
      surroundingText: "Before the quoted words after."
    });
    expect(payload.selection).toBe("the quoted words");
    expect(payload.surroundingText).toBe("Before the quoted words after.");
  });

  it("caps the surrounding text and omits it when it adds nothing", () => {
    const long = createSelectionCapture({ ...selected, surroundingText: "w ".repeat(5_000) });
    expect(long.surroundingText!.length).toBeLessThanOrEqual(captureLimits.surroundingMaxChars);
    expect(
      "surroundingText" in
        createSelectionCapture({ ...selected, surroundingText: "the quoted words" })
    ).toBe(false);
    expect("surroundingText" in createSelectionCapture(selected)).toBe(false);
  });

  it("is too_large when the selection alone is over the budget", () => {
    expect(
      codeOf(() => createSelectionCapture({ ...page, selection: "é".repeat(5_300_000) }))
    ).toBe("too_large");
  });
});

describe("what goes where", () => {
  const video = {
    ...page,
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3",
    title: "A video"
  };

  it("sends a video's address to the YouTube route with only what the page showed", () => {
    const built = buildCapture(video, "page");
    expect(built.kind).toBe("youtube");
    expect(built.path).toBe("/v1/capture/youtube");
    expect(built.payload).toMatchObject({ videoId: "dQw4w9WgXcQ", title: "A video" });
    expect(built.payload).not.toHaveProperty("html");
  });

  it("sends a selection to its own route, on a video page too", () => {
    expect(buildCapture({ ...video, selection: "words" }, "selection").path).toBe(
      "/v1/capture/selection"
    );
  });

  it("sends other pages to the web page route", () => {
    expect(buildCapture(page, "page").path).toBe("/v1/capture/web-page");
  });

  it("builds a YouTube capture without a blank title", () => {
    expect(createYouTubeCapture({ ...video, title: " " }, "dQw4w9WgXcQ")).not.toHaveProperty(
      "title"
    );
  });
});

describe("the address that is sent", () => {
  it("drops access, id and refresh tokens from the query and from the fragment", () => {
    expect(sanitiseAddress("https://a.example/cb?access_token=S&x=1&refresh_token=R")).toBe(
      "https://a.example/cb?x=1"
    );
    expect(sanitiseAddress("https://a.example/cb#access_token=S&id_token=J&state=ok")).toBe(
      "https://a.example/cb#state=ok"
    );
    expect(sanitiseAddress("https://a.example/cb#access_token=S")).toBe("https://a.example/cb");
    expect(sanitiseAddress("https://a.example/cb?ACCESS_TOKEN=S")).toBe("https://a.example/cb");
  });

  it("keeps route fragments, other parameters and an address with nothing to drop as it was", () => {
    for (const same of [
      "https://a.example/app#/inbox/42",
      "https://a.example/app#section-2",
      "https://a.example/a?q=a+b&tag=x#state=y",
      "https://a.example",
      "not a url"
    ])
      expect(sanitiseAddress(same)).toBe(same);
  });

  it("is applied to every payload: web page, selection and video", () => {
    const url = "https://a.example/cb?access_token=SECRET&v=1";
    const page: ExtractedPage = {
      ...{ url, title: "T", html: "<p>x</p>", textContent: "x", selection: "x", metadata: {} }
    };
    expect(createWebCapture(page).url).toBe("https://a.example/cb?v=1");
    expect(createSelectionCapture(page).url).toBe("https://a.example/cb?v=1");
    expect(createWebCapture({ ...page, title: "" }).title).toBe("https://a.example/cb?v=1");
    const video = createYouTubeCapture(
      { ...page, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&access_token=S" },
      "dQw4w9WgXcQ"
    );
    expect(video.url).not.toContain("access_token");
  });
});
