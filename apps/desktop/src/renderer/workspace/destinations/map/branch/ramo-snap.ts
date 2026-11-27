import { ramoBandStrip, ramoFadeShort, type RamoLayout, type RamoLayoutRow } from "./ramo-layout";

/** What lies under the last whole row when more is below: the strip and the short fade above it. */
const bottomCover = ramoBandStrip + ramoFadeShort;
/** The gap a row keeps under its words (the selected row's band reaches a little past them). */
export const snapRowClear = 4;
const rowClear = snapRowClear;

type SnapRow = Pick<RamoLayoutRow, "y" | "h" | "lines" | "phrase">;

/**
 * Where a row's words end: its own box, and every line it draws (the lines' tops are absolute in the
 * layout): a topic's name wraps in its narrow column and runs past the row's box, so does a phrase's lead.
 */
export function rowBottom(entry: SnapRow): number {
  const lines = [
    ...entry.lines,
    ...(entry.phrase ? [entry.phrase.line, ...entry.phrase.lead] : [])
  ];
  return Math.max(entry.y + entry.h, ...lines.map((line) => line.top + line.lh));
}

/**
 * The tree's viewport height, snapped to whole rows (FULLW I1): the largest height up to `room` whose
 * cut, `bottomCover` above its end, runs between two rows and across none (rows that share a line in
 * different columns are judged together), so the last row in view at the top of the branch is whole,
 * with the strip and the fade standing under it. A branch that fits in `room` is its own height, and a
 * `room` too small for any row is left as it is.
 */
export function snapToRows(
  layout: { rows: readonly SnapRow[] } & Pick<RamoLayout, "height">,
  room: number
): number {
  if (room >= layout.height) return layout.height;
  const spans = layout.rows.map((entry) => ({ top: entry.y, bottom: rowBottom(entry) }));
  const candidates = [
    ...new Set(spans.map((span) => Math.ceil(span.bottom + rowClear + bottomCover)))
  ]
    .filter((height) => height <= room)
    .sort((a, b) => b - a);
  for (const height of candidates) {
    const cut = height - bottomCover - rowClear;
    if (!spans.some((span) => span.top < cut && span.bottom > cut)) return height;
  }
  return room;
}
