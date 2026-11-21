import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { PrimitivesSheet, type PrimitiveSample } from "./primitives-sheet";
import { english, portuguese } from "./primitives-sheet-copy";

export const surface = "primitives";

const t = screenTranslator();

// The sheet's sample words in the capture's language (pt-BR, or English for every other locale): a
// developer reference, not product copy, so they live beside the sheet and not in the locales.
const copy = screenLocale() === "pt-BR" ? portuguese : english;

const samples: readonly PrimitiveSample[] = copy.samples;

export const fixtures: ScreenModule["fixtures"] = {
  success: { "primitives.samples": samples },
  empty: { "primitives.samples": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly PrimitiveSample[]> =>
  (
    window.app as unknown as { primitives: { samples(): Promise<readonly PrimitiveSample[]> } }
  ).primitives.samples();

export function render() {
  return <PrimitivesSheet t={t} copy={copy} load={load} />;
}
