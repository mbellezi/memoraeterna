import type {
  ObjectResolved,
  RelationDetail,
  RelationDetailInput,
  RelationDetailResult
} from "@app/domain";

/**
 * What the relation card's screen reads through the fake `window.app` (F6 T218): one relation seen
 * from this note, as the screens harness's `relation` variants describe it
 * (`scripts/screens/fixtures/relation.ts`, whose generator imports this type), and the answers of
 * `objects.resolveMany` and `objects.relationDetail` built from it. Titles, passages and the
 * explanation stand for the person's own content and the model's text; every word of the app's own
 * chrome comes from `@app/i18n`. Only the screen module and its test import this file.
 */

export interface RelationCardFixture {
  /** The variant's name, `relation-both`…; the default scenario has none. */
  variant: string;
  /** The stored relation type (`supports`, `example_of`…). */
  type: string;
  state: "applied" | "kept" | "suggested";
  /** The stored probability; null: unknown confidence (a legacy row). */
  probability: number | null;
  decider: "owner" | "model" | "unknown";
  /** The shown direction seen from this note: the other note is the subject ("in"), the object, or none given. */
  way: "in" | "out" | "none";
  /** True when an owner or a decider gave the direction; false: a typer's guess, never stated. */
  directionShown: boolean;
  /** The note the link points at. */
  otherTitle: string;
  /** The note the card is read from. */
  thisTitle: string;
  /** The other note's primary path, first level down. */
  otherPath: readonly string[];
  /** The text the other note rests on ("Trecho de lá"), or none. */
  there: string | null;
  /** The text this note rests on ("Trecho daqui"), or none. */
  here: string | null;
  explanation: string | null;
  /** Who wrote the explanation; null with an explanation: the provenance is unknown. */
  writer: "local" | "remote" | "owner" | null;
  /** Days before the screen's clock, and the time of that day. */
  writtenDaysAgo: number;
  writtenAt: string;
}

/** The screen's clock: a fixed Sunday morning, so "ontem, 23:14" reads the same on every run. */
export const screenNow = new Date(2026, 10, 22, 10, 0, 0);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The ids of the scenario: the note the card is read from, the note it points at, the relation. */
export const relationCardIds = {
  thisNote: uuid(26),
  otherNote: uuid(24),
  relation: uuid(95)
} as const;

/** The address of the link: the other note, anchored on the relation. */
export const relationCardAddress = `memora://note/${relationCardIds.otherNote}#relation=${relationCardIds.relation}`;

const passage = (n: number, excerpt: string) => ({
  sourceId: uuid(10 + n),
  chunkId: uuid(60 + n),
  excerpt,
  anchor: `passage=${uuid(60 + n)}`
});

/** The ISO time `writtenDaysAgo` days before the screen's clock, at `writtenAt` local time. */
function writtenIso(fixture: Pick<RelationCardFixture, "writtenDaysAgo" | "writtenAt">): string {
  const [hours = 0, minutes = 0] = fixture.writtenAt.split(":").map(Number);
  return new Date(
    screenNow.getFullYear(),
    screenNow.getMonth(),
    screenNow.getDate() - fixture.writtenDaysAgo,
    hours,
    minutes
  ).toISOString();
}

