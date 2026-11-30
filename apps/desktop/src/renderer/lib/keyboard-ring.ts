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

function arrivedByKeyboard(target: Element): boolean {
  try {
    return target.matches(":focus-visible");
  } catch {
    return true;
  }
}

export const keyboardRing = {
  onFocus(event: FocusEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    if (arrivedByKeyboard(event.currentTarget)) event.currentTarget.dataset.keyboard = "";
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
