import TurndownService from "turndown";

import { composerConfig } from "./composer-config";

/**
 * The paste converter (D46 "Paste"): a clipboard's `text/html` becomes Markdown, so a web page, a
 * Word document or a Google Docs text keeps its headings, paragraphs, emphasis, links, nested lists,
 * task items, quotes, code, rules and simple tables. The HTML is parsed inertly (`DOMParser` builds
 * a document that runs no script and loads nothing); images, scripts, styles and embedded objects are
 * dropped before `turndown` reads it, so nothing is fetched. Word's and Google Docs' own markup (list
 * paragraphs, styled spans, the document wrapper) is rewritten into plain HTML first. Tables and
 * strikethrough are two rules of our own, started from `defuddle`'s MIT rules (no GFM plugin).
 */

export type PasteOrigin = "word" | "googleDocs" | "web";

export interface ConvertedPaste {
  markdown: string;
  origin: PasteOrigin;
}

/** What a paste does with what the clipboard holds. */
export type PastePlan =
  | { kind: "plain" }
  /** Too much HTML to convert while typing: plain text now, "Converter formatação" after. */
  | { kind: "large" }
  | { kind: "convert" };

export function pastePlan(html: string): PastePlan {
  if (!html.trim()) return { kind: "plain" };
  return html.length > composerConfig.plainPasteHtmlBytes ? { kind: "large" } : { kind: "convert" };
}

export function pasteOrigin(html: string): PasteOrigin {
  if (/id=["']?docs-internal-guid-/iu.test(html)) return "googleDocs";
  if (
    /urn:schemas-microsoft-com:office:word|class=["']?Mso|mso-list:|content=["']?Microsoft Word/iu.test(
      html
    )
  )
    return "word";
  return "web";
}

type Parse = (html: string) => Document;

const defaultParse: Parse = (html) => new DOMParser().parseFromString(html, "text/html");

/** Elements whose content is never text to keep: dropped with what they hold. */
const dropped = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "frame",
  "object",
  "embed",
  "img",
  "picture",
  "source",
  "svg",
  "math",
  "video",
  "audio",
  "canvas",
  "link",
  "meta",
  "title",
  "head",
  "select",
  "textarea",
  "button",
  "map",
  "area"
]);

const name = (node: Node): string => node.nodeName.toLowerCase();
const isElement = (node: Node): node is Element => node.nodeType === 1;

function unwrap(element: Element): void {
  const parent = element.parentNode;
  if (!parent) return;
  while (element.firstChild) parent.insertBefore(element.firstChild, element);
  parent.removeChild(element);
}

function elements(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll("*"));
}

/** Drops what is never text (scripts, images, objects…), comments and Word's `o:p` markers. */
function clean(root: Element): void {
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 8) {
        node.removeChild(child);
        continue;
      }
      if (!isElement(child)) continue;
      const tag = name(child);
      if (
        dropped.has(tag) ||
        (tag === "input" && child.getAttribute("type")?.toLowerCase() !== "checkbox")
      ) {
        node.removeChild(child);
        continue;
      }
      walk(child);
      // Word's namespaced markers (`<o:p>`, `<w:sdt>`…) are wrappers: their text stays.
      if (tag.includes(":")) unwrap(child);
    }
  };
  walk(root);
}

/** A styled span says what an element would: bold, italic, struck (Google Docs writes no `<b>`). */
function styledSpans(root: Element): void {
  for (const span of elements(root).filter((element) => name(element) === "span")) {
    const style = (span.getAttribute("style") ?? "").toLowerCase().replace(/\s+/gu, "");
    if (style.includes("mso-list:ignore")) {
      span.remove();
      continue;
    }
    const bold = /font-weight:(bold|[6-9]00)/u.test(style);
    const italic = style.includes("font-style:italic");
    const struck = /text-decoration[a-z-]*:[^;]*line-through/u.test(style);
    let inner: Element = span;
    const doc = span.ownerDocument;
    for (const [on, tag] of [
      [bold, "strong"],
      [italic, "em"],
      [struck, "del"]
    ] as const) {
      if (!on) continue;
      const wrapper = doc.createElement(tag);
      while (inner.firstChild) wrapper.appendChild(inner.firstChild);
      inner.appendChild(wrapper);
      inner = wrapper;
    }
  }
}

/** Google Docs wraps the whole copy in `<b id="docs-internal-guid-…" style="font-weight:normal">`. */
function googleDocsWrapper(root: Element): void {
  for (const element of elements(root))
    if ((element.getAttribute("id") ?? "").startsWith("docs-internal-guid-")) unwrap(element);
}

/** Emphasis inside a heading adds nothing a heading does not say. */
function plainHeadings(root: Element): void {
  for (const heading of elements(root).filter((element) => /^h[1-6]$/u.test(name(element))))
    for (const inner of elements(heading))
      if (["strong", "b", "em", "i", "span"].includes(name(inner))) unwrap(inner);
}

