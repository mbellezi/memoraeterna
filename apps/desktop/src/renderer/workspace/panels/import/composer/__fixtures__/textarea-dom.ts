import type { TestDom } from "../../../../test-dom";

/**
 * A text field of a `test-dom` page that keys can be pressed in. That DOM has no `oninput`, so
 * React watches a focused field through the old `attachEvent` polyfill, and a field there has no
 * selection: both are stood in, and the field is focused, so a keydown reaches React as in the app.
 * Returns the field and a way to place the caret or a selection.
 */
export function typingField<T extends HTMLTextAreaElement | HTMLInputElement>(
  dom: TestDom,
  field: T,
  caret = field.value.length
): { field: T; select: (start: number, end?: number) => void } {
  let selection: [number, number] = [caret, caret];
  Object.assign(field, { attachEvent: () => undefined, detachEvent: () => undefined });
  Object.defineProperty(field, "selectionStart", {
    get: () => selection[0],
    configurable: true
  });
  Object.defineProperty(field, "selectionEnd", { get: () => selection[1], configurable: true });
  field.setSelectionRange = (start: number, end: number | null) => {
    selection = [start, end ?? start];
  };
  dom.focus(field);
  return { field, select: (start, end = start) => (selection = [start, end]) };
}

/** A paste event on `target` with this clipboard; true when nothing cancelled it. */
export async function pasteInto(
  dom: TestDom,
  target: Element,
  clipboard: { html?: string; text: string }
): Promise<boolean> {
  const event = new dom.window.Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: {
      getData: (type: string) =>
        type === "text/html" ? (clipboard.html ?? "") : type === "text/plain" ? clipboard.text : ""
    }
  });
  let uncancelled = true;
  await dom.act(() => {
    uncancelled = target.dispatchEvent(event);
  });
  return uncancelled;
}
