import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Bold,
  CheckSquare2,
  Code2,
  Heading1,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  SquareCode,
  Strikethrough,
  type LucideIcon
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { MarkdownPreview } from "../../../components/reading/MarkdownEditor";

type Tool = { key: MessageKey; icon: LucideIcon; divider?: boolean; run: (edit: Editing) => void };

interface Editing {
  wrap: (before: string, after: string, fallback: string) => void;
  prefix: (prefix: string, fallback: string) => void;
  block: (block: string) => void;
}

const tools = (t: Translator): Tool[] => [
  {
    key: "markdown.toolbar.heading1",
    icon: Heading1,
    run: (edit) => edit.prefix("# ", t("markdown.placeholders.heading"))
  },
  {
    key: "markdown.toolbar.heading2",
    icon: Heading2,
    run: (edit) => edit.prefix("## ", t("markdown.placeholders.heading"))
  },
  {
    key: "markdown.toolbar.bold",
    icon: Bold,
    run: (edit) => edit.wrap("**", "**", t("markdown.placeholders.text"))
  },
  {
    key: "markdown.toolbar.italic",
    icon: Italic,
    run: (edit) => edit.wrap("_", "_", t("markdown.placeholders.text"))
  },
  {
    key: "markdown.toolbar.strikethrough",
    icon: Strikethrough,
    run: (edit) => edit.wrap("~~", "~~", t("markdown.placeholders.text"))
  },
  {
    key: "markdown.toolbar.link",
    icon: Link2,
    run: (edit) => edit.wrap("[", "](https://)", t("markdown.placeholders.link"))
  },
  {
    key: "markdown.toolbar.list",
    icon: List,
    divider: true,
    run: (edit) => edit.prefix("- ", t("markdown.placeholders.listItem"))
  },
  {
    key: "markdown.toolbar.orderedList",
    icon: ListOrdered,
    run: (edit) => edit.prefix("1. ", t("markdown.placeholders.listItem"))
  },
  {
    key: "markdown.toolbar.checklist",
    icon: CheckSquare2,
    run: (edit) => edit.prefix("- [ ] ", t("markdown.placeholders.listItem"))
  },
  {
    key: "markdown.toolbar.quote",
    icon: Quote,
    run: (edit) => edit.prefix("> ", t("markdown.placeholders.quote"))
  },
  {
    key: "markdown.toolbar.code",
    icon: Code2,
    divider: true,
    run: (edit) => edit.wrap("`", "`", t("markdown.placeholders.code"))
  },
  {
    key: "markdown.toolbar.codeBlock",
    icon: SquareCode,
    run: (edit) => edit.block(`\`\`\`\n${t("markdown.placeholders.codeBlock")}\n\`\`\``)
  },
  { key: "markdown.toolbar.rule", icon: Minus, divider: true, run: (edit) => edit.block("---") }
];

/**
 * The import's text editor as frames 5d and 9a draw it: no card, one toolbar row with the
 * "Escrever | Visualizar" segment at its right end, and the text on the page itself, growing with
 * what is written so only the panel scrolls. "Dividido" is not offered (open question 5: two
 * columns do not fit a 600 column); the word count lives on the meta line, not under the text.
 */
export function ImportTextEditor({
  id,
  t,
  label,
  showLabel = false,
  value,
  onChange,
  required = false,
  readOnly = false,
  locked = false,
  minRows = 12,
  placeholder,
  after
}: {
  id: string;
  t: Translator;
  label: string;
  /** "CONTEÚDO" above the toolbar (9a); otherwise the label is for assistive tech only. */
  showLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  readOnly?: boolean;
  /** Locked for a while (a source generating notes, 9d): the text reads as a page, no toolbar. */
  locked?: boolean;
  minRows?: number;
  placeholder?: string;
  /** A quiet line under the text ("Sem texto, o livro é salvo com a ficha e a capa…"). */
  after?: ReactNode;
}) {
  const [mode, setMode] = useState<"write" | "preview">("write");
  const area = useRef<HTMLTextAreaElement>(null);

  // The text grows with what is written: the page scrolls, never a box inside it.
  useLayoutEffect(() => {
    const element = area.current;
    if (!element || mode !== "write") return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value, mode]);

  function select(start: number, end: number) {
    window.requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(start, end);
    });
  }
  const editing: Editing = {
    wrap(before, after, fallback) {
      const element = area.current;
      if (!element) return;
      const { selectionStart: start, selectionEnd: end } = element;
      const selection = value.slice(start, end) || fallback;
      onChange(`${value.slice(0, start)}${before}${selection}${after}${value.slice(end)}`);
      select(start + before.length, start + before.length + selection.length);
    },
    prefix(prefix, fallback) {
      const element = area.current;
      if (!element) return;
      const { selectionStart: start, selectionEnd: end } = element;
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lines = (value.slice(lineStart, end) || fallback)
        .split("\n")
        .map((line) => `${prefix}${line}`)
        .join("\n");
      onChange(`${value.slice(0, lineStart)}${lines}${value.slice(end)}`);
      select(lineStart + prefix.length, lineStart + lines.length);
    },
    block(block) {
      const element = area.current;
      if (!element) return;
      const { selectionStart: start, selectionEnd: end } = element;
      const lead = start > 0 && value[start - 1] !== "\n" ? "\n\n" : "";
      const trail = end < value.length && value[end] !== "\n" ? "\n\n" : "";
      onChange(`${value.slice(0, start)}${lead}${block}${trail}${value.slice(end)}`);
      const cursor = start + lead.length + block.length;
      select(cursor, cursor);
    }
  };

  return (
    <div className="grid gap-2">
      <label
        htmlFor={id}
        className={
          showLabel
            ? "text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground"
            : "sr-only"
        }
      >
        {label}
        {required && showLabel ? " *" : ""}
      </label>
      <div
        hidden={locked}
        className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-border pb-2"
      >
        {tools(t).map(({ key, icon: Icon, divider, run }) => (
          <Fragment key={key}>
            {divider ? <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" /> : null}
            <button
              type="button"
              title={t(key)}
              aria-label={t(key)}
              disabled={readOnly || mode === "preview"}
              onClick={() => run(editing)}
              className={cn(
                "grid size-7 place-items-center rounded-md text-secondary-foreground hover:bg-soft hover:text-foreground",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                "disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent [&>svg]:size-3.5"
              )}
            >
              <Icon aria-hidden="true" />
            </button>
          </Fragment>
        ))}
        <span className="flex-1" />
        <div
          role="tablist"
          aria-label={t("markdown.modeLabel")}
          className="flex rounded-md border border-border bg-soft p-0.5"
        >
          {(["write", "preview"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={mode === item}
              onClick={() => setMode(item)}
              className={cn(
                "rounded px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                mode === item
                  ? "bg-surface font-semibold text-accent [box-shadow:0_0_0_1px_var(--accent)]"
                  : "font-medium text-secondary-foreground hover:text-foreground"
              )}
            >
              {t(`markdown.modes.${item}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      {mode === "write" ? (
        <textarea
          ref={area}
          id={id}
          value={value}
          readOnly={readOnly || locked}
          required={required}
          rows={minRows}
          spellCheck
          placeholder={placeholder ?? t("markdown.placeholder")}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 pt-1 text-base leading-7 text-foreground",
            "outline-none placeholder:text-muted-foreground focus-visible:outline-none"
          )}
        />
      ) : (
        <div id={id} className="min-h-40 pt-1" aria-label={t("markdown.previewLabel")}>
          <MarkdownPreview markdown={value} emptyLabel={t("markdown.emptyPreview")} />
        </div>
      )}
      {after}
    </div>
  );
}
