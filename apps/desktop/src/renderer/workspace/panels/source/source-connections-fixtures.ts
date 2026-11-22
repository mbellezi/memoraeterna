import type { SourceDetail } from "../../../../shared/ipc";
import { noteIds, noteSpecs, sourceFixture, uuid } from "./source-panel-fixtures";

/** The same source with a connection of each state a row names: applied, suggested and kept. */
export function relationStatesFixture(now: number = Date.now()): SourceDetail {
  const base = sourceFixture(now);
  const [applied, suggested] = base.relations;
  return {
    ...base,
    relations: [
      applied!,
      suggested!,
      {
        ...applied!,
        id: uuid(43),
        sourceAtomicNoteId: noteIds[2] as string,
        targetAtomicNoteId: noteIds[0] as string,
        sourceTitle: noteSpecs[2][0],
        targetTitle: noteSpecs[0][0],
        relationType: "extends",
        state: "kept",
        explanation: "You kept this one: shade and safe lanes both raise the use of the street."
      }
    ]
  };
}
