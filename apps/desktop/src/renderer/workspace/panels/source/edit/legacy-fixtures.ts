import type { SourceDetail } from "../../../../../shared/ipc";
import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedForm } from "./source-edit-fixtures";

/**
 * A book an older import stored (T241 round 3, N1): its 203 tags over the cap of 200, an ISBN whose check
 * digit is wrong, a date of three digits, a creator's role the list does not hold and an old
 * detail of hers, a creator entry with no name that carries an ORCID and a sort name (named with
 * them, T243), and a key a book does not keep. A save names every one before it drops them; the
 * form shows them in their fields, flagged. Every value is synthetic.
 */
export function oldBook(now: number = Date.now()): SourceDetail {
  const detail = editedPaper(now);
  return {
    ...detail,
    type: "Book",
    title: "Cidades a pé: notas de campo",
    metadata: {
      ...detail.metadata,
      descriptor: {
        type: "Book",
        title: "Cidades a pé: notas de campo",
        language: "pt-BR",
        creators: [
          { name: "Ana Prado", role: "ilustrador", nickname: "Aninha" },
          { name: "Rui Matos", role: "autor" },
          {
            name: " ",
            role: "autor",
            sortName: "Lima, Ana",
            externalIds: { orcid: "0000-0002-1825-0097" }
          }
        ],
        // 203 tags over a cap of 200: the save removes 3 values, counted as 3 (V7).
        tags: ["Rio, RJ", ...Array.from({ length: 202 }, (_, index) => `rua ${index + 1}`)],
        isbn13: "9780306406158",
        publicationDate: "199",
        url: "not a url",
        edition: "2",
        publisher: "Editora Fictícia"
      }
    }
  };
}

export const fixtures: ScreenModule["fixtures"] = editFixtures({ detail: oldBook });

/**
 * The form with one field typed, one in sight at the form's head (A2: the footer's count names a
 * field the person can see): its save names what it would drop.
 */
export function openForm(): void {
  const session = typedForm(oldBook());
  requestEdit(
    uuid(1),
    session.kind === "form" ? { ...session, typed: { subtitle: "Caderno de campo" } } : session
  );
}
