/**
 * The page layers a full-window chart lays over the app (F6 FULLW): one shared, counted registry, so
 * the app stays inert until the LAST layer closes, whatever order the layers close or unmount in, and
 * the page's scroll lock is taken once and given back once.
 *
 * A layer holds the page with `holdPage(layer)`: every child of `<body>` that does not contain the
 * layer becomes `inert`, except the ones that must stay usable over it (`pageStaysActive`: the
 * toasts). A node that was already inert before the first hold is never touched. Whoever opens a
 * layer announces it (`onLayerOpened`), so the app's own floating parts (the activity drawer) can
 * step aside.
 */

/** The selector of what stays usable over a layer: the toast viewport (its dismiss button is live). */
export const pageStaysActive = "[data-toast-viewport]";

const layers = new Set<HTMLElement>();
/** How many open layers made each page node inert; a node reaching zero is given back. */
const holds = new Map<Element, number>();
const listeners = new Set<() => void>();
let savedOverflow: string | null = null;

/** Whether at least one full-window layer is open now. */
export function anyLayerOpen(): boolean {
  return layers.size > 0;
}

/** Whether `node` is inside an open layer (one layer's focus trap leaves another layer's focus alone). */
export function insideOpenLayer(node: Node | null): boolean {
  if (!node) return false;
  for (const layer of layers) if (layer.contains(node)) return true;
  return false;
}

/**
 * Whether an event's target is inside a full-window layer (any node under `[data-full-window]`). The
 * page's own outside-click and Esc handlers (a context panel's overlay, a menu) ask it first: what
 * happens in a layer never reaches a handler of the page beneath it.
 */
export function isInsideLayer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-full-window]") !== null;
}

/** Calls `listener` each time a layer opens; returns the way to stop. */
export function onLayerOpened(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Makes the page inert behind `layer` and locks its scroll. Returns the release, idempotent: call
 * it on close and on unmount, in any order.
 */
export function holdPage(layer: HTMLElement): () => void {
  const body = layer.ownerDocument.body;
  if (layers.size === 0) {
    savedOverflow = body.style.overflow;
    body.style.overflow = "hidden";
  }
  layers.add(layer);
  const mine: Element[] = [];
  for (const child of [...body.children]) {
    if (child === layer || child.contains(layer) || child.matches(pageStaysActive)) continue;
    const count = holds.get(child);
    if (count !== undefined) {
      holds.set(child, count + 1);
      mine.push(child);
    } else if (!child.hasAttribute("inert")) {
      // Not inert before: this registry makes it so, and gives it back.
      child.setAttribute("inert", "");
      holds.set(child, 1);
      mine.push(child);
    }
  }
  let released = false;
  // A listener that throws must not leave the page inert with no way back: each is its own try.
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error("A layer-opened listener failed", error);
    }
  }
  return () => {
    if (released) return;
    released = true;
    layers.delete(layer);
    for (const child of mine) {
      const count = (holds.get(child) ?? 1) - 1;
      if (count > 0) holds.set(child, count);
      else {
        holds.delete(child);
        child.removeAttribute("inert");
      }
    }
    if (layers.size === 0) {
      body.style.overflow = savedOverflow ?? "";
      savedOverflow = null;
    }
  };
}
