/* eslint-disable @typescript-eslint/no-explicit-any -- records read back from JSON are walked loosely in assertions */
// The nightly plan (T194b): `plan.json` reads as a run plan, names only files the repository holds,
// replays the F6 cassettes, sets none of the variables the runner owns or forbids, and
// `docs/kpi-f6.md`'s step table is the file's (doc sync).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { gardenerTaskKinds } from "../../packages/domain/src/gardener/kinds.ts";
import { fakePlan } from "./run-fakes.ts";
import { PlanError, readRunPlan, stepTableMarkdown, templatesOf, type RunPlan } from "./run.ts";
import { parityTests } from "./vitest.parity.config.ts";
import { repoRoot } from "./negative-controls/support.ts";

/** The kind table's relation family (`relation-*`) and topic naming (`topic-name`, `topic-areas`, `topic-label-embed`). */
const firstrunFatalJobs = () =>
  Object.keys(gardenerTaskKinds)
    .filter(
      (type) =>
        type.startsWith("relation-") ||
        ["topic-name", "topic-areas", "topic-label-embed"].includes(type)
    )
    .sort();

const raw = () =>
  JSON.parse(readFileSync(join(repoRoot, "scripts", "nightly", "plan.json"), "utf8")) as RunPlan;
const plan = readRunPlan(raw());

function edited(edit: (value: Record<string, any>) => void): unknown {
  const value = structuredClone(fakePlan()) as unknown as Record<string, any>;
  edit(value);
  return value;
}

