/**
 * The focus ring of a chart's keyboard cursor (F6 T200, D17; design §4.3): 2 px of `--accent`
 * outside a 2 px gap of `--surface-raised`, drawn the same in SVG and on a canvas as the DOM's
 * focus outline, so the cursor reads at ≥3:1 on every band and fill under it (A5). A chart has one
 * tab stop; the ring marks the item the arrows are on.
 */
export const focusRing = {
  /** The accent stroke. */
  width: 2,
  /** The sheet-coloured gap between the mark and the stroke. */
  gap: 2,
  accentToken: "--accent",
  gapToken: "--surface-raised"
} as const;

export type FocusShape =
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number; rx?: number };

/** The shape grown by `by` on every side (a ring around a circle, a rectangle around a box). */
export function growShape(shape: FocusShape, by: number): FocusShape {
  if (shape.kind === "circle") return { ...shape, r: shape.r + by };
  return {
    kind: "rect",
    x: shape.x - by,
    y: shape.y - by,
    width: shape.width + 2 * by,
    height: shape.height + 2 * by,
    rx: (shape.rx ?? 0) + by
  };
}

function SvgShape({
  shape,
  stroke,
  width,
  named = false
}: {
  shape: FocusShape;
  stroke: string;
  width: number;
  /** The stroke that is the ring itself: the contrast check reads its colour (`data-contrast-focus-ring`). */
  named?: boolean;
}) {
  const style = { fill: "none", stroke: `var(${stroke})`, strokeWidth: width };
  const mark = named ? { "data-contrast-focus-ring": "" } : {};
  if (shape.kind === "circle")
    return <circle cx={shape.cx} cy={shape.cy} r={shape.r} style={style} {...mark} />;
  return (
    <rect
      x={shape.x}
      y={shape.y}
      width={shape.width}
      height={shape.height}
      rx={shape.rx ?? 0}
      style={style}
      {...mark}
    />
  );
}

/**
 * The ring in SVG around `shape` (the mark's own outline). Decorative: the chart names the item.
 * `token` swaps the accent for another stroke where the accent already marks the selection (the
 * Árvore's ring is the primary text colour, round 4, §4).
 */
export function SvgFocusRing({
  shape,
  token = focusRing.accentToken
}: {
  shape: FocusShape;
  token?: string;
}) {
  const gapShape = growShape(shape, focusRing.gap / 2);
  const ringShape = growShape(shape, focusRing.gap + focusRing.width / 2);
  return (
    <g aria-hidden="true" data-focus-ring="">
      <SvgShape shape={gapShape} stroke={focusRing.gapToken} width={focusRing.gap} />
      <SvgShape shape={ringShape} stroke={token} width={focusRing.width} named />
    </g>
  );
}

/** The two colours a canvas needs, resolved from the tokens by the caller (`getComputedStyle`). */
export interface FocusRingColours {
  accent: string;
  gap: string;
}

interface RingContext {
  beginPath(): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  roundRect?(x: number, y: number, w: number, h: number, r: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  stroke(): void;
  strokeStyle: unknown;
  lineWidth: number;
}

function tracePath(context: RingContext, shape: FocusShape) {
  context.beginPath();
  if (shape.kind === "circle") context.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
  else if (context.roundRect)
    context.roundRect(shape.x, shape.y, shape.width, shape.height, shape.rx ?? 0);
  else context.rect(shape.x, shape.y, shape.width, shape.height);
}

/** The ring on a 2D canvas, the same geometry as `SvgFocusRing`. */
export function drawCanvasFocusRing(
  context: RingContext,
  shape: FocusShape,
  colours: FocusRingColours
): void {
  context.lineWidth = focusRing.gap;
  context.strokeStyle = colours.gap;
  tracePath(context, growShape(shape, focusRing.gap / 2));
  context.stroke();
  context.lineWidth = focusRing.width;
  context.strokeStyle = colours.accent;
  tracePath(context, growShape(shape, focusRing.gap + focusRing.width / 2));
  context.stroke();
}

/** The focus ring's tokens resolved on an element (a canvas cannot read `var()`). */
export function readFocusRingColours(element: Element): FocusRingColours {
  const style = getComputedStyle(element);
  return {
    accent: style.getPropertyValue(focusRing.accentToken).trim(),
    gap: style.getPropertyValue(focusRing.gapToken).trim()
  };
}
