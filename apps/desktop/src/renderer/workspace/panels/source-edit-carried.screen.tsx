import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, openForm } from "./source/edit/carried-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-carried";

/**
 * A creator's details kept under a changed name (T241 round 7, D1): "Detalhes" with the first
 * author retyped two letters off. `carried=click:[data-edit-save];wait:500` shows the ask that
 * names the ORCID and the sort name the save keeps on the new name ("Confira antes de salvar:"),
 * with "Salvar mesmo assim".
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  openForm();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
