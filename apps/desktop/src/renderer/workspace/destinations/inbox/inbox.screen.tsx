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

/** `objects.resolveMany` for the two note cards: each note's preview and its place in the tree. */
const resolveMany = (input: { addresses: string[] }) => ({
  items: Object.fromEntries(
    input.addresses.map((address) => {
      const id = address.slice(address.lastIndexOf("/") + 1);
      const known = Object.values(titles).find((entry) => entry.id === id);
      return [
        address,
        {
          address,
          kind: "note",
          title: known?.title ?? "",
          status: "live",
          preview: previews[id] ?? "",
          updatedAt: "2026-11-12T01:27:00.000Z",
          path: [{ kind: "topic", id: uuid(400), title: "Replicação experimental do esquecimento" }]
        }
      ];
    })
  ),
  missing: []
});

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "inbox.list": page(items),
    "inbox.counts": countsOf(items),
    "changes.diff": null,
    "inbox.act": { status: "done" },
    "inbox.resolved": () => resolvedToday(Date.now()),
    "objects.resolveMany": resolveMany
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
