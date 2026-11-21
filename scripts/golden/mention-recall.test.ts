import { describe, expect, it } from "vitest";

import {
  cassetteOnlyRecall,
  entityCount,
  maximumMatching,
  meanOf,
  mentionMatchRuleVersion,
  mentionNames,
  mentionsMatch,
  normalizeMentionName,
  scoreAgainstReference,
  scoreEntities,
  scoreRelationsOfSource,
  type EntityIdentity,
  type SourceEntities
} from "./mention-recall.ts";

/** Invented entities only: no text of any profile. */
const entity = (
  id: string,
  type: string,
  canonicalName: string,
  aliases: string[] = [],
  normalizedName: string | null = null
): EntityIdentity => ({ id, type, canonicalName, aliases, normalizedName });

describe("normalization", () => {
  it("folds case, accents, punctuation and spacing, and keeps letters and digits of every script", () => {
    expect(normalizeMentionName("  Curva do  Esquecimento! ")).toBe("curva do esquecimento");
    expect(normalizeMentionName("Ébbinghaus, H.")).toBe("ebbinghaus h");
    expect(normalizeMentionName("ＵＮＥＳＣＯ")).toBe("unesco");
    expect(normalizeMentionName("記憶 2025")).toBe("記憶 2025");
    expect(normalizeMentionName("---")).toBe("");
  });

  it("collects the canonical name, the stored normalized name and the aliases, sorted and distinct", () => {
    expect(
      mentionNames(
        entity("e", "person", "Ada Lovelace", ["A. Lovelace", "ada lovelace", "  "], "ada lovelace")
      )
    ).toEqual(["a lovelace", "ada lovelace"]);
  });
});

describe("the matching rule", () => {
  it("matches equal types whose name sets share a normalized name, aliases folded through the identity", () => {
    const left = entity("1", "organization", "Organização das Nações Unidas", ["ONU"]);
    const right = entity("2", "Organization ", "United Nations", ["onu", "U.N."]);
    expect(mentionsMatch(left, right)).toBe(true);
    // A homonym of another type does not match, however equal the names are.
    expect(mentionsMatch(left, entity("3", "place", "ONU"))).toBe(false);
    // No shared name, no match.
    expect(mentionsMatch(left, entity("4", "organization", "OTAN"))).toBe(false);
  });

  it("never matches a name that normalizes to nothing", () => {
    expect(mentionsMatch(entity("1", "concept", "---"), entity("2", "concept", "***"))).toBe(false);
    expect(mentionsMatch(entity("1", "concept", "---", ["x"]), entity("2", "concept", "***"))).toBe(
      false
    );
  });

  it("matches one to one: a candidate claimed by two reference mentions counts once", () => {
    const reference = [
      entity("r1", "concept", "Memory", ["Recall"]),
      entity("r2", "concept", "Recall", ["Retention"])
    ];
    const candidate = [entity("c1", "concept", "Recall")];
    const score = scoreEntities(reference, candidate);
    expect(score).toMatchObject({
      reference: 2,
      candidate: 1,
      matched: 1,
      recall: 0.5,
      precision: 1
    });
  });

  it("finds a maximum matching, not a greedy one", () => {
    // Left 0 takes {0, 1}; left 1 only {0}: greedy by order would leave left 1 unmatched.
    expect(maximumMatching([[0, 1], [0]], 2)).toBe(2);
    expect(maximumMatching([[], []], 2)).toBe(0);
    expect(maximumMatching([[0], [0], [0]], 1)).toBe(1);
  });

  it("counts a resolved entity listed twice once", () => {
    const e = entity("same", "person", "Hermann Ebbinghaus");
    expect(scoreEntities([e, e], [e]).reference).toBe(1);
  });
});