/** An item that is one paragraph (Google Docs writes `<li><p role="presentation">`) is its text. */
function tightItems(root: Element): void {
  for (const item of elements(root).filter((element) => name(element) === "li")) {
    const blocks = Array.from(item.children).filter((child) => !isList(child));
    if (blocks.length === 1 && name(blocks[0]!) === "p") unwrap(blocks[0]!);
  }
}

/** Google Docs' checklist items carry their state as an attribute: it becomes the task marker. */
function checklistItems(root: Element): void {
  for (const item of elements(root).filter((element) => name(element) === "li")) {
    if (item.getAttribute("role") !== "checkbox") continue;
    const box = item.ownerDocument.createElement("input");
    box.setAttribute("type", "checkbox");
    if (item.getAttribute("aria-checked") === "true") box.setAttribute("checked", "");
    item.insertBefore(box, item.firstChild);
  }
}

const isList = (node: Node | null): node is Element =>
  node !== null && isElement(node) && (name(node) === "ul" || name(node) === "ol");

/**
 * Nested lists as Markdown needs them: a list written as the sibling of an item (Google Docs) moves
 * into that item, and a flat list whose items carry `aria-level` is nested by it.
 */
function nestLists(root: Element): void {
  for (const list of elements(root).filter(isList)) {
    const previous = list.previousElementSibling;
    if (isList(list.parentNode as Element | null) && previous && name(previous) === "li")
      previous.appendChild(list);
  }
  for (const list of elements(root).filter(isList)) {
    const items = Array.from(list.children).filter((child) => name(child) === "li");
    const levels = items.map((item) => Number(item.getAttribute("aria-level") ?? "1") || 1);
    const base = Math.min(...levels);
    if (levels.every((level) => level === base)) continue;
    const doc = list.ownerDocument;
    const stack: Array<{ list: Element; level: number }> = [{ list, level: base }];
    items.forEach((item, index) => {
      const level = levels[index]!;
      while (stack.length > 1 && stack.at(-1)!.level > level) stack.pop();
      if (level > stack.at(-1)!.level) {
        const parentItem = stack.at(-1)!.list.lastElementChild;
        if (parentItem && name(parentItem) === "li") {
          const nested = doc.createElement(name(list));
          parentItem.appendChild(nested);
          stack.push({ list: nested, level });
        }
      }
      stack.at(-1)!.list.appendChild(item);
    });
  }
}

/**
 * Word writes a list as paragraphs (`mso-list: l0 level2 lfo1`) with the bullet or number as text
 * in a span it marks `mso-list:Ignore`: consecutive list paragraphs become one nested list, ordered
 * when their marker is a number or a letter.
 */
function wordLists(root: Element): void {
  const levelOf = (element: Element): number | null => {
    const style = (element.getAttribute("style") ?? "").replace(/\s+/gu, " ");
    const match = /mso-list:\s*l\d+\s+level(\d+)/iu.exec(style);
    return match ? Number(match[1]) : null;
  };
  const orderedOf = (element: Element): boolean => {
    const marker = elements(element)
      .find((inner) =>
        (inner.getAttribute("style") ?? "")
          .replace(/\s+/gu, "")
          .toLowerCase()
          .includes("mso-list:ignore")
      )
      ?.textContent?.trim();
    return marker ? /^\(?[0-9a-z]{1,4}[.)]$/iu.test(marker) : false;
  };
  const paragraphs = elements(root).filter(
    (element) => name(element) === "p" && levelOf(element) !== null
  );
  const done = new Set<Element>();
  for (const first of paragraphs) {
    if (done.has(first)) continue;
    const run: Element[] = [];
    for (
      let node: Element | null = first;
      node && name(node) === "p" && levelOf(node) !== null;
      node = node.nextElementSibling
    )
      run.push(node);
    const doc = first.ownerDocument;
    const top = doc.createElement(orderedOf(first) ? "ol" : "ul");
    first.parentNode?.insertBefore(top, first);
    const stack: Array<{ list: Element; level: number }> = [{ list: top, level: levelOf(first)! }];
    for (const paragraph of run) {
      done.add(paragraph);
      const level = levelOf(paragraph)!;
      while (stack.length > 1 && stack.at(-1)!.level > level) stack.pop();
      if (level > stack.at(-1)!.level) {
        const parentItem = stack.at(-1)!.list.lastElementChild;
        const nested = doc.createElement(orderedOf(paragraph) ? "ol" : "ul");
        (parentItem ?? stack.at(-1)!.list).appendChild(nested);
        stack.push({ list: nested, level });
      }
      const item = doc.createElement("li");
      // The marker span goes (`styledSpans` drops it); the paragraph's text becomes the item.
      while (paragraph.firstChild) item.appendChild(paragraph.firstChild);
      stack.at(-1)!.list.appendChild(item);
      paragraph.remove();
    }
  }
}

/** The links the preview opens (`https?` only): any other address keeps its words, not its link. */
const safeHref = (href: string | null): string | null =>
  href && /^https?:/iu.test(href.trim()) ? href.trim() : null;

