import type { ReactNode } from "react";

import { cn } from "../../lib/cn";

/**
 * "Como ler" (F6 T200, D17; design §4.6 round 3-4): the one-line legend under a chart that draws
 * every mark it explains and then says it in words ("disc and spoke · decidida", the three cell
 * swatches, the dashed box). One line at 1440, two at most at 960 (A11). Each item keeps its mark,
 * its words and the separator after it together, so a " · " never starts a wrapped line, and the
 * words between two marks are one run (no measured gap before a separator). A swatch whose fill is
 * under 1.5:1 on the sheet carries a 1 px `--thread` outline (`outlined`), so it still reads as a box.
 */
export interface HowToReadItem {
  id: string;
  /** The drawn mark (a swatch below, or the chart's own mark in SVG); decorative. */
  mark?: ReactNode;
  /** The words after the mark. */
  text: string;
}

export function HowToRead({
  label,
  items,
  className
}: {
  /** The lead word, "Como ler" (`viz.howToRead.label`). */
  label: string;
  items: readonly HowToReadItem[];
  className?: string;
}) {
  return (
    <p
      data-viz-how-to-read=""
      className={cn(
        "m-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground",
        className
      )}
    >
      <span className="font-semibold text-secondary-foreground">{label}</span>
      {items.map((item, index) => (
        <span key={item.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {item.mark ? (
            <span aria-hidden="true" className="inline-flex items-center">
              {item.mark}
            </span>
          ) : null}
          <span>{index < items.length - 1 ? `${item.text} ·` : item.text}</span>
        </span>
      ))}
    </p>
  );
}

/** A filled box swatch (cell steps, bands, ribbons). */
export function SwatchBox({
  token,
  outlined = false,
  dashed = false,
  width = 14,
  height = 10
}: {
  token: string;
  /** A 1 px `--thread` outline, for fills under 1.5:1 on the sheet. */
  outlined?: boolean;
  /** A dashed outline in `--border-strong` (the direct-notes box). */
  dashed?: boolean;
  width?: number;
  height?: number;
}) {
  const stroke = dashed ? "var(--border-strong)" : outlined ? "var(--thread)" : "none";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
      <rect
        x={0.5}
        y={0.5}
        width={width - 1}
        height={height - 1}
        rx={2}
        style={{
          fill: `var(${token})`,
          stroke,
          strokeWidth: 1,
          strokeDasharray: dashed ? "3 2" : "none"
        }}
      />
    </svg>
  );
}

/** A line swatch (a spoke, a ribbon edge, a leader): solid or dashed. */
export function SwatchLine({
  token,
  dashed = false,
  strokeWidth = 2,
  width = 16
}: {
  token: string;
  dashed?: boolean;
  strokeWidth?: number;
  width?: number;
}) {
  return (
    <svg width={width} height={10} viewBox={`0 0 ${width} 10`} className="block">
      <line
        x1={0}
        y1={5}
        x2={width}
        y2={5}
        style={{ stroke: `var(${token})`, strokeWidth, strokeDasharray: dashed ? "4 3" : "none" }}
      />
    </svg>
  );
}

/** A dot swatch: filled (decided), or hollow with a ring in the hue (suggested). */
export function SwatchDot({
  token,
  hollow = false,
  r = 4
}: {
  token: string;
  hollow?: boolean;
  r?: number;
}) {
  const size = r * 2 + 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={hollow ? r - 0.75 : r}
        style={
          hollow
            ? { fill: "var(--surface-raised)", stroke: `var(${token})`, strokeWidth: 1.5 }
            : { fill: `var(${token})` }
        }
      />
    </svg>
  );
}

/**
 * A disc and its spoke (design round 4: "disc + spoke · decidida"), or the hollow disc and the
 * dashed spoke of a suggestion (6-4 dashes, as the dial draws them).
 */
export function SwatchSpoke({ token, dashed = false }: { token: string; dashed?: boolean }) {
  return (
    <svg width={26} height={10} viewBox="0 0 26 10" className="block">
      <line
        x1={0}
        y1={5}
        x2={16}
        y2={5}
        style={{
          stroke: `var(${token})`,
          strokeWidth: 2,
          strokeDasharray: dashed ? "6 4" : "none"
        }}
      />
      <circle
        cx={21}
        cy={5}
        r={dashed ? 3.25 : 4}
        style={
          dashed
            ? { fill: "var(--surface-raised)", stroke: `var(${token})`, strokeWidth: 1.5 }
            : { fill: `var(${token})` }
        }
      />
    </svg>
  );
}

/** Two kind arcs meeting (round 4: "arco = tipo de conexão"): two hues on one 3 px arc. */
export function SwatchArc({ tokens }: { tokens: readonly [string, string] }) {
  return (
    <svg width={26} height={12} viewBox="0 0 26 12" className="block">
      <path
        d="M2 10 A 14 14 0 0 1 12.4 3.1"
        style={{ fill: "none", stroke: `var(${tokens[0]})`, strokeWidth: 3 }}
      />
      <path
        d="M14 2.8 A 14 14 0 0 1 24 10"
        style={{ fill: "none", stroke: `var(${tokens[1]})`, strokeWidth: 3 }}
      />
    </svg>
  );
}

/**
 * The three confidence steps in a strip (round 4): the alta band, the média band and the sheet,
 * with `--thread` dividers, outlined in `--border-strong` so the lightest step still reads.
 */
export function BandStrip() {
  return (
    <svg width={30} height={11} viewBox="0 0 30 11" className="block">
      <rect x={0.5} y={0.5} width={10} height={10} style={{ fill: "var(--viz-band-1)" }} />
      <rect x={10.5} y={0.5} width={9} height={10} style={{ fill: "var(--viz-band-2)" }} />
      <rect x={19.5} y={0.5} width={10} height={10} style={{ fill: "var(--surface-raised)" }} />
      <line
        x1={10.5}
        y1={0.5}
        x2={10.5}
        y2={10.5}
        style={{ stroke: "var(--thread)", strokeWidth: 1 }}
      />
      <line
        x1={19.5}
        y1={0.5}
        x2={19.5}
        y2={10.5}
        style={{ stroke: "var(--thread)", strokeWidth: 1 }}
      />
      <rect
        x={0.5}
        y={0.5}
        width={29}
        height={10}
        rx={2}
        style={{ fill: "none", stroke: "var(--border-strong)", strokeWidth: 1 }}
      />
    </svg>
  );
}

/**
 * The "another branch" arrow as a path, so it is drawn in the chart's own stroke and never by a
 * system font's "↗" (T200 review C2-06). Its box is `size` px square with its top left at (x, y).
 */
export function otherBranchPath(x: number, y: number, size: number): string {
  const k = size / 12;
  const p = (px: number, py: number) =>
    `${Math.round((x + px * k) * 10) / 10} ${Math.round((y + py * k) * 10) / 10}`;
  return `M${p(2.5, 9.5)} L${p(9.5, 2.5)} M${p(4, 2.5)} L${p(9.5, 2.5)} L${p(9.5, 8)}`;
}

/** The "another branch" arrow as a swatch (the footer's "↗ = outro ramo"), in the text colour. */
export function SwatchOtherBranch({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
      <path
        d={otherBranchPath(0, 0, size)}
        style={{
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.25,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        }}
      />
    </svg>
  );
}
