import type { SourceDetail } from "../../../../../shared/ipc";
import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { editFixtures, editedPaper } from "./source-edit-fixtures";

const day = 24 * 3_600_000;

/**
 * The paper after an update over a new text (T241, MNOTES): two notes the person edited or
 * approved stayed with the previous text, as `sourceDetailSchema`'s `previousVersionNotes` carries
 * them (each a note as `atomicNotes` holds it, plus `citedVersionAt` and `citedDocumentId`). They
 * cite the paper's text, so their rows show the place a current note's would. Every value is
 * synthetic.
 */
export function paperWithPreviousNotes(now: number = Date.now()): SourceDetail {
  const detail = editedPaper(now);
  const [first] = detail.atomicNotes;
  if (!first) throw new Error("the edited paper has notes");
  const citedVersionAt = new Date(now - 3 * day).toISOString();
  const citedDocumentId = detail.documents[0]?.id ?? uuid(149);
  const kept = (index: number, title: string, hours: number) => ({
    ...first,
    id: uuid(150 + index),
    title,
    createdAt: new Date(now - 4 * day - hours * 3_600_000).toISOString(),
    citedVersionAt,
    citedDocumentId
  });
  return {
    ...detail,
    previousVersionNotes: [
      kept(0, "Bogotá's lanes came before Medellín's crossings", 2),
      kept(1, "The 2016 count found fewer cars on the redesigned avenue", 5)
    ]
  };
}

export const fixtures: ScreenModule["fixtures"] = editFixtures({ detail: paperWithPreviousNotes });
