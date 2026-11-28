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

/** The dense half of the top fade: a row's words start below it, never inside it. */
export const snapTopClear = ramoFadeShort / 2;

/**
 * The top fade's height at `scrollTop` (T233 round 4 item 2): `nominal` while a row is cut by the
 * viewport's top (a free scroll), else only the gap above the first row in view, at least
 * `snapTopClear`, so a fade at rest never dims a whole row's words.
 */
export function topFadeHeight(
  layout: { rows: readonly SnapRow[] },
  scrollTop: number,
  nominal: number
): number {
  let gap = Number.POSITIVE_INFINITY;
  for (const row of layout.rows) {
    if (row.y < scrollTop && rowBottom(row) > scrollTop) return nominal;
    if (row.y >= scrollTop) gap = Math.min(gap, row.y - scrollTop);
  }
  return Math.max(snapTopClear, Math.min(nominal, gap));
}

/**
 * Where the rows rest after a pick or a jump (T233 round 4 item 2): the scroll nearest `target`
 * (by default a third of the viewport above the row) at which no row is cut by the viewport's top
 * edge or the dense half of its fade, none by the bottom cover, and the row `key` is whole inside
 * the readable part. A scroll left at an arbitrary pixel (`entry.y - height / 3`) put half a row
 * under the "acima" strip, beside the stuck topic plate. With no such scroll the top is kept whole
 * first; the target is returned only when the row cannot show whole at all.
 */
export function restScroll(
  layout: Pick<RamoLayout, "height"> & {
    rows: readonly SnapRow[];
    byKey: ReadonlyMap<string, SnapRow>;
  },
  key: string,
  height: number,
  target?: number
): number {
  const max = Math.max(0, Math.round(layout.height - height));
  const entry = layout.byKey.get(key);
  if (!entry) return Math.min(max, Math.max(0, Math.round(target ?? 0)));
  const aim = Math.min(max, Math.max(0, Math.round(target ?? entry.y - height / 3)));
  const spans = layout.rows.map((row) => ({ top: row.y, bottom: rowBottom(row) }));
  const own = { top: entry.y, bottom: rowBottom(entry) };
  const bottomCut = (s: number) => s + height - ramoFadeShort - rowClear;
  const topWhole = (s: number) =>
    s === 0 || !spans.some((span) => span.top < s + snapTopClear && span.bottom > s);
  const bottomWhole = (s: number) =>
    s >= max || !spans.some((span) => span.top < bottomCut(s) && span.bottom > bottomCut(s));
  const shows = (s: number) =>
    own.top >= s + (s === 0 ? 0 : snapTopClear) &&
    own.bottom <= (s >= max ? s + height : bottomCut(s));
  const nearer = (s: number, than: number | null) =>
    than === null || Math.abs(s - aim) < Math.abs(than - aim);
  let best: number | null = null;
  let fallback: number | null = null;
  for (let s = 0; s <= max; s += 1) {
    if (!shows(s) || !topWhole(s)) continue;
    if (nearer(s, fallback)) fallback = s;
    if (bottomWhole(s) && nearer(s, best)) best = s;
  }
  return best ?? fallback ?? aim;
}
