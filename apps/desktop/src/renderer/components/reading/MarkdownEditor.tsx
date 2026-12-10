import { Fragment, useRef, useState, type ReactNode } from "react";
import {
  Bold,
  CheckSquare2,
  Code2,
  Columns2,
  Eye,
  Heading1,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PencilLine,
  Quote,
  ScanText,
  Sparkles,
  SquareCode,
  Strikethrough
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import {
  AssetImage,
  codeBlockClass,
  DisplayMath,
  readingTranslator,
  WithOriginal,
  type OriginalCrop
} from "./MarkdownAssets";
import { ObjectLink, useObjectLinkContext } from "../../workspace/ObjectLink";
import { markdownObjectLinkSource, parseMarkdownObjectLink } from "../../workspace/ObjectLinkModel";
import {
  useEditorKeys,
  type EditorAction,
  type PasteReport
} from "../../workspace/panels/import/composer/use-editor-keys";

export type MarkdownEditorMode = "write" | "preview" | "split";

/**
 * The Markdown editor of the forms outside the import (the Obsidian card's editorial text). Its keys
 * and toolbar are the composer's (D46): ⌘B, ⌘I, ⌘⇧K, list continuation and one insertion helper
 * that keeps the native undo. Paste stays plain unless `convertPaste` is set (the composer and the
 * source edit set it; the Obsidian card keeps plain paste).
 */
export function MarkdownEditor({
  id,
  value,
  onChange,
  t,
  label,
  required = false,
  minHeightClass = "min-h-80",
  convertPaste = false,
  onPasted
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  t: Translator;
  label: string;
  required?: boolean;
  minHeightClass?: string;
  convertPaste?: boolean;
  onPasted?: (report: PasteReport) => void;
}) {
  const [mode, setMode] = useState<MarkdownEditorMode>("write");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const keys = useEditorKeys({
    area: textarea,
    t,
    value,
    onChange,
    convertPaste,
    ...(onPasted ? { onPasted } : {})
  });
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0;

  const modes: Array<{ id: MarkdownEditorMode; icon: typeof PencilLine }> = [
    { id: "write", icon: PencilLine },
    { id: "preview", icon: Eye },
    { id: "split", icon: Columns2 }
  ];
  const tools: Array<{
    key: MessageKey;
    icon: typeof Bold;
    action: EditorAction;
    divider?: boolean;
  }> = [
    { key: "markdown.toolbar.heading1", icon: Heading1, action: "heading1" },
    { key: "markdown.toolbar.heading2", icon: Heading2, action: "heading2" },
    { key: "markdown.toolbar.bold", icon: Bold, action: "bold" },
    { key: "markdown.toolbar.italic", icon: Italic, action: "italic" },
    { key: "markdown.toolbar.strikethrough", icon: Strikethrough, action: "strikethrough" },
    { key: "markdown.toolbar.link", icon: Link2, action: "link", divider: true },
    { key: "markdown.toolbar.list", icon: List, action: "list" },
    { key: "markdown.toolbar.orderedList", icon: ListOrdered, action: "orderedList" },
    { key: "markdown.toolbar.checklist", icon: CheckSquare2, action: "checklist" },
    { key: "markdown.toolbar.quote", icon: Quote, action: "quote", divider: true },
    { key: "markdown.toolbar.code", icon: Code2, action: "code" },
    // Its own glyph: two identical "</>" side by side told the two buttons apart by nothing.
    { key: "markdown.toolbar.codeBlock", icon: SquareCode, action: "codeBlock" },
    { key: "markdown.toolbar.rule", icon: Minus, action: "rule", divider: true }
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-soft px-3 py-2">
        <label htmlFor={id} className="px-1 text-sm font-semibold text-foreground">
          {label}
          {required ? " *" : ""}
        </label>
        <div
          className="flex rounded-lg border border-border-strong bg-surface p-0.5"
          role="tablist"
          aria-label={t("markdown.modeLabel")}
        >
          {modes.map(({ id: item, icon: Icon }) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={mode === item}
              onClick={() => setMode(item)}
              // The segmented control's pressed segment (design record 5.11): soft fill, semibold
              // and a ring, on the tokens.
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition focus-ring",
                mode === item
                  ? "bg-soft font-semibold text-foreground [box-shadow:0_0_0_1px_var(--border-strong)]"
                  : "font-medium text-secondary-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`markdown.modes.${item}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      {mode !== "preview" ? (
        <div className="flex flex-wrap gap-1 border-b border-border px-3 py-2">
          {tools.map(({ key, icon: Icon, action, divider }) => (
            <Fragment key={key}>
              {divider ? (
                <span className="mx-1 h-6 w-px self-center bg-border" aria-hidden="true" />
              ) : null}
              <button
                type="button"
                title={t(key)}
                aria-label={t(key)}
                onClick={() => keys.run(action)}
                className="grid h-8 w-8 place-items-center rounded-md text-secondary-foreground transition hover:bg-surface-hover hover:text-foreground focus-ring"
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
      <div className={cn("grid", mode === "split" && "lg:grid-cols-2")}>
        {mode !== "preview" ? (
          <textarea
            ref={textarea}
            id={id}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={keys.onKeyDown}
            onPaste={keys.onPaste}
            placeholder={t("markdown.placeholder")}
            spellCheck
            className={cn(
              minHeightClass,
              "w-full resize-y border-0 bg-surface p-5 font-mono text-sm leading-7 text-foreground outline-none focus-ring-inset",
              mode === "split" && "border-r border-border"
            )}
          />
        ) : null}
        {mode !== "write" ? (
          <div
            className={cn(minHeightClass, "overflow-auto bg-surface p-5")}
            aria-label={t("markdown.previewLabel")}
          >
            <MarkdownPreview markdown={value} emptyLabel={t("markdown.emptyPreview")} />
          </div>
        ) : null}
      </div>
      <div className="flex justify-between border-t border-border px-4 py-2 text-xs text-secondary-foreground">
        <span>{t("markdown.markdownSupported")}</span>
        <span>
          {t("markdown.stats", { values: { words: wordCount, characters: value.length } })}
        </span>
      </div>
    </div>
  );
}

/** A range of the Markdown source to show as cited; `id` marks the first block it touches. */
export interface MarkdownHighlight {
  start: number;
  end: number;
  id: string;
  /** A quiet caption at the top of the passage that says why it is marked ("Trecho citado"). */
  label?: ReactNode;
  /**
   * A band above the ruled passage, outside its accent rule (where a landing says which citation of
   * which Question opened it); it is inside the landing's target, so the landing starts at it.
   */
  band?: ReactNode;
}

/** Whether a Markdown text shows anything to read (a lone "<!-- image -->" marker does not). */
export function markdownHasText(markdown: string): boolean {
  return parseBlocks(markdown).length > 0;
}

export function MarkdownPreview({
  markdown,
  emptyLabel,
  reference,
  highlight,
  compact = false,
  t
}: {
  markdown: string;
  emptyLabel: string;
  reference?: ((token: string) => ReactNode) | undefined;
  highlight?: MarkdownHighlight | undefined;
  /**
   * A small card of a list (the Source page's passages): sans text-sm, and a heading reads as a
   * semibold line of the same size, never a display heading inside a card.
   */
  compact?: boolean;
  /** For the words of the images and formulas; the interface language when left out. */
  t?: Translator | undefined;
}) {
  const labels = t ?? readingTranslator();
  const blocks = parseBlocks(markdown);
  if (blocks.length === 0)
    return <p className="text-sm italic text-muted-foreground">{emptyLabel}</p>;
  const cited =
    highlight && highlight.end > highlight.start
      ? blocks.map((block) => block.start < highlight.end && block.end > highlight.start)
      : [];
  // Consecutive blocks of the cited range read as one passage: they share a single highlight.
  const nodes: ReactNode[] = [];
  let anchored = false;
  for (let index = 0; index < blocks.length;) {
    if (!cited[index]) {
      nodes.push(renderBlock(blocks[index]!, index, labels, reference, compact));
      index += 1;
      continue;
    }
    let last = index;
    while (cited[last + 1]) last += 1;
    // The passage keeps to the text column (no bleed past a sticky ribbon above it): the accent
    // bar of the current item and its caption, with no fill. A cited passage is a whole stored
    // chunk, often thirty lines; the selection tint is the `<mark>` of a cited phrase (design
    // record 4.1), and painted over a chunk it was the loudest thing on screen (gate U2, the
    // interactions' first reading). Room above it lets a landing show its first line below the
    // ribbon. The landing focuses it for a screen reader; it is no control (never reached by
    // Tab), so it draws no focus ring: with one, it read as a loud ringed block (gate U2 b, 41).
    // The wrapper is the landing's target (its id, the one tab stop for a screen reader, the margin
    // that keeps the landing below the ribbon) and holds an optional `band` above the ruled passage,
    // outside its accent rule, so a note about the landing never reads as the source's own text.
    nodes.push(
      <div
        key={`cited-${index}`}
        id={anchored ? undefined : highlight?.id}
        tabIndex={anchored ? undefined : -1}
        data-cited-passage="true"
        className="grid min-w-0 scroll-mt-14 scroll-mb-6 gap-3 outline-none"
      >
        {highlight?.band && !anchored ? highlight.band : null}
        <div
          data-cited-rule=""
          className={cn("grid min-w-0 gap-4 border-l-2 border-accent", "py-1 pr-0 pl-4")}
        >
          {highlight?.label && !anchored ? (
            <p
              data-cited-label=""
              className="m-0 -mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-xs leading-5 font-medium text-secondary-foreground"
            >
              {highlight.label}
            </p>
          ) : null}
          {blocks
            .slice(index, last + 1)
            .map((block, offset) => renderBlock(block, index + offset, labels, reference, compact))}
        </div>
      </div>
    );
    anchored = true;
    index = last + 1;
  }
  return (
    <div
      className={
        compact
          ? "grid gap-2 font-sans text-sm leading-6 text-foreground"
          : "grid gap-4 font-reading text-reading text-foreground"
      }
    >
      {nodes}
    </div>
  );
}

type MarkdownBlock = (
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "list"; list: ListNode }
  | { type: "rule" }
  | {
      type: "table";
      align: TableAlign[];
      header: string[];
      rows: string[][];
      /** The crop of the table that follows it in the Markdown, shown on request. */
      original?: OriginalCrop;
    }
  /** A stored image on a line of its own (`![alt](memora-asset:<id>)`). */
  | { type: "image"; assetId: string; alt: string; original: boolean }
  /** A display formula: LaTeX between `$$`, on one line or on lines of its own. */
  | { type: "math"; tex: string; original?: OriginalCrop }
  /**
   * A picture's note (figure notes, F7): an AI description or the text read inside it, written as
   * an Obsidian callout (`> [!figure-description] title` and its `>` lines) after the picture.
   */
  | { type: "figureNote"; kind: "description" | "text"; title: string; paragraphs: string[] }
) & {
  /** Offsets of the block in the Markdown source, so a SourceSpan can be located in it. */
  start: number;
  end: number;
};

/** A list and its items, each with its own nested list (D46 "Preview": nested lists, task items). */
interface ListNode {
  ordered: boolean;
  start: number;
  items: ListItemNode[];
}

interface ListItemNode {
  text: string;
  /** A task item's state; null for a plain item. */
  done: boolean | null;
  children: ListNode | null;
}

const listLinePattern = /^([ \t]*)(?:(\d{1,9})[.)]|[-*+])\s+(.+)$/u;

/** A list line's indent in columns (a tab is four). */
const indentWidth = (indent: string) => indent.replace(/\t/gu, "    ").length;

/**
 * The list that starts at `index`: every list line after it, at any indent, nested by indent; a
 * blank line between items keeps the list going, an indented line goes on its item's text, and a
 * top-level item of the other kind (numbered after bullets) starts the next list.
 */
function readList(
  lines: Array<{ text: string; start: number }>,
  index: number
): { list: ListNode; last: number } {
  const first = listLinePattern.exec(lines[index]!.text)!;
  const base = indentWidth(first[1] ?? "");
  const root: ListNode = {
    ordered: Boolean(first[2]),
    start: first[2] ? Number(first[2]) : 1,
    items: []
  };
  const stack: Array<{ indent: number; list: ListNode }> = [{ indent: base, list: root }];
  let last = index;
  for (let at = index; at < lines.length; at += 1) {
    const line = lines[at]!.text;
    const match = listLinePattern.exec(line);
    if (!match) {
      const lastItem = stack.at(-1)!.list.items.at(-1);
      if (!line.trim()) {
        let next = at + 1;
        while (next < lines.length && !lines[next]!.text.trim()) next += 1;
        if (next < lines.length && listLinePattern.test(lines[next]!.text)) {
          at = next - 1;
          continue;
        }
        break;
      }
      if (/^[ \t]{2,}\S/u.test(line) && lastItem) {
        lastItem.text = `${lastItem.text} ${line.trim()}`;
        last = at;
        continue;
      }
      break;
    }
    const indent = indentWidth(match[1] ?? "");
    const ordered = Boolean(match[2]);
    if (indent <= base && ordered !== root.ordered) break;
    while (stack.length > 1 && indent < stack.at(-1)!.indent) stack.pop();
    let top = stack.at(-1)!;
    const parent = top.list.items.at(-1);
    if (indent > top.indent && parent) {
      parent.children ??= {
        ordered,
        start: match[2] ? Number(match[2]) : 1,
        items: []
      };
      stack.push({ indent, list: parent.children });
      top = stack.at(-1)!;
    }
    const task = /^\[([ xX])\]\s+(.*)$/u.exec(match[3]!);
    top.list.items.push({
      text: task ? task[2]! : match[3]!,
      done: task ? task[1]!.toLowerCase() === "x" : null,
      children: null
    });
    last = at;
  }
  return { list: root, last };
}

function splitLines(markdown: string): Array<{ text: string; start: number }> {
  const lines: Array<{ text: string; start: number }> = [];
  const separator = /\r\n?|\n/g;
  let start = 0;
  for (let match = separator.exec(markdown); match; match = separator.exec(markdown)) {
    lines.push({ text: markdown.slice(start, match.index), start });
    start = match.index + match[0].length;
  }
  lines.push({ text: markdown.slice(start), start });
  return lines;
}

type TableAlign = "left" | "center" | "right" | null;

/** The cells of one GFM table row: the outer pipes dropped, `\|` kept as a pipe inside a cell. */
function tableCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/u).map((cell) => cell.trim().replace(/\\\|/gu, "|"));
}

/** A GFM delimiter row (`|---|:--:|`): the alignment of each column, or null when it is not one. */
function tableDelimiter(line: string): TableAlign[] | null {
  if (!line.includes("-") || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/u.test(line))
    return null;
  return tableCells(line).map((cell) =>
    cell.startsWith(":") && cell.endsWith(":")
      ? "center"
      : cell.endsWith(":")
        ? "right"
        : cell.startsWith(":")
          ? "left"
          : null
  );
}

/** A line that is only a stored image: its alt text, its id and its title ("original" for a crop). */
/** A figure note's first line; group 1 is its kind, group 2 the title written in the text. */
const figureNoteLine = /^> \[!figure-(description|text)\][ \t]*(.*)$/u;
const assetImageLine = /^\s*!\[([^\]]*)\]\(memora-asset:([0-9a-fA-F-]{36})(?:\s+"([^"]*)")?\)\s*$/u;
/** A line that is only an image of any other address: never drawn, only its alt text is read. */
const otherImageLine = /^\s*!\[([^\]]*)\]\([^)]*\)\s*$/u;