/** The `objects.relationDetail` row of a fixture; this note is the higher id, the other the lower. */
export function relationDetailOf(fixture: RelationCardFixture): RelationDetail {
  const lo = relationCardIds.otherNote;
  const hi = relationCardIds.thisNote;
  // "in": the other note (lo) is the subject; "out": this note (hi) is.
  const direction =
    fixture.way === "none"
      ? fixture.directionShown
        ? ("symmetric" as const)
        : ("unknown" as const)
      : fixture.way === "in"
        ? ("lo_to_hi" as const)
        : ("hi_to_lo" as const);
  return {
    id: relationCardIds.relation,
    kind: "note",
    lo,
    hi,
    direction,
    type: fixture.type,
    state: fixture.state,
    confidence:
      fixture.probability === null
        ? "unknown"
        : fixture.probability >= 0.85
          ? "high"
          : fixture.probability >= 0.6
            ? "medium"
            : "low",
    probability: fixture.probability,
    decider: {
      key: fixture.decider === "unknown" ? "unknown" : fixture.decider,
      kind: fixture.decider
    },
    ownerVerdictAt:
      fixture.decider === "owner" || fixture.state === "kept" ? writtenIso(fixture) : null,
    passages: {
      lo: fixture.there ? passage(1, fixture.there) : null,
      hi: fixture.here ? passage(2, fixture.here) : null
    },
    explanation: fixture.explanation,
    writer:
      fixture.explanation && fixture.writer
        ? {
            kind: fixture.writer,
            model: fixture.writer === "owner" ? null : "gemma-4-e4b",
            writtenAt: writtenIso(fixture)
          }
        : null,
    directionShown: fixture.directionShown,
    otherPath: fixture.otherPath.length > 0 ? [...fixture.otherPath] : null
  };
}

/** `objects.relationDetail`: the fixture's relation when it is asked for, else it is missing. */
export function relationDetailAnswer(
  fixture: RelationCardFixture,
  request: RelationDetailInput,
  empty: boolean
): RelationDetailResult {
  const detail = relationDetailOf(
    empty ? { ...fixture, there: null, here: null, explanation: null } : fixture
  );
  const asked = request.relationIds.map((id) => id.toLowerCase());
  return {
    relations: asked.includes(detail.id) ? [detail] : [],
    missing: asked.filter((id) => id !== detail.id)
  };
}

/** `objects.resolveMany` for the link's address: the other note, with its place. */
export function relationObjectOf(fixture: RelationCardFixture): ObjectResolved {
  return {
    address: relationCardAddress,
    kind: "note",
    title: fixture.otherTitle,
    status: "current",
    preview: fixture.there ?? "",
    updatedAt: "2026-11-03T09:12:00.000Z",
    counts: { sources: 1 },
    path: fixture.otherPath.map((title, index) => ({
      kind: "topic" as const,
      id: uuid(70 + index),
      title
    }))
  };
}

/** The scenario a run without a variant draws: the design record's own example, in English. */
export const defaultRelationCard: RelationCardFixture = {
  variant: "",
  type: "supports",
  state: "applied",
  probability: 0.91,
  decider: "model",
  way: "in",
  directionShown: true,
  otherTitle: "In the 19th century, salt and acidity kept food without ice",
  thisTitle: "Lactic acid lowers the pH and inhibits pathogens",
  otherPath: ["History of science", "Food preservation"],
  there:
    "Salt and acid were the two weapons of the pantry: one pulled the water out, the other took the spirit out of the microbes.",
  here: "Below a pH of about 4.2 the growth of most common pathogens is practically inhibited, which is why a ferment can stay on the shelf for weeks.",
  explanation:
    "Both notes describe the same barrier from two sides: the older note tells how salt and acidity kept food, and this one shows why acidity works.",
  writer: "local",
  writtenDaysAgo: 1,
  writtenAt: "23:14"
};

/** The same scenario in Portuguese, for a run in pt-BR without a variant (one language per capture). */
export const defaultRelationCardPt: RelationCardFixture = {
  ...defaultRelationCard,
  otherTitle: "No séc. XIX, sal e acidez conservavam alimentos sem gelo",
  thisTitle: "O ácido lático baixa o pH e inibe patógenos",
  otherPath: ["História da ciência", "Conservação de alimentos"],
  there:
    "Antes das geladeiras, a despensa tinha duas armas: o sal puxava a água do alimento e o ácido tirava o ânimo dos micróbios.",
  here: "Abaixo de um pH de cerca de 4,2, o crescimento da maioria dos patógenos comuns é praticamente inibido, e é por isso que um fermentado pode ficar semanas na prateleira.",
  explanation:
    "As duas notas descrevem a mesma barreira por lados diferentes: a mais antiga conta como o sal e a acidez conservavam os alimentos, e esta mostra por que a acidez funciona."
};
