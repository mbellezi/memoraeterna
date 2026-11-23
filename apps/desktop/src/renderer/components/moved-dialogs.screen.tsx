import { screenTranslator } from "../workspace/screen-locale";
import type { ScreenModule } from "../workspace/surfaces";
import { MovedDialogsGallery } from "./moved-dialogs-screen-frame";

export const surface = "moved-dialogs";

const t = screenTranslator();

/** The count of topics the move dialog lists: the frame follows its read (loading, failed, none, or the buttons). */
export const fixtures: ScreenModule["fixtures"] = {
  success: { "movedDialogs.topics": [5] },
  empty: { "movedDialogs.topics": [] }
};

/** A call path the typed `window.app` does not have: only the fake one of the screens tool answers it. */
const load = (): Promise<readonly number[]> =>
  (
    window.app as unknown as { movedDialogs: { topics(): Promise<readonly number[]> } }
  ).movedDialogs.topics();

/** The screen fills the window; the dialogs stand over it. */
export const fullWindow = true;

/**
 * The three dialogs that stopped being native `<dialog>` elements (T219, D17), each behind a button so
 * the screens tool opens them with `--interact` (`click:[data-open=leave]`, `name`, `move`). The Obsidian
 * comparison, the fourth, opens from Settings › Integrations.
 */
export function render() {
  return <MovedDialogsGallery t={t} load={load} />;
}
