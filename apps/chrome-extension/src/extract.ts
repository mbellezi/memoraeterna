import type { ExtractedPage } from "./capture.js";
import type { captureLimits } from "./config.js";

export type ExtractLimits = { -readonly [K in keyof typeof captureLimits]: number };

/**
 * Runs INSIDE the page, injected on demand by `chrome.scripting.executeScript({ func, args })`.
 * Chrome serializes the function's source, so it must not use anything outside itself: no import,
 * no module constant, no helper from this file; everything it needs is nested or in `args`.
 *
 * `mode` "selection" reads the selection and its paragraph only; "page" reads the HTML and the
 * visible text (and no selection). The surrounding text of a selection is the text of its nearest
 * block element (a paragraph, a list item, a quote, a table cell, a heading), never the page: a
 * longer block is cut to a window of `limits.surroundingMaxChars` characters around the selection,
 * on word boundaries; text that adds nothing to the selection is omitted.
 */
export function extractPageInPage(
  mode: "page" | "selection",
  limits: ExtractLimits
): ExtractedPage {
  const clip = (value: string | null | undefined, max: number): string => {
    const text = (value ?? "").trim();
    return text.length > max ? text.slice(0, max) : text;
  };
  const meta = (name: string): string | undefined => {
    const content = document
      .querySelector<HTMLMetaElement>(`meta[name="${name}"], meta[property="${name}"]`)
      ?.content?.trim();
    return content ? clip(content, limits.metadataValueMaxChars) : undefined;
  };
  const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

  const readSelection = (): { text: string; context: string } => {
    const active = document.activeElement;
    if (
      (active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLInputElement && active.type === "text")) &&
      active.selectionStart !== null &&
      active.selectionEnd !== null &&
      active.selectionStart !== active.selectionEnd
    )
      return {
        text: active.value.slice(active.selectionStart, active.selectionEnd).trim(),
        context: ""
      };
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? "";
    if (!text || !selection || selection.rangeCount === 0) return { text, context: "" };
    const node = selection.getRangeAt(0).commonAncestorContainer;
    let element: Element | null = node instanceof Element ? node : node.parentElement;
    const blocks = new Set([
      "P",
      "LI",
      "BLOCKQUOTE",
      "PRE",
      "TD",
      "TH",
      "DD",
      "DT",
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "FIGCAPTION"
    ]);
    while (element && !blocks.has(element.tagName) && element !== document.body)
      element = element.parentElement;
    const block = collapse(element && element !== document.body ? (element.textContent ?? "") : "");
    if (!block) return { text, context: "" };
    const max = limits.surroundingMaxChars;
    if (block.length <= max) return { text, context: block };
    // A long block: a window around the first occurrence of the selection, cut at spaces.
    const found = block.indexOf(collapse(text).slice(0, 80));
    const centre = found >= 0 ? found : 0;
    let start = Math.max(0, centre - Math.floor(max / 4));
    let end = Math.min(block.length, start + max);
    start = Math.max(0, end - max);
    if (start > 0) {
      const space = block.indexOf(" ", start);
      if (space !== -1 && space < end) start = space + 1;
    }
    if (end < block.length) {
      const space = block.lastIndexOf(" ", end);
      if (space > start) end = space;
    }
    return { text, context: block.slice(start, end) };
  };

  const metadata: Record<string, unknown> = {
    description: meta("description"),
    author: meta("author"),
    published: meta("article:published_time"),
    language: document.documentElement.lang || undefined
  };
  const base = {
    url: location.href,
    title: clip(document.title, limits.titleMaxChars) || location.href,
    metadata: Object.fromEntries(
      Object.entries(metadata).filter(([, value]) => value !== undefined)
    )
  };

  if (mode === "selection") {
    const { text, context } = readSelection();
    const collapsed = collapse(text);
    return {
      ...base,
      html: "",
      textContent: "",
      selection: text,
      ...(context && context !== collapsed ? { surroundingText: context } : {})
    };
  }
  const html = document.documentElement.outerHTML;
  return {
    ...base,
    html: html.length <= limits.htmlMaxChars ? html : "",
    textContent: clip(document.body?.innerText, limits.textMaxChars),
    selection: ""
  };
}
