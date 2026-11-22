/**
 * The Markdown editor's keys and toolbar actions as pure edits (D46 "Keyboard"): ⌘B, ⌘I, ⌘⇧K, the
 * continuation of a list, a checklist, a numbered list or a quote on Enter (and its end on an empty
 * item), and the toolbar's wraps, prefixes and blocks. Each returns one `TextEdit`, which the one
 * insertion helper (`insertion.ts`) applies so the native undo keeps every step. Tab is never
 * taken: it leaves the field.
 */

/** One replacement of `[start, end)` by `text`, then the selection to show. */
export interface TextEdit {
  start: number;
  end: number;
  text: string;
  /** The selection after the edit; absent, the caret after the inserted text. */
  selectStart?: number;
  selectEnd?: number;
}

/** What a key with the platform's modifier does in the editor; null when it is not the editor's. */
export type EditorKey = "bold" | "italic" | "link" | "plainPaste";

export function editorKeyOf(event: {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): EditorKey | null {
  if (event.isComposing || event.altKey || event.metaKey === event.ctrlKey) return null;
  const letter = event.key.length === 1 ? event.key.toLowerCase() : "";
  const code = event.code ? (/^Key([A-Z])$/u.exec(event.code)?.[1]?.toLowerCase() ?? "") : "";
  const name = /^[a-z]$/u.test(letter) ? letter : code;
  if (!event.shiftKey && name === "b") return "bold";
  if (!event.shiftKey && name === "i") return "italic";
  // ⌘K is the application menu's palette accelerator: on macOS the menu runs it after the page has
  // seen the key (`e2e/support/shortcuts.ts`), so ⌘K in the editor would also open the palette. The
  // link key is ⌘⇧K, which no menu item owns (D46 names it as the fallback).
  if (event.shiftKey && name === "k") return "link";
  if (event.shiftKey && name === "v") return "plainPaste";
  return null;
}

/** Wraps the selection (or a placeholder, selected) in `before` and `after`. */
export function wrapEdit(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string
): TextEdit {
  const inner = value.slice(start, end) || placeholder;
  return {
    start,
    end,
    text: `${before}${inner}${after}`,
    selectStart: start + before.length,
    selectEnd: start + before.length + inner.length
  };
}

/** A link around the selection: the text stays selected when there is one, else the address. */
export function linkEdit(value: string, start: number, end: number, placeholder: string): TextEdit {
  const label = value.slice(start, end);
  if (!label) return wrapEdit(value, start, end, "[", "](https://)", placeholder);
  const text = `[${label}](https://)`;
  // The address is what is left to type: the caret goes inside it, after "https://".
  const caret = start + label.length + 3 + "https://".length;
  return { start, end, text, selectStart: caret, selectEnd: caret };
}

/** Prefixes each line the selection touches (or a placeholder line) with `prefix`. */
export function prefixEdit(
  value: string,
  start: number,
  end: number,
  prefix: string,
  placeholder: string
): TextEdit {
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lines = (value.slice(lineStart, end) || placeholder)
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
  return {
    start: lineStart,
    end,
    text: lines,
    selectStart: lineStart + prefix.length,
    selectEnd: lineStart + lines.length
  };
}

/** A block (a rule, a code block) on lines of its own, the caret after it. */
export function blockEdit(value: string, start: number, end: number, block: string): TextEdit {
  const lead = start > 0 && value[start - 1] !== "\n" ? "\n\n" : "";
  const trail = end < value.length && value[end] !== "\n" ? "\n\n" : "";
  const caret = start + lead.length + block.length;
  return { start, end, text: `${lead}${block}${trail}`, selectStart: caret, selectEnd: caret };
}

/** A list or quote marker at the start of a line: its indent, the marker and the item's text. */
const markerPattern = /^([ \t]*)(?:([-*+])[ \t]+(\[[ xX]\][ \t]+)?|(\d{1,9})([.)])[ \t]+|>[ \t]?)/u;

/**
 * Enter inside a list item, a checklist item, a numbered item or a quote: the next item's marker
 * on a new line (a numbered list counts on, a checked item continues unchecked), the rest of the
 * line moving with it. On an item with no text, Enter ends the list: the marker goes and the line
 * is left empty. Null when the caret is not after a marker (a plain Enter) or text is selected.
 */
export function continuationEdit(value: string, start: number, end: number): TextEdit | null {
  if (start !== end) return null;
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const newline = value.indexOf("\n", start);
  const lineEnd = newline === -1 ? value.length : newline;
  const line = value.slice(lineStart, lineEnd);
  const match = markerPattern.exec(line);
  if (!match) return null;
  const markerEnd = lineStart + match[0].length;
  if (start < markerEnd) return null;
  const [, indent = "", bullet, task, number, delimiter] = match;
  if (line.slice(match[0].length).trim() === "") {
    // An empty item ends the list (a nested one steps out a level first).
    if (indent.length > 0) {
      const outdent = indent.slice(Math.min(indent.length, indent.startsWith("\t") ? 1 : 2));
      const text = `${outdent}${match[0].slice(indent.length)}`;
      return { start: lineStart, end: lineEnd, text };
    }
    return { start: lineStart, end: lineEnd, text: "" };
  }
  const marker = bullet
    ? `${bullet} ${task ? "[ ] " : ""}`
    : number
      ? `${Number(number) + 1}${delimiter} `
      : "> ";
  return { start, end, text: `\n${indent}${marker}` };
}
