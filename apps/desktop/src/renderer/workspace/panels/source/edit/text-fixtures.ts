import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedText } from "./source-edit-fixtures";

/** The text in place (9a), a section rewritten; a save is accepted and marks the notes as following the earlier text. */
export const fixtures: ScreenModule["fixtures"] = editFixtures();

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  requestEdit(uuid(1), typedText(editedPaper()));
}