/**
 * A table inside a table's cell becomes its text (rows and cells separated by spaces): a Markdown
 * cell holds one line, and converting each nested level again from its cells cost 2^depth.
 */
function flattenNestedTables(root: Element): void {
  // The deepest first (a nested table follows its parent in document order): each one flattened
  // holds no table of its own any more.
  for (const table of elements(root)
    .filter((element) => name(element) === "table")
    .reverse()) {
    const cell = table.parentElement?.closest("td, th");
    if (!cell || !table.parentNode) continue;
    const text = Array.from(table.querySelectorAll("tr"))
      .map((row) =>
        Array.from(row.children)
          .map((inner) => (inner.textContent ?? "").replace(/\s+/gu, " ").trim())
          .filter(Boolean)
          .join(" ")
      )
      .filter(Boolean)
      .join(" ");
    table.replaceWith(table.ownerDocument.createTextNode(text));
  }
}

function createService(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "_",
    strongDelimiter: "**",
    br: ""
  });
  // What was pasted is kept as written: turndown's escaping would store `snake\_case \[1\]`, and
  // the preview unescapes nothing, so the person would see backslashes they never wrote.
  service.escape = (text: string) => text;
  service.addRule("strikethrough", {
    filter: ["del", "s", "strike"],
    replacement: (content) => (content.trim() ? `~~${content}~~` : content)
  });
  service.addRule("link", {
    filter: "a",
    replacement: (content, node) => {
      const href = safeHref(node.getAttribute("href"));
      const label = content.trim();
      if (!href || !label) return content;
      return `[${label}](${href.replace(/[()]/gu, (char) => encodeURIComponent(char))})`;
    }
  });
  service.addRule("taskBox", {
    filter: (node) =>
      name(node) === "input" && node.getAttribute("type")?.toLowerCase() === "checkbox",
    replacement: (_content, node) => (node.hasAttribute("checked") ? "[x] " : "[ ] ")
  });
  service.addRule("listItem", {
    filter: "li",
    replacement: (content, node) => {
      const parent = node.parentNode as Element | null;
      let prefix = "- ";
      if (parent && name(parent) === "ol") {
        const start = Number(parent.getAttribute("start") ?? "1") || 1;
        const index = Array.from(parent.children)
          .filter((child) => name(child) === "li")
          .indexOf(node);
        prefix = `${start + index}. `;
      }
      const body = content
        .replace(/^\n+/u, "")
        .replace(/\n+$/u, "\n")
        .replace(/\n(?!$)/gu, `\n${" ".repeat(prefix.length)}`);
      const last = node.nextElementSibling === null;
      return `${prefix}${body}${last || body.endsWith("\n") ? "" : "\n"}`;
    }
  });
  service.addRule("table", {
    filter: "table",
    replacement: (content, node) => {
      const rows = Array.from(node.querySelectorAll("tr")).filter(
        (row) => row.closest("table") === node
      );
      const cells = rows.map((row) =>
        Array.from(row.children)
          .filter((cell) => name(cell) === "td" || name(cell) === "th")
          .map((cell) => service.turndown(cell).replace(/\n+/gu, " ").replace(/\|/gu, "\\|").trim())
      );
      const width = Math.max(0, ...cells.map((row) => row.length));
      if (width === 0) return content;
      // One column is a layout table, not data: its cells read as paragraphs.
      if (width === 1) return `\n\n${cells.map((row) => row[0] ?? "").join("\n\n")}\n\n`;
      const line = (row: string[]) =>
        `| ${[...row, ...Array<string>(width - row.length).fill("")].join(" | ")} |`;
      return `\n\n${[
        line(cells[0]!),
        `| ${Array<string>(width).fill("---").join(" | ")} |`,
        ...cells.slice(1).map(line)
      ].join("\n")}\n\n`;
    }
  });
  return service;
}

let service: TurndownService | null = null;

/** Converts a clipboard's HTML; null when it holds no text worth keeping. */
export function htmlToMarkdown(html: string, parse: Parse = defaultParse): ConvertedPaste | null {
  const origin = pasteOrigin(html);
  // A clipboard holds a fragment more often than a document: it is read inside a body of its own.
  const doc = parse(
    /<body[\s>]/iu.test(html) ? html : `<!doctype html><html><body>${html}</body></html>`
  );
  const body = doc.body ?? doc.documentElement;
  if (!body) return null;
  clean(body);
  if (origin === "googleDocs") googleDocsWrapper(body);
  if (origin === "word") wordLists(body);
  styledSpans(body);
  tightItems(body);
  checklistItems(body);
  nestLists(body);
  plainHeadings(body);
  flattenNestedTables(body);
  service ??= createService();
  const markdown = service
    .turndown(body)
    .replace(/\u00a0/gu, " ")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/^(\s*(?:[-*+]|\d+[.)]) \[[ x]\]) +/gmu, "$1 ")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return markdown ? { markdown, origin } : null;
}
