import type { ObjectNeighborhood, RelationDetail, RelationDetailResult } from "@app/domain";

import {
  round3Centre,
  round3Neighbours11,
  round3Neighbours40,
  round3PlacesEn,
  round3TitlesEn,
  type FixtureKind,
  type FixtureNeighbour
} from "../../__fixtures__/round3-dial";
import { nameId } from "../../__fixtures__/id-fixtures";
import {
  neighbourEdge,
  placeOfPath,
  toObjectNeighborhood,
  type NeighbourFixtureInput,
  type NeighbourFixtureKind,
  type NeighboursFixtureInput
} from "../../__fixtures__/neighbours-fixtures";

/**
 * The dial's own fixtures (F6 T212): the design record's sets as the harness's input shape, for the
 * tests and for a screen run that names no variant, and the `objects.relationDetail` answer for any
 * library input (the harness's variants included), so the readout reads what the dial draws. The
 * sets 5 and 24 are the harness's selections of 11 and 40 (`scripts/screens/fixtures/neighbours.ts`
 * `neighbourSets`), rebuilt here because the renderer does not import from `scripts/`.
 */

const kindOf: Readonly<Record<FixtureKind, NeighbourFixtureKind>> = {
  sup: "supports",
  ext: "extends",
  exa: "exampleOf",
  dep: "dependsOn",
  rel: "related",
  con: "contradicts"
};
const bandOf = { alta: "high", média: "medium", baixa: "low" } as const;

/** The record's percentages and the one kept connection (gen-relations.mjs N11). */
const extras: Readonly<Record<string, { percent?: number; keptOn?: string }>> = {
  "Ebbinghaus reaprendeu listas de sílabas sem sentido": { percent: 91 },
  "A economia na reaprendizagem cai rápido nas primeiras horas": {
    percent: 88,
    keptOn: "2026-11-03"
  }
};

/**
 * At 24 and 40 the record puts every neighbour in Memória; two of them (three at 40) lie in another
 * branch here, so the dense dial shows its ↗ after a label (T212 round 3).
 */
const denseOtherBranch: Readonly<Record<string, readonly string[]>> = {
  "Em “A Cartomante”, Camilo volta a crer no que esquecera": [
    "Literatura brasileira",
    "Machado de Assis",
    "A Cartomante"
  ],
  "Fermentação lática como saber transmitido de novo": ["Alimentação e cultura"],
  "Dados FAIR permitem reanalisar as curvas de 1885": [
    "Ciência aberta",
    "Princípios FAIR para dados"
  ]
};

export type DialSetName = "neighbours-5" | "neighbours-11" | "neighbours-24" | "neighbours-40";

const firstOfEach = (
  rows: readonly FixtureNeighbour[],
  counts: Readonly<Record<FixtureKind, number>>
): FixtureNeighbour[] =>
  (["sup", "ext", "exa", "dep", "rel", "con"] as const).flatMap((kind) =>
    rows.filter((row) => row.kind === kind).slice(0, counts[kind])
  );

const sets: Readonly<Record<DialSetName, readonly FixtureNeighbour[]>> = {
  "neighbours-5": [0, 5, 6, 9, 10].map((index) => round3Neighbours11[index]!),
  "neighbours-11": round3Neighbours11,
  "neighbours-24": firstOfEach(round3Neighbours40, {
    sup: 8,
    ext: 4,
    exa: 2,
    dep: 3,
    rel: 4,
    con: 3
  }),
  "neighbours-40": round3Neighbours40
};

/** One of the record's sets in the harness's input shape, in pt-BR or English. */
export function dialSet(
  name: DialSetName,
  language: "pt-BR" | "en" = "pt-BR"
): NeighboursFixtureInput {
  const en = language === "en";
  const title = (text: string) => (en ? (round3TitlesEn[text] ?? text) : text);
  const path = (list: readonly string[]) =>
    list.map((place) => (en ? (round3PlacesEn[place] ?? place) : place));
  return {
    variant: name,
    center: {
      id: nameId("note:centre"),
      title: title(round3Centre.title),
      path: path(round3Centre.path)
    },
    neighbours: sets[name].map((row): NeighbourFixtureInput => ({
      id: nameId(`note:${row.title}`),
      kind: kindOf[row.kind],
      title: title(row.title),
      band: bandOf[row.band],
      path: path(
        (name === "neighbours-24" || name === "neighbours-40") && denseOtherBranch[row.title]
          ? denseOtherBranch[row.title]!
          : row.path
      ),
      suggested: row.suggested,
      confidencePercent: extras[row.title]?.percent ?? null,
      keptOn: extras[row.title]?.keptOn ?? null,
      quote: null
    })),
    total: name === "neighbours-40" ? 57 : sets[name].length
  };
}

/** `objects.neighborhood` for a set. */
export function dialNeighbourhood(input: NeighboursFixtureInput): ObjectNeighborhood {
  return toObjectNeighborhood(input);
}

const percentOfBand = { high: 0.86, medium: 0.64, low: 0.41, unknown: null } as const;

/**
 * `objects.relationDetail` for a library input: every asked id that is one of its edges, with the
 * record's percentage where it gives one (else a value inside the band), the owner's verdict for a
 * kept connection, the model decider for the others and the other note's path.
 */
export function dialRelationDetail(
  input: NeighboursFixtureInput,
  request: { relationIds: readonly string[]; noteId?: string }
): RelationDetailResult {
  const byEdge = new Map(
    input.neighbours.map((neighbour) => [neighbourEdge(input.center.id, neighbour).id, neighbour])
  );
  const relations: RelationDetail[] = [];
  const missing: string[] = [];
  for (const id of request.relationIds) {
    const neighbour = byEdge.get(id);
    if (!neighbour) {
      missing.push(id);
      continue;
    }
    const edge = neighbourEdge(input.center.id, neighbour);
    relations.push({
      id: edge.id,
      kind: "note",
      lo: edge.lo,
      hi: edge.hi,
      direction: edge.direction,
      type: edge.type,
      state: edge.state,
      confidence: edge.confidence,
      probability:
        neighbour.confidencePercent !== null
          ? neighbour.confidencePercent / 100
          : percentOfBand[neighbour.band],
      decider: neighbour.keptOn
        ? { key: "owner", kind: "owner" }
        : { key: "local-decider", kind: "model" },
      ownerVerdictAt: neighbour.keptOn ? `${neighbour.keptOn}T14:00:00.000Z` : null,
      passages: { lo: null, hi: null },
      explanation: null,
      writer: null,
      directionShown: edge.direction === "lo_to_hi" || edge.direction === "hi_to_lo",
      otherPath: placeOfPath(neighbour.path) ? [...neighbour.path] : null
    });
  }
  return { relations, missing };
}
