import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/locked-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-locked";

/**
 * The run guard (D47, frame 9e): the paper's notes started while its form was open. The fields
 * read only, the values stay, "Salvar alterações" is unavailable and the footer says when it will
 * be: "Disponível para salvar quando as notas terminarem".
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
