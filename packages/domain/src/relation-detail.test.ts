import { describe, expect, it } from "vitest";

import { ObjectLocateResultSchema } from "./object-address.js";
import { ObjectSummarySchema } from "./objects.js";
import {
  RelationDetailInputSchema,
  RelationDetailResultSchema,
  relationDetailLimits
} from "./relation-detail.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const detail = {
  id: uuid(1),
  kind: "note",
  lo: uuid(2),
  hi: uuid(3),
  direction: "hi_to_lo",
  type: "supports",
  state: "kept",
  confidence: "high",
  probability: 0.91,
  decider: { key: "owner", kind: "owner" },
  decidedAt: "2026-11-10T10:00:00.000Z",
  passages: {
    lo: { sourceId: uuid(4), chunkId: uuid(5), excerpt: "Lo.", anchor: `passage=${uuid(5)}` },
    hi: { sourceId: uuid(4), chunkId: uuid(6), excerpt: "Hi.", anchor: `passage=${uuid(6)}` }
  },
  explanation: 'Explanation with <note-ref id="x" />.',
  writer: { kind: "local", model: "qwen", writtenAt: "2026-11-19T23:14:00.000Z" },
  directionShown: true,
  otherPath: ["Area", "Topic"]
};

describe("objects.relationDetail contract", () => {
  it("round-trips a full detail and the legacy shape with every optional value null", () => {
    const full = { relations: [detail], missing: [uuid(9)] };
    expect(RelationDetailResultSchema.parse(full)).toEqual(full);
    const legacy = {
      ...detail,
      direction: "unknown",
      state: "applied",
      confidence: "unknown",
      probability: null,
      decider: { key: "unknown", kind: "unknown" },
      decidedAt: null,
      passages: { lo: null, hi: null },
      explanation: null,
      writer: null,
      directionShown: false,
      otherPath: null
    };
    expect(
      RelationDetailResultSchema.parse({ relations: [legacy], missing: [] }).relations[0]
    ).toEqual(legacy);
  });

  it("bounds the batch, the path and every text, and holds the shape strict", () => {
    const ids = Array.from({ length: relationDetailLimits.ids }, (_, index) => uuid(index + 1));
    expect(RelationDetailInputSchema.safeParse({ relationIds: ids }).success).toBe(true);
    expect(RelationDetailInputSchema.safeParse({ relationIds: [...ids, uuid(99)] }).success).toBe(
      false
    );
    expect(RelationDetailInputSchema.safeParse({ relationIds: [] }).success).toBe(false);
    expect(RelationDetailInputSchema.safeParse({ relationIds: [ids[0], ids[0]] }).success).toBe(
      false
    );
    expect(
      RelationDetailInputSchema.safeParse({ relationIds: [ids[0]], noteId: uuid(7) }).success
    ).toBe(true);
    const parse = (override: Record<string, unknown>) =>
      RelationDetailResultSchema.safeParse({ relations: [{ ...detail, ...override }], missing: [] })
        .success;
    expect(parse({})).toBe(true);
    expect(parse({ otherPath: Array.from({ length: 8 }, () => "T") })).toBe(false);
    expect(parse({ otherPath: ["x".repeat(201)] })).toBe(false);
    expect(parse({ explanation: "x".repeat(relationDetailLimits.explanationCharacters + 1) })).toBe(
      false
    );
    expect(
      parse({
        passages: { ...detail.passages, lo: { ...detail.passages.lo, excerpt: "x".repeat(281) } }
      })
    ).toBe(false);
    expect(
      parse({
        passages: { ...detail.passages, lo: { ...detail.passages.lo, anchor: "span=nope" } }
      })
    ).toBe(false);
    expect(parse({ decider: { key: "x".repeat(121), kind: "model" } })).toBe(false);
    expect(parse({ decider: { key: "k", kind: "robot" } })).toBe(false);
    expect(
      parse({ writer: { kind: "cloud", model: null, writtenAt: "2026-11-19T23:14:00.000Z" } })
    ).toBe(false);
    expect(parse({ state: "removed" })).toBe(false);
    expect(parse({ direction: "a_to_b" })).toBe(false);
    expect(parse({ probability: -0.1 })).toBe(false);
    expect(parse({ extra: 1 })).toBe(false);
  });
});

describe("the note successor fields are additive (F6 ND5)", () => {
  const summary = {
    address: `memora://note/${uuid(2)}`,
    kind: "note",
    title: "Old",
    status: "retired",
    preview: "Text.",
    updatedAt: "2026-11-11T10:00:00.000Z"
  };
  const located = {
    object: { kind: "note", id: uuid(2), title: "Old" },
    primaryPath: [{ kind: "note", id: uuid(2), title: "Old" }],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 1, children: 0 }
  };

  it("still parses a summary and a location written before the fields existed", () => {
    expect(ObjectSummarySchema.parse(summary)).toEqual(summary);
    expect(ObjectLocateResultSchema.parse(located)).toEqual(located);
  });

  it("carries the successor and the handover time when they are known", () => {
    const next = { redirectTo: `memora://note/${uuid(3)}`, mergedAt: "2026-11-09T12:00:00.000Z" };
    expect(ObjectSummarySchema.parse({ ...summary, ...next })).toEqual({ ...summary, ...next });
    expect(ObjectLocateResultSchema.parse({ ...located, ...next })).toEqual({
      ...located,
      ...next
    });
    expect(ObjectSummarySchema.safeParse({ ...summary, ...next, mergedAt: "9 nov" }).success).toBe(
      false
    );
    expect(ObjectLocateResultSchema.safeParse({ ...located, redirectTo: "nope" }).success).toBe(
      false
    );
  });
});
