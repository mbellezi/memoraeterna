import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/text-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-text";

/**
 * "Conteúdo" in place (D47, frame 9a): "Editar texto" open on the paper's text, a section
 * rewritten. `saved=click:[data-edit-save];wait:500` shows the strip after a text save (9b) with
 * "Atualizar notas com o texto novo" and its description; `later=click:[data-edit-save];wait:500;
 * click:[data-update-later];wait:300` the persistent line that follows (9c).
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
