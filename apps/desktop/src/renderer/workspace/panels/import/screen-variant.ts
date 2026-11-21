/**
 * Screens only: the extra frame an import screen module draws in its success mode ("3b", "2b",
 * "duplicate", …). `npm run screens` captures four modes per surface, and the design has more
 * frames than that; a capture of one of them is a run with this constant set (T202's capture
 * driver rewrites it, runs one surface and puts it back), so no surface id is added per frame.
 * Null draws each module's own four modes. Each module names the variants it knows.
 */
export const screenVariant: string | null = null;
