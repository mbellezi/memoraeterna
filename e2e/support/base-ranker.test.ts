import { createHash } from "node:crypto";

import {
  createDecideValidation,
  createRankerParityRecord,
  findLocalModelCatalogEntry,
  rankerCatalogArtifactSha256
} from "@app/ai";
import { describe, expect, it } from "vitest";

import {
  buildSha8,
  currentLine,
  mlxHelperBuild,
  mlxHelperPath,
  restampedValidation,
  restampLine,
  restampPreflight,
  restampVerdict
} from "./base-ranker.js";

const mlx = "mlx-qwen3-reranker-0.6b";
const gguf = "gguf-qwen3-reranker-0.6b-q8-0";
const entry = findLocalModelCatalogEntry(mlx)!;
const older = `memora-mlx-helper@sha256:20153469${"0".repeat(56)}`;
const helper = `memora-mlx-helper@sha256:7c390032${"0".repeat(56)}`;
const smoke = {
  passed: true,
  modelCard: { logOdds: [7.6, -11.4], expected: [7.625, -11.375], maxDelta: 0.03 },
  relevance: [{ language: "en", relevant: 8, irrelevant: -8, margin: 16 }],
  failures: []
};
const scores = Array.from({ length: 64 }, (_, index) => index * 0.3 - 9);

/** The validation the model test stores on `runtimeBuild`; with `shift`, a parity check that far off. */
function validation(runtimeBuild: string, shift?: number) {
  const parity =
    shift === undefined
      ? undefined
      : createRankerParityRecord({
          runtime: "mlx",
          scores: scores.map((score) => score + shift),
          runtimeBuild,
          baseline: createRankerParityRecord({ runtime: "mlx", scores, runtimeBuild: older })
            .baseline
        });
  return createDecideValidation(
    {
      runtime: entry.runtime,
      revision: entry.revision,
      artifactSha256: rankerCatalogArtifactSha256(entry),
      runtimeBuild
    },
    smoke,
    new Date("2026-11-18T12:00:00Z"),
    parity
  );
}

const verdict = (overrides: Partial<Parameters<typeof restampVerdict>[0]> = {}) =>
  restampVerdict({
    recording: false,
    localMissesLive: false,
    catalogId: mlx,
    helper,
    row: { status: "ready", validation: validation(older, 0.0625) },
    ...overrides
  });

describe("the helper a run's launches use", () => {
  it("is the checkout's release build, named by its SHA-256 as the app names it", () => {
    const bytes = new TextEncoder().encode("helper bytes");
    expect(mlxHelperPath("/repo")).toBe("/repo/native/mlx-helper/.build/release/memora-mlx-helper");
    expect(mlxHelperBuild(bytes)).toBe(
      `memora-mlx-helper@sha256:${createHash("sha256").update(bytes).digest("hex")}`
    );
    expect(buildSha8(helper)).toBe("7c390032");
    expect(buildSha8("node-llama-cpp@3.19.0")).toBe("node-lla");
  });
});

