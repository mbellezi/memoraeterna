import { describe, expect, it } from "vitest";

import { supportedLanguageCodes, translate, type MessageKey } from "@app/i18n";

import {
  ChangeSetConfigSchema,
  ChangeSetSummarySchema,
  ChangesDiffInputSchema,
  ChangesDiffSchema,
  ChangesListInputSchema,
  ChangesUndoInputSchema,
  ChangesReviewResultSchema,
  changeSetBlockerCodes,
  changeSetConfig,
  changeSetErrorKeys,
  changeSetReadLimits,
  overviewChangeOrigins,
  relationChangeSetKinds,
  relationRunTitleKey
} from "./change-sets.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("change-set configuration (D10, D11)", () => {
  it("starts from the spec's values", () => {
    expect(changeSetConfig).toEqual({
      risk: { mergeItemsHigh: 30, rebuildMovedShareHigh: 0.2, recentOpenDays: 7 },
      retention: { changeSetDays: 90, jobDays: 30, batchSize: 500, maxBatches: 40 }
    });
  });

  it("refuses values out of range and unknown fields", () => {
    expect(() => ChangeSetConfigSchema.parse({ risk: { rebuildMovedShareHigh: 1.5 } })).toThrow();
    expect(() => ChangeSetConfigSchema.parse({ retention: { changeSetDays: 0 } })).toThrow();
    expect(() => ChangeSetConfigSchema.parse({ retention: { keepForever: true } })).toThrow();
    expect(ChangeSetConfigSchema.parse({ retention: { changeSetDays: 30 } }).retention).toEqual({
      ...changeSetConfig.retention,
      changeSetDays: 30
    });
  });
});

describe("the changes.* contracts", () => {
  const summary = {
    kind: "relation",
    id: id(1),
    titleKey: "changes.titles.relationMatched",
    titleParams: { note: "Sleep" },
    risk: "medium",
    status: "pending_review",
    origin: "match",
    subjectId: null,
    jobId: id(2),
    at: "2026-10-23T12:00:00.123456Z",
    undoneAt: null,
    undo: "unavailable"
  };

  it("accepts a summary with microsecond times and refuses one with a non-scalar parameter", () => {
    expect(ChangeSetSummarySchema.parse(summary)).toEqual(summary);
    expect(() =>
      ChangeSetSummarySchema.parse({ ...summary, titleParams: { note: ["x"] } })
    ).toThrow();
    expect(() => ChangeSetSummarySchema.parse({ ...summary, kind: "wiki" })).toThrow();
  });

  it("bounds a page and defaults its size", () => {
    expect(ChangesListInputSchema.parse({})).toEqual({ limit: 50 });
    expect(() => ChangesListInputSchema.parse({ limit: 51 })).toThrow();
    expect(() => ChangesListInputSchema.parse({ cursor: "" })).toThrow();
  });

  it("answers a review with the status that stands, stale or blocked", () => {
    expect(ChangesReviewResultSchema.parse({ status: "dismissed" })).toEqual({
      status: "dismissed"
    });
    expect(ChangesReviewResultSchema.parse({ status: "stale" })).toEqual({ status: "stale" });
    expect(
      ChangesReviewResultSchema.parse({
        status: "blocked",
        blockers: [{ code: "later_change", changeSet: { kind: "relation", id: id(3) } }],
        more: 2
      })
    ).toMatchObject({ status: "blocked", more: 2 });
  });

  it("carries a diff of each store", () => {
    const base = { summary: { ...summary, status: "applied", undo: "available" } };
    expect(
      ChangesDiffSchema.parse({
        ...base,
        kind: "topic",
        nodes: [
          {
            id: id(4),
            change: "moved",
            existedBefore: true,
            existsAfter: true,
            parentBefore: id(5),
            parentAfter: id(6),
            titleBefore: "Naps",
            titleAfter: "Naps",
            itemsIn: 0,
            itemsOut: 0,
            itemsBefore: 4,
            itemsAfter: 4,
            pathChanged: 4
          }
        ],
        hidden: 0,
        flows: [{ from: id(5), to: null, items: 2 }],
        flowsHidden: 0
      }).kind
    ).toBe("topic");
    expect(
      ChangesDiffSchema.parse({
        ...base,
        kind: "overview",
        topic: { id: id(4), title: null },
        before: null,
        after: {
          version: 1,
          paragraphs: [{ text: "One.", citations: [1] }],
          divergences: [{ existing: "E1", new: "E2", summary: "Differs." }]
        }
      }).kind
    ).toBe("overview");
  });
});

