import { describe, expect, it } from "vitest";

import {
  defaultIdentityGrouping,
  defaultIngestionLevers,
  defaultKnowledgeGraphBatching,
  identityGroupFor,
  identityGroupingSchema,
  ingestionLeversSchema,
  knowledgeGraphBatchFor,
  knowledgeGraphBatchingSchema,
  ladderKnowledgeGraphWindow,
  maxIdentityGroupRows,
  pinnedKnowledgeGraphBatch,
  regroupedRemoteIdentityGroup
} from "./knowledge-graph-batching.js";
import { defaultCanonicalMatchingSettings } from "./matching-settings.js";

describe("identity groups by writer locality (F4 D20, Q4)", () => {
  it("holds 24 rows / 24,000 characters for remote writers and 12 / 12,000 for local ones", () => {
    expect(defaultIdentityGrouping).toEqual({
      remote: { maxRows: 24, maxCharacters: 24_000 },
      local: { maxRows: 12, maxCharacters: 12_000 }
    });
    expect(maxIdentityGroupRows).toBe(24);
  });

  it("leaves remote groups at 24 / 24,000 whatever is stored, a stored 12 included", () => {
    for (const stored of [
      defaultCanonicalMatchingSettings,
      { confirmationBatchSize: 12, confirmationMaxCharacters: 12_000 },
      { confirmationBatchSize: 3, confirmationMaxCharacters: 2_000 }
    ])
      expect(identityGroupFor("remote", stored)).toEqual({ maxRows: 24, maxCharacters: 24_000 });
  });

  it("sizes local and unknown writers by the stored values, never above 12 / 12,000", () => {
    for (const locality of ["local", null] as const) {
      expect(identityGroupFor(locality, defaultCanonicalMatchingSettings)).toEqual({
        maxRows: 12,
        maxCharacters: 12_000
      });
      expect(
        identityGroupFor(locality, { confirmationBatchSize: 12, confirmationMaxCharacters: 24_000 })
      ).toEqual({ maxRows: 12, maxCharacters: 12_000 });
      expect(
        identityGroupFor(locality, { confirmationBatchSize: 8, confirmationMaxCharacters: 6_000 })
      ).toEqual({ maxRows: 8, maxCharacters: 6_000 });
    }
  });

  it("regroups remote writers only, at 48 rows / 48,000 characters, whatever is stored (F6 T184)", () => {
    expect(regroupedRemoteIdentityGroup).toEqual({ maxRows: 48, maxCharacters: 48_000 });
    for (const stored of [
      defaultCanonicalMatchingSettings,
      { confirmationBatchSize: 3, confirmationMaxCharacters: 2_000 }
    ])
      expect(
        identityGroupFor("remote", stored, defaultIdentityGrouping, { regrouped: true })
      ).toEqual(regroupedRemoteIdentityGroup);
    // Local and unknown writers never take it; without the option nothing changes.
    for (const locality of ["local", null] as const)
      expect(
        identityGroupFor(locality, defaultCanonicalMatchingSettings, defaultIdentityGrouping, {
          regrouped: true
        })
      ).toEqual(identityGroupFor(locality, defaultCanonicalMatchingSettings));
    expect(
      identityGroupFor("remote", defaultCanonicalMatchingSettings, defaultIdentityGrouping, {
        regrouped: false
      })
    ).toBe(defaultIdentityGrouping.remote);
  });

  it("validates a grouping: no group above the confirmation contract's 24 rows", () => {
    expect(() =>
      identityGroupingSchema.parse({
        remote: { maxRows: 25, maxCharacters: 24_000 },
        local: defaultIdentityGrouping.local
      })
    ).toThrow();
    expect(() =>
      identityGroupingSchema.parse({
        remote: defaultIdentityGrouping.remote,
        local: { maxRows: 12, maxCharacters: 30_000 }
      })
    ).toThrow();
  });
});

