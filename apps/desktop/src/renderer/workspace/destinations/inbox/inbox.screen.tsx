import type { InboxItem } from "@app/domain";

import {
  countsOf,
  item,
  page,
  resolvedToday,
  uuid
} from "../../../components/inbox/inbox-fixtures";
import { fixtures as inboxFixtures } from "../../../components/inbox/inbox.screen";
import { screenTranslator } from "../../screen-locale";
import { screenVariant } from "../../screen-variant";
import { formatView } from "../../route";
import type { ScreenModule } from "../../surfaces";
import { InboxRoot } from "./InboxRoot";

export const surface = "destination-inbox";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The Inbox as the first library leaves it (the live captures of gate U2): suggested connections
 * at medium risk, oldest first, whose notes share words ("…de Ebbinghaus", "…da replicação"), so a
 * row that led with the same question on every line would show. The first one is selected, with
 * both notes as cards and the relation between them.
 */
const note = (n: number, title: string) => ({ kind: "note" as const, id: uuid(n), title });
const titles = {
  evolution: note(201, "Evolução do uso da medida de economia"),
  questions: note(202, "Questões investigadas pela nova replicação"),
  aim: note(203, "Objetivo da replicação do experimento de Ebbinghaus"),
  methods: note(204, "Diferenças metodológicas em replicações anteriores"),
  curve: note(205, "Replicação da curva do esquecimento de Ebbinghaus"),
  savings: note(206, "Definição da medida de economia"),
  shape: note(207, "Formato da curva do esquecimento"),
  duration: note(208, "Objetivo e duração da replicação")
};
const pairs = [
  [titles.evolution, titles.questions],
  [titles.aim, titles.questions],
  [titles.methods, titles.curve],
  [titles.savings, titles.evolution],
  [titles.aim, titles.shape],
  [titles.duration, titles.curve]
] as const;
const items: InboxItem[] = [
  // A kind with a hue selected first, so the capture shows the kind word beside "Risco médio"
  // (T197's review, C1-1/C2-2).
  item("contradiction", {
    id: uuid(311),
    at: "2026-11-11T22:27:00.000000Z",
    objects: [titles.shape, titles.curve]
  }),
  item("suggestion", {
    id: uuid(310),
    risk: "medium",
    at: "2026-11-11T23:27:00.000000Z",
    params: { relationType: "depends_on", probability: 0.71 },
    objects: [titles.curve, titles.methods]
  }),
  ...pairs.map(([first, second], index) =>
    item("suggestion", {
      id: uuid(300 + index),
      risk: "medium",
      at: `2026-11-12T0${index}:27:00.000000Z`,
      params: { relationType: "related", probability: 0.38 },
      objects: [first, second]
    })
  )
];

const previews: Record<string, string> = {
  [titles.evolution.id]:
    "A medida de economia passou de comparação entre listas a índice padrão de retenção nas replicações.",
  [titles.questions.id]:
    "A nova replicação pergunta se a curva de 1885 se mantém com um participante e listas sem sentido.",
  [titles.aim.id]:
    "Replicar o experimento clássico com o mesmo método de reaprendizagem, ao longo de 31 dias."
};

/**
 * The calibration-sample variants (CALSAMP, `--variant inbox-sample-*`): an Inbox that holds only
 * the low-confidence samples, the variant's own first. Null without a variant: the default data.
 */
interface InboxSampleFixture {
  items: InboxItem[];
  previews: Record<string, string>;
  topic: string;
}
const sampleVariant = (): InboxSampleFixture | null =>
  screenVariant<InboxSampleFixture>("inbox")?.data ?? null;
const listed = (): InboxItem[] => sampleVariant()?.items ?? items;

