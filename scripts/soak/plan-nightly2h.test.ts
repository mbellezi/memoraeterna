import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { FaultSchedule } from "../../apps/desktop/src/main/services/dev/fault-decorator.ts";
import {
  buildTimeline,
  driverSettleMinutes
} from "../../apps/desktop/src/main/services/dev/soak-driver.ts";
import {
  SoakKnobRefusal,
  fakeRemoteKnobName,
  readSoakPlan,
  soakKnobName,
  soakProfileSchema
} from "../../apps/desktop/src/main/services/dev/soak-plan.ts";
import {
  createSoakPorts,
  missingCorpusFiles
} from "../../apps/desktop/src/main/services/dev/soak-ports.ts";
import { retrySpacingMs } from "../../apps/desktop/src/main/services/dev/soak-style.ts";
import { prepareSoak } from "../../apps/desktop/src/main/services/dev/soak-startup.ts";

// F6 T195: the soak-style profile. A compressed 2 h day on a clone of `env-g-local-m2b` (the Local
// preset), the two fake remotes, seeded faults, the exact-undo drill and the end-state reads. This
// pins what the plan says and what a start on the runner's scratch folder demands of it; the run
// itself (I-01) is what proves it measures anything.
const planPath = resolve(import.meta.dirname, "plan.json");
const minute = 60_000;
const base = "env-g-local-m2b";
const writerFolder = "local-models/mlx-qwen3.5-9b-4bit";