describe("recall and precision", () => {
  const reference = [
    entity("a1", "person", "Hermann Ebbinghaus", ["Ebbinghaus"]),
    entity("a2", "concept", "Forgetting curve", ["Curva do esquecimento"]),
    entity("a3", "work", "Über das Gedächtnis"),
    entity("a4", "place", "Berlin")
  ];

  it("measures what a candidate keeps of the reference and how much of it the reference holds", () => {
    const candidate = [
      entity("b1", "person", "Ebbinghaus"),
      entity("b2", "concept", "curva do esquecimento"),
      entity("b3", "concept", "Spaced repetition"),
      entity("b4", "organization", "Universidade de Berlim")
    ];
    const score = scoreEntities(reference, candidate);
    expect(score).toMatchObject({
      reference: 4,
      candidate: 4,
      matched: 2,
      recall: 0.5,
      precision: 0.5
    });
  });

  it("returns null, not 0 or 1, when a denominator is empty", () => {
    expect(scoreEntities([], [entity("b", "concept", "x")])).toMatchObject({
      recall: null,
      precision: 0
    });
    expect(scoreEntities(reference, [])).toMatchObject({ recall: 0, precision: null });
    expect(scoreEntities([], [])).toMatchObject({ recall: null, precision: null });
  });

  it("is a fixed result whatever the order of the lists", () => {
    const candidate = [entity("b1", "person", "Ebbinghaus"), entity("b2", "place", "Berlin")];
    const forward = scoreEntities(reference, candidate);
    expect(scoreEntities([...reference].reverse(), [...candidate].reverse())).toEqual(forward);
  });

  it("pools over sources by sums, keeps the per-source values and lists sources with no reference", () => {
    const refDb = new Map<string, SourceEntities>([
      [
        "root-a/ch-1",
        { entities: [entity("1", "person", "Ada"), entity("2", "person", "Bo")], relations: [] }
      ],
      ["root-a/ch-2", { entities: [entity("3", "place", "Rio")], relations: [] }],
      ["root-b", { entities: [], relations: [] }]
    ]);
    const candDb = new Map<string, SourceEntities>([
      ["root-a/ch-1", { entities: [entity("x", "person", "ada")], relations: [] }],
      [
        "root-a/ch-2",
        { entities: [entity("y", "place", "Rio"), entity("z", "place", "Lima")], relations: [] }
      ],
      ["root-b", { entities: [entity("w", "concept", "extra")], relations: [] }]
    ]);
    const sources = ["root-a/ch-1", "root-a/ch-2", "root-b"];
    const pooled = scoreAgainstReference(refDb, candDb, sources);
    expect(pooled.mentions).toMatchObject({ reference: 3, candidate: 4, matched: 2 });
    expect(pooled.mentions.recall).toBeCloseTo(2 / 3);
    expect(pooled.mentions.precision).toBeCloseTo(2 / 4);
    expect(pooled.perSource.map((item) => item.mentions.matched)).toEqual([1, 1, 0]);
    expect(pooled.sourcesWithoutReference).toEqual(["root-b"]);
    expect(pooled.rule).toBe(mentionMatchRuleVersion);
  });

  it("treats a source one database does not list as holding no entities there", () => {
    const refDb = new Map<string, SourceEntities>([
      ["s", { entities: [entity("1", "person", "Ada")], relations: [] }]
    ]);
    const pooled = scoreAgainstReference(refDb, new Map(), ["s"]);
    expect(pooled.mentions).toMatchObject({ reference: 1, candidate: 0, matched: 0, recall: 0 });
  });
});

describe("relation recall", () => {
  const entities = [
    entity("ada", "person", "Ada Lovelace"),
    entity("engine", "work", "Analytical Engine"),
    entity("bo", "person", "Bo")
  ];
  const reference: SourceEntities = {
    entities,
    relations: [
      { subjectEntityId: "ada", predicate: "wrote_about", objectEntityId: "engine" },
      { subjectEntityId: "bo", predicate: "knew", objectEntityId: "ada" }
    ]
  };

  it("matches predicate, subject and object through the entities, direction included", () => {
    const candidate: SourceEntities = {
      entities: [
        entity("c-ada", "person", "ada lovelace"),
        entity("c-engine", "work", "analytical engine"),
        entity("c-bo", "person", "Bo")
      ],
      relations: [
        { subjectEntityId: "c-ada", predicate: "wrote about", objectEntityId: "c-engine" },
        // Reversed direction: not the reference relation.
        { subjectEntityId: "c-ada", predicate: "knew", objectEntityId: "c-bo" }
      ]
    };
    expect(scoreRelationsOfSource(reference, candidate)).toMatchObject({
      reference: 2,
      candidate: 2,
      matched: 1,
      recall: 0.5,
      precision: 0.5
    });
  });

  it("counts a relation whose endpoint is missing from its entity list and never matches it", () => {
    const broken: SourceEntities = {
      entities: [entity("c-ada", "person", "Ada Lovelace")],
      relations: [{ subjectEntityId: "c-ada", predicate: "wrote_about", objectEntityId: "gone" }]
    };
    expect(scoreRelationsOfSource(reference, broken)).toMatchObject({ candidate: 1, matched: 0 });
  });
});

describe("entity counts, means and the cassette-only figure", () => {
  it("counts distinct entities per source and in total", () => {
    const db = new Map<string, SourceEntities>([
      [
        "a",
        {
          entities: [entity("1", "x", "n"), entity("1", "x", "n"), entity("2", "x", "m")],
          relations: []
        }
      ],
      ["b", { entities: [entity("3", "x", "o")], relations: [] }]
    ]);
    expect(entityCount(db, ["a", "b", "c"])).toEqual({ total: 3, perSource: { a: 2, b: 1, c: 0 } });
  });

  it("averages the figures that exist", () => {
    expect(meanOf([0.8, 0.9])).toBeCloseTo(0.85);
    expect(meanOf([null, 0.5])).toBe(0.5);
    expect(meanOf([null])).toBeNull();
  });

  it("reports the cassette-only recall without folding aliases", () => {
    const reference = [
      { name: "UNESCO", type: "organization", aliases: ["United Nations Educational"] },
      { name: "Paris", type: "place" },
      { name: "---", type: "place" }
    ];
    const candidate = [
      { name: "unesco", type: "Organization" },
      { name: "United Nations Educational", type: "organization" }
    ];
    // The alias does not fold here, and the empty name is dropped.
    expect(cassetteOnlyRecall(reference, candidate)).toEqual({
      reference: 2,
      candidate: 2,
      matched: 1,
      recall: 0.5
    });
  });
});
