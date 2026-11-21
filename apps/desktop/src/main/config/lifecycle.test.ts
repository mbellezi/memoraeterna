import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { shutdownBoundMs, type ShutdownStep } from "../services/application-shutdown.js";
import {
  LifecycleConfigSchema,
  lifecycleConfig,
  shutdownStepNames,
  type ShutdownStepName
} from "./lifecycle.js";

const budgets = lifecycleConfig.shutdown.stepBudgetsMs;

/**
 * The steps `shutdownSteps()` in `index.ts` really builds. `index.ts` starts the app when imported,
 * so the block is read as text: each `{ name: "…", timeoutMs: budgets.<key>, …}` becomes a step whose
 * timeout is the config's value for the key the block names.
 */
function stepsOfIndex(): ShutdownStep[] {
  const text = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");
  const block = text.slice(
    text.indexOf("function shutdownSteps()"),
    text.indexOf("function describeAiLanes")
  );
  const found = [
    ...block.matchAll(/name: "([^"]+)",\s*(?:\/\/[^\n]*\s*)*timeoutMs: budgets\.(\w+),/gu)
  ];
  return found.map(([, name, key]) => ({
    name: name as string,
    timeoutMs: budgets[key as ShutdownStepName],
    run: () => undefined
  }));
}

describe("the lifecycle budgets (F6 D34, T190)", () => {
  it("parses its defaults, unchanged", () => {
    expect(LifecycleConfigSchema.parse(lifecycleConfig)).toEqual({
      shutdown: {
        exitGraceMs: 15_000,
        stepBudgetsMs: {
          windowAndTray: 2_000,
          serviceStartup: 300_000,
          soakDriver: 10_000,
          integrationGateway: 10_000,
          jobSupervisor: 30_000,
          topicTree: 5_000,
          localModels: 15_000,
          obsidianSync: 15_000,
          questions: 10_000,
          aiRuntime: 15_000,
          settings: 5_000,
          eventBus: 2_000,
          database: 45_000
        }
      },
      database: {
        sidecarStartupTimeoutMs: 30_000,
        sidecarShutdownTimeoutMs: 10_000,
        startDeadlineMs: 45_000,
        migrationsDeadlineMs: 30_000,
        poolCloseTimeoutMs: 10_000,
        poolMax: 5,
        poolIdleTimeoutMs: 30_000,
        poolConnectionTimeoutMs: 5_000
      }
    });
    expect(Object.isFrozen(lifecycleConfig)).toBe(true);
  });

  it("has a budget for each of the thirteen steps, in the quit's order", () => {
    expect(shutdownStepNames).toHaveLength(13);
    expect(Object.keys(budgets)).toEqual([...shutdownStepNames]);
    expect(shutdownStepNames.at(-1)).toBe("database");
  });

  it("sums the steps the quit really builds within the shutdown bound", () => {
    const steps = stepsOfIndex();
    // Every step of the block, once, in the config's order: none is missing or repeated.
    expect(steps).toHaveLength(shutdownStepNames.length);
    const sum = steps.reduce((total, step) => total + step.timeoutMs, 0);
    expect(sum).toBe(Object.values(budgets).reduce((total, value) => total + value, 0));
    expect(sum).toBe(464_000);
    // The watchdog's bound is every step at its budget plus the platform's grace.
    expect(shutdownBoundMs(steps)).toBe(sum + lifecycleConfig.shutdown.exitGraceMs);
    expect(shutdownBoundMs(steps)).toBe(479_000);
  });

  it("gives the database step room for the pool's close and both stop attempts", () => {
    const { database } = lifecycleConfig;
    // `pg_ctl stop`, then `terminateChild` after a failure: each bounded by the sidecar's timeout.
    expect(database.poolCloseTimeoutMs + 2 * database.sidecarShutdownTimeoutMs).toBeLessThanOrEqual(
      budgets.database
    );
  });

  it("refuses a database step that the old single-stop relation accepted", () => {
    const withDatabase = (over: Partial<typeof lifecycleConfig.database>) => ({
      ...lifecycleConfig,
      database: { ...lifecycleConfig.database, ...over }
    });
    // 10 s pool close + 18 s stop = 28 s fits 45 s once; 10 s + 2 x 18 s = 46 s does not.
    const slowStop = withDatabase({ sidecarShutdownTimeoutMs: 18_000 });
    expect(slowStop.database.poolCloseTimeoutMs + slowStop.database.sidecarShutdownTimeoutMs).toBe(
      28_000
    );
    expect(LifecycleConfigSchema.safeParse(slowStop).success).toBe(false);
    // 10 s + 2 x 17.5 s = 45 s is exactly the budget.
    expect(
      LifecycleConfigSchema.safeParse(withDatabase({ sidecarShutdownTimeoutMs: 17_500 })).success
    ).toBe(true);
  });

  it("refuses a short database step, a zero and a stray key; a short startup step is legitimate", () => {
    const withBudgets = (over: Record<string, number>) => ({
      ...lifecycleConfig,
      shutdown: { ...lifecycleConfig.shutdown, stepBudgetsMs: { ...budgets, ...over } }
    });
    expect(LifecycleConfigSchema.safeParse(withBudgets({ database: 15_000 })).success).toBe(false);
    expect(LifecycleConfigSchema.safeParse(withBudgets({ serviceStartup: 60_000 })).success).toBe(
      true
    );
    expect(LifecycleConfigSchema.safeParse(withBudgets({ topicTree: 0 })).success).toBe(false);
    expect(LifecycleConfigSchema.safeParse({ ...lifecycleConfig, extra: 1 }).success).toBe(false);
  });

  it("is what the quit path's bound starts from: the grace alone, with no step", () => {
    expect(shutdownBoundMs([])).toBe(lifecycleConfig.shutdown.exitGraceMs);
  });
});
