import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  doneProgress,
  paperFixture,
  paperListedAddress,
  paperListedChunkId,
  paperQuestionAddress,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-passages";

/**
 * The Source panel landed on a passage the text cannot place (design record 6.4): the passage
 * list opens on it. The passage opens a section with its heading, and the one after it holds only
 * a converter's image marker, as in the E6 paper. It was reached from a Question, so the cited card
 * carries the origin band. The capture shows the list's cards at their size.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false, doneProgress, paperFixture, paperListedChunkId),
  empty: sourcePanelFixtures(true, doneProgress, paperFixture, paperListedChunkId)
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={paperListedAddress}
      opener={paperQuestionAddress}
      title="Replication and Analysis of Ebbinghaus' Forgetting Curve"
    />
  );
}
