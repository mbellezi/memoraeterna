import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedForm } from "./source-edit-fixtures";

/** The run guard (9e): the paper's notes are being made while its form is open. */
export const fixtures: ScreenModule["fixtures"] = editFixtures({ running: true });

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  requestEdit(uuid(1), typedForm(editedPaper()));
}
