import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedText, withReviewedNotes } from "./source-edit-fixtures";

/**
 * The text in place (9a), a section rewritten; a save is accepted and marks the notes as following
 * the earlier text. Two of the paper's notes were reviewed by the person, so the strip's line counts
 * what the update archives and what it keeps (T243).
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  detail: (now) => withReviewedNotes(editedPaper(now))
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  requestEdit(uuid(1), typedText(withReviewedNotes(editedPaper())));
}