describe("plan.json", () => {
  it("reads as a run plan: prepare first, gating steps before reported ones", () => {
    expect(plan.steps[0]?.kind).toBe("prepare");
    const gating = plan.steps.filter((step) => step.kind !== "prepare").map((step) => step.gating);
    expect(gating.indexOf(false)).toBeGreaterThan(gating.lastIndexOf(true));
  });

  it("a step whose KPI is a held-out reading has F3's freeze record among its inputs (the evaluator seals held-out without it)", () => {
    const heldOut = plan.steps.filter((step) =>
      step.kpis.some((kpi) => kpi.id === "matching.heldOutFound")
    );
    expect(heldOut.map((step) => step.id)).toEqual(["s0-evaluate"]);
    const freeze = plan.inputs.find((input) => input.path === ".cache/f3/freeze/frozen.json");
    expect(freeze).toMatchObject({ kind: "file" });
    for (const step of heldOut) expect(freeze?.readBy).toContain(step.id);
  });

  it("the soak report is read as the soak step's own profile, and writes its power record (the first real run's soak-report)", () => {
    const soak = plan.steps.find((step) => step.id === "soak");
    const report = plan.steps.find((step) => step.id === "soak-report");
    const read = report?.reads?.find((entry) => entry.reader === "soak-style");
    expect(typeof soak?.env?.MEMORA_SOAK_PROFILE).toBe("string");
    expect(read?.soakProfile).toBe(soak?.env?.MEMORA_SOAK_PROFILE);
    // Nothing watches the runner's soak: without the flag the style verdict is inconclusive.
    expect(report?.argv).toContain("--power-record");
  });

  it("the Cmd-K read names the library the step measures, and a plan that names another is refused", () => {
    const cmdk = plan.steps.find((step) => step.id === "cmdk");
    expect(cmdk?.env?.MEMORA_CMDK_PROFILE).toBe("{clone:env-c-cmdk}");
    expect(cmdk?.reads).toEqual([{ reader: "cmdk", profile: "env-c-cmdk" }]);
    const wrong = structuredClone(raw()) as RunPlan;
    const step = wrong.steps.find((entry) => entry.id === "cmdk") as unknown as {
      reads: unknown[];
    };
    step.reads = [{ reader: "cmdk", profile: "base-j" }];
    expect(() => readRunPlan(wrong)).toThrow(/cmdk read names profile base-j/u);
  });

  it("docs/kpi-f6.md's step table is the file's", () => {
    const doc = readFileSync(join(repoRoot, "docs", "kpi-f6.md"), "utf8");
    const match = /<!-- plan-step-table:start -->\n([\s\S]*?)\n<!-- plan-step-table:end -->/u.exec(
      doc
    );
    expect(match?.[1]).toBe(stepTableMarkdown(plan));
  });

  it("docs/kpi-f6.md's fatal-jobs sentence names exactly firstrun's fatal jobs", () => {
    const doc = readFileSync(join(repoRoot, "docs", "kpi-f6.md"), "utf8").replace(/\s+/gu, " ");
    const sentence = /`firstrun` declares its failed (.*?) jobs \(/u.exec(doc)?.[1] ?? "";
    const named = [...sentence.matchAll(/`([a-z][a-z0-9-]*)`/gu)].map((found) => found[1]).sort();
    const declared = plan.steps.find((step) => step.id === "firstrun")?.fatalJobs as string[];
    expect(named).toEqual([...declared].sort());
  });

  it("the budget after the hard end and the night's start", () => {
    expect(plan).toMatchObject({ postHardEndMinutes: 45, nightStart: "20:00" });
  });

  it("names only scripts, specs and packages the repository holds", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    for (const step of plan.steps) {
      for (const arg of step.argv ?? [])
        if (/^(?:scripts|e2e)\/.+\.(?:ts|mjs)$/u.test(arg))
          expect(existsSync(join(repoRoot, arg)), `${step.id}: ${arg}`).toBe(true);
      if (
        step.command === "npm" &&
        step.argv?.[0] === "run" &&
        step.argv[1] !== undefined &&
        step.argv[2] !== "-w"
      )
        expect(pkg.scripts[step.argv[1]], `${step.id}: npm run ${step.argv[1]}`).toBeDefined();
    }
    for (const test of parityTests) expect(existsSync(join(repoRoot, test))).toBe(true);
  });

  it("replays the F6 cassettes and never runs the smoke spec (no KPI reads it; the exit proof's journeys run it)", () => {
    const journeys = plan.steps.filter((step) => step.journeys);
    expect(journeys.map((step) => step.id)).toEqual(["j1", "j2", "j5", "jidle", "cmdk"]);
    for (const step of journeys) {
      expect(step.journeys?.cassette).toBe("journeys-f6");
      expect(step.env?.MEMORA_JOURNEYS_CASSETTE).toBe("journeys-f6");
      expect(step.env?.MEMORA_JOURNEYS_BUILD).toBe("skip");
    }
    expect(plan.steps.find((step) => step.id === "firstrun")?.cassettes).toEqual([
      "firstrun-hybrid-f6"
    ]);
    expect(plan.bases["base-j"]?.source).toBe(".cache/f6/orec/basej/20261126T020050Z-orec10");
    expect(JSON.stringify(plan.steps)).not.toContain("smoke.spec");
  });

  it("sets no live-miss route, no window, no golden-bench window knob", () => {
    const env = plan.steps.flatMap((step) => Object.keys(step.env ?? {}));
    for (const name of [
      "MEMORA_AI_CASSETTE_LOCAL_MISSES",
      "MEMORA_JOURNEYS_WINDOW",
      "MEMORA_SLOT_HOLDER",
      "MEMORA_GRAPH_WINDOW"
    ])
      expect(env).not.toContain(name);
    for (const step of plan.steps)
      for (const [name, value] of Object.entries(step.env ?? {})) {
        if (name === "MEMORA_AI_CASSETTE") expect(value).toBe("replay");
        if (name === "MEMORA_WORKSPACE_ROOT") expect(value).toBe("{worktree}");
      }
  });

  it("every template a step uses is one it declares", () => {
    for (const step of plan.steps)
      for (const text of [...(step.argv ?? []), ...Object.values(step.env ?? {})])
        for (const { name } of templatesOf(text))
          expect([
            "worktree",
            "run",
            "step",
            "runId",
            "clone",
            "cassette",
            "connection",
            "journeysRun"
          ]).toContain(name);
  });
});

describe("plan.json's registered rulings (T194b round 2, M5)", () => {
  const step = (id: string) => plan.steps.find((candidate) => candidate.id === id);

  it("fatal jobs: any in s0 and tpg, topic naming and relations in firstrun, none elsewhere", () => {
    expect(step("s0")?.fatalJobs).toEqual(["any"]);
    expect(step("tpg")?.fatalJobs).toEqual(["any"]);
    // Every job type of the relations family and of topic naming the product's kind table holds
    // (round 3: relation-labels, relation-rematch and relation-explain-backfill included).
    const firstrun = step("firstrun")?.fatalJobs as string[];
    expect([...firstrun].sort()).toEqual(firstrunFatalJobs());
    expect(firstrun).toEqual(
      expect.arrayContaining(["relation-labels", "relation-rematch", "relation-explain-backfill"])
    );
    for (const other of plan.steps)
      if (!["s0", "tpg", "firstrun"].includes(other.id)) expect(other.fatalJobs).toEqual([]);
  });

  it("only the ratchet's exit code is reported: soak-report's non-zero exit fails its unit", () => {
    expect(
      plan.steps.filter((candidate) => candidate.exitCodeReported).map((candidate) => candidate.id)
    ).toEqual(["ratchet"]);
  });

  it("the hard ends: start + 9 h, 08:30 for informational and exit, 08:00 for F7", () => {
    expect(plan).toMatchObject({ hardEndHours: 9, nightHardEnd: "08:30", f7HardEnd: "08:00" });
  });
});

