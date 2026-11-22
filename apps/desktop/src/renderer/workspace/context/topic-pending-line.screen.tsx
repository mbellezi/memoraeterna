import {
  screenAppLanguage,
  screenTopicDiff
} from "../../components/viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { fixtureDiffSummary } from "../../components/viz/__fixtures__/diff-fixtures";
import type { ScreenModule } from "../surfaces";
import { ContextColumn, t } from "./context-fixtures";
import { PendingLine } from "./topic-pending-line";

/**
 * The topic panel's pending structure change (F6 T215, chain link 2 of T213's shape block): one line
 * with the change's impact numbers and "Ver na Caixa de entrada", as the block draws it under the
 * subtopics. `--variant diff-6|diff-12` reads the harness's proposals; without one, the record's
 * (`diff-6`). Empty: the change is gone, the lead and the link stay.
 */
export const surface = "context-topic-pending";

const language = () => screenAppLanguage(t.locale);

export const fixtures: ScreenModule["fixtures"] = {
  success: { "changes.diff": () => screenTopicDiff(language()) },
  empty: { "changes.diff": null }
};

const noop = () => undefined;

export function render() {
  return (
    <ContextColumn>
      <PendingLine t={t} changeSetId={fixtureDiffSummary.id} onOpen={noop} surface={surface} />
    </ContextColumn>
  );
}
