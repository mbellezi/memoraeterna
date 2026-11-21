import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { english, portuguese } from "./primitives-controls-copy";
import { PrimitivesSettings } from "./primitives-settings";

export const surface = "primitives-settings";

const t = screenTranslator();

const copy = screenLocale() === "pt-BR" ? portuguese : english;

export const fixtures: ScreenModule["fixtures"] = {
  success: { "primitivesSettings.count": [32] },
  empty: { "primitivesSettings.count": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly number[]> =>
  (
    window.app as unknown as { primitivesSettings: { count(): Promise<readonly number[]> } }
  ).primitivesSettings.count();

export function render() {
  return <PrimitivesSettings t={t} copy={copy} load={load} />;
}
