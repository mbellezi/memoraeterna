import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";

/**
 * A chart's own keyboard ring (F7, the owner's finding of 2026-11-30). The browser's `:focus-visible`
 * turns on with any key pressed while a clicked chart holds the focus, a lone Shift included, and on
 * the Map's charts Shift is a pointer's key (it shows every note's name; with a drag it turns the
 * relief). So these charts draw their ring by `data-keyboard` instead (`focus-ring-keys`,
 * `focus-ring-keys-inset` in styles.css): set when the focus arrives by the keyboard, or when a key
 * that is not a lone modifier is pressed on the chart; cleared by the pointer and when the focus
 * leaves. Spread the handlers on the chart's focusable element (or call them from its own).
 */
const modifiers = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]);

// Whether the last thing the person did was press a key that is not a lone modifier (true) or use
// the pointer (false). The browser's own reading (`:focus-visible`) counts a lone Shift as keyboard
// use, and so marks a chart focused by a click, or by the app after one, while Shift is held.
let byKeys = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    (event) => {
      if (!modifiers.has(event.key)) byKeys = true;
    },
    true
  );
  document.addEventListener(
    "pointerdown",
    () => {
      byKeys = false;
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
