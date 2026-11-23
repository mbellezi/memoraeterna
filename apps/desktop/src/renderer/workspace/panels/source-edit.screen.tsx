import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { requestEdit } from "./source/edit/edit-intent";
import { editFixtures, editedPaper, typedForm } from "./source/edit/source-edit-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle, uuid } from "./source/source-panel-fixtures";

export const surface = "source-edit";

/**
 * "Detalhes" in place (D47, frame 8b): "Editar fonte" open on the paper, two fields changed (their
 * dots, the footer's count), the footer on the panel's bottom edge. Interactions: the catalogue's
 * change list (`lookup=click:[data-catalogue-lookup];wait:400`), the save and its "Salvo"
 * (`saved=click:[data-edit-save];wait:400`), Esc on the dirty form
 * (`esc=focus:[data-field=edit-venue] input;key:Escape;wait:200`).
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures();

export function render() {
  requestEdit(uuid(1), typedForm(editedPaper()));
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
