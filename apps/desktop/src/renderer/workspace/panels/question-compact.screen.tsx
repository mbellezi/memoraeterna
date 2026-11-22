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
/**
 * The person's own words in a Portuguese run: the Question, its answer and its sources in the
 * language of the capture (the shared fixture keeps them in English), so a pt-BR capture reads as a
 * Portuguese person's library does. Other locales keep the fixture as it is.
 */
const pt: Readonly<Record<string, string>> = {
  "Why do fermented foods keep longer outside the fridge?":
    "Por que os alimentos fermentados duram mais fora da geladeira?",
  "Fermented foods keep because the bacteria that ferment them make the food too acid for spoilage organisms [e1].":
    "Os alimentos fermentados duram porque as bactérias que os fermentam deixam o alimento ácido demais para os organismos que o estragam [e1].",
  "The acid is only half of it: the fermenting organisms also **take the space** that harmful ones would need [e2], and they keep working after the jar is closed [e3].":
    "O ácido é só metade da história: os organismos da fermentação também **ocupam o espaço** que os nocivos precisariam [e2], e continuam trabalhando depois que o pote é fechado [e3].",
  "So the shelf life outside the fridge depends on the acid and the salt, not on the cold.":
    "Assim, a validade fora da geladeira depende do ácido e do sal, não do frio.",
  "Food microbiology, ch. 3": "Microbiologia dos alimentos, cap. 3",
  "Kefir and kombucha at home": "Kefir e kombucha em casa",
  "Home canning basics": "Noções de conservas caseiras",
  "Lactic acid bacteria lower the pH of the food below 4.6, a range where most spoilage organisms and pathogens stop growing.":
    "Bactérias do ácido lático baixam o pH do alimento para menos de 4,6, faixa em que a maioria dos organismos de deterioração e dos patógenos para de crescer.",
  "Fermentation does not sterilise the food: it fills the space with harmless organisms, so the dangerous ones find no room.":
    "A fermentação não esteriliza o alimento: ela ocupa o espaço com organismos inofensivos, então os perigosos não encontram lugar.",
  "A jar of sauerkraut keeps for months in a cool cupboard because the brine and the acid keep working after the jar is closed.":
    "Um pote de chucrute dura meses num armário fresco porque a salmoura e o ácido continuam agindo depois que o pote é fechado."
};

const inLocale = (value: unknown): unknown => {
  if (t.locale !== "pt-BR") return value;
  if (typeof value === "string") return pt[value] ?? value;
  if (Array.isArray(value)) return value.map(inLocale);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, inLocale(entry)]));
  return value;
};

/** The shared fixture's answers, with the fixture's person's words put in the run's language. */
const answered = () => {
  const base = questionPanelFixtures(questionFixture("done"));
  const resolve = base["objects.resolveMany"] as (input: never) => unknown;
  return {
    ...base,
    "questions.get": () => inLocale(questionFixture("done")),
    "objects.resolveMany": (input: never) => inLocale(resolve(input))
  };
};

export const fixtures: ScreenModule["fixtures"] = {
  success: answered(),
  empty: { ...answered(), "questions.get": null }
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
      <p className="m-0 text-sm font-medium text-secondary-foreground">
        {inLocale("Food microbiology, ch. 3") as string}
      </p>
      <h1 className="m-0 font-reading text-xl font-semibold text-foreground">
        {t.locale === "pt-BR" ? "Resultados" : "Results"}
      </h1>
      <p className="m-0 border-l-2 border-accent pl-4 font-reading text-base leading-relaxed text-foreground">
        {
          inLocale(
            "Fermentation does not sterilise the food: it fills the space with harmless organisms, so the dangerous ones find no room."
          ) as string
        }
      </p>
    </div>
  );
}

const question = {
  surface,
  address: askFixture.questionAddress,
  kind: "question",
  kindLabel: t("objects.kinds.question"),
  title: inLocale("Why do fermented foods keep longer outside the fridge?") as string,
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
      title={inLocale("Food microbiology, ch. 3") as string}
      Component={PassageStandIn}
      previous={{ ...question, current: citing() }}
    />
  );
}
