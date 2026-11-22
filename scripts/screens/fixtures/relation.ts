/**
 * The relation card's fixtures (F6 T218): one relation between two notes, seen from the note the
 * hover card is read from, in the five states the card has to show. `relation-both` is the design
 * record's own example (§10.1: the 19th-century note that supports this one, "confiança alta (91%)",
 * both passages, an explanation written by the local AI the evening before); each other variant
 * changes one thing:
 *
 * - `relation-one-passage`: only this note keeps a passage; the other side says so;
 * - `relation-no-explanation`: both passages, no stored explanation, a kind that reads the same both ways;
 * - `relation-unknown`: an unknown confidence and no record of who decided (a relation from before
 *   the decider was recorded), still only suggested, under a kind that has no direction of its own;
 * - `relation-unknown-directed`: the same on a directed kind, which says no direction was recorded;
 * - `relation-no-direction`: a directed kind whose direction nobody gave (the typer's guess is never
 *   stated), so the card says the notes are linked and that the direction was not recorded;
 * - `relation-narrow`: the main state in a 360 px panel, where no margin holds the card.
 *
 * Titles, passages and explanations stand for the person's own content and the model's text: pt-BR
 * and English, and the interface words come from `@app/i18n`. Pure and seeded by nothing: the same
 * answer on every run; no Node import (this file runs in the screens page).
 */
import type { RelationCardFixture } from "../../../apps/desktop/src/renderer/workspace/relation-card-fixtures";
import { text, type FixtureLanguage, type Text } from "./lang";

export const relationVariantNames = [
  "relation-both",
  "relation-one-passage",
  "relation-no-explanation",
  "relation-unknown",
  "relation-unknown-directed",
  "relation-no-direction",
  "relation-narrow"
] as const;
export type RelationVariantName = (typeof relationVariantNames)[number];

const thisTitle: Text = [
  "O ácido lático baixa o pH e inibe patógenos",
  "Lactic acid lowers the pH and inhibits pathogens"
];
const otherTitle: Text = [
  "No séc. XIX, sal e acidez conservavam alimentos sem gelo",
  "In the 19th century, salt and acidity kept food without ice"
];
const otherPath: readonly Text[] = [
  ["História da ciência", "History of science"],
  ["Conservação de alimentos", "Food preservation"]
];

const there: Text = [
  "Antes das geladeiras, a despensa tinha duas armas: o sal puxava a água do alimento e o ácido tirava o ânimo dos micróbios. Salmoura, vinagre e fermentação faziam o trabalho que o gelo faz hoje, e duravam meses.",
  "Before refrigerators the pantry had two weapons: salt pulled the water out of the food and acid took the spirit out of the microbes. Brine, vinegar and fermentation did the work ice does today, and lasted months."
];
const here: Text = [
  "Abaixo de um pH de cerca de 4,2, o crescimento da maioria dos patógenos comuns é praticamente inibido, e é por isso que um fermentado pode ficar semanas na prateleira sem estragar.",
  "Below a pH of about 4.2 the growth of most common pathogens is practically inhibited, which is why a ferment can stay on the shelf for weeks without spoiling."
];
const explanation: Text = [
  "As duas notas descrevem a mesma barreira por lados diferentes. A nota do século XIX conta como o sal e a acidez conservavam os alimentos antes do gelo; esta mostra por que a acidez funciona: ao baixar o pH, ela impede o crescimento dos patógenos. Por isso a primeira apoia a segunda.",
  "The two notes describe the same barrier from two sides. The 19th-century note tells how salt and acidity kept food before ice; this one shows why acidity works: by lowering the pH it stops pathogens from growing. That is why the first supports the second."
];
const opposing: Text = [
  "A nota do século XIX sustenta que o sal sozinho conservava os alimentos, sem depender da acidez. Esta nota atribui a conservação ao pH baixo. As duas explicações se opõem.",
  "The 19th-century note holds that salt alone kept food, with no need of acidity. This note credits the pH being low. The two explanations are at odds."
];
const shortExplanation: Text = [
  "As duas notas falam da mesma ideia: a acidez como barreira. Uma conta a prática, a outra explica o mecanismo.",
  "The two notes share one idea: acidity as a barrier. One tells the practice, the other explains the mechanism."
];

type Variant = Omit<
  RelationCardFixture,
  "variant" | "otherTitle" | "thisTitle" | "otherPath" | "there" | "here" | "explanation"
> & {
  there: boolean;
  here: boolean;
  explanation: "long" | "short" | "opposing" | null;
};

const variants: Readonly<Record<Exclude<RelationVariantName, "relation-narrow">, Variant>> = {
  "relation-both": {
    type: "supports",
    state: "applied",
    probability: 0.91,
    decider: "model",
    way: "in",
    directionShown: true,
    there: true,
    here: true,
    explanation: "long",
    writer: "local",
    writtenDaysAgo: 1,
    writtenAt: "23:14"
  },
  "relation-one-passage": {
    type: "extends",
    state: "kept",
    probability: 0.64,
    decider: "owner",
    way: "out",
    directionShown: true,
    there: false,
    here: true,
    explanation: "short",
    writer: "remote",
    writtenDaysAgo: 4,
    writtenAt: "09:40"
  },
  "relation-no-explanation": {
    type: "related",
    state: "applied",
    probability: 0.88,
    decider: "model",
    way: "none",
    directionShown: true,
    there: true,
    here: true,
    explanation: null,
    writer: null,
    writtenDaysAgo: 0,
    writtenAt: "08:05"
  },
  "relation-unknown": {
    type: "contradicts",
    state: "suggested",
    probability: null,
    decider: "unknown",
    way: "in",
    directionShown: true,
    there: true,
    here: true,
    explanation: "opposing",
    writer: null,
    writtenDaysAgo: 0,
    writtenAt: "08:05"
  },
  "relation-unknown-directed": {
    type: "depends_on",
    state: "suggested",
    probability: null,
    decider: "unknown",
    way: "none",
    directionShown: false,
    there: true,
    here: true,
    explanation: null,
    writer: null,
    writtenDaysAgo: 0,
    writtenAt: "08:05"
  },
  "relation-no-direction": {
    type: "example_of",
    state: "applied",
    probability: 0.72,
    decider: "model",
    way: "none",
    directionShown: false,
    there: true,
    here: true,
    explanation: "short",
    writer: "local",
    writtenDaysAgo: 1,
    writtenAt: "23:14"
  }
};

export function buildRelation(
  name: RelationVariantName,
  language: FixtureLanguage
): RelationCardFixture {
  // The narrow panel shows the main state; the screen module draws it in a 360 px column.
  const variant = variants[name === "relation-narrow" ? "relation-both" : name];
  return {
    ...variant,
    variant: name,
    otherTitle: text(otherTitle, language),
    thisTitle: text(thisTitle, language),
    otherPath: otherPath.map((crumb) => text(crumb, language)),
    there: variant.there ? text(there, language) : null,
    here: variant.here ? text(here, language) : null,
    explanation:
      variant.explanation === null
        ? null
        : text(
            variant.explanation === "long"
              ? explanation
              : variant.explanation === "opposing"
                ? opposing
                : shortExplanation,
            language
          )
  };
}
