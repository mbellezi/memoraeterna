import { useLayoutEffect, useState } from "react";

import { figureMaxGrow } from "./dial-layout";

/**
 * The figure's height in a full window (FULLW, V1): its natural height, or more where the window has
 * room, up to `figureMaxGrow` times it, as far as the room under the card's top and the slot's width
 * allow. NEVER under its natural height: its labels are 12 px at that size and a smaller figure would
 * draw them smaller, so where the room is short the host scrolls instead (the layer as a whole, with
 * the reading panel in flow below the card).
 */
export function figureHeight(input: {
  natural: number;
  naturalWidth: number;
  /** The host's height from the card's top, less its padding. */
  room: number;
  /** The card's height less its figure's slot: header, key, footer, padding. */
  chrome: number;
  slotWidth: number;
}): number {
  const grow = Math.min(
    figureMaxGrow,
    input.slotWidth / input.naturalWidth,
    (input.room - input.chrome) / input.natural
  );
  return Math.round(input.natural * Math.max(1, grow));
}

/** The nearest ancestor that scrolls vertically: the full window's scroller. */
function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}

/**
 * The dial's figure grown to the room a full window gives its card, measured on the real page. The
 * card holds its figure in an element marked `data-dial-slot`. Null while nothing can be measured (a
 * test DOM, no scrolling host): the figure then keeps its natural size.
 */
export function useFigureFit(
  card: HTMLElement | null,
  natural: number,
  naturalWidth: number
): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!card || natural <= 0) return undefined;
    const slot = card.querySelector<HTMLElement>("[data-dial-slot]");
    const host = scrollParent(card);
    if (!slot || !host) return undefined;
    const read = () => {
      const area = host.getBoundingClientRect();
      if (area.height <= 0) return;
      // The card's top in the host's own coordinates, scroll included: a scrolled host reads the same.
      const top = card.getBoundingClientRect().top - area.top + (host.scrollTop || 0);
      const padding = Number.parseFloat(getComputedStyle(host).paddingBottom) || 0;
      const next = figureHeight({
        natural,
        naturalWidth,
        room: Math.floor(area.height - top - padding),
        chrome: card.offsetHeight - slot.offsetHeight,
        slotWidth: slot.clientWidth
      });
      setHeight((before) => (before === next ? before : next));
    };
    read();
    window.addEventListener("resize", read);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(host);
    observer?.observe(card);
    return () => {
      window.removeEventListener("resize", read);
      observer?.disconnect();
    };
  }, [card, natural, naturalWidth]);
  return card ? height : null;
}
