import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedRename } from "./source-edit-fixtures";

const minute = 60_000;

/** The rename (8a): every save refused, the store holding a title another window wrote. */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  refuse: true,
  detail: (now) =>
    editedPaper(now, { title: "Complete streets in two Andean cities", updatedAt: now - minute })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  const now = Date.now();
  requestEdit(uuid(1), typedRename(editedPaper(now, { updatedAt: now - 30 * minute })));
}