function parseBlocks(markdown: string): MarkdownBlock[] {
  const lines = splitLines(markdown);
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let paragraphStart = 0;
  let paragraphEnd = 0;
  let code: string[] | null = null;
  let codeStart = 0;
  /** Inside an HTML comment that spans lines: nothing of it is shown. */
  let comment = false;
  /**
   * The number of blocks when the last HTML comment was seen: an "original" crop belongs to the
   * table or formula right before it, never across a comment (an unread formula's marker).
   */
  let commentAt = -1;
  const flushParagraph = () => {
    const text = paragraph
      .join("\n")
      .replace(/<!--[\s\S]*?-->/gu, "")
      // An image of another address with no alt text leaves nothing to read.
      .replace(/!\[\s*\]\([^)]*\)/gu, "")
      .trim();
    if (text) blocks.push({ type: "paragraph", text, start: paragraphStart, end: paragraphEnd });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const { text: line, start } = lines[index] ?? { text: "", start: markdown.length };
    const end = start + line.length;
    if (comment) {
      if (line.includes("-->")) comment = false;
      continue;
    }
    // An HTML comment (a converter's "<!-- image -->" marker) is markup, never reading text.
    if (!code && /^\s*<!--/u.test(line)) {
      flushParagraph();
      commentAt = blocks.length;
      const rest = line.slice(line.indexOf("<!--") + 4);
      if (!rest.includes("-->")) comment = true;
      else if (rest.slice(rest.indexOf("-->") + 3).trim() !== "") {
        // Text after the comment on the same line still reads.
        if (paragraph.length === 0) paragraphStart = start;
        paragraph.push(rest.slice(rest.indexOf("-->") + 3).trim());
        paragraphEnd = end;
      }
      continue;
    }
    // A GFM table: a row of cells over a delimiter row, then every following row with a pipe.
    const align = !code && line.includes("|") ? tableDelimiter(lines[index + 1]?.text ?? "") : null;
    if (align) {
      flushParagraph();
      const header = tableCells(line);
      const rows: string[][] = [];
      let last = index + 1;
      while (lines[last + 1] && lines[last + 1]!.text.includes("|") && lines[last + 1]!.text.trim())
        rows.push(tableCells(lines[++last]!.text));
      const lastLine = lines[last]!;
      blocks.push({
        type: "table",
        align,
        header,
        rows,
        start,
        end: lastLine.start + lastLine.text.length
      });
      index = last;
      continue;
    }
    if (line.trim().startsWith("```")) {
      if (code) {
        blocks.push({ type: "code", text: code.join("\n"), start: codeStart, end });
        code = null;
      } else {
        flushParagraph();
        code = [];
        codeStart = start;
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const image = assetImageLine.exec(line);
    if (image) {
      flushParagraph();
      const crop = { assetId: image[2]!, alt: image[1]! };
      const original = image[3] === "original";
      const previous = blocks.at(-1);
      if (
        original &&
        (previous?.type === "table" || previous?.type === "math") &&
        !previous.original &&
        commentAt !== blocks.length
      ) {
        // The crop of the table or formula before it: it goes under that block, not in the text.
        previous.original = crop;
        previous.end = end;
      } else blocks.push({ type: "image", ...crop, original, start, end });
      continue;
    }
    const otherImage = otherImageLine.exec(line);
    if (otherImage && !otherImage[1]!.trim()) {
      flushParagraph();
      continue;
    }
    const displayMath = displayMathAt(lines, index);
    if (displayMath) {
      flushParagraph();
      blocks.push({
        type: "math",
        tex: displayMath.tex,
        start,
        end: displayMath.end
      });
      index = displayMath.last;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]!, start, end });
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushParagraph();
      blocks.push({ type: "rule", start, end });
      continue;
    }
    const figureNote = figureNoteLine.exec(line);
    if (figureNote) {
      flushParagraph();
      const body: string[] = [];
      let last = index;
      while (last + 1 < lines.length && /^>/u.test(lines[last + 1]!.text)) {
        last += 1;
        body.push(lines[last]!.text.replace(/^>\s?/u, ""));
      }
      const lastLine = lines[last]!;
      blocks.push({
        type: "figureNote",
        kind: figureNote[1] === "description" ? "description" : "text",
        title: figureNote[2]!.trim(),
        paragraphs: body
          .join("\n")
          .split(/\n\s*\n/u)
          .map((paragraph) => paragraph.replace(/\s+/gu, " ").trim())
          .filter(Boolean),
        start,
        end: lastLine.start + lastLine.text.length
      });
      index = last;
      continue;
    }
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      blocks.push({ type: "quote", text: quote[1]!, start, end });
      continue;
    }
    if (listLinePattern.test(line)) {
      flushParagraph();
      const { list, last } = readList(lines, index);
      const lastLine = lines[last]!;
      blocks.push({ type: "list", list, start, end: lastLine.start + lastLine.text.length });
      index = last;
      continue;
    }
    if (!line.trim()) flushParagraph();
    else {
      if (paragraph.length === 0) paragraphStart = start;
      paragraph.push(line);
      paragraphEnd = end;
    }
  }
  if (code)
    blocks.push({ type: "code", text: code.join("\n"), start: codeStart, end: markdown.length });
  flushParagraph();
  return blocks;
}

