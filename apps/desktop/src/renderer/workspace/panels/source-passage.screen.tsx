import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  doneProgress,
  paperAddress,
  paperFixture,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-passage";

/**
 * The Source panel landed on a cited passage (`#passage`, design record 6.4): a finished paper
 * whose Results passage holds a pipe table and a converter's comment markers. The capture shows
 * where the landing puts the passage under the sticky ribbon and how the reader draws its text.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false, doneProgress, paperFixture),
  empty: sourcePanelFixtures(true, doneProgress, paperFixture)
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={paperAddress}
      title="Replication and Analysis of Ebbinghaus' Forgetting Curve"
    />
  );
}