describe("whether a borrowed base's ranker validation is re-stamped", () => {
  it("re-stamps a validation of another helper build", () => {
    expect(verdict()).toEqual({ action: "restamp", helper, was: older });
    // A validation from before the parity check (none recorded) is not a failed one.
    expect(verdict({ row: { status: "ready", validation: validation(older) } })).toEqual({
      action: "restamp",
      helper,
      was: older
    });
  });

  it("finds a validation of the same build current", () => {
    expect(verdict({ row: { status: "ready", validation: validation(helper, 0) } })).toEqual({
      action: "current",
      helper
    });
  });

  it("refuses a record run first, whatever else holds", () => {
    expect(
      verdict({ recording: true, localMissesLive: true, catalogId: gguf, helper: null, row: null })
    ).toMatchObject({
      action: "refuse",
      reason: expect.stringContaining("a record run never borrows a base")
    });
  });

  it("refuses a fill pass next, naming what such a run needs instead", () => {
    const refused = verdict({ localMissesLive: true, catalogId: gguf, helper: null, row: null });
    expect(refused).toMatchObject({ action: "refuse" });
    const reason = (refused as { reason: string }).reason;
    expect(reason).toContain("MEMORA_JOURNEYS_LOCAL_MISSES=live");
    expect(reason).toContain("a base built in the run");
    expect(reason).toContain(
      "a real model test after the ranker row's managed_path points into the clone"
    );
    // A fill pass is refused even when the validation already names the helper.
    expect(
      verdict({
        localMissesLive: true,
        row: { status: "ready", validation: validation(helper, 0) }
      })
    ).toMatchObject({ action: "refuse" });
  });

  it("refuses a missing or foreign validation, never stamping an unvalidated ranker", () => {
    expect(verdict({ row: { status: "ready", validation: undefined } })).toMatchObject({
      action: "refuse",
      reason: expect.stringContaining("holds no decide validation")
    });
    expect(
      verdict({
        row: {
          status: "ready",
          validation: { ...validation(older), artifactSha256: "b".repeat(64) }
        }
      })
    ).toMatchObject({ action: "refuse", reason: expect.stringContaining("no decide validation") });
  });

  it("refuses a validation whose parity check failed, never stamping an uncalibrated ranker", () => {
    for (const build of [older, helper])
      expect(verdict({ row: { status: "ready", validation: validation(build, 1) } })).toMatchObject(
        { action: "refuse", reason: expect.stringContaining("uncalibrated") }
      );
  });

  it("refuses a ranker that is not ready, or a base without its row", () => {
    expect(verdict({ row: { status: "failed", validation: validation(older, 0) } })).toMatchObject({
      action: "refuse",
      reason: `${mlx} is failed, not ready`
    });
    expect(verdict({ row: null })).toMatchObject({
      action: "refuse",
      reason: expect.stringContaining("has no")
    });
  });

  it("refuses a missing helper and a GGUF ranker before reading the base", () => {
    expect(
      restampPreflight({ recording: false, localMissesLive: false, catalogId: mlx, helper: null })
    ).toBe("the MLX helper the launches use is missing");
    expect(
      restampPreflight({ recording: false, localMissesLive: false, catalogId: gguf, helper })
    ).toMatch(/GGUF ranker: its runtime build .* known only by loading the llama\.cpp runtime/u);
    expect(
      restampPreflight({
        recording: false,
        localMissesLive: false,
        catalogId: "not-a-model",
        helper
      })
    ).toMatch(/no entry/u);
    expect(
      restampPreflight({ recording: false, localMissesLive: false, catalogId: mlx, helper })
    ).toBeNull();
    expect(verdict({ catalogId: gguf })).toMatchObject({ action: "refuse" });
  });
});

describe("the re-stamp", () => {
  it("changes runtimeBuild alone, keeping the smoke, the parity record and the date", () => {
    const stored = validation(older, 0.0625);
    const stamped = restampedValidation(stored, helper);
    expect(stamped).toEqual({ ...stored, runtimeBuild: helper });
    // The parity record is the one measured on the older build, unchanged; the input is not mutated.
    expect(stamped.parity).toBe(stored.parity);
    expect(stamped.validatedAt).toBe(stored.validatedAt);
    expect(stored.runtimeBuild).toBe(older);
  });

  it("is logged in honest words, and a current validation in one short line", () => {
    expect(restampLine({ helper, was: older, mode: "replay", cassette: "journeys-f5" })).toBe(
      "borrowed base's ranker validation re-stamped for helper 7c390032 (was 20153469): replay " +
        "answers the ranker's calls from the cassette, the helper's scores are NOT checked by this " +
        "run (mode replay, cassette journeys-f5)"
    );
    expect(currentLine(helper)).toBe("ranker validation current for helper 7c390032");
  });
});