const scratch: string[] = [];
afterEach(() => {
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

/** The runner's scratch folder for the soak step (`.../nightly/<run-id>/soak`), with stand-in files. */
function scratchRoot(options: { corpus?: string[]; writer?: boolean } = {}) {
  const dataRoot = mkdtempSync(join(tmpdir(), "nightly2h-data-"));
  const worktree = mkdtempSync(join(tmpdir(), "nightly2h-worktree-"));
  scratch.push(dataRoot, worktree);
  const profile = join(dataRoot, "profiles", base);
  mkdirSync(profile, { recursive: true });
  if (options.writer !== false) {
    mkdirSync(join(profile, writerFolder), { recursive: true });
    writeFileSync(join(profile, writerFolder, "config.json"), "{}");
  }
  mkdirSync(join(dataRoot, "corpus", "wikipedia"), { recursive: true });
  for (const file of options.corpus ?? ["en.jsonl", "pt.jsonl"])
    writeFileSync(join(dataRoot, "corpus", "wikipedia", file), "");
  mkdirSync(join(worktree, "scripts", "soak"), { recursive: true });
  writeFileSync(join(worktree, "scripts", "soak", "plan.json"), readFileSync(planPath, "utf8"));
  const env = (extra: Record<string, string> = {}) => ({
    [fakeRemoteKnobName]: "scripts/soak/plan.json",
    [soakKnobName]: "scripts/soak/plan.json",
    MEMORA_SOAK_PROFILE: "nightly2h",
    MEMORA_SOAK_DATA_ROOT: dataRoot,
    MEMORA_SOAK_RUN: "nightly2h-test",
    ...extra
  });
  const options_ = (userDataPath = profile) => ({
    isPackaged: false,
    workspaceRoot: worktree,
    userDataPath,
    logger: { error: () => undefined, info: () => undefined }
  });
  return { dataRoot, worktree, profile, env, options: options_ };
}

const { profile: plan } = readSoakPlan(planPath, "nightly2h");

describe("the nightly2h plan: parse", () => {
  it("is a valid profile of the plan file, beside soak7, writing to the f6 run folder", () => {
    expect(plan.runFolder).toBe("f6");
    expect(plan.durationHours).toBe(2);
    expect(plan.base).toBe(base);
    expect(plan.localWriter).toEqual({ folder: writerFolder });
    // Two fake remotes, no real Codex writer, no f4 section: a fake-remote plan takes no lock.
    expect(Object.keys(plan.remote ?? {}).toSorted()).toEqual(["codexWire", "openAiCompatible"]);
    expect(plan.f4).toBeUndefined();
    expect(readSoakPlan(planPath, "soak7").profile.runFolder).toBe("f4");
    expect(plan.endState).toMatchObject({
      stuckJobsMax: 0,
      areasAtStart: "expected",
      shape: { gating: false, meanDepthMax: 4.5, internalAt4to9Min: 0.8, unsortedShareMax: 0.02 }
    });
  });

  it("accepts runFolder f6, and no other family", () => {
    const raw = JSON.parse(JSON.stringify(plan)) as Record<string, unknown>;
    expect(soakProfileSchema.safeParse({ ...raw, runFolder: "f6" }).success).toBe(true);
    expect(soakProfileSchema.safeParse({ ...raw, runFolder: "f5" }).success).toBe(false);
  });

  it("keeps the drill a soak-style step: it needs the endState section", () => {
    const { endState, ...rest } = JSON.parse(JSON.stringify(plan)) as Record<string, unknown>;
    expect(endState).toBeDefined();
    const parsed = soakProfileSchema.safeParse(rest);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain("undoDrill");
  });
});

describe("the nightly2h plan: the compressed schedule", () => {
  const timeline = buildTimeline(plan);
  const at = (kind: string) =>
    timeline.filter((entry) => entry.kind === kind).map((entry) => entry.atMs / minute);

  it("fits 2 h 30 min with a margin, from the plan, the driver's settle and the plan's start-and-quit allowance", () => {
    const end = plan.endState!;
    // The plan's hours, what the driver lets run on after them, and the run's own start and quit.
    const total = plan.durationHours * 60 + driverSettleMinutes + end.startAndQuitMinutes;
    expect(end.budgetMinutes).toBe(150);
    expect(total).toBeLessThanOrEqual(end.budgetMinutes - 5);
    // The last drill, with every retry spaced as far as the seeded draw ever gives (the widest of the
    // draw over many drills and attempts), still ends inside the plan's hours: nothing of it runs
    // into the settle.
    const lastDrill = Math.max(...at("undo_drill"));
    let widestMs = 0;
    for (let index = 0; index < 500; index += 1)
      for (let attempt = 0; attempt < end.undoDrill.attempts; attempt += 1)
        widestMs = Math.max(widestMs, retrySpacingMs(end.undoDrill, plan.seed, index, attempt));
    expect(widestMs).toBeGreaterThan(end.undoDrill.retrySeconds * 1_000);
    const retriesMinutes = ((end.undoDrill.attempts - 1) * widestMs) / minute;
    expect(lastDrill + retriesMinutes).toBeLessThan(plan.durationHours * 60);
    // The warm-up is a tenth of the day, so the swap bar counts for most of it.
    expect(plan.warmupMinutes).toBeLessThanOrEqual(plan.durationHours * 6);
  });

  it("holds the stuck-jobs bar to F4's hour and asks the drill for two exact reads of four", () => {
    expect(plan.endState).toMatchObject({
      stuckAfterMinutes: 60,
      undoDrill: { attempts: 3, retrySeconds: 20 },
      undoDrillExactMin: 2
    });
    expect(at("undo_drill")).toHaveLength(4);
  });

  it("plays every action of the day a few times, in order, with the drill four times", () => {
    expect(at("article")).toHaveLength(20);
    expect(at("ask")).toHaveLength(24);
    expect(at("explain")).toHaveLength(30);
    expect(at("explain_burst")).toEqual([7, 37, 67, 97]);
    expect(at("note_edit")).toHaveLength(8);
    expect(at("source_reimport")).toEqual([37, 77, 117]);
    expect(at("typing_fault")).toEqual([23, 53, 83, 113]);
    expect(at("undo_drill")).toEqual([20, 45, 70, 95]);
    expect(at("gguf_abort")).toEqual([47, 77, 107]);
    // The probe that closes the Codex-wire breaker: 35 s after the outage of minutes 85-95.
    expect(at("post_outage_probe")).toEqual([95 + 35 / 60]);
    expect(timeline.map((entry) => entry.atMs)).toEqual(
      timeline.map((entry) => entry.atMs).toSorted((a, b) => a - b)
    );
  });

  it("kills the helper about every 25 minutes, never at the start, with a seeded jitter", () => {
    const kills = at("mlx_kill");
    expect(kills).toHaveLength(4);
    kills.forEach((killAt, index) => {
      expect(Math.abs(killAt - (index + 1) * 25)).toBeLessThanOrEqual(3);
    });
  });

  it("keeps the faults of both fakes inside the day", () => {
    for (const remote of Object.values(plan.remote!)) {
      for (const window of remote.faults.windows)
        expect(window.startMinute + window.durationMinutes).toBeLessThanOrEqual(120);
      for (const forced of remote.faults.forced) expect(forced.afterMinute).toBeLessThan(115);
    }
  });
});

describe("the nightly2h plan: seeded faults", () => {
  it("draws the same faults for the same seed, per provider, and others for another seed", () => {
    for (const [provider, remote] of [
      ["openai-compatible", plan.remote!.openAiCompatible],
      ["codex-wire", plan.remote!.codexWire]
    ] as const) {
      const first = new FaultSchedule(remote.faults, plan.seed, provider).preview(600);
      const second = new FaultSchedule(remote.faults, plan.seed, provider).preview(600);
      expect(second).toEqual(first);
      // Not a plan with no faults: the rates (about 9 % a request) fire in 600 requests.
      expect(first.filter((fault) => fault !== null).length).toBeGreaterThan(20);
      const other = new FaultSchedule(remote.faults, plan.seed + 1, provider).preview(600);
      expect(other).not.toEqual(first);
    }
  });

  it("forces each kind on the plan's request after its minute, the same on every run", () => {
    const forcedOf = (provider: string, remote: NonNullable<typeof plan.remote>["codexWire"]) => {
      const schedule = new FaultSchedule(remote.faults, plan.seed, provider);
      // One request a minute from minute 0: the forced ones come in the plan's order at their minute.
      return Array.from({ length: 70 }, (_, request) =>
        schedule.requestFault(request + 1, request * minute)
      )
        .map((fault, request) => (fault?.forced ? `${request}:${fault.kind}` : null))
        .filter((entry) => entry !== null);
    };
    const codex = forcedOf("codex-wire", plan.remote!.codexWire);
    expect(codex).toEqual(forcedOf("codex-wire", plan.remote!.codexWire));
    // rate_limit x2 from minute 13, unavailable x3 from 23, stall x3 from 33, late first byte x3
    // from 43, malformed x1 from 53 (the 4 h pre-soak's bursts, in the first hour of the day).
    expect(codex).toEqual([
      "13:rate_limit",
      "14:rate_limit",
      "23:unavailable",
      "24:unavailable",
      "25:unavailable",
      "33:stall",
      "34:stall",
      "35:stall",
      "43:late_first_byte",
      "44:late_first_byte",
      "45:late_first_byte",
      "53:malformed"
    ]);
  });

  it("builds the same timeline twice, and moves the helper kills with the seed alone", () => {
    expect(buildTimeline(plan)).toEqual(buildTimeline(plan));
    const reseeded = buildTimeline({ ...plan, seed: plan.seed + 1 });
    const kills = (entries: ReturnType<typeof buildTimeline>) =>
      entries.filter((entry) => entry.kind === "mlx_kill").map((entry) => entry.atMs);
    expect(kills(reseeded)).not.toEqual(kills(buildTimeline(plan)));
    expect(reseeded.filter((entry) => entry.kind !== "mlx_kill")).toEqual(
      buildTimeline(plan).filter((entry) => entry.kind !== "mlx_kill")
    );
  });
});

describe("the nightly2h plan: a start on the runner's scratch folder", () => {
  it("starts with MEMORA_SOAK_DATA_ROOT at a folder holding profiles/<base> and corpus/wikipedia", () => {
    const { dataRoot, env, options } = scratchRoot();
    const prepared = prepareSoak({ ...options(), env: env() })!;
    expect(prepared.mode).toBe("soak");
    // The run folder is the f6 family of the scratch folder; no lock, no fault layer, no cap.
    expect(prepared.directory).toBe(join(dataRoot, "f6", "soak", "nightly2h-test"));
    expect(prepared.codexFetch).toBeUndefined();
    expect(prepared.subscriptionDailyCalls).toBeUndefined();
    expect(
      missingCorpusFiles(options().workspaceRoot, join(dataRoot, "corpus", "wikipedia"))
    ).toEqual([]);
  });

  it("refuses a profile folder that is not the plan's base", () => {
    const { dataRoot, env, options } = scratchRoot();
    mkdirSync(join(dataRoot, "profiles", "env-g"), { recursive: true });
    const refusal = (() => {
      try {
        prepareSoak({ ...options(join(dataRoot, "profiles", "env-g")), env: env() });
      } catch (error) {
        return error;
      }
    })();
    expect(refusal).toBeInstanceOf(SoakKnobRefusal);
    expect((refusal as SoakKnobRefusal).code).toBe("wrongBase");
  });

  it("refuses a base with no local writer folder, and a seed folder that could replace it", () => {
    const missing = scratchRoot({ writer: false });
    expect(() => prepareSoak({ ...missing.options(), env: missing.env() })).toThrowError(
      expect.objectContaining({ code: "localWriter" })
    );
    const seeded = scratchRoot();
    expect(() =>
      prepareSoak({
        ...seeded.options(),
        env: seeded.env({ MEMORA_LOCAL_MODEL_SEED_DIR: "/somewhere/models" })
      })
    ).toThrowError(expect.objectContaining({ code: "conflictingKnob" }));
  });

  it.each(["en.jsonl", "pt.jsonl"])(
    "refuses to start the ports when %s is missing",
    async (file) => {
      const present = ["en.jsonl", "pt.jsonl"].filter((name) => name !== file);
      const { dataRoot, worktree } = scratchRoot({ corpus: present });
      const corpusDirectory = join(dataRoot, "corpus", "wikipedia");
      expect(missingCorpusFiles(worktree, corpusDirectory)).toEqual([file]);
      const deps = {
        profile: plan,
        workspaceRoot: worktree,
        corpusDirectory,
        directory: join(dataRoot, "f6", "soak", "r")
      } as unknown as Parameters<typeof createSoakPorts>[0];
      await expect(createSoakPorts(deps)).rejects.toThrow(
        new RegExp(`corpus is missing.*no ${file.replace(".", "\\.")}`, "u")
      );
    }
  );

  it("refuses to start the ports when both corpus files are missing", async () => {
    const { dataRoot, worktree } = scratchRoot({ corpus: [] });
    const deps = {
      profile: plan,
      workspaceRoot: worktree,
      corpusDirectory: join(dataRoot, "corpus", "wikipedia"),
      directory: join(dataRoot, "f6", "soak", "r")
    } as unknown as Parameters<typeof createSoakPorts>[0];
    await expect(createSoakPorts(deps)).rejects.toThrow(/corpus is missing/u);
  });
});
