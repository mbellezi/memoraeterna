import { useEffect, useRef, type RefObject } from "react";

/**
 * N¹ (D47 "Keys", F5 §12): the single key of "Escrever capítulo {number}" on a container's page and
 * on its parts' pages. It never fires while the person types (a field, a text area, a select, a
 * contenteditable), inside a dialog or a full-window layer, during an IME composition, on a key
 * repeat or with a modifier, and it acts on the panel that holds the focus only: two Source panels
 * side by side (a book and one of its parts) each answer for themselves.
 */

/** What the rule reads of a key event; a DOM `KeyboardEvent` has all of it. */
export interface PartKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
}

const typingSelector =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]';
const layerSelector =
  'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-full-window], [role="menu"], [role="listbox"]';

/** Whether this press is N¹ for the panel whose frame is `panel`. */
export function isPartKey(event: PartKeyEvent, panel: Element | null): boolean {
  return isPageKey(event, panel, "n");
}

/**
 * Whether this press is the page's single key `letter` (N¹, E¹; F5 §12) for the panel whose frame
 * is `panel`: never in a field, a dialog or a layer, never with a modifier, a repeat or an IME.
 */
export function isPageKey(event: PartKeyEvent, panel: Element | null, letter: string): boolean {
  if (event.key.length !== 1 || event.key.toLowerCase() !== letter) return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (event.isComposing || event.repeat || event.defaultPrevented) return false;
  const target = event.target as (Element & { isContentEditable?: boolean }) | null;
  if (!panel || !target || typeof target.closest !== "function") return false;
  if (!panel.contains(target)) return false;
  if (target.isContentEditable === true || target.closest(typingSelector)) return false;
  return target.closest(layerSelector) === null;
}

/**
 * Listens for N¹ on the window and runs `onPress` when it belongs to the panel that holds `root`
 * (the Source panel's frame, `section[data-surface]`). Off while `enabled` is false.
 */
export function usePartKey(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  onPress: () => void
): void {
  usePageKey(root, enabled, "n", onPress);
}

/** A page's single key (N¹, E¹): `onPress` runs when `letter` belongs to the panel that holds `root`. */
export function usePageKey(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  letter: string,
  onPress: () => void
): void {
  const latest = useRef(onPress);
  useEffect(() => {
    latest.current = onPress;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const handle = (event: KeyboardEvent) => {
      const panel = root.current?.closest("section[data-surface]") ?? root.current ?? null;
      if (!isPageKey(event, panel, letter)) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [enabled, root, letter]);
}
