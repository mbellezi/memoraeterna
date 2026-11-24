import type { ScreenModule } from "../../../surfaces";
import {
  editFixtures,
  editedPaper,
  rewrittenText,
  withReviewedNotes
} from "./source-edit-fixtures";

/**
 * The persistent line (9c): the paper's text was edited two days ago and its notes not made again.
 * No edit is open. The text is the rewritten one; "Versões anteriores" opens the earlier. Two notes
 * were reviewed by the person: the line's "Saiba mais" counts both groups (T243).
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  detail: (now) =>
    withReviewedNotes(editedPaper(now, { stale: true, text: rewrittenText(editedPaper(now)) }))
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  // The page opens as it is.
}
