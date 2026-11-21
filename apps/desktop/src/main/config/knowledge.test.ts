import { describe, expect, it } from "vitest";

import { askRateLimitWait, askTimeoutMs } from "../services/consultation-service.js";
import { obsidianDeliveryConfig } from "../services/obsidian-wiki-projection.js";
import { KnowledgeConfigSchema, knowledgeConfig } from "./knowledge.js";

describe("the knowledge clocks and pages (F6 D34, T190)", () => {
  it("parses its defaults, unchanged", () => {
    expect(KnowledgeConfigSchema.parse(knowledgeConfig)).toEqual({
      askTimeoutMs: 120_000,
      askRateLimitWait: { maxWaitMs: 30_000, reserveMs: 15_000 },
      relationMaintenanceIntervalMs: 30_000,
      maxInlineAssetBytes: 5 * 1024 * 1024,
      obsidianDelivery: {
        pageTargets: 200,
        pageBytes: 4_000_000,
        pageMs: 1_000,
        fileBytes: 2_000_000,
        renderBatch: 8,
        reportedFailures: 50,
        reportedKeptLimit: 200
      }
    });
    expect(Object.isFrozen(knowledgeConfig)).toBe(true);
  });

  it("is what the Ask and the Obsidian projection read", () => {
    expect(askTimeoutMs).toBe(knowledgeConfig.askTimeoutMs);
    expect(askRateLimitWait).toBe(knowledgeConfig.askRateLimitWait);
    expect(obsidianDeliveryConfig).toBe(knowledgeConfig.obsidianDelivery);
    expect(Object.isFrozen(obsidianDeliveryConfig)).toBe(true);
  });

  it("refuses a zero, a fraction and a stray key", () => {
    expect(KnowledgeConfigSchema.safeParse({ ...knowledgeConfig, askTimeoutMs: 0 }).success).toBe(
      false
    );
    expect(
      KnowledgeConfigSchema.safeParse({ ...knowledgeConfig, relationMaintenanceIntervalMs: 0.5 })
        .success
    ).toBe(false);
    expect(KnowledgeConfigSchema.safeParse({ ...knowledgeConfig, extra: 1 }).success).toBe(false);
  });
});
