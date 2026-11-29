import type { SourceRelationView } from "@app/domain";

import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { SourceRelationsList } from "./SourceRelationsList";

export const surface = "source-relations";

const t = screenTranslator();

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ownId = uuid(1);
const otherIds = [uuid(2), uuid(3), uuid(4)] as const;
const titles = [
  "Cidades e sombra",
  "Ruas seguras para pedestres",
  "Calor urbano em escala"
] as const;

const evidence = (n: number, current: boolean) => ({
  id: uuid(100 + n),
  origin: "atomic_notes" as const,
  sourceChunkId: uuid(200 + n),
  targetChunkId: uuid(300 + n),
  sourceSpanId: null,
  targetSpanId: null,
  sourceExcerpt: "A sombra de árvores reduz a temperatura do passeio em vários graus.",
  targetExcerpt: "Calçadas sombreadas ficam em uso por mais horas ao longo do dia.",
  sourceNoteId: uuid(400 + n),
  targetNoteId: uuid(500 + n),
  noteRelationId: null,
  current
});

const relation = (
  n: number,
  over: Partial<SourceRelationView> & Pick<SourceRelationView, "relationType">
): SourceRelationView => ({
  id: uuid(600 + n),
  sourceItemId: ownId,
  targetSourceItemId: otherIds[n]!,
  sourceTitle: titles[0],
  targetTitle: titles[n + 1] ?? titles[2],
  sourceIdea: null,
  targetIdea: null,
  explanation: null,
  writtenExplanation: null,
  importance: 0.82,
  confidence: 0.9,
  origin: "judged",
  supportCount: null,
  directed: true,
  suggested: false,
  status: "accepted",
  current: true,
  evidence: [evidence(n, true)],
  updatedAt: "2026-11-20T10:00:00.000Z",
  ...over
});

/**
 * Three connections between sources: one the person kept, with the prose written when it was opened
 * (its source references are the numbered badges), one still a suggestion, and one whose evidence no
 * longer holds (stale).
 */
function page(empty: boolean) {
  const relations = empty
    ? []
    : [
        relation(0, {
          relationType: "supports",
          writtenExplanation: {
            text: `<source-ref id="${ownId}" /> mostra que a sombra baixa a temperatura, e <source-ref id="${otherIds[0]}" /> mostra que isso mantém a rua em uso.`,
            writtenBy: "gpt-5.4-mini"
          },
          sourceIdea: `Árvores baixam o calor em <source-ref id="${ownId}" />.`,
          targetIdea: `A rua sombreada é mais usada em <source-ref id="${otherIds[0]}" />.`
        }),
        relation(1, {
          relationType: "extends",
          status: "pending_review",
          suggested: true,
          explanation: "A segunda fonte leva a ideia da sombra do clima para o desenho da rua.",
          evidence: [evidence(1, true), evidence(11, true)]
        }),
        relation(2, {
          relationType: "contradicts",
          status: "pending_review",
          current: false,
          // Excerpts longer than the row's two lines: the row cuts them and offers the circled plus.
          evidence: [
            {
              ...evidence(2, false),
              sourceExcerpt:
                "A sombra de árvores reduz a temperatura do passeio em vários graus nas horas mais quentes " +
                "do dia, e o efeito é maior onde as copas se tocam e formam um corredor contínuo ao longo " +
                "da quadra inteira.",
              targetExcerpt:
                "Em escala de bairro, a soma dessas sombras muda o calor medido à noite: as ruas " +
                "arborizadas devolvem menos calor ao ar depois do pôr do sol do que as ruas sem árvores " +
                "da mesma região."
            }
          ]
        })
      ];
  return { relations, hasMore: false, total: relations.length };
}

/** An opened row is taller than the window: the list scrolls inside it. */
export const fullWindow = true;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "knowledge.listSourceRelations": () => page(false),
    "knowledge.reviewSourceRelation": true,
    "relations.explainSource": () => ({
      text: `<source-ref id="${ownId}" /> e <source-ref id="${otherIds[1]}" /> discordam sobre quanto a sombra pesa.`,
      writtenBy: "gpt-5.4-mini"
    }),
    "relations.cancelExplainSource": undefined
  },
  empty: {
    "knowledge.listSourceRelations": () => page(true),
    "knowledge.reviewSourceRelation": true,
    "relations.explainSource": null,
    "relations.cancelExplainSource": undefined
  }
};

export function render() {
  return (
    <div className="h-screen overflow-y-auto bg-background p-4 text-foreground">
      <div className="mx-auto max-w-2xl bg-surface">
        <SourceRelationsList sourceItemId={ownId} t={t} onOpenNote={() => undefined} />
      </div>
    </div>
  );
}
