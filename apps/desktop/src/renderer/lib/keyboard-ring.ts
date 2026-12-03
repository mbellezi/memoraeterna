import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";

/**
 * A chart's own reading of keyboard use (F7, the owner's finding of 2026-11-30). The browser's
 * `:focus-visible` turns on with any key pressed while a clicked chart holds the focus, a lone Shift
 * included, and on the Map's charts Shift is a pointer's key (it shows every note's name; with a
 * drag it turns the relief). So a chart reads `data-keyboard` instead: set when the focus arrives
 * by the keyboard, or when a key that is not a lone modifier is pressed on the chart; cleared by the
 * pointer and when the focus leaves. A chart is an area and draws no ring (styles.css,
 * 2026-12-03); the Grafo marks the note it holds in its drawing by this reading. Spread the
 * handlers on the chart's focusable element (or call them from its own).
 */
const modifiers = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]);

/**
 * The whole app's reading of the same thing (the owner's finding of 2026-12-03: a lone Shift lit
 * rings around panels and rows): while the last thing the person did was use the pointer or press
 * a lone modifier, the document carries `data-pointer-focus`, and styles.css draws no ring on a
 * control or a region (text fields keep theirs: they show where typing goes). Tab, an arrow or any
 * other key takes it away, so keyboard use always shows the ring.
 */
export const pointerFocusAttribute = "data-pointer-focus";

// Whether the last thing the person did was press a key that is not a lone modifier (true) or use
// the pointer (false). The browser's own reading (`:focus-visible`) counts a lone Shift as keyboard
// use, and so marks a chart focused by a click, or by the app after one, while Shift is held.
let byKeys = false;

function setByKeys(next: boolean): void {
  byKeys = next;
  if (typeof document === "undefined") return;
  if (next) document.documentElement.removeAttribute(pointerFocusAttribute);
  else document.documentElement.setAttribute(pointerFocusAttribute, "");
}

if (typeof document !== "undefined") {
  setByKeys(false);
  document.addEventListener(
    "keydown",
    (event) => {
      if (!modifiers.has(event.key)) setByKeys(true);
    },
    true
  );
  document.addEventListener(
    "pointerdown",
    () => {
      setByKeys(false);
    },
    true
  );
}

/** Whether the focus that just arrived came by the keyboard (Tab, an arrow), not by the pointer. */
export const focusedByKeyboard = (): boolean => byKeys;

export const keyboardRing = {
  onFocus(event: FocusEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    if (focusedByKeyboard()) event.currentTarget.dataset.keyboard = "";
    else delete event.currentTarget.dataset.keyboard;
  },
  onBlur(event: FocusEvent<HTMLElement>) {
    if (event.target === event.currentTarget) delete event.currentTarget.dataset.keyboard;
  },
  onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.target === event.currentTarget && !modifiers.has(event.key))
      event.currentTarget.dataset.keyboard = "";
  },
  onPointerDown(event: PointerEvent<HTMLElement>) {
    delete event.currentTarget.dataset.keyboard;
  }
} as const;
