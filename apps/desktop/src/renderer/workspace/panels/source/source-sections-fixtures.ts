import type { LibrarySourceProgress } from "../../../../shared/ipc-library";
import { runningProgress } from "./source-panel-fixtures";

/**
 * A long text read in many small sections (a book chapter cut at every heading): the ruler merges
 * the runs of sections that would draw under 6 px into "+N seções".
 */
export function manySectionsProgress(now: number = Date.now()): NonNullable<LibrarySourceProgress> {
  const base = runningProgress(now);
  const small = Array.from({ length: 34 }, (_, index) => ({
    title: `Subseção ${index + 1}`,
    share: 0.012,
    notes: index < 6 ? 1 : 0,
    state: (index < 8 ? "done" : index === 8 ? "reading" : "pending") as
      "done" | "reading" | "pending"
  }));
  return {
    ...base,
    sections: [
      { title: "Introdução", share: 0.2, notes: 2, state: "done" },
      ...small,
      { title: "Discussão", share: 0.2, notes: 0, state: "pending" },
      { title: "Conclusão", share: 0.192, notes: 0, state: "pending" }
    ]
  };
}
