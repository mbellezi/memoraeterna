import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, openForm } from "./source/edit/legacy-fixtures";
import { sourceFixtureAddress } from "./source/source-panel-fixtures";

export const surface = "source-edit-legacy";

/**
 * Stored values a save would drop (T241 round 3, N1): an older import's book, its form open with
 * the edition typed. The refused values show in their fields, flagged with the reason;
 * `asked=click:[data-edit-save];wait:500` shows the line that names them above the buttons, with
 * "Salvar mesmo assim".
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  openForm();
  return (
    <FramedSource
      surface={surface}
      address={sourceFixtureAddress}
      title="Cidades a pé: notas de campo"
    />
  );
}
