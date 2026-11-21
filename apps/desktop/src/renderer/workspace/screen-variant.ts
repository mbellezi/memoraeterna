/**
 * The named fixture variant a screen module renders (`npm run screens -- --variant neighbours-40`).
 * The screens tool builds the variant's dataset in the page (`scripts/screens/fixtures/`, pt-BR and
 * en text, deterministic) and sets `window.__screenVariant` before each mount; outside the tool, and
 * in a run that names no variant, there is none and a screen module renders its own default data.
 *
 * A screen module reads it at render or answer time, not at import time (one page mounts many
 * variants in turn), and the tool fails a capture whose surface never read the variant it was given:
 * a surface cannot render a default dataset under another dataset's name.
 *
 *   const variant = screenVariant<NeighboursFixture>("neighbours");   // null without --variant
 *   // a function fixture: "relations.neighbourhood": () => toIpc(screenVariant("neighbours")?.data ?? mine)
 */
export interface ScreenVariant<T = unknown> {
  /** `neighbours-40`, `topics-300`, `density-1000`… */
  name: string;
  /** `neighbours`, `panel`, `topics`, `ramo`, `diff` or `density`. */
  family: string;
  /** The interface language of the run. */
  locale: string;
  /** The language of the fixture's text: pt-BR, or English for every other locale. */
  language: "pt-BR" | "en";
  /** The dataset, as the family's generator in `scripts/screens/fixtures/` returns it. */
  data: T;
}

/**
 * The active variant, or null when the run names none. Asking for a family the active variant is not
 * in throws: `--variant topics-30` on a surface that reads `neighbours` is a mistake to see, not to
 * paper over with default data.
 */
export function screenVariant<T = unknown>(family: string): ScreenVariant<T> | null {
  const value = (globalThis as { __screenVariant?: unknown }).__screenVariant;
  if (value === undefined || value === null) return null;
  const variant = value as ScreenVariant<T>;
  if (variant.family !== family)
    throw new Error(
      `This screen reads the ${family} variants but the run asked for ${variant.name} (${variant.family})`
    );
  return variant;
}