/**
 * The display formula that starts at `index`: `$$\frac{a}{b}$$` on one line, or a block whose first
 * and last lines are `$$` alone. A formula with nothing in it, and an opening `$$` that is never
 * closed, are no formula (the line reads as text).
 */
function displayMathAt(
  lines: Array<{ text: string; start: number }>,
  index: number
): { tex: string; last: number; end: number } | null {
  const first = lines[index]!;
  const trimmed = first.text.trim();
  if (!trimmed.startsWith("$$")) return null;
  if (trimmed.length > 4 && trimmed.endsWith("$$")) {
    const tex = trimmed.slice(2, -2).trim();
    return tex ? { tex, last: index, end: first.start + first.text.length } : null;
  }
  if (trimmed !== "$$") return null;
  for (let at = index + 1; at < lines.length; at += 1) {
    if (lines[at]!.text.trim() !== "$$") continue;
    const tex = lines
      .slice(index + 1, at)
      .map((line) => line.text)
      .join("\n")
      .trim();
    return tex ? { tex, last: at, end: lines[at]!.start + lines[at]!.text.length } : null;
  }
  return null;
}

function renderBlock(
  block: MarkdownBlock,
  key: number,
  t: Translator,
  reference?: ((token: string) => ReactNode) | undefined,
  compact = false
): ReactNode {
  if (block.type === "heading") {
    const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    if (compact)
      return (
        <Tag key={key} className="m-0 text-sm leading-6 font-semibold text-foreground">
          {renderInline(block.text, reference)}
        </Tag>
      );
    return (
      <Tag
        key={key}
        className={cn(
          "font-semibold tracking-tight text-foreground",
          block.level === 1
            ? "text-3xl"
            : block.level === 2
              ? "text-2xl"
              : block.level === 3
                ? "text-xl"
                : "text-lg"
        )}
      >
        {renderInline(block.text, reference)}
      </Tag>
    );
  }
  if (block.type === "paragraph")
    return (
      <p key={key} className="whitespace-pre-wrap">
        {renderInline(block.text, reference)}
      </p>
    );
  if (block.type === "quote")
    return (
      <blockquote
        key={key}
        className="border-l-2 border-border-strong py-1 pl-4 pr-3 text-secondary-foreground italic"
      >
        {renderInline(block.text, reference)}
      </blockquote>
    );
  if (block.type === "code")
    return (
      <pre key={key} className={codeBlockClass}>
        <code>{block.text}</code>
      </pre>
    );
  if (block.type === "image")
    return (
      <AssetImage
        key={key}
        assetId={block.assetId}
        alt={block.alt}
        original={block.original}
        compact={compact}
        t={t}
      />
    );
  if (block.type === "math")
    return (
      <WithOriginal key={key} original={block.original} compact={compact} t={t}>
        <DisplayMath tex={block.tex} />
      </WithOriginal>
    );
  if (block.type === "figureNote") {
    const described = block.kind === "description";
    const Icon = described ? Sparkles : ScanText;
    const label = t(described ? "markdown.asset.figureDescription" : "markdown.asset.figureText");
    return (
      <aside
        key={key}
        data-figure-note={block.kind}
        aria-label={label}
        className={cn(
          "grid min-w-0 gap-1.5 rounded-lg bg-soft font-sans text-secondary-foreground",
          compact ? "px-2.5 py-2 text-xs leading-5" : "px-3 py-2.5 text-sm leading-6"
        )}
      >
        <p className="m-0 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          {label}
        </p>
        {block.paragraphs.map((paragraph, index) => (
          <p key={index} className="m-0">
            {renderInline(paragraph, reference)}
          </p>
        ))}
      </aside>
    );
  }
  if (block.type === "rule") return <hr key={key} className="border-border" />;
  if (block.type === "table") {
    // A column of numbers with no stated alignment lines its digits up on the right.
    const numeric = block.header.map(
      (_, column) =>
        block.rows.some((row) => (row[column] ?? "") !== "") &&
        block.rows.every((row) => /^$|^[-+−]?[\d.,]+\s?%?$/u.test(row[column] ?? ""))
    );
    const alignClass = (column: number) =>
      block.align[column] === "center"
        ? "text-center"
        : block.align[column] === "right" || (block.align[column] === null && numeric[column])
          ? "text-right"
          : "text-left";
    // A wide table scrolls inside the reading measure; the page never scrolls sideways.
    const table = (
      <div className="max-w-full overflow-x-auto" data-markdown-table="">
        <table className="w-max min-w-full border-collapse font-sans text-sm leading-5 tabular-nums">
          <thead>
            <tr className="border-b border-border-strong">
              {block.header.map((cell, column) => (
                <th
                  key={column}
                  scope="col"
                  className={cn(
                    "px-2 py-1.5 align-bottom font-semibold text-foreground",
                    alignClass(column)
                  )}
                >
                  {renderInline(cell, reference)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border last:border-b-0">
                {block.header.map((_, column) => (
                  <td
                    key={column}
                    className={cn("px-2 py-1 align-top text-foreground", alignClass(column))}
                  >
                    {renderInline(row[column] ?? "", reference)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    return (
      <WithOriginal key={key} original={block.original} compact={compact} t={t}>
        {table}
      </WithOriginal>
    );
  }
  return renderList(block.list, key, reference, 0);
}

/**
 * A list as it nests: each item's own list under its text, task items with a read-only check (its
 * state is the checkbox's, which a screen reader announces), the numbering from the first number.
 */
function renderList(
  list: ListNode,
  key: number,
  reference: ((token: string) => ReactNode) | undefined,
  depth: number
): ReactNode {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag
      key={key}
      {...(list.ordered && list.start !== 1 ? { start: list.start } : {})}
      className={cn(
        "grid gap-1 pl-6",
        list.ordered ? "list-decimal" : depth % 2 === 0 ? "list-disc" : "list-[circle]",
        depth > 0 && "mt-1"
      )}
    >
      {list.items.map((item, itemIndex) => (
        <li
          key={itemIndex}
          data-task={item.done === null ? undefined : item.done ? "done" : "open"}
          {...(item.done === null ? {} : { className: "-ml-6 list-none" })}
        >
          {item.done === null ? (
            renderInline(item.text, reference)
          ) : (
            <span className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={item.done}
                readOnly
                disabled
                tabIndex={-1}
                className="mt-[0.4em] size-4 shrink-0 accent-accent"
              />
              <span {...(item.done ? { className: "text-secondary-foreground" } : {})}>
                {renderInline(item.text, reference)}
              </span>
            </span>
          )}
          {item.children ? renderList(item.children, itemIndex, reference, depth + 1) : null}
        </li>
      ))}
    </Tag>
  );
}

/**
 * What one line of Markdown splits into. Order matters: an object link comes before a bare citation
 * `[1]`, which would otherwise take the link's text and leave its address behind.
 */
const inlineTokens = new RegExp(
  `(${[
    // An image: only its alt text is read, whatever its address (a link to a remote image is never
    // loaded; a stored image is a block of its own, on its own line).
    String.raw`!\[[^\]]*\]\([^)]*\)`,
    String.raw`\[[^\]]+\]\(memora:(?:page|source|atomic_note|entity)\/[0-9a-f-]{36}\)`,
    markdownObjectLinkSource,
    String.raw`\[(?:e)?[1-9][0-9]{0,3}\]`,
    "`[^`]+`",
    String.raw`\*\*[^*]+\*\*`,
    "__[^_]+__",
    "~~[^~]+~~",
    String.raw`\*[^*]+\*`,
    "_[^_]+_",
    String.raw`\[[^\]]+\]\(https?:\/\/[^)]+\)`
  ].join("|")})`,
  "g"
);

/**
 * `[text](memora://…)` is an object link: it opens the object beside the panel that holds the text
 * and shows the hover card. Outside a panel (no one to open it) it is its text, never a dead link.
 */
function MarkdownObjectLink({ label, address }: { label: string; address: string }) {
  const context = useObjectLinkContext();
  if (!context) return <>{label}</>;
  return <ObjectLink address={address}>{label}</ObjectLink>;
}

function renderInline(
  text: string,
  reference?: ((token: string) => ReactNode) | undefined
): ReactNode[] {
  const tokens = text.split(inlineTokens);
  return tokens.map((token, index) => {
    const resolved = reference?.(token);
    if (resolved !== undefined && resolved !== null)
      return <Fragment key={index}>{resolved}</Fragment>;
    const image = /^!\[([^\]]*)\]\(/u.exec(token);
    if (image) return <Fragment key={index}>{image[1]}</Fragment>;
    const objectLink = token.startsWith("[") ? parseMarkdownObjectLink(token) : null;
    if (objectLink) return <MarkdownObjectLink key={index} {...objectLink} />;
    if (token.startsWith("`") && token.endsWith("`"))
      return (
        <code key={index} className="rounded bg-soft px-1.5 py-0.5 font-mono text-[0.9em]">
          {token.slice(1, -1)}
        </code>
      );
    if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    )
      return <strong key={index}>{token.slice(2, -2)}</strong>;
    if (token.startsWith("~~") && token.endsWith("~~"))
      return <del key={index}>{token.slice(2, -2)}</del>;
    if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    )
      return <em key={index}>{token.slice(1, -1)}</em>;
    const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link)
      return (
        <a
          key={index}
          href={link[2]}
          target="_blank"
          rel="noreferrer"
          className="text-accent underline underline-offset-2 hover:text-accent-hover"
        >
          {link[1]}
        </a>
      );
    return <Fragment key={index}>{token}</Fragment>;
  });
}
