import { round1 } from "./label-board";

/**
 * The sparkline (F6 T200, D17; design §5.2 readout and §5.6 Activity): a 90-day series as a
 * `--viz-seq-1` area under a `--viz-seq-4` line, the last value marked and labelled in text beside
 * it. The geometry is a pure function of the values (one decimal), so two renders are identical.
 * The drawing is decorative: its accessible name states the series in words (`label`).
 */
export interface SparklineGeometry {
  line: string;
  area: string;
  last: { x: number; y: number } | null;
}

/** The line and area paths of `values` in a `width` × `height` box (y grows down; 0 at the base). */
export function sparklinePaths(
  values: readonly number[],
  width: number,
  height: number,
  pad = 2
): SparklineGeometry {
  if (values.length === 0) return { line: "", area: "", last: null };
  const top = Math.max(0, ...values);
  const span = top > 0 ? top : 1;
  const innerH = Math.max(0, height - pad * 2);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const points = values.map((value, index) => ({
    x: round1(values.length > 1 ? index * step : width),
    y: round1(pad + innerH - (Math.max(0, value) / span) * innerH)
  }));
  const base = round1(height - pad);
  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join("");
  const area = `M${points[0]!.x} ${base}${points.map((point) => `L${point.x} ${point.y}`).join("")}L${points.at(-1)!.x} ${base}Z`;
  return { line, area, last: points.at(-1)! };
}

export function Sparkline({
  values,
  label,
  lastText,
  width = 160,
  height = 28
}: {
  values: readonly number[];
  /** The series in words, for the accessible name ("90 dias: de 2 a 9 notas por dia"). */
  label: string;
  /** The last value as printed beside the line ("9"); omitted, nothing is printed. */
  lastText?: string;
  width?: number;
  height?: number;
}) {
  const { line, area, last } = sparklinePaths(values, width, height);
  return (
    <span
      role="img"
      aria-label={label}
      data-viz-sparkline=""
      className="inline-flex items-center gap-1.5"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="block overflow-visible"
        data-contrast-drawing=""
      >
        {area ? <path d={area} style={{ fill: "var(--viz-seq-1)" }} /> : null}
        {line ? (
          <path
            d={line}
            data-contrast-mark="sparkline-line"
            style={{
              fill: "none",
              stroke: "var(--viz-seq-4)",
              strokeWidth: 1.5,
              strokeLinejoin: "round"
            }}
          />
        ) : null}
        {last ? (
          <circle cx={last.x} cy={last.y} r={2.5} style={{ fill: "var(--viz-seq-4)" }} />
        ) : null}
      </svg>
      {lastText ? (
        <span aria-hidden="true" className="text-xs tabular-nums text-secondary-foreground">
          {lastText}
        </span>
      ) : null}
    </span>
  );
}
