/**
 * A dial with no data (F6 T200 review round 5, C1): the two band discs and the rings, drawn behind
 * a chart's empty or error state (`ChartFrame.backdrop`), so the reserved body shows the shape the
 * chart will take instead of a bare card. The fills are the skeleton's (`--surface-soft` outside,
 * `--surface-hover` inside), quieter than the dial's own bands in light, and the rings are 1 px
 * `--thread`; nothing on it moves (no shimmer: it is not loading). Decorative: the frame hides it
 * from assistive technology.
 */
export function DialBackdrop({
  bands,
  rings,
  disc
}: {
  /** The band edges, centre outward: the inner band's radius, then the outer band's. */
  bands: readonly [number, number];
  /** The rings' radii. */
  rings: readonly number[];
  /** The drawing's half size: the outer disc's radius (the outer band's sheet edge). */
  disc: number;
}) {
  const size = disc * 2 + 2;
  const c = size / 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="block max-h-full max-w-full"
      data-contrast-drawing=""
      data-viz-dial-backdrop=""
    >
      <circle cx={c} cy={c} r={bands[1]} style={{ fill: "var(--surface-soft)" }} />
      <circle cx={c} cy={c} r={bands[0]} style={{ fill: "var(--surface-hover)" }} />
      {rings.map((r) => (
        <circle
          key={r}
          cx={c}
          cy={c}
          r={r}
          style={{ fill: "none", stroke: "var(--thread)", strokeWidth: 1 }}
        />
      ))}
    </svg>
  );
}
