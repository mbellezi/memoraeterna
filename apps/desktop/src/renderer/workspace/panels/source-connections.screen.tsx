import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { relationStatesFixture } from "./source/source-connections-fixtures";
import {
  doneProgress,
  sourceFixtureAddress,
  sourceFixtureTitle,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-connections";

/**
 * The Source panel's Connections tab (reached by a `#relation=` address) with a connection of each
 * state: an applied one says nothing after its word, a suggested one says "Sugerida", a kept one
 * says "Mantida", and none says how sure the matcher was (D60).
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false, doneProgress, relationStatesFixture),
  empty: sourcePanelFixtures(true, doneProgress, relationStatesFixture)
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={`${sourceFixtureAddress}#relation=00000000-0000-4000-8000-000000000041`}
      title={sourceFixtureTitle}
    />
  );
}
