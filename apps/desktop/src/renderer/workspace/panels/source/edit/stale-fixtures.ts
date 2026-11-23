import type { ScreenModule } from "../../../surfaces";
import { editFixtures, editedPaper, rewrittenText } from "./source-edit-fixtures";

/**
 * The persistent line (9c): the paper's text was edited two days ago and its notes not made again.
 * No edit is open. The text is the rewritten one; "Versões anteriores" opens the earlier.
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  detail: (now) => editedPaper(now, { stale: true, text: rewrittenText(editedPaper(now)) })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  // The page opens as it is.
}
