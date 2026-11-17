import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  doneProgress,
  paperFixture,
  paperListedAddress,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-passages";

/**
 * The Source panel landed on a passage the text cannot place (design record 6.4): the passage
 * list opens on it. The passage opens a section with its heading, and the one after it holds only
 * a converter's image marker, as in the E6 paper. The capture shows the list's cards at their size.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false, doneProgress, paperFixture),
  empty: sourcePanelFixtures(true, doneProgress, paperFixture)
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={paperListedAddress}
      title="Replication and Analysis of Ebbinghaus' Forgetting Curve"
    />
  );
}
