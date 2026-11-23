import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, openRename } from "./source/edit/legacy-rename-fixtures";
import { sourceFixtureAddress } from "./source/source-panel-fixtures";

export const surface = "source-edit-legacy-rename";

/**
 * The rename of an older import's book (T241 round 3, N1): `asked=focus:h1 input;key:Enter;wait:500`
 * shows the line under the field that names the stored values the save would drop, with "Salvar
 * mesmo assim ↵" and "Corrigir em Detalhes".
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  openRename();
  return (
    <FramedSource
      surface={surface}
      address={sourceFixtureAddress}
      title="Cidades a pé: notas de campo"
    />
  );
}
