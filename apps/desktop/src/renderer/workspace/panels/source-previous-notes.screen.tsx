import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as previousFixtures } from "./source/edit/previous-notes-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-previous-notes";

/**
 * "Notas do texto anterior" (T241, MNOTES): after an update, the notes the person edited or
 * approved stay with the previous text, listed apart on "Notas" with the version they cite.
 * `notes=click:[data-tab=notes];wait:400;click:[data-previous-notes] summary;wait:300` opens them.
 */
export const fixtures: ScreenModule["fixtures"] = previousFixtures;

export function render() {
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
