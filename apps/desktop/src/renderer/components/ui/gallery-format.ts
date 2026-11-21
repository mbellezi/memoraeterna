/**
 * Number formats of the galleries' sample copy: a percent is the formatter's own (so pt-BR and en read
 * "42%" and French reads "42 %" with its own space), never a typed string. Developer-reference helpers,
 * like the galleries.
 */

/** A fraction as a percent in the language: `percent("pt-BR", 0.42)` is "42%". */
export const percent = (locale: string, fraction: number): string =>
  new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(fraction);

/**
 * The unit a number field draws after a whole percent ("%", or the language's own narrow space and
 * sign): what the percent formatter puts after the digits.
 */
export function percentUnit(locale: string): string {
  const parts = new Intl.NumberFormat(locale, { style: "percent" }).formatToParts(0.5);
  const at = parts.findIndex((part) => part.type === "percentSign");
  if (at < 0) return "%";
  const before = parts[at - 1];
  return `${before?.type === "literal" ? before.value : ""}${parts[at]?.value ?? "%"}`;
}

/** The moment the galleries' relative dates count from, so a capture never changes with the clock. */
export const galleryNow = Date.parse("2026-11-21T12:00:00Z");
