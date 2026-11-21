import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { PrimitivesControls } from "./primitives-controls";
import { english, portuguese } from "./primitives-controls-copy";

export const surface = "primitives-controls";

const t = screenTranslator();

const copy = screenLocale() === "pt-BR" ? portuguese : english;

/** Nothing loads here: every control rests in its states at once, so every mode shows the same page. */
export const fixtures: ScreenModule["fixtures"] = { success: {}, empty: {} };

export function render() {
  return <PrimitivesControls t={t} copy={copy} />;
}
