import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  doneProgress,
  paperAddress,
  paperFixture,
  paperQuestionAddress,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-passage";

/**
 * The Source panel landed on a cited passage (`#passage`, design record 6.4) from a Question's
 * second citation: a finished paper whose Results passage holds a pipe table and a converter's
 * comment markers. The capture shows the banner ("Aberto pela citação 2 de “…”", "Voltar à resposta
 * ⌘["), where the landing puts the passage under the sticky ribbon and how the reader draws it.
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
      opener={paperQuestionAddress}
      title="Replication and Analysis of Ebbinghaus' Forgetting Curve"
    />
  );
}
