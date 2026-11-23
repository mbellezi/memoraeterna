import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/rename-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-rename";

/**
 * "Renomear" (D47, frame 8a): the title is a field inside the `h1`, retyped, with "↵ salva ·
 * Esc cancela" under it. Another window renamed the paper meanwhile, so
 * `conflict=focus:h1 input;key:Enter;wait:400` shows the refused rename recovered in its one
 * field: the typed title stays, "Na versão mais nova: …" says the other one, ↵ saves again.
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
