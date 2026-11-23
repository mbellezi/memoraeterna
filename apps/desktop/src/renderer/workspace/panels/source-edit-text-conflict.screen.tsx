import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/text-conflict-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-text-conflict";

/**
 * A refused text save (D47, frame 9d): the text is still in the editor; the band offers
 * "Recarregar e manter minhas mudanças", "Copiar meu texto" and "Descartar minhas mudanças".
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
