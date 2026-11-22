/**
 * Where a relation row's evidence card goes (design record §10.1, F6 T218): flush to its row, never
 * clipped, never taller than the window minus 120 px (it scrolls inside), in the free margin beside
 * the list when a wide panel has one, else below the row, or above it when the room above is the
 * larger. All boxes are in pixels of the viewport; the result is relative to the row.
 */

export interface PlaceBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type RowCardPlace =
  /** Directly under the row, its top at the row's foot. */
  | { side: "below"; maxHeight: number }
  /** Directly over the row, its foot at the row's top. */
  | { side: "above"; maxHeight: number }
  /** Beside the list: its left at the row's right edge, `offset` px below the row's top. */
  | { side: "margin"; maxHeight: number; offset: number; width: number };

/** The widest the card is, and the narrowest margin that holds one. */
export const rowCardMaxWidth = 480;
export const rowCardMarginMin = 320;
/**
 * The least height worth showing: the pinned bar (about 90 px) and a body that holds the header,
 * "Vai para" and one whole passage before its fade.
 */
const usefulHeight = 360;
/** The room the design record leaves: the card is at most `100vh - 120`. */
export const rowCardViewportReserve = 120;
const edge = 8;

export function placeRowCard({
  row,
  list,
  box,
  natural,
  viewportHeight
}: {
  row: PlaceBox;
  /** The list the row is in; null when it is not known. */
  list: Pick<PlaceBox, "left" | "right"> | null;
  /** The scrolling box the card must stay inside. */
  box: PlaceBox;
  /** The card's height with nothing capped. */
  natural: number;
  viewportHeight: number;
}): RowCardPlace {
  const cap = Math.max(usefulHeight, viewportHeight - rowCardViewportReserve);
  const free = list ? box.right - list.right - edge : 0;
  if (list && free >= rowCardMarginMin) {
    const height = Math.min(natural, cap, box.bottom - box.top - 2 * edge);
    // Level with the row, shifted up when that would run past the box's foot, never above its top.
    const top = Math.max(box.top + edge, Math.min(row.top, box.bottom - edge - height));
    return {
      side: "margin",
      maxHeight: Math.min(cap, box.bottom - edge - top),
      offset: top - row.top,
      width: Math.min(rowCardMaxWidth, free)
    };
  }
  const below = Math.max(0, box.bottom - row.bottom - edge);
  const above = Math.max(0, row.top - box.top - edge);
  if (natural <= Math.min(below, cap)) return { side: "below", maxHeight: Math.min(natural, cap) };
  if (natural <= Math.min(above, cap)) return { side: "above", maxHeight: Math.min(natural, cap) };
  // Neither holds it whole: it goes where there is more room and scrolls inside, never clipped.
  return above > below
    ? { side: "above", maxHeight: Math.min(cap, Math.max(usefulHeight, above)) }
    : { side: "below", maxHeight: Math.min(cap, Math.max(usefulHeight, below)) };
}
