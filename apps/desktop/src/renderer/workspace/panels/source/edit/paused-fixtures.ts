import type { ScreenModule } from "../../../surfaces";
import { runningProgress, uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedForm } from "./source-edit-fixtures";

/**
 * The run guard on a paused run (T241 round 3, N2): the person paused the paper's notes while its
 * form was open. Any unfinished run holds editing, and the lines say which state it is in.
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  progress: (now = Date.now()) => ({ ...runningProgress(now), paused: true })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  requestEdit(uuid(1), typedForm(editedPaper()));
}
