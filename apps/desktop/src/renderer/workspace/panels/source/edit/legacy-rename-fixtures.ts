import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { oldBook } from "./legacy-fixtures";
import { editFixtures, typedRename } from "./source-edit-fixtures";

/** The rename of an older import's book (T241 round 3, N1): the store holds the book. */
export const fixtures: ScreenModule["fixtures"] = editFixtures({ detail: oldBook });

/** The rename, retyped: ↵ names what the save would drop. */
export function openRename(): void {
  const session = typedRename(oldBook());
  requestEdit(
    uuid(1),
    session.kind === "rename"
      ? { ...session, draft: "Cidades a pé: notas de campo (2.ª ed.)" }
      : session
  );
}