describe("knowledge-graph batches by writer locality (F3 D36)", () => {
  it("holds the values X7 confirmed: 3,500 characters with 12/12 caps on both sides (Q8)", () => {
    expect(defaultKnowledgeGraphBatching).toEqual({
      remote: { maxInputCharacters: 3_500, maxEntities: 12, maxRelations: 12 },
      remoteWindowed: { maxInputCharacters: 10_500, maxEntities: 36, maxRelations: 36 },
      local: { maxInputCharacters: 3_500, maxEntities: 12, maxRelations: 12 }
    });
    expect(pinnedKnowledgeGraphBatch).toEqual(defaultKnowledgeGraphBatching.local);
  });

  it("chooses the batch by locality", () => {
    expect(knowledgeGraphBatchFor("remote", { pinned: false })).toBe(
      defaultKnowledgeGraphBatching.remote
    );
    expect(knowledgeGraphBatchFor("local", { pinned: false })).toBe(
      defaultKnowledgeGraphBatching.local
    );
  });

  it("takes the small batch when nothing is known about the writer", () => {
    expect(knowledgeGraphBatchFor(null, { pinned: false })).toBe(
      defaultKnowledgeGraphBatching.local
    );
  });

  it("pins every writer to the recorded batch, a remote one included", () => {
    for (const locality of ["remote", "local", null] as const)
      expect(knowledgeGraphBatchFor(locality, { pinned: true })).toBe(pinnedKnowledgeGraphBatch);
  });

  it("validates a configuration", () => {
    expect(() =>
      knowledgeGraphBatchingSchema.parse({
        remote: { maxInputCharacters: 500, maxEntities: 24, maxRelations: 24 },
        remoteWindowed: defaultKnowledgeGraphBatching.remoteWindowed,
        local: defaultKnowledgeGraphBatching.local
      })
    ).toThrow();
    expect(() =>
      knowledgeGraphBatchingSchema.parse({ remote: defaultKnowledgeGraphBatching.remote })
    ).toThrow();
    // The window is a branch of its own: a configuration without it is incomplete.
    expect(() =>
      knowledgeGraphBatchingSchema.parse({
        remote: defaultKnowledgeGraphBatching.remote,
        local: defaultKnowledgeGraphBatching.local
      })
    ).toThrow();
  });
});

describe("the windowed extraction's batch and levers (F6 D15, section 3.6)", () => {
  it("gives a remote writer the window only when the caller extracts in windows", () => {
    expect(knowledgeGraphBatchFor("remote", { pinned: false, windowed: true })).toBe(
      defaultKnowledgeGraphBatching.remoteWindowed
    );
    expect(knowledgeGraphBatchFor("remote", { pinned: false, windowed: false })).toBe(
      defaultKnowledgeGraphBatching.remote
    );
  });

  it("never gives the window to a local or unknown writer, nor to a pinned run", () => {
    for (const locality of ["local", null] as const)
      expect(knowledgeGraphBatchFor(locality, { pinned: false, windowed: true })).toBe(
        defaultKnowledgeGraphBatching.local
      );
    for (const locality of ["remote", "local", null] as const)
      expect(knowledgeGraphBatchFor(locality, { pinned: true, windowed: true })).toBe(
        pinnedKnowledgeGraphBatch
      );
  });

  it("reads the window from the configuration it is given", () => {
    const config = { ...defaultKnowledgeGraphBatching, remoteWindowed: ladderKnowledgeGraphWindow };
    expect(knowledgeGraphBatchFor("remote", { pinned: false, windowed: true }, config)).toBe(
      ladderKnowledgeGraphWindow
    );
  });

  it("holds the ladder's second step at 7,000 characters with 24/24 caps (L2a)", () => {
    expect(ladderKnowledgeGraphWindow).toEqual({
      maxInputCharacters: 7_000,
      maxEntities: 24,
      maxRelations: 24
    });
  });

  it("ships the one-call summaries and keeps the windows and the regroup off, with one coverage repair (D55)", () => {
    expect(defaultIngestionLevers).toEqual({
      windowedExtraction: { enabled: false },
      summaryOneCallOnRemote: { enabled: true },
      identityRegroup: { enabled: false },
      coverageRepair: { maxRounds: 1 }
    });
  });

  it("validates the levers: closed objects and at most three coverage repairs", () => {
    expect(() =>
      ingestionLeversSchema.parse({ ...defaultIngestionLevers, coverageRepair: { maxRounds: 4 } })
    ).toThrow();
    expect(() =>
      ingestionLeversSchema.parse({ ...defaultIngestionLevers, coverageRepair: { maxRounds: 0.5 } })
    ).toThrow();
    expect(() =>
      ingestionLeversSchema.parse({
        ...defaultIngestionLevers,
        windowedExtraction: { enabled: true, size: 10_500 }
      })
    ).toThrow();
    expect(() => ingestionLeversSchema.parse({ windowedExtraction: { enabled: true } })).toThrow();
    expect(
      ingestionLeversSchema.parse({ ...defaultIngestionLevers, coverageRepair: { maxRounds: 0 } })
        .coverageRepair.maxRounds
    ).toBe(0);
  });
});
