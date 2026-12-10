import type { ExtractedPage } from "./capture.js";
import type { captureLimits } from "./config.js";

export type ExtractLimits = { -readonly [K in keyof typeof captureLimits]: number };

/**
 * Runs INSIDE the page, injected on demand by `chrome.scripting.executeScript({ func, args })`.
 * Chrome serializes the function's source, so it must not use anything outside itself: no import,
 * no module constant, no helper from this file; everything it needs is nested or in `args`.
 *
 * What leaves the page (a capture is for reading, not an archive of the page's secrets):
 * - "page" mode sends the visible text (`innerText`, which never holds input values) and the HTML of
 *   a CLONE of the document with these removed: script, noscript, template, style, iframe, object,
 *   embed, frame and HTML comments; every input of type hidden or password; the `value` attribute
 *   of every other input; the text of every textarea; every `on*` attribute; every `meta` whose
 *   name or content looks like a token (csrf, xsrf, authenticity, token, nonce, or a long
 *   token-shaped string).
 * - "page" mode is followed by the pictures of the page's OWN site that the page shows, read inside
 *   the page with its session (`pictures.ts`) and sent as bytes before the page; never a cookie, and
 *   never a picture of another site (the desktop fetches those without cookies).
 * - "selection" mode sends the selection and its paragraph only: the text of the selection's nearest
 *   block element, cut to a window of `limits.surroundingMaxChars` around the selection when longer.
 *   A selection inside a password field is never read (`selectionBlocked`).
 *
 * A hostile page is read defensively: `document.title`, `.body`, `.documentElement`, `.activeElement`,
 * `.querySelector` and the rest come from the document's prototype chain (`Document.prototype`), not from the page's own object (a
 * `<img name=title>` shadows `document.title`); a page with more elements or more text than the
 * limits is refused before any HTML is built; a page whose root is not an element is `clobbered`.
 */
