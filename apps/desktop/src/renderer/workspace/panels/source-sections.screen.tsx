import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { manySectionsProgress } from "./source/source-sections-fixtures";
import {
  sourceFixtureAddress,
  sourceFixtureTitle,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-sections";

/**
 * The Source panel while a long text is read in many small sections: the strip's ruler merges the
 * runs of sections under 6 px into one segment ("+N seções") and says what its bar looks mean.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false, manySectionsProgress),
  empty: sourcePanelFixtures(true, manySectionsProgress)
};

export function render() {
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
