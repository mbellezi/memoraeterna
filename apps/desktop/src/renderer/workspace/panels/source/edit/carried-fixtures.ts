import type { SourceDetail } from "../../../../../shared/ipc";
import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { baseValues } from "./edit-model";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedForm } from "./source-edit-fixtures";

/**
 * The ordinary paper with its first author's ORCID and sort name stored (T241 round 7, D1). The
 * form has that name retyped two letters off ("R. Andreda"): the save keeps the ORCID and the sort
 * name on it, and names both for a check before it sends anything. Every value is synthetic.
 */
export function carriedPaper(now: number = Date.now()): SourceDetail {
  const detail = editedPaper(now);
  const descriptor = detail.metadata.descriptor as Record<string, unknown>;
  const creators = (descriptor.creators as Array<Record<string, unknown>>).map((creator, index) =>
    index === 0
      ? { ...creator, sortName: "Andrade, R.", externalIds: { orcid: "0000-0002-1825-0097" } }
      : creator
  );
  return { ...detail, metadata: { ...detail.metadata, descriptor: { ...descriptor, creators } } };
}

export const fixtures: ScreenModule["fixtures"] = editFixtures({ detail: carriedPaper });

/** The form with the first author's name typed two letters off. */
export function openForm(): void {
  const detail = carriedPaper();
  const creators = (baseValues(detail).creators ?? "").replace("R. Andrade", "R. Andreda");
  const session = typedForm(detail);
  requestEdit(uuid(1), session.kind === "form" ? { ...session, typed: { creators } } : session);
}
