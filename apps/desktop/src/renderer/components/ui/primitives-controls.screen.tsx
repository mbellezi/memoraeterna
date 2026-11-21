import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { PrimitivesControls } from "./primitives-controls";
import { english, portuguese } from "./primitives-controls-copy";

export const surface = "primitives-controls";

const t = screenTranslator();

const copy = screenLocale() === "pt-BR" ? portuguese : english;

export const fixtures: ScreenModule["fixtures"] = {
  success: { "primitivesControls.tags": copy.tags.values },
  empty: { "primitivesControls.tags": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly string[]> =>
  (
    window.app as unknown as { primitivesControls: { tags(): Promise<readonly string[]> } }
  ).primitivesControls.tags();

export function render() {
  return <PrimitivesControls t={t} copy={copy} load={load} />;
}
