import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { PrimitivesFeedback, type TableRecord } from "./primitives-feedback";
import { english, portuguese, recordsFor } from "./primitives-controls-copy";

export const surface = "primitives-feedback";

const t = screenTranslator();

const copy = screenLocale() === "pt-BR" ? portuguese : english;

export const fixtures: ScreenModule["fixtures"] = {
  success: { "primitivesFeedback.rows": recordsFor(copy) },
  empty: { "primitivesFeedback.rows": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly TableRecord[]> =>
  (
    window.app as unknown as { primitivesFeedback: { rows(): Promise<readonly TableRecord[]> } }
  ).primitivesFeedback.rows();

export function render() {
  return <PrimitivesFeedback t={t} copy={copy} load={load} />;
}
