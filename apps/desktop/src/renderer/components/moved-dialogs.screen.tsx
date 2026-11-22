import { screenTranslator } from "../workspace/screen-locale";
import type { ScreenModule } from "../workspace/surfaces";
import { MovedDialogsGallery } from "./moved-dialogs-screen-frame";

export const surface = "moved-dialogs";

const t = screenTranslator();

/** No data of its own: the dialogs read nothing but what the gallery hands them. */
export const fixtures: ScreenModule["fixtures"] = { success: {}, empty: {} };

/** The screen fills the window; the dialogs stand over it. */
export const fullWindow = true;

/**
 * The three dialogs that stopped being native `<dialog>` elements (T219, D17), each behind a button so
 * the screens tool opens them with `--interact` (`click:[data-open=leave]`, `name`, `move`). The Obsidian
 * comparison, the fourth, opens from Settings › Integrations.
 */
export function render() {
  return <MovedDialogsGallery t={t} />;
}
