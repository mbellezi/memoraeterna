import type { TextEdit } from "./editor-keys";

/**
 * The one insertion helper (D46): every programmatic edit of the Markdown editor (a toolbar action,
 * a key, a continuation, a converted paste, "Converter formatação") goes through `apply`, which
 * edits the field as typing does, so ⌘Z undoes it step by step in the field's own undo stack.
 *
 * In the app the edit is the browser's `insertText` command on the selected range: the field
 * changes, fires its `input` event (React's `onChange` reads it) and records one undo step. Where
 * that command does not exist (a test's DOM), the value is computed and handed to `fallback`,
 * which sets it as the component's state; that path has no native undo, which only a test meets.
 */

export type Applied = "native" | "fallback";

function execute(command: "insertText" | "delete", text?: string): boolean {
  const doc = globalThis.document as (Document & { execCommand?: unknown }) | undefined;
  if (!doc || typeof doc.execCommand !== "function") return false;
  try {
    return doc.execCommand(command, false, text) === true;
  } catch {
    return false;
  }
}

function apply(
  field: HTMLTextAreaElement | HTMLInputElement,
  edit: TextEdit,
  fallback: (next: string) => void,
  /** The text the edit's offsets are in: the component's value (the field's, by default). */
  current: string = field.value
): Applied {
  const caret = edit.start + edit.text.length;
  const selectStart = edit.selectStart ?? caret;
  const selectEnd = edit.selectEnd ?? caret;
  field.focus();
  field.setSelectionRange(edit.start, edit.end);
  const native =
    edit.text === ""
      ? edit.start === edit.end || execute("delete")
      : execute("insertText", edit.text);
  if (native) {
    field.setSelectionRange(selectStart, selectEnd);
    return "native";
  }
  fallback(`${current.slice(0, edit.start)}${edit.text}${current.slice(edit.end)}`);
  // The component sets the value on its next render; the selection follows it.
  globalThis.requestAnimationFrame?.(() => {
    field.focus();
    field.setSelectionRange(selectStart, selectEnd);
  });
  return "fallback";
}

/** The helper as an object, so a test can observe that an action went through it. */
export const editorInsertion = { apply };
