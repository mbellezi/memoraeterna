/**
 * Which of two inks reads on a fill (F6 T214 round 3, C1): a topic's name set inside its disc has no
 * plate, so it is drawn in whichever of the page's two inks (the primary text and the canvas
 * ground) has the greater WCAG contrast with the disc's fill. Pure: the colours are the tokens read
 * from the page as `#rrggbb`.
 */

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** The relative luminance of a `#rrggbb` colour (WCAG 2.x), or null for any other form. */
export function luminanceOf(hex: string): number | null {
  const match = /^#([0-9a-f]{6})$/iu.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return (
    0.2126 * channel((value >> 16) & 255) +
    0.7152 * channel((value >> 8) & 255) +
    0.0722 * channel(value & 255)
  );
}

/** The contrast ratio of two `#rrggbb` colours (1 to 21), or null when one is not that form. */
export function contrastOf(a: string, b: string): number | null {
  const [x, y] = [luminanceOf(a), luminanceOf(b)];
  if (x === null || y === null) return null;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `first` or `second`, whichever reads better on `fill`; `first` when a colour cannot be read. */
export function inkOn(fill: string, first: string, second: string): string {
  const [a, b] = [contrastOf(fill, first), contrastOf(fill, second)];
  if (a === null || b === null) return first;
  return b > a ? second : first;
}
