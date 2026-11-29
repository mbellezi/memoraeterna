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
  MoreHorizontal,
  Quote,
  SquareCode,
  Strikethrough,
  type LucideIcon
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { MarkdownPreview } from "../../../components/reading/MarkdownEditor";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "../../../components/ui/dropdown-menu";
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

/**
 * One row at every width (T241 round 3, E1): the toolbar never wraps. Where the tools' box is too
 * narrow for every group, the last groups fold into one "…" menu, by the box's own width (a
 * container query): below 372 px the code and rule groups fold, below 310 px the lists fold too.
 * The widths are the groups' own (24 px tools, 2 px gaps, 9 px dividers) plus the "…" button.
 */
const groupShown = [
  "flex",
  "hidden @min-[310px]/tools:flex",
  "hidden @min-[372px]/tools:flex",
  "hidden @min-[372px]/tools:flex"
];
const foldedFrom = [
  { from: 1, shown: "flex @min-[310px]/tools:hidden" },
  { from: 2, shown: "hidden @min-[310px]/tools:flex @min-[372px]/tools:hidden" }
];

const toolClass = cn(
  "grid size-6 shrink-0 place-items-center rounded-md text-secondary-foreground hover:bg-soft hover:text-foreground",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  "disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent [&>svg]:size-3.5"
);

const keysOf = (action: EditorAction) =>
  toolKeys[action]
    ? {
        "aria-keyshortcuts": toolKeys[action].replace("⌘⇧", "Meta+Shift+").replace("⌘", "Meta+")
      }
    : {};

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
      {/* One row at every width (E1): the tools never wrap; the last groups fold into "…" where the
          box is too narrow for them. The rule under the row spans the column. */}
      <div
        hidden={locked}
        className="flex min-w-0 items-center gap-x-2 border-b border-border pb-2"
      >
        {/* The box keeps the focus rings inside its padding and clips nothing else. */}
        <div className="@container/tools -m-1 min-w-0 flex-1 overflow-hidden p-1">
          <div className="flex flex-nowrap items-center gap-x-0.5">
            {toolGroups.map((group, index) => (
              <div
                key={group[0]?.key}
                className={cn("items-center gap-x-0.5", groupShown[index] ?? "flex")}
              >
                {index > 0 ? <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" /> : null}
                {group.map(({ key, icon: Icon, action }) => (
                  <button
                    key={key}
                    type="button"
                    title={toolKeys[action] ? `${t(key)} ${toolKeys[action]}` : t(key)}
                    aria-label={t(key)}
                    {...keysOf(action)}
                    disabled={readOnly || mode === "preview"}
                    onClick={() => keys.run(action)}
                    className={toolClass}
                  >
                    <Icon aria-hidden="true" />
                  </button>
                ))}
              </div>
            ))}
            {foldedFrom.map(({ from, shown }) => (
              <div key={from} className={cn("items-center gap-x-0.5", shown)}>
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      data-toolbar-more=""
                      title={t("markdown.toolbar.more")}
                      aria-label={t("markdown.toolbar.more")}
                      disabled={readOnly || mode === "preview"}
                      className={toolClass}
                    >
                      <MoreHorizontal aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    // The chosen tool acts on the editor, which keeps the focus: the menu must not
                    // give it back to its trigger.
                    onCloseAutoFocus={(event) => event.preventDefault()}
                  >
                    {toolGroups.slice(from).flatMap((group) =>
                      group.map(({ key, icon: Icon, action }) => (
                        <DropdownMenuItem
                          key={key}
                          icon={<Icon />}
                          {...(toolKeys[action] ? { shortcut: toolKeys[action] } : {})}
                          onSelect={() => keys.run(action)}
                        >
                          {t(key)}
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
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
      {after ? (
        // The text box reaches 6 px under its column and its focus ring 4 px past that: the line under
        // it starts clear of the ring (F7: a notice glued to the ring).
        <div className="mt-3">{after}</div>
      ) : null}
    </div>
  );
}
