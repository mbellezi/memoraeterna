import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/stale-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-stale";

/**
 * The paper two days after its text was edited, its notes not made again (D47, frame 9c): the
 * persistent line in the strip's slot, read from the source's own marks, on every tab and after a
 * reload. `details=click:[data-tab=details];wait:300` shows "Detalhes" at rest: label-left rows,
 * "Editar fonte E" and "Renomear" beside the title.
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
