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
  SquareCode,
  Strikethrough
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { ObjectLink, useObjectLinkContext } from "../../workspace/ObjectLink";
import { markdownObjectLinkSource, parseMarkdownObjectLink } from "../../workspace/ObjectLinkModel";

export type MarkdownEditorMode = "write" | "preview" | "split";

export function MarkdownEditor({
  id,
  value,
  onChange,
  t,
  label,
  required = false,
  minHeightClass = "min-h-80"
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  t: Translator;
  label: string;
  required?: boolean;
  minHeightClass?: string;
}) {
  const [mode, setMode] = useState<MarkdownEditorMode>("write");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0;

  function applyMarkdown(before: string, after = before, fallback = "text") {
    const element = textarea.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    const selection = value.slice(start, end) || fallback;
    const next = `${value.slice(0, start)}${before}${selection}${after}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(start + before.length, start + before.length + selection.length);
    });
  }

  function applyLinePrefix(prefix: string, fallback: string) {
    const element = textarea.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const selected = value.slice(lineStart, end) || fallback;
    const transformed = selected
      .split("\n")
      .map((line) => `${prefix}${line}`)
      .join("\n");
    onChange(`${value.slice(0, lineStart)}${transformed}${value.slice(end)}`);
    window.requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(lineStart + prefix.length, lineStart + transformed.length);
    });
  }

  function insertBlock(block: string) {
    const element = textarea.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    const leadingBreak = start > 0 && value[start - 1] !== "\n" ? "\n\n" : "";
    const trailingBreak = end < value.length && value[end] !== "\n" ? "\n\n" : "";
    const next = `${value.slice(0, start)}${leadingBreak}${block}${trailingBreak}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      element.focus();
      const cursor = start + leadingBreak.length + block.length;
      element.setSelectionRange(cursor, cursor);
    });
  }

  const modes: Array<{ id: MarkdownEditorMode; icon: typeof PencilLine }> = [
    { id: "write", icon: PencilLine },
    { id: "preview", icon: Eye },
    { id: "split", icon: Columns2 }
  ];
  const tools: Array<{
    key: MessageKey;
    icon: typeof Bold;
    action: () => void;
    divider?: boolean;
  }> = [
    {
      key: "markdown.toolbar.heading1",
      icon: Heading1,
      action: () => applyLinePrefix("# ", t("markdown.placeholders.heading"))
    },
    {
      key: "markdown.toolbar.heading2",
      icon: Heading2,
      action: () => applyLinePrefix("## ", t("markdown.placeholders.heading"))
    },
    {
      key: "markdown.toolbar.bold",
      icon: Bold,
      action: () => applyMarkdown("**", "**", t("markdown.placeholders.text"))
    },
    {
      key: "markdown.toolbar.italic",
      icon: Italic,
      action: () => applyMarkdown("_", "_", t("markdown.placeholders.text"))
    },
    {
      key: "markdown.toolbar.strikethrough",
      icon: Strikethrough,
      action: () => applyMarkdown("~~", "~~", t("markdown.placeholders.text"))
    },
    {
      key: "markdown.toolbar.link",
      icon: Link2,
      action: () => applyMarkdown("[", "](https://)", t("markdown.placeholders.link")),
      divider: true
    },
    {
      key: "markdown.toolbar.list",
      icon: List,
      action: () => applyLinePrefix("- ", t("markdown.placeholders.listItem"))
    },
    {
      key: "markdown.toolbar.orderedList",
      icon: ListOrdered,
      action: () => applyLinePrefix("1. ", t("markdown.placeholders.listItem"))
    },
    {
      key: "markdown.toolbar.checklist",
      icon: CheckSquare2,
      action: () => applyLinePrefix("- [ ] ", t("markdown.placeholders.listItem"))
    },
    {
      key: "markdown.toolbar.quote",
      icon: Quote,
      action: () => applyLinePrefix("> ", t("markdown.placeholders.quote")),
      divider: true
    },
    {
      key: "markdown.toolbar.code",
      icon: Code2,
      action: () => applyMarkdown("`", "`", t("markdown.placeholders.code"))
    },
    {
      key: "markdown.toolbar.codeBlock",
      // Its own glyph: two identical "</>" side by side told the two buttons apart by nothing.
      icon: SquareCode,
      action: () => insertBlock(`\`\`\`\n${t("markdown.placeholders.codeBlock")}\n\`\`\``)
    },
    { key: "markdown.toolbar.rule", icon: Minus, action: () => insertBlock("---"), divider: true }
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/70">
        <label
          htmlFor={id}
          className="px-1 text-sm font-semibold text-slate-700 dark:text-slate-200"
        >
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
              // and a ring, on the tokens; it was an inverted white block in dark (gate U2, the
              // interactions' first reading). The rest of this legacy editor is F6's (D32).
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition",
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
        <div className="flex flex-wrap gap-1 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
          {tools.map(({ key, icon: Icon, action, divider }) => (
            <Fragment key={key}>
              {divider ? (
                <span
                  className="mx-1 h-6 w-px self-center bg-slate-200 dark:bg-slate-700"
                  aria-hidden="true"
                />
              ) : null}
              <button
                type="button"
                title={t(key)}
                aria-label={t(key)}
                onClick={action}
                className="grid h-8 w-8 place-items-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-white"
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
            placeholder={t("markdown.placeholder")}
            spellCheck
            className={cn(
              minHeightClass,
              "w-full resize-y border-0 bg-white p-5 font-mono text-sm leading-7 text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-500 dark:bg-slate-950 dark:text-slate-100",
              mode === "split" && "border-r border-slate-200 dark:border-slate-800"
            )}
          />
        ) : null}
        {mode !== "write" ? (
          <div
            className={cn(minHeightClass, "overflow-auto bg-white p-5 dark:bg-slate-950")}
            aria-label={t("markdown.previewLabel")}
          >
            <MarkdownPreview markdown={value} emptyLabel={t("markdown.emptyPreview")} />
          </div>
        ) : null}
      </div>
      <div className="flex justify-between border-t border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800">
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
  compact = false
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
}) {
  const blocks = parseBlocks(markdown);
  if (blocks.length === 0) return <p className="text-sm italic text-slate-400">{emptyLabel}</p>;
  const cited =
    highlight && highlight.end > highlight.start
      ? blocks.map((block) => block.start < highlight.end && block.end > highlight.start)
      : [];
  // Consecutive blocks of the cited range read as one passage: they share a single highlight.
  const nodes: ReactNode[] = [];
  let anchored = false;
  for (let index = 0; index < blocks.length;) {
    if (!cited[index]) {
      nodes.push(renderBlock(blocks[index]!, index, reference, compact));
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
    nodes.push(
      <div
        key={`cited-${index}`}
        id={anchored ? undefined : highlight?.id}
        tabIndex={anchored ? undefined : -1}
        data-cited-passage="true"
        className={cn(
          "grid min-w-0 scroll-mt-14 scroll-mb-6 gap-4 border-l-2 border-accent",
          "py-1 pr-0 pl-4 outline-none"
        )}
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
          .map((block, offset) => renderBlock(block, index + offset, reference, compact))}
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
          : "grid gap-4 font-reading text-reading text-slate-700 dark:text-slate-200"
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
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "rule" }
  | { type: "table"; align: TableAlign[]; header: string[]; rows: string[][] }
) & {
  /** Offsets of the block in the Markdown source, so a SourceSpan can be located in it. */
  start: number;
  end: number;
};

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
  const flushParagraph = () => {
    const text = paragraph
      .join("\n")
      .replace(/<!--[\s\S]*?-->/gu, "")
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
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      blocks.push({ type: "quote", text: quote[1]!, start, end });
      continue;
    }
    const list = line.match(/^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/);
    if (list) {
      flushParagraph();
      const ordered = Boolean(list[1]);
      const previous = blocks.at(-1);
      if (previous?.type === "list" && previous.ordered === ordered) {
        previous.items.push(list[2]!);
        previous.end = end;
      } else blocks.push({ type: "list", ordered, items: [list[2]!], start, end });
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

function renderBlock(
  block: MarkdownBlock,
  key: number,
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
          "font-semibold tracking-tight text-slate-950 dark:text-white",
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
        className="border-l-4 border-cyan-400 bg-cyan-50/70 py-2 pl-4 pr-3 italic dark:bg-cyan-950/30"
      >
        {renderInline(block.text, reference)}
      </blockquote>
    );
  if (block.type === "code")
    return (
      <pre
        key={key}
        className="overflow-auto rounded-xl bg-slate-950 p-4 text-sm leading-6 text-slate-100"
      >
        <code>{block.text}</code>
      </pre>
    );
  if (block.type === "rule")
    return <hr key={key} className="border-slate-200 dark:border-slate-800" />;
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
    return (
      <div key={key} className="max-w-full overflow-x-auto" data-markdown-table="">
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
  }
  const Tag = block.ordered ? "ol" : "ul";
  const checklist = !block.ordered && block.items.every((item) => /^\[[ xX]\]\s+/.test(item));
  return (
    <Tag
      key={key}
      className={cn(
        "grid gap-1",
        checklist ? "list-none pl-0" : "pl-6",
        !checklist && (block.ordered ? "list-decimal" : "list-disc")
      )}
    >
      {block.items.map((item, itemIndex) => {
        const task = item.match(/^\[([ xX])\]\s+(.+)$/);
        return (
          <li key={itemIndex} className={cn(task && "flex items-start gap-2")}>
            {task ? (
              <>
                <input
                  type="checkbox"
                  checked={task[1]!.toLowerCase() === "x"}
                  readOnly
                  tabIndex={-1}
                  className="mt-1.5 accent-cyan-700"
                />
                {renderInline(task[2]!, reference)}
              </>
            ) : (
              renderInline(item, reference)
            )}
          </li>
        );
      })}
    </Tag>
  );
}

/**
 * What one line of Markdown splits into. Order matters: an object link comes before a bare citation
 * `[1]`, which would otherwise take the link's text and leave its address behind.
 */
const inlineTokens = new RegExp(
  `(${[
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
    const objectLink = token.startsWith("[") ? parseMarkdownObjectLink(token) : null;
    if (objectLink) return <MarkdownObjectLink key={index} {...objectLink} />;
    if (token.startsWith("`") && token.endsWith("`"))
      return (
        <code
          key={index}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-slate-800"
        >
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
          className="text-cyan-700 underline underline-offset-2 dark:text-cyan-300"
        >
          {link[1]}
        </a>
      );
    return <Fragment key={index}>{token}</Fragment>;
  });
}
