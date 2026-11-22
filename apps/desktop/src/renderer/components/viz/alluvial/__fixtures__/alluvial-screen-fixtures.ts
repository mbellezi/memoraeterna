import type { ChangesDiff } from "@app/domain";

import { screenVariant } from "../../../../workspace/screen-variant";
import { toTopicDiff, type DiffFixtureInput } from "../../__fixtures__/diff-fixtures";

/**
 * The alluvial's screen data (F6 T215): the harness's `diff-6` or `diff-12` when a run names one
 * (`--variant diff-12`), else the record's proposal as `diff-6` draws it (the "Antes" side from the
 * `topics-30` library; `scripts/screens/fixtures/diff.ts` is its source, which the renderer does
 * not import), in the run's language.
 */
type Words = readonly [pt: string, en: string];

const blocks = {
  mod: ["Modelos da curva do esquecimento", "Forgetting-curve models"],
  pro: ["Procedimentos experimentais de memória", "Memory experimental procedures"],
  rep: ["Repetição espaçada", "Spaced repetition"],
  lin: ["Linguagem e memória", "Language and memory"],
  sem: ["Tópico sem nome", "Unnamed topic"],
  efe: ["Efeito de testagem", "Testing effect"],
  med: ["Medidas de retenção", "Retention measures"],
  esp: ["Espaçamento e revisão", "Spacing and review"]
} as const satisfies Readonly<Record<string, Words>>;

export function defaultDiffInput(language: "pt-BR" | "en"): DiffFixtureInput {
  const name = (id: keyof typeof blocks) => blocks[id][language === "pt-BR" ? 0 : 1];
  const block = (id: keyof typeof blocks, notes: number, tag: "new" | "renamed" | null = null) => ({
    id,
    name: name(id),
    notes,
    tag
  });
  return {
    variant: "diff-6",
    scope: language === "pt-BR" ? "Memória e aprendizagem" : "Memory and learning",
    before: [
      block("mod", 46),
      block("pro", 38),
      block("rep", 31),
      block("lin", 26),
      block("sem", 21),
      block("efe", 6)
    ],
    after: [
      block("mod", 40),
      block("med", 9, "new"),
      block("pro", 54),
      block("lin", 26),
      block("esp", 39, "renamed")
    ],
    flows: [
      { from: "mod", to: "mod", notes: 40, moved: false },
      { from: "mod", to: "med", notes: 6, moved: true },
      { from: "pro", to: "pro", notes: 38, moved: false },
      { from: "rep", to: "esp", notes: 31, moved: false },
      { from: "lin", to: "lin", notes: 26, moved: false },
      { from: "sem", to: "med", notes: 3, moved: true },
      { from: "sem", to: "esp", notes: 8, moved: true },
      { from: "sem", to: "pro", notes: 10, moved: true },
      { from: "efe", to: "pro", notes: 6, moved: true }
    ]
  };
}

/** The fixture language of an interface locale: pt-BR, or English for every other one. */
export function screenAppLanguage(locale: string): "pt-BR" | "en" {
  return locale === "pt-BR" ? "pt-BR" : "en";
}

/** The topic diff a screen's fake `changes.diff` answers: the run's variant, or the default. */
export function screenTopicDiff(language: "pt-BR" | "en"): Extract<ChangesDiff, { kind: "topic" }> {
  const variant = screenVariant<DiffFixtureInput>("diff");
  return toTopicDiff(variant ? variant.data : defaultDiffInput(language));
}
