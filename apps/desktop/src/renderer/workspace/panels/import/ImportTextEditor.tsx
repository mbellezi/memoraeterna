import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref
} from "react";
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
import {
  useEditorKeys,
  type EditorAction,
  type EditorKeys,
  type PasteReport
} from "./composer/use-editor-keys";

type Tool = { key: MessageKey; icon: LucideIcon; divider?: boolean; action: EditorAction };

const tools: Tool[] = [
  { key: "markdown.toolbar.heading1", icon: Heading1, action: "heading1" },
  { key: "markdown.toolbar.heading2", icon: Heading2, action: "heading2" },
  { key: "markdown.toolbar.bold", icon: Bold, action: "bold" },
  { key: "markdown.toolbar.italic", icon: Italic, action: "italic" },
  { key: "markdown.toolbar.strikethrough", icon: Strikethrough, action: "strikethrough" },
  { key: "markdown.toolbar.link", icon: Link2, action: "link" },
  { key: "markdown.toolbar.list", icon: List, divider: true, action: "list" },
  { key: "markdown.toolbar.orderedList", icon: ListOrdered, action: "orderedList" },
  { key: "markdown.toolbar.checklist", icon: CheckSquare2, action: "checklist" },
  { key: "markdown.toolbar.quote", icon: Quote, action: "quote" },
  { key: "markdown.toolbar.code", icon: Code2, divider: true, action: "code" },
  { key: "markdown.toolbar.codeBlock", icon: SquareCode, action: "codeBlock" },
  { key: "markdown.toolbar.rule", icon: Minus, divider: true, action: "rule" }
];

/** The tools by group: a divider opens each group after the first. */
const toolGroups: Tool[][] = tools.reduce<Tool[][]>((groups, tool) => {
  if (tool.divider || groups.length === 0) groups.push([]);
  groups[groups.length - 1]?.push(tool);
  return groups;
}, []);

/** The keys a toolbar button carries, printed in its tooltip (D46: ⌘ first). */
const toolKeys: Partial<Record<EditorAction, string>> = { bold: "⌘B", italic: "⌘I", link: "⌘⇧K" };

/** What a host can ask of the editor after the fact ("Colar como texto simples", "Converter formatação"). */
export type ImportTextEditorHandle = Pick<EditorKeys, "replace">;

/**
 * The import's text editor as frames 5d and 9a draw it: no card, one toolbar row with the
 * "Escrever | Visualizar" segment at its right end, and the text on the page itself, growing with
 * what is written so only the panel scrolls. "Dividido" is not offered (open question 5: two
 * columns do not fit a 600 column); the word count lives on the meta line, not under the text.
 */
export function ImportTextEditor({
  id,
  field,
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
  after,
  convertPaste = false,
  onPasted,
  handle,
  onFocusChange
}: {
  id: string;
  /** The name a lookup inside its own page finds it by (`data-field`), when its id is scoped. */
  field?: string;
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
  /** A clipboard's HTML becomes Markdown (the composer and the source edit, D46). */
  convertPaste?: boolean;
  onPasted?: (report: PasteReport) => void;
  handle?: Ref<ImportTextEditorHandle>;
  /** The text gained or lost the focus (the composer's live title stops while it is away). */
  onFocusChange?: (focused: boolean) => void;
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

  const keys = useEditorKeys({
    area,
    t,
    value,
    onChange,
    readOnly: readOnly || locked,
    convertPaste,
    ...(onPasted ? { onPasted } : {})
  });
  useImperativeHandle(handle, () => ({ replace: keys.replace }), [keys.replace]);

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
      {/* One row at every width (T241 round 2, D7): the tools wrap inside their own box before the
          "Escrever | Visualizar" segment moves, and the rule under the row spans the column. A group
          wraps whole; each opens with its divider, and the box clips the one that starts a row (the
          row is shifted left by the divider's width, inside a padding that keeps focus rings). */}
      <div hidden={locked} className="flex min-w-0 items-start gap-x-2 border-b border-border pb-2">
        <div className="-mx-1 -my-1 min-w-0 flex-1 overflow-hidden p-1">
          <div className="-ml-[11px] flex flex-wrap items-center gap-x-0.5 gap-y-1">
            {toolGroups.map((group) => (
              <div key={group[0]?.key} className="flex items-center gap-x-0.5">
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
                {group.map(({ key, icon: Icon, action }) => (
                  <button
                    key={key}
                    type="button"
                    title={toolKeys[action] ? `${t(key)} ${toolKeys[action]}` : t(key)}
                    aria-label={t(key)}
                    {...(toolKeys[action]
                      ? {
                          "aria-keyshortcuts": toolKeys[action]
                            .replace("⌘⇧", "Meta+Shift+")
                            .replace("⌘", "Meta+")
                        }
                      : {})}
                    disabled={readOnly || mode === "preview"}
                    onClick={() => keys.run(action)}
                    className={cn(
                      "grid size-7 place-items-center rounded-md text-secondary-foreground hover:bg-soft hover:text-foreground",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                      "disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent [&>svg]:size-3.5"
                    )}
                  >
                    <Icon aria-hidden="true" />
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div
          role="tablist"
          aria-label={t("markdown.modeLabel")}
          className="flex shrink-0 rounded-md border border-border bg-soft p-0.5"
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
          data-field={field}
          value={value}
          readOnly={readOnly || locked}
          required={required}
          rows={minRows}
          spellCheck
          placeholder={placeholder ?? t("markdown.placeholder")}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={keys.onKeyDown}
          onPaste={keys.onPaste}
          {...(onFocusChange
            ? { onFocus: () => onFocusChange(true), onBlur: () => onFocusChange(false) }
            : {})}
          // The focus ring is the kit's (2 px, offset 2) on a box 6 px wider than the text on each side
          // and rounded as the fields are: 8 px between the ring and the text, which keeps its x.
          className={cn(
            "-mx-1.5 -mb-1.5 w-[calc(100%+0.75rem)] min-w-0 resize-none overflow-hidden rounded-md border-0 bg-transparent px-1.5 pb-1.5 pt-1",
            "text-base leading-7 text-foreground outline-none placeholder:text-muted-foreground focus-ring"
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
