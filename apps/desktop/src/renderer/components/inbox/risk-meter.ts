import type { ChangeSetRisk } from "@app/domain";

/**
 * The risk meter's drawing (design record §5.11): three bars, 3 / 2 / 1 of them filled for high /
 * medium / low, in the level's state token (danger, warning, secondary). It is kept apart from the
 * component so the contrast test reads the very segments `RiskMeter` draws.
 */

/** How many of the meter's three bars a risk fills. */
export const riskBars: Record<ChangeSetRisk, 1 | 2 | 3> = { high: 3, medium: 2, low: 1 };

/** The token a level is drawn in (its word beside the meter takes the same one). */
export const riskToken: Record<
  ChangeSetRisk,
  "--state-danger" | "--state-warning" | "--text-secondary"
> = {
  high: "--state-danger",
  medium: "--state-warning",
  low: "--text-secondary"
};

export interface RiskSegment {
  /** In the 14 × 14 viewBox. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** A filled bar is painted with its fill; an unfilled one with its outline. */
  paint: "fill" | "stroke";
  /** The paint's opacity over the surface. */
  opacity: number;
}

/** The width of an unfilled bar's outline, drawn inside the bar's box. */
export const riskOutline = 1;

/**
 * The three bars of a level, shortest first. A filled bar is solid; an unfilled one is its
 * outline, in the same token at full strength: a faint tint fell to 1.5:1 and failed the glyph
 * contrast gate (X12), and filled against hollow tells the level apart without its colour.
 */
export function riskSegments(risk: ChangeSetRisk): RiskSegment[] {
  const filled = riskBars[risk];
  return [0, 1, 2].map((bar) => {
    const box = { x: 1 + bar * 4.5, y: 9 - bar * 3.5, width: 3, height: 4 + bar * 3.5 };
    if (bar < filled) return { ...box, paint: "fill", opacity: 1 };
    // The stroke is centred on the edge: inset by half of it, the outline fills the same box.
    const inset = riskOutline / 2;
    return {
      x: box.x + inset,
      y: box.y + inset,
      width: box.width - riskOutline,
      height: box.height - riskOutline,
      paint: "stroke",
      opacity: 1
    };
  });
}