describe("changes.diff topic flows (T185)", () => {
  const summary = {
    kind: "topic",
    id: id(1),
    titleKey: "changes.titles.topicMoved",
    titleParams: {},
    risk: "low",
    status: "pending_review",
    origin: "gate",
    subjectId: null,
    jobId: null,
    at: "2026-10-23T12:00:00.123456Z",
    undoneAt: null,
    undo: "unavailable"
  };
  const node = {
    id: id(4),
    change: "items",
    existedBefore: true,
    existsAfter: true,
    parentBefore: null,
    parentAfter: null,
    titleBefore: null,
    titleAfter: null,
    itemsIn: 0,
    itemsOut: 0,
    itemsBefore: 0,
    itemsAfter: 0,
    pathChanged: 0
  };
  const diff = { kind: "topic", summary, nodes: [node], hidden: 0, flows: [], flowsHidden: 0 };

  it("bounds the flow list at 400 pairs, of at least one item each, from or to nothing", () => {
    expect(changeSetReadLimits.diffFlowsMax).toBe(400);
    const flow = (n: number) => ({ from: id(n + 100), to: id(n + 600), items: 1 });
    expect(
      ChangesDiffSchema.parse({ ...diff, flows: Array.from({ length: 400 }, (_, n) => flow(n)) })
    ).toBeTruthy();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: Array.from({ length: 401 }, (_, n) => flow(n)) })
    ).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: id(1), to: id(2), items: 0 }] })
    ).toThrow();
    expect(
      ChangesDiffSchema.parse({
        ...diff,
        flows: [{ from: null, to: id(2), items: 3 }],
        flowsHidden: 5
      })
    ).toMatchObject({ flowsHidden: 5 });
    expect(() => ChangesDiffSchema.parse({ ...diff, flowsHidden: -1 })).toThrow();
    expect(() => ChangesDiffSchema.parse({ ...diff, flows: undefined })).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: null, to: null, items: 1, x: 1 }] })
    ).toThrow();
  });

  it("gains before and after counts and the changed-path count on every node", () => {
    const withoutBefore: Partial<typeof node> = { ...node };
    delete withoutBefore.itemsBefore;
    expect(() => ChangesDiffSchema.parse({ ...diff, nodes: [withoutBefore] })).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, nodes: [{ ...node, pathChanged: -1 }] })
    ).toThrow();
    expect(
      ChangesDiffSchema.parse({ ...diff, nodes: [{ ...node, change: "context" }] })
    ).toBeTruthy();
  });

  it("refuses a flow that goes nowhere: from equal to, or no topic on either side", () => {
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: id(1), to: id(1), items: 2 }] })
    ).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: null, to: null, items: 2 }] })
    ).toThrow();
    expect(
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: null, to: id(1), items: 2 }] })
    ).toBeTruthy();
  });

  it("bounds every count, so no answer carries an unbounded number", () => {
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, nodes: [{ ...node, itemsAfter: 10_000_001 }] })
    ).toThrow();
    expect(() => ChangesDiffSchema.parse({ ...diff, flowsHidden: 10_000_001 })).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, flows: [{ from: id(1), to: id(2), items: 10_000_001 }] })
    ).toThrow();
    expect(
      ChangesDiffSchema.parse({ ...diff, nodes: [{ ...node, itemsAfter: 10_000_000 }] })
    ).toBeTruthy();
  });

  it("says when the invariant does not hold and what the siblings left out hold, defaulting to nothing", () => {
    const parsed = ChangesDiffSchema.parse(diff);
    expect(parsed).toMatchObject({
      countsClamped: false,
      siblingsHidden: { topics: 0, items: 0 }
    });
    expect(
      ChangesDiffSchema.parse({
        ...diff,
        countsClamped: true,
        siblingsHidden: { topics: 44, items: 130 }
      })
    ).toMatchObject({ countsClamped: true, siblingsHidden: { topics: 44, items: 130 } });
    expect(() => ChangesDiffSchema.parse({ ...diff, countsClamped: "yes" })).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, siblingsHidden: { topics: 1, items: 2, x: 1 } })
    ).toThrow();
    expect(() =>
      ChangesDiffSchema.parse({ ...diff, siblingsHidden: { topics: -1, items: 0 } })
    ).toThrow();
  });

  it("is additive for callers: the plain reference still parses, includeSiblings is optional", () => {
    const ref = { kind: "topic", id: id(1) };
    expect(ChangesDiffInputSchema.parse(ref)).toEqual(ref);
    expect(ChangesDiffInputSchema.parse({ ...ref, includeSiblings: true })).toEqual({
      ...ref,
      includeSiblings: true
    });
    expect(ChangesDiffInputSchema.parse({ ...ref, includeSiblings: false }).includeSiblings).toBe(
      false
    );
    expect(() => ChangesDiffInputSchema.parse({ ...ref, includeSiblings: "yes" })).toThrow();
    expect(() => ChangesDiffInputSchema.parse({ ...ref, extra: 1 })).toThrow();
    // Undo keeps the plain reference: the new flag is the diff's alone.
    expect(() => ChangesUndoInputSchema.parse({ ...ref, includeSiblings: true })).toThrow();
  });
});

describe("change-set copy", () => {
  const keys = [
    ...relationChangeSetKinds.map(relationRunTitleKey),
    ...overviewChangeOrigins.map((origin) => `changes.titles.overview.${origin}`),
    "changes.titles.relationMatched",
    "changes.titles.relationSuggested",
    ...changeSetBlockerCodes.map((code) => `changes.blockers.${code}`),
    ...changeSetErrorKeys
  ];

  it("has every title, blocker and error in every locale, with the same parameters", () => {
    for (const locale of supportedLanguageCodes)
      for (const key of keys) {
        const text = translate(locale, key as MessageKey, {
          values: { note: "N", source: "S", n: 2 },
          missingKeyBehavior: "throw"
        });
        expect(text, `${locale} ${key}`).not.toMatch(/\{\w+\}/u);
      }
    // A counted parameter is filled with its count phrase, singular or plural (`changeSetTitle`).
    const suggested = translate("en", "changes.counts.suggestedConnectionsOther", {
      values: { count: 3 }
    });
    expect(
      translate("en", "changes.titles.relationSuggested", {
        values: { n: suggested, source: "Book" }
      })
    ).toBe("3 connections suggested for “Book”");
  });
});