const refuses = (why: RegExp, edit: (value: Record<string, any>) => void) =>
  expect(() => readRunPlan(edited(edit))).toThrow(why);

describe("readRunPlan refuses", () => {
  it("a step id or clone alias that is not a plain folder name", () => {
    for (const id of ["../escape", "a/b", ".hidden", "Upper", "x-"])
      refuses(/step id/u, (value) => {
        value.steps[1].id = id;
      });
    refuses(/reserved/u, (value) => {
      value.steps[2].clones = { tmp: "fr" };
      value.steps[2].env = {};
    });
  });

  it("a fatal-job declaration that is not any, job types or none", () => {
    refuses(/fatalJobs/u, (value) => {
      value.steps[1].fatalJobs = ["any", "relation-match"];
    });
    refuses(/fatalJobs/u, (value) => {
      value.steps[1].fatalJobs = "any";
    });
    refuses(/fatalJobs/u, (value) => {
      value.steps[1].fatalJobs = ["Relation Match"];
    });
  });

  it("a wall-clock hard end that is not hh:mm, and a read or observe bound that is not positive", () => {
    refuses(/nightHardEnd/u, (value) => {
      value.nightHardEnd = "8:30";
    });
    refuses(/f7HardEnd/u, (value) => {
      value.f7HardEnd = "24:00";
    });
    refuses(/readTimeoutMinutes/u, (value) => {
      value.readTimeoutMinutes = 0;
    });
    refuses(/observeTimeoutMinutes/u, (value) => {
      delete value.observeTimeoutMinutes;
    });
    refuses(/postHardEndMinutes/u, (value) => {
      value.postHardEndMinutes = 0;
    });
    refuses(/nightStart/u, (value) => {
      value.nightStart = "8pm";
    });
  });

  it("a step that sets a variable the runner owns or never sets", () => {
    refuses(/MEMORA_AI_CASSETTE_LOCAL_MISSES/u, (value) => {
      value.steps[1].env = { MEMORA_AI_CASSETTE_LOCAL_MISSES: "1" };
    });
    refuses(/MEMORA_SLOT_HOLDER/u, (value) => {
      value.steps[1].env = { MEMORA_SLOT_HOLDER: "x" };
    });
    refuses(/PATH/u, (value) => {
      value.steps[1].env = { PATH: "/usr/bin" };
    });
    refuses(/only ever the runner worktree/u, (value) => {
      value.steps[1].env = { MEMORA_WORKSPACE_ROOT: "/Users/x/Projetos/memoraeterna" };
    });
    refuses(/only replays/u, (value) => {
      value.steps[1].env = { MEMORA_AI_CASSETTE: "record" };
    });
  });

  it("an unknown or undeclared template", () => {
    refuses(/unknown template/u, (value) => {
      value.steps[1].argv = ["{secret}"];
    });
    refuses(/not one of its cassettes/u, (value) => {
      value.steps[1].argv = ["{cassette:journeys-f6}"];
    });
    refuses(/not one of its clones/u, (value) => {
      value.steps[1].argv = ["{clone:fr}"];
    });
  });

  it("a gating step after a reported one, and a plan without its prepare step", () => {
    refuses(/a gating step after a reported one/u, (value) => {
      value.steps.push({ ...value.steps[1], id: "late" });
    });
    refuses(/the first step is prepare/u, (value) => {
      value.steps.shift();
    });
  });

  it("a clone of a base the plan does not name", () => {
    expect(() =>
      readRunPlan(
        edited((value) => {
          value.steps[2].clones = { fr: "nowhere" };
        })
      )
    ).toThrow(PlanError);
  });
});
