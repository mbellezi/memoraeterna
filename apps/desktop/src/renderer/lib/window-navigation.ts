import {
  isInsideDialog,
  isTypingTarget,
  type KeyTarget
} from "../components/topics/ops/notice-key";

export type NavigationDirection = "back" | "forward";
type NavigationOrigin = "native" | "mouse" | "keys";

/** What the Backspace rule reads of a key press; a DOM KeyboardEvent has all of it. */
export interface BackKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  repeat: boolean;
  target: KeyTarget | EventTarget | null;
}

const menuSelector = '[role="menu"], [role="menubar"], [role="combobox"], [role="textbox"]';

/**
 * Backspace goes back, as the mouse's back button does (the owner's request of 2026-12-03), only
 * where it is no one else's: no modifier, not held, not already taken by what has the focus (a
 * connection's or an Inbox item's removal), never in a text field, a select, a dialog or a menu.
 */
export function isBackKey(event: BackKeyEvent): boolean {
  if (event.key !== "Backspace") return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (event.defaultPrevented || event.repeat) return false;
  if (isTypingTarget(event.target) || isInsideDialog(event.target)) return false;
  const element = event.target as KeyTarget | null;
  return !(element && typeof element.closest === "function" && element.closest(menuSelector));
}

/** One renderer authority unifies native navigation and raw mouse extra buttons. */
export function createNavigationRouter(now: () => number = Date.now) {
  const listeners: Array<{
    callback: (direction: NavigationDirection) => boolean | void;
    priority: number;
    order: number;
  }> = [];
  let sequence = 0;
  let last: { direction: NavigationDirection; origin: NavigationOrigin; at: number } | null = null;
  return {
    subscribe(listener: (direction: NavigationDirection) => boolean | void, priority = 0) {
      const entry = { callback: listener, priority, order: sequence++ };
      listeners.push(entry);
      return () => {
        const index = listeners.indexOf(entry);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
    dispatch(direction: NavigationDirection, origin: NavigationOrigin) {
      const at = now();
      if (last && last.direction === direction && last.origin !== origin && at - last.at < 180)
        return true;
      last = { direction, origin, at };
      for (const listener of listeners.toSorted(
        (a, b) => b.priority - a.priority || b.order - a.order
      ))
        if (listener.callback(direction) !== false) return true;
      return false;
    },
    mouse(button: number) {
      return button === 3 ? ("back" as const) : button === 4 ? ("forward" as const) : null;
    }
  };
}
const router = createNavigationRouter();
let count = 0,
  unsubscribe: (() => void) | null = null;
const mouse = (event: MouseEvent) => {
  const direction = router.mouse(event.button);
  if (direction && router.dispatch(direction, "mouse")) event.preventDefault();
};
// On the window, in the bubbling phase: whatever holds the focus answers a Backspace first.
const keys = (event: KeyboardEvent) => {
  if (isBackKey(event) && router.dispatch("back", "keys")) event.preventDefault();
};
export function subscribeWindowNavigation(
  listener: (direction: NavigationDirection) => boolean | void,
  priority = 0
) {
  if (count++ === 0) {
    unsubscribe = window.app.system.subscribeNavigation((direction) => {
      router.dispatch(direction, "native");
    });
    window.addEventListener("mouseup", mouse);
    window.addEventListener("keydown", keys);
  }
  const remove = router.subscribe(listener, priority);
  return () => {
    remove();
    if (--count === 0) {
      unsubscribe?.();
      unsubscribe = null;
      window.removeEventListener("mouseup", mouse);
      window.removeEventListener("keydown", keys);
    }
  };
}

/** Delivers a navigation request that came from neither the window nor a mouse button. */
export function dispatchWindowNavigation(direction: NavigationDirection) {
  return router.dispatch(direction, "native");
}
