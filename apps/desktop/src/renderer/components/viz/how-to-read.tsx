import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { StanceGlyph } from "../ui/glyphs";
import { kind as kindScale, type RelationKind } from "./scales";

/**
 * "Como ler" (F6 T200, D17; design §4.6 round 3-4): the one-line legend under a chart that draws
 * every mark it explains and then says it in words ("disc and spoke · decidida", the three cell
 * swatches, the dashed box). One line at 1440, two at most at 960 (A11). Each item keeps its mark
 * and its words together; the " · " belongs to the start of the item after it and is clipped when
 * that item starts a line, so no line ends or starts on a separator (T200 review round 4, item 9).
 * A swatch whose fill is under 1.5:1 on the sheet carries a 1 px `--thread` outline (`outlined`), so
 * it still reads as a box.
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
  // The items sit 16 px to the left of a clipping box; each draws its " · " in the 16 px before
  // it, so the separator of an item that starts a line falls outside the box and is not seen.
  return (
    <p
      data-viz-how-to-read=""
      className={cn(
        "m-0 flex min-w-0 items-start gap-x-3 text-xs text-muted-foreground",
        className
      )}
    >
      <span className="shrink-0 py-0.5 font-semibold text-secondary-foreground">{label}</span>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="-ml-4 flex flex-wrap items-center gap-y-1">
          {items.map((item) => (
            <span
              key={item.id}
              className="relative inline-flex items-center gap-1.5 whitespace-nowrap py-0.5 pl-4"
              data-viz-how-to-read-item=""
            >
              <span aria-hidden="true" className="absolute left-1.5" data-viz-separator="">
                ·
              </span>
              {item.mark ? (
                <span aria-hidden="true" className="inline-flex items-center">
                  {item.mark}
                </span>
              ) : null}
              <span>{item.text}</span>
            </span>
          ))}
        </span>
      </span>
    </p>
  );
}

/** A filled box swatch (cell steps, bands, ribbons). */
export function SwatchBox({
  token,
  outlined = false,
  dashed = false,
  strong = false,
  width = 14,
  height = 10
}: {
  token: string;
  /** A 1 px `--thread` outline, for fills under 1.5:1 on the sheet. */
  outlined?: boolean;
  /** A dashed outline in `--border-strong` (the direct-notes box). */
  dashed?: boolean;
  /** A solid 1 px `--border-strong` outline, for a fill that vanishes on the light card. */
  strong?: boolean;
  width?: number;
  height?: number;
}) {
  const stroke = dashed || strong ? "var(--border-strong)" : outlined ? "var(--thread)" : "none";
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
 * A neighbour's mark at ≤12 (design §5.1 round 3, the record's legend): a 16 px disc in the kind
 * hue with the kind glyph knocked out in the sheet colour, or, for a suggestion, the same disc
 * hollow (a 2 px ring in the hue) with the glyph in the hue. The glyph is the same `StanceGlyph`
 * the headers, chips and lists draw (10 px by default), so the mark names its kind without colour.
 * The dial (T212), the tree's and the lens's cards place it in SVG at (`cx`, `cy`); at 13-40 the
 * record draws an 8 px dot with no glyph (the header, the position and the list twin name it).
 */
export function KindMark({
  kind,
  cx,
  cy,
  r = 8,
  hollow = false,
  glyph = 10,
  sheet = "--surface-raised"
}: {
  kind: RelationKind;
  cx: number;
  cy: number;
  /** The disc's radius: 8 for the record's 16 px disc. */
  r?: number;
  /** A suggestion: a ring with the glyph in the hue. */
  hollow?: boolean;
  /** The glyph's size in px. */
  glyph?: number;
  /** The token of what the mark sits on: the knock-out colour and the hollow disc's fill. */
  sheet?: string;
}) {
  const scale = kindScale(kind);
  const at = (value: number) => Math.round(value * 10) / 10;
  return (
    <g data-viz-mark={kind} {...(hollow ? { "data-viz-mark-hollow": "" } : {})}>
      {hollow ? (
        <circle
          cx={at(cx)}
          cy={at(cy)}
          r={r - 1}
          style={{ fill: `var(${sheet})`, stroke: scale.color, strokeWidth: 2 }}
        />
      ) : (
        <circle cx={at(cx)} cy={at(cy)} r={r} style={{ fill: scale.color }} />
      )}
      {glyph > 0 ? (
        <g
          transform={`translate(${at(cx - glyph / 2)} ${at(cy - glyph / 2)})`}
          style={{ color: hollow ? scale.color : `var(${sheet})` }}
          data-viz-mark-glyph={scale.glyph}
        >
          <StanceGlyph stance={scale.glyph} size={glyph} />
        </g>
      ) : null}
    </g>
  );
}

/**
 * `KindMark` as a legend or list swatch, `size` px square (16 by default; a list row takes 18, so
 * the glyph is 12 px and its strokes stay apart). In a key, `glyph={false}` draws the hollow
 * suggestion as an open ring, so it reads as hollow beside the solid disc at 1x (round 4, item 1).
 */
export function SwatchKindMark({
  kind,
  hollow = false,
  size = 16,
  glyph = true
}: {
  kind: RelationKind;
  hollow?: boolean;
  size?: number;
  glyph?: boolean;
}) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block shrink-0">
      <KindMark
        kind={kind}
        cx={size / 2}
        cy={size / 2}
        r={size / 2}
        hollow={hollow}
        glyph={glyph ? Math.round(size * 0.65) : 0}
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

/** The dial's three confidence fills, centre outward: the alta band, the média band, the sheet. */
export const bandFills = ["--viz-band-1", "--viz-band-2", "--surface-raised"] as const;

/**
 * The confidence key (design §4.6, round 4): ONE strip of three joined cells in the dial's own
 * fills (the alta band, the média band, the sheet), outlined in `--border-strong` with `--thread`
 * dividers, and the three confidence words under their cells ("alta · média · baixa"). The fills
 * are 1.10-1.17:1 apart, so the words carry what the fills cannot (T200 review round 4, item 2).
 * Without `words` it is the strip alone.
 */
export function BandStrip({ words }: { words?: readonly [string, string, string] }) {
  return (
    <span
      className="inline-grid grid-cols-[repeat(3,minmax(1.75rem,auto))] gap-y-0.5"
      data-viz-band-strip=""
    >
      {bandFills.map((token, index) => (
        <span
          key={token}
          className={cn(
            "block h-2.5 border-y border-border-strong",
            index === 0 && "rounded-l-sm border-l",
            index === 2 && "rounded-r-sm border-r"
          )}
          style={{
            background: `var(${token})`,
            ...(index > 0 ? { borderLeft: "1px solid var(--thread)" } : {})
          }}
        />
      ))}
      {words?.map((word) => (
        <span key={word} className="px-1 text-center leading-none text-secondary-foreground">
          {word}
        </span>
      ))}
    </span>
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
