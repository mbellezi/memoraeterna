import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, refusedForm } from "./source-edit-fixtures";

const minute = 60_000;

/** The form's refused save (9f): the store holds a newer version, another venue; the page's edit began on the one before. */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  detail: (now) =>
    editedPaper(now, { venue: "Journal of Urban Studies and Planning", updatedAt: now - minute })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  const now = Date.now();
  requestEdit(uuid(1), refusedForm(editedPaper(now, { updatedAt: now - 30 * minute })));
}
