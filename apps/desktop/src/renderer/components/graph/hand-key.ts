/**
 * The hand of a graph canvas (F7, the owner's request of 2026-12-10): while Space is held, every
 * press on the canvas moves the view (a pan in the plane, a turn of the globe) and touches no note,
 * which is how a dense graph is walked without choosing or dragging what lies under the pointer.
 *
 * Space is the hand when the pointer is over the canvas, or the focus is on it or on nothing; a
 * field being typed in keeps its spaces, and a control in focus elsewhere keeps its own Space unless
 * the pointer is over the canvas. A press that began under the hand stays a move of the view until
 * its button is let go, whatever the key does meanwhile (the canvas reads the hand at the press).
 */

/** Whether the key event is a lone Space (its physical key, or its character). */
export function isHandKey(event: KeyboardEvent): boolean {
  return (
    (event.code === "Space" || event.key === " ") &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.isComposing
  );
}

function typedIn(target: EventTarget | null): boolean {
  const element = target as (EventTarget & Partial<HTMLElement>) | null;
  if (!element || typeof element.tagName !== "string") return false;
  return (
    element.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)
  );
}

function pointerOver(container: HTMLElement): boolean {
  try {
    return container.matches(":hover");
  } catch {
    return false;
  }
}

/**
 * Watches Space for `container` and tells `onChange` when the hand is taken and let go. Returns the
 * function that stops watching (and lets the hand go).
 */
export function watchHandKey(
  container: HTMLElement,
  onChange: (held: boolean) => void
): () => void {
  const view = container.ownerDocument.defaultView;
  if (!view) return () => undefined;
  let held = false;
  const set = (next: boolean) => {
    if (held === next) return;
    held = next;
    onChange(next);
  };
  const mine = (event: KeyboardEvent): boolean => {
    if (typedIn(event.target) || container.clientWidth === 0) return false;
    const focus = container.ownerDocument.activeElement;
    return (
      pointerOver(container) ||
      focus == null ||
      focus === container.ownerDocument.body ||
      container.contains(focus)
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isHandKey(event)) return;
    if (!held && !mine(event)) return;
    // The page does not scroll and a control in focus is not pressed: the key is the hand's.
    event.preventDefault();
    set(true);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (!held || !(event.code === "Space" || event.key === " ")) return;
    event.preventDefault();
    set(false);
  };
  const onBlur = () => set(false);
  view.addEventListener("keydown", onKeyDown);
  view.addEventListener("keyup", onKeyUp);
  view.addEventListener("blur", onBlur);
  return () => {
    view.removeEventListener("keydown", onKeyDown);
    view.removeEventListener("keyup", onKeyUp);
    view.removeEventListener("blur", onBlur);
    set(false);
  };
}
