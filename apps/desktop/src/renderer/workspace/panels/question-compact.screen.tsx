import { useEffect, useState } from "react";

import type { PanelProps } from "../PanelStack";
import type { ScreenModule } from "../surfaces";
import { Component } from "./question.panel";
import { numberCitations, storedParagraphs } from "./ask/answer-model";
import {
  askFixture,
  questionFixture,
  questionPanelFixtures,
  readFixture
} from "./ask/ask-fixtures";
import { forgetAsks, rememberRead } from "./ask/ask-session";
import { PanelStackScreen, t } from "./ask/ask-screen-parts";

export const surface = "question-compact";

/**
 * The Question as the previous panel (gate U2, eighth reading): its question, where the answer
 * stands, its first lines and the cited sources as numbered rows, the second citation marked because
 * the passage panel beside it was opened from that citation. Empty is a Question that is gone, error
 * a read that failed (one neutral word each, the retry living on the top panel).
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: questionPanelFixtures(questionFixture("done")),
  empty: { ...questionPanelFixtures(questionFixture("done")), "questions.get": null }
};

/** The address the second citation of the stored answer opens: the passage the top panel holds. */
const citing = (): string => {
  const newest = questionFixture("done").answers.at(-1);
  const sources = numberCitations(newest ? storedParagraphs(newest) : []).sources;
  return sources[1]?.open ?? askFixture.questionAddress;
};

/** The passage panel the Question was left for: a stand-in with the words the landing carries. */
function PassageStandIn({ onState }: PanelProps) {
  // The stack's frame reports one state for the pair: the Question's own read, which this panel
  // stands beside (a stand-in has no read of its own to fail). The previous panel says one neutral
  // word for a failed read; the sentence and the retry live on the top panel, as here.
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    onState("loading");
    window.app.questions
      .get({ id: askFixture.questionId })
      .then((question) => live && onState(question ? "success" : "empty"))
      .catch(() => {
        if (!live) return;
        setFailed(true);
        onState("error");
      });
    return () => {
      live = false;
    };
  }, [onState]);
  if (failed)
    return (
      <p role="alert" className="m-0 text-sm text-secondary-foreground">
        {t("askPanel.error.message")}
      </p>
    );
  return (
    <div className="grid max-w-(--measure) gap-3">
      <h1 className="m-0 font-reading text-xl font-semibold text-foreground">Results</h1>
      <p className="m-0 border-l-2 border-accent pl-4 font-reading text-base leading-relaxed text-foreground">
        Fermentation does not sterilise the food: it fills the space with harmless organisms, so the
        dangerous ones find no room.
      </p>
    </div>
  );
}

const question = {
  surface,
  address: askFixture.questionAddress,
  kind: "question",
  kindLabel: t("objects.kinds.question"),
  title: "Why do fermented foods keep longer outside the fridge?",
  Component
} as const;

export function render() {
  forgetAsks();
  rememberRead(askFixture.questionId, readFixture);
  return (
    <PanelStackScreen
      surface={surface}
      address={citing()}
      kind="source"
      kindLabel={t("objects.kinds.source")}
      title="Food microbiology, ch. 3"
      Component={PassageStandIn}
      previous={{ ...question, current: citing() }}
    />
  );
}