export function extractPageInPage(
  mode: "page" | "selection",
  limits: ExtractLimits
): ExtractedPage {
  const clip = (value: unknown, max: number): string => {
    const text = typeof value === "string" ? value.trim() : "";
    return text.length > max ? text.slice(0, max) : text;
  };
  const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

  const findDescriptor = (name: string): PropertyDescriptor | undefined => {
    // The document's prototype chain: its own (named) properties are what a page can clobber.
    let proto = Object.getPrototypeOf(document) as object | null;
    while (proto) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      if (descriptor) return descriptor;
      proto = Object.getPrototypeOf(proto) as object | null;
    }
    return undefined;
  };
  const read = (name: string): unknown => {
    try {
      return findDescriptor(name)?.get?.call(document);
    } catch {
      return undefined;
    }
  };
  const call = (name: string, ...args: unknown[]): unknown => {
    try {
      const method = findDescriptor(name)?.value as ((...a: unknown[]) => unknown) | undefined;
      return typeof method === "function" ? method.apply(document, args) : undefined;
    } catch {
      return undefined;
    }
  };
  const attribute = (element: Element, name: string): string => {
    try {
      const value = Element.prototype.getAttribute.call(element, name) as unknown;
      return typeof value === "string" ? value : "";
    } catch {
      return "";
    }
  };

  const root = read("documentElement");
  const body = read("body");
  const address = clip(location.href, 8_192);
  if (!(root instanceof Element) || !(body instanceof Element))
    return {
      url: address,
      title: "",
      html: "",
      textContent: "",
      selection: "",
      metadata: {},
      refused: "clobbered"
    };

  const meta = (name: string): string | undefined => {
    const found = call("querySelector", `meta[name="${name}"], meta[property="${name}"]`);
    const content =
      found instanceof Element
        ? clip((found as HTMLMetaElement).content, limits.metadataValueMaxChars)
        : "";
    return content || undefined;
  };
  const language = clip(attribute(root, "lang"), limits.langMaxChars);
  const metadata: Record<string, unknown> = {
    description: meta("description"),
    author: meta("author"),
    published: meta("article:published_time"),
    language: language || undefined
  };
  const title = clip(read("title"), limits.titleMaxChars);
  const base = {
    url: address,
    title,
    metadata: Object.fromEntries(
      Object.entries(metadata).filter(([, value]) => value !== undefined)
    )
  };

  const inPassword = (node: Node | null | undefined): boolean => {
    try {
      const element = node instanceof Element ? node : (node?.parentElement ?? null);
      return element !== null && element.closest('input[type="password" i]') !== null;
    } catch {
      return false;
    }
  };

  const readSelection = (): { text: string; context: string; blocked: boolean } => {
    const empty = { text: "", context: "", blocked: false };
    const active = read("activeElement");
    if (inPassword(active as Node | null)) return { ...empty, blocked: true };
    if (
      (active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLInputElement && active.type === "text")) &&
      active.selectionStart !== null &&
      active.selectionEnd !== null &&
      active.selectionStart !== active.selectionEnd
    )
      return {
        text: active.value.slice(active.selectionStart, active.selectionEnd).trim(),
        context: "",
        blocked: false
      };
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? "";
    if (!text || !selection || selection.rangeCount === 0) return { ...empty, text };
    const node = selection.getRangeAt(0).commonAncestorContainer;
    if (inPassword(node) || inPassword(selection.anchorNode)) return { ...empty, blocked: true };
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
    while (element && !blocks.has(element.tagName) && element !== body)
      element = element.parentElement;
    const block = collapse(element && element !== body ? (element.textContent ?? "") : "");
    if (!block) return { text, context: "", blocked: false };
    const max = limits.surroundingMaxChars;
    if (block.length <= max) return { text, context: block, blocked: false };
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
    return { text, context: block.slice(start, end), blocked: false };
  };

  if (mode === "selection") {
    const { text, context, blocked } = readSelection();
    if (text.length > limits.textMaxChars)
      return { ...base, html: "", textContent: "", selection: "", refused: "too_large" };
    const frames = call("getElementsByTagName", "iframe") as ArrayLike<unknown> | undefined;
    return {
      ...base,
      html: "",
      textContent: "",
      selection: blocked ? "" : text,
      ...(!blocked && context && context !== collapse(text) ? { surroundingText: context } : {}),
      ...(blocked ? { selectionBlocked: true } : {}),
      iframes: typeof frames?.length === "number" ? frames.length : 0
    };
  }

  // Refuse a page that is too big BEFORE any HTML is built.
  const live = Element.prototype.getElementsByTagName.call(root, "*") as ArrayLike<unknown>;
  const elementCount =
    live.length ||
    (Element.prototype.querySelectorAll.call(root, "*") as ArrayLike<unknown>).length;
  const visible = (body as HTMLElement).innerText as unknown;
  if (
    elementCount > limits.maxNodes ||
    (typeof visible === "string" && visible.length > limits.textRefuseChars)
  )
    return { ...base, html: "", textContent: "", selection: "", refused: "too_large" };

  const clone = Element.prototype.cloneNode.call(root, true) as Element;
  const all = (selector: string): Element[] =>
    Array.from(Element.prototype.querySelectorAll.call(clone, selector) as ArrayLike<Element>);
  for (const element of all("script,noscript,template,style,iframe,object,embed,frame,frameset"))
    element.remove();
  for (const element of all("input")) {
    const type = attribute(element, "type").trim().toLowerCase();
    if (type === "hidden" || type === "password") element.remove();
    else element.removeAttribute("value");
  }
  for (const element of all("textarea")) element.textContent = "";
  const tokenName = /csrf|xsrf|authenticity|token|nonce/i;
  const tokenShaped = /^[A-Za-z0-9+/_=.-]{32,}$/;
  for (const element of all("meta")) {
    const name =
      attribute(element, "name") ||
      attribute(element, "property") ||
      attribute(element, "http-equiv");
    if (tokenName.test(name) || tokenShaped.test(attribute(element, "content").trim()))
      element.remove();
  }
  for (const element of [clone, ...all("*")])
    for (const { name } of Array.from(element.attributes))
      if (name.toLowerCase().startsWith("on")) element.removeAttribute(name);
  const pending: Node[] = [clone];
  while (pending.length > 0) {
    const node = pending.pop() as Node;
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 8) node.removeChild(child);
      else if (child.nodeType === 1) pending.push(child);
    }
  }
  const html = clone.outerHTML;
  return {
    ...base,
    html: html.length <= limits.htmlMaxChars ? html : "",
    textContent: clip(visible, limits.textMaxChars),
    selection: ""
  };
}
