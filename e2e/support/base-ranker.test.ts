import { createHash } from "node:crypto";

import {
  createDecideValidation,
  createRankerParityRecord,
  findLocalModelCatalogEntry,
  rankerCatalogArtifactSha256
} from "@app/ai";
import { describe, expect, it } from "vitest";

import {
  borrowedRankerCheck,
  buildSha8,
  mlxHelperBuild,
  mlxHelperPath,
  rankerRevalidationLine,
  rankerRevalidationOutcome,
  rankerRevalidationRefusal,
  storedRankerValidation,
  type RankerRevalidationRecord
} from "./base-ranker.js";

const catalogId = "mlx-qwen3-reranker-0.6b";
const entry = findLocalModelCatalogEntry(catalogId)!;
const older = `memora-mlx-helper@sha256:20153469${"0".repeat(56)}`;
const helper = `memora-mlx-helper@sha256:7c39aa01${"0".repeat(56)}`;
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
    new Date("2026-11-21T12:00:00Z"),
    parity
  );
}

describe("the helper a run's launches use", () => {
  it("is the checkout's release build, named by its SHA-256 as the app names it", () => {
    const bytes = new TextEncoder().encode("helper bytes");
    expect(mlxHelperPath("/repo")).toBe("/repo/native/mlx-helper/.build/release/memora-mlx-helper");
    expect(mlxHelperBuild(bytes)).toBe(
      `memora-mlx-helper@sha256:${createHash("sha256").update(bytes).digest("hex")}`
    );
  });

  it("is shortened to its first eight hex digits in the line", () => {
    expect(buildSha8(helper)).toBe("7c39aa01");
    expect(buildSha8("node-llama-cpp@3.19.0")).toBe("node-lla");
    expect(buildSha8(null)).toBe("none");
  });
});

describe("the borrowed ranker's stored validation", () => {
  it("is read for its catalog entry: its build and whether its parity check failed", () => {
    expect(storedRankerValidation(catalogId, validation(older))).toEqual({
      runtimeBuild: older,
      parityFailed: false
    });
    expect(storedRankerValidation(catalogId, validation(helper, 1))).toEqual({
      runtimeBuild: helper,
      parityFailed: true
    });
  });

  it("is none when missing, malformed, or made for another artifact", () => {
    expect(storedRankerValidation(catalogId, null)).toBeNull();
    expect(storedRankerValidation(catalogId, { version: 1 })).toBeNull();
    expect(
      storedRankerValidation(catalogId, { ...validation(older), artifactSha256: "b".repeat(64) })
    ).toBeNull();
    expect(storedRankerValidation("not-in-the-catalog", validation(older))).toBeNull();
  });
});

describe("whether the borrowed ranker is re-validated", () => {
  const stored = (runtimeBuild: string) => ({ runtimeBuild, parityFailed: false });

  it("re-validates a validation of another helper build, or none, for this run's helper", () => {
    expect(borrowedRankerCheck({ runtime: "mlx", helper, stored: stored(older) })).toEqual({
      action: "revalidate",
      helper,
      was: older
    });
    expect(borrowedRankerCheck({ runtime: "mlx", helper, stored: null })).toEqual({
      action: "revalidate",
      helper,
      was: null
    });
  });

  it("leaves a current validation, a GGUF ranker and a missing helper alone", () => {
    expect(borrowedRankerCheck({ runtime: "mlx", helper, stored: stored(helper) })).toEqual({
      action: "none",
      reason: "current"
    });
    expect(borrowedRankerCheck({ runtime: "gguf", helper, stored: stored(older) })).toEqual({
      action: "none",
      reason: "gguf"
    });
    expect(borrowedRankerCheck({ runtime: "mlx", helper: null, stored: stored(older) })).toEqual({
      action: "none",
      reason: "no_helper"
    });
  });
});

describe("what the re-validation ended with", () => {
  it("is revalidated when the new validation names the helper and its parity held", () => {
    const after = storedRankerValidation(catalogId, validation(helper, 0.0625));
    expect(rankerRevalidationOutcome({ threw: false, helper, stored: after })).toBe("revalidated");
  });

  it("is uncalibrated when the new validation names the helper and its parity check failed", () => {
    const after = storedRankerValidation(catalogId, validation(helper, 1));
    expect(rankerRevalidationOutcome({ threw: false, helper, stored: after })).toBe("uncalibrated");
  });

  it("is failed when the test threw or left no validation of the helper", () => {
    const after = storedRankerValidation(catalogId, validation(helper));
    expect(rankerRevalidationOutcome({ threw: true, helper, stored: after })).toBe("failed");
    expect(rankerRevalidationOutcome({ threw: false, helper, stored: null })).toBe("failed");
    expect(
      rankerRevalidationOutcome({
        threw: false,
        helper,
        stored: storedRankerValidation(catalogId, validation(older))
      })
    ).toBe("failed");
  });
});

describe("the setup's line and refusal", () => {
  const record = (outcome: RankerRevalidationRecord["outcome"], error?: string) => ({
    catalogId,
    helper,
    was: older,
    outcome,
    ...(error ? { error } : {})
  });

  it("names both builds and the outcome", () => {
    expect(rankerRevalidationLine(record("revalidated"))).toBe(
      "ranker re-validated for helper 7c39aa01 (was 20153469): revalidated"
    );
    expect(rankerRevalidationLine({ helper, was: null, outcome: "uncalibrated" })).toBe(
      "ranker re-validated for helper 7c39aa01 (was none): uncalibrated"
    );
  });

  it("refuses the run only on a failed outcome, with the line and the test's error", () => {
    expect(rankerRevalidationRefusal(null)).toBeNull();
    expect(rankerRevalidationRefusal(record("revalidated"))).toBeNull();
    expect(rankerRevalidationRefusal(record("uncalibrated"))).toBeNull();
    const refusal = rankerRevalidationRefusal(
      record("failed", "errors.localModels.rankerSmokeFailed")
    );
    expect(refusal).toMatch(
      /^ranker re-validated for helper 7c39aa01 \(was 20153469\): failed \(errors\.localModels\.rankerSmokeFailed\): /u
    );
  });
});
