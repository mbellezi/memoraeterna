/**
 * The named fixture variant a screen module renders (`npm run screens -- --variant neighbours-40`).
 * The screens tool builds the variant's dataset in the page (`scripts/screens/fixtures/`, pt-BR and
 * en text, deterministic) and sets `window.__screenVariant` before each mount; outside the tool, and
 * in a run that names no variant, there is none and a screen module renders its own default data.
 *
 * A screen module reads it at render or answer time, not at import time (one page mounts many
 * variants in turn), and only through `screenVariant(family)`: each read tells the tool which family
 * the surface asked for and which variant name it was handed, and the tool fails a capture whose
 * surface never read through here, asked for another family, or was handed another name than the
 * run requested. A surface cannot render a default dataset under another dataset's name.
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

type Globals = {
  __screenVariant?: unknown;
  /** Set by the screens page: notes each read (the family asked for, the name handed over). */
  __screenVariantRead?: (family: string, name: string) => void;
};

function active(): ScreenVariant | null {
  const value = (globalThis as Globals).__screenVariant;
  return value === undefined || value === null ? null : (value as ScreenVariant);
}

/**
 * The active variant, or null when the run names none. Asking for a family the active variant is not
 * in throws: `--variant topics-30` on a surface that reads `neighbours` is a mistake to see, not to
 * paper over with default data. The read is reported to the screens tool either way.
 */
export function screenVariant<T = unknown>(family: string): ScreenVariant<T> | null {
  const variant = active();
  if (variant === null) return null;
  (globalThis as Globals).__screenVariantRead?.(family, variant.name);
  if (variant.family !== family)
    throw new Error(
      `This screen reads the ${family} variants but the run asked for ${variant.name} (${variant.family})`
    );
  return variant as ScreenVariant<T>;
}

/**
 * For tooling that accepts any family (the screens tool's own self-test surface): the active
 * variant whatever its family. A product surface reads `screenVariant(family)` instead.
 */
export function anyScreenVariant(): ScreenVariant | null {
  const variant = active();
  if (variant !== null) (globalThis as Globals).__screenVariantRead?.("*", variant.name);
  return variant;
}
