import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedText } from "./source-edit-fixtures";

const minute = 60_000;

/** The text's refused save (9d): the store holds a newer version than the one the edit began on. */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  detail: (now) => editedPaper(now, { updatedAt: now - minute })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  const now = Date.now();
  requestEdit(uuid(1), typedText(editedPaper(now, { updatedAt: now - 30 * minute }), true));
}
