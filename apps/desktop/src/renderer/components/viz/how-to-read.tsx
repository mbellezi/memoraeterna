import { Fragment, type ReactNode } from "react";

import { cn } from "../../lib/cn";
import { StanceGlyph } from "../ui/glyphs";
import { bandFills, confidenceBands, kind as kindScale, type RelationKind } from "./scales";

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
  /**
   * What a drawn mark says in words of its own (the band strip's "alta, média, baixa"): read by a
   * screen reader before `text`, since the mark itself is hidden from it (round 5, B6).
   */
  markText?: string;
  /** The words after the mark. */
  text: string;
  /**
   * Starts a new line here (a chart that measures its key, so a wrapped key never ends in a lone
   * item: T216 round 4 item 3). The break sits between items, never inside one.
   */
  breakBefore?: boolean;
  /**
   * Follows the item before it with no " · " (a lead sentence and its first swatch: "… em 7 dias: ▢
   * nenhuma"). The lead is an item of its own, so it wraps in the box like any sentence with no mark
   * instead of running past the box's edge inside a mark (T233 V2: cut at 1280 px with the context
   * panel docked).
   */
  joined?: boolean;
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
  // Every item and the label are 24 px rows with their words centred, so "Como ler", the item
  // words and the band strip's words share one baseline (round 5, C2).
  return (
    <p
      data-viz-how-to-read=""
      className={cn(
        "m-0 flex min-w-0 items-start gap-x-3 text-xs text-muted-foreground",
        className
      )}
    >
      <span className="shrink-0 font-semibold leading-6 text-secondary-foreground">{label}</span>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="-ml-4 flex flex-wrap items-center gap-y-1">
          {items.map((item) => (
            <Fragment key={item.id}>
              {item.breakBefore ? (
                <span aria-hidden="true" className="basis-full" data-viz-break="" />
              ) : null}
              <span
                // A sentence wraps in the box rather than run past its edge (round 5); an item with a
                // mark keeps the mark whole and wraps its words only when the item alone is wider
                // than the line (T233 V2 round 2: the Grafo's topic line was cut at 1440 px).
                className="relative inline-flex min-h-6 max-w-full min-w-0 items-center gap-1.5 pl-4 [text-wrap:pretty]"
                data-viz-how-to-read-item=""
              >
                {item.joined ? null : (
                  <span aria-hidden="true" className="absolute left-1.5" data-viz-separator="">
                    ·
                  </span>
                )}
                {item.mark ? (
                  <span aria-hidden="true" className="inline-flex shrink-0 items-center">
                    {item.mark}
                  </span>
                ) : null}
                {item.markText ? <span className="sr-only">{`${item.markText}: `}</span> : null}
                <span className="min-w-0">{item.text}</span>
              </span>
            </Fragment>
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
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block"
      data-contrast-key=""
    >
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
  width = 16,
  exception
}: {
  token: string;
  dashed?: boolean;
  strokeWidth?: number;
  width?: number;
  /**
   * The registered contrast exception (`scripts/contrast`) the line is drawn under, as the dial's 13-40
   * leaders are (`vizLeaderOnBands`, D21). The swatch is then a tagged drawing whose line is a mark that
   * names the exception, so the screens' scan judges it at the rule's own bar and lists the use.
   */
  exception?: string;
}) {
  return (
    <svg
      width={width}
      height={10}
      viewBox={`0 0 ${width} 10`}
      className="block"
      {...(exception ? { "data-contrast-drawing": "" } : {})}
    >
      <line
        x1={0}
        y1={5}
        x2={width}
        y2={5}
        style={{ stroke: `var(${token})`, strokeWidth, strokeDasharray: dashed ? "4 3" : "none" }}
        {...(exception
          ? { "data-contrast-mark": "leader-swatch", "data-contrast-exception": exception }
          : {})}
      />
    </svg>
  );
}

/**
 * A dot swatch: filled (decided), or hollow with a ring in the hue (suggested). A key's hollow marks
 * have no fill of their own (nothing lies under them to cover): the ring is the glyph a scan reads,
 * as a person does (T233 V2: a sheet-filled ring read 1:1 in the journeys' scan).
 */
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
            ? { fill: "none", stroke: `var(${token})`, strokeWidth: 1.5 }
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
  sheet = "--surface-raised",
  open = false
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
  /**
   * A hollow disc with no fill of its own: a swatch in a key or a list row, where nothing is drawn
   * under it to cover. Its ring and glyph are then what a scan reads it by, as a person does (T233
   * V2: a sheet-filled ring read 1:1 in the journeys' scan, which takes an icon's fill first).
   */
  open?: boolean;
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
          style={{ fill: open ? "none" : `var(${sheet})`, stroke: scale.color, strokeWidth: 2 }}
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
        open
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
            ? { fill: "none", stroke: `var(${token})`, strokeWidth: 1.5 }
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
 * The confidence key (design §4.6, round 4): ONE strip of three joined cells in the dial's own
 * fills (`bandFills`: the alta band, the média band, the sheet), outlined in `--border-subtle` (a legend swatch, not a control; round 6) with
 * `--thread` dividers. With `words` each cell holds its word ("alta | média | baixa", in
 * `--text-secondary`, ≥6:1 on every fill), so the strip sits on the key's one baseline and the
 * row keeps one height (T200 review round 5, C2); the fills are 1.10-1.17:1 apart, so the words
 * carry what the fills cannot. Without `words` it is a 10 px strip alone. The strip is drawn for
 * the eye: the key item names the words for a screen reader (`HowToReadItem.markText`).
 */
export function BandStrip({ words }: { words?: readonly [string, string, string] }) {
  return (
    <span className="inline-flex items-stretch" data-viz-band-strip="">
      {confidenceBands.map((value, index) => (
        <span
          key={value}
          className={cn(
            "block border-y border-border",
            words ? "px-1.5 leading-[1.125rem] text-secondary-foreground" : "h-2.5 w-7",
            index === 0 && "rounded-l-sm border-l",
            index === 2 && "rounded-r-sm border-r"
          )}
          style={{
            background: `var(${bandFills[value]})`,
            ...(index > 0 ? { borderLeft: "1px solid var(--thread)" } : {})
          }}
        >
          {words?.[index]}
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