/** `objects.resolveMany` for the two note cards: each note's preview and its place in the tree. */
const resolveMany = (input: { addresses: string[] }) => ({
  items: Object.fromEntries(
    input.addresses.map((address) => {
      const id = address.slice(address.lastIndexOf("/") + 1);
      const sample = sampleVariant();
      const known =
        Object.values(titles).find((entry) => entry.id === id) ??
        sample?.items.flatMap((entry) => entry.objects).find((entry) => entry.id === id);
      return [
        address,
        {
          address,
          kind: "note",
          title: known?.title ?? "",
          status: "live",
          preview: sample?.previews[id] ?? previews[id] ?? "",
          updatedAt: "2026-11-12T01:27:00.000Z",
          path: [
            {
              kind: "topic",
              id: uuid(400),
              title: sample?.topic ?? "Replicação experimental do esquecimento"
            }
          ]
        }
      ];
    })
  ),
  missing: []
});

/**
 * What the selected connection's notes say, whole (`notes.page`): the first paragraph is the idea
 * and the rest the text, so the cards show a long note beside a shorter one. A note with no text of
 * its own here says its preview as its idea.
 */
const texts: Record<string, string> = {
  [titles.shape.id]:
    "A curva cai depressa nas primeiras horas e depois quase se estabiliza.\n\n" +
    "Nos dados de 1885, mais da metade da economia se perde na primeira hora; entre o segundo e o " +
    "trigésimo primeiro dia a perda adicional é pequena. Ebbinghaus descreveu a forma por uma " +
    "função logarítmica; replicações posteriores discutem se uma função de potência a descreve " +
    "melhor.\n\n" +
    "- Queda acentuada entre 20 minutos e 9 horas.\n" +
    "- Um pequeno ganho por volta das 24 horas, atribuído ao sono.\n" +
    "- Estabilização a partir do sexto dia.",
  [titles.curve.id]:
    "A replicação reproduz a curva de 1885 com um único participante e listas de sílabas sem sentido.\n\n" +
    "O participante aprendeu 70 horas de listas ao longo de 75 dias e as reaprendeu em sete " +
    "intervalos, de 20 minutos a 31 dias. A economia medida em cada intervalo ficou próxima da " +
    "original, com a mesma queda inicial."
};

const notePage = (input: { noteId: string }) => {
  const idea =
    sampleVariant()?.previews[input.noteId] ??
    previews[input.noteId] ??
    "Uma ideia registrada a partir da fonte.";
  const text = texts[input.noteId];
  return {
    note: {
      id: input.noteId,
      ideaStatement: text ? text.slice(0, text.indexOf("\n")) : idea,
      bodyMarkdown: text ? text.slice(text.indexOf("\n")).trim() : idea,
      language: "pt-BR"
    }
  };
};

/** `relations.explain`: the explanation kept with the relation, written an hour before the capture. */
const explain = (input: { relationId: string }) => {
  const [first, second] = listed().find((entry) => entry.id === input.relationId)?.objects ?? [];
  const ref = (id: string | undefined) => (id ? `<note-ref id="${id}" />` : "a outra nota");
  return {
    relationId: input.relationId,
    text:
      `${ref(first?.id)} descreve uma queda rápida seguida de estabilização, e ` +
      `${ref(second?.id)} mede essa mesma queda nos sete intervalos da replicação: ` +
      "as duas tratam do mesmo resultado, uma pela forma, a outra pela medida.",
    writtenBy: "fixture-writer",
    writtenAt: new Date(Date.now() - 3_600_000).toISOString()
  };
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "inbox.list": () => page(listed()),
    "inbox.counts": () => countsOf(listed()),
    "changes.diff": null,
    "inbox.act": { status: "done" },
    "inbox.resolved": () => resolvedToday(Date.now()),
    "objects.resolveMany": resolveMany,
    "notes.page": notePage,
    "relations.explain": explain,
    "relations.cancelExplain": true
  },
  empty: inboxFixtures.empty
};

export function render() {
  return (
    <div className="h-full min-h-[640px] bg-background">
      <InboxRoot
        t={t}
        address={formatView({ view: "inbox" })}
        mode="full"
        active
        onState={noop}
        onPlace={noop}
        onOpen={noop}
      />
    </div>
  );
}
