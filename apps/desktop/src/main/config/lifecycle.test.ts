import { describe, expect, it } from "vitest";

import { shutdownBoundMs, type ShutdownStep } from "../services/application-shutdown.js";
import { LifecycleConfigSchema, lifecycleConfig, shutdownStepNames } from "./lifecycle.js";

const budgets = lifecycleConfig.shutdown.stepBudgetsMs;
const steps: ShutdownStep[] = shutdownStepNames.map((name) => ({
  name,
  timeoutMs: budgets[name],
  run: () => undefined
}));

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

  it("keeps the step budgets and the exit grace within the shutdown bound", () => {
    const sum = Object.values(budgets).reduce((total, value) => total + value, 0);
    expect(sum).toBe(464_000);
    // The watchdog's bound is every step at its budget plus the platform's grace.
    expect(shutdownBoundMs(steps)).toBe(sum + lifecycleConfig.shutdown.exitGraceMs);
  });

  it("gives the database step room to close the pool and stop the sidecar", () => {
    const { database } = lifecycleConfig;
    expect(database.poolCloseTimeoutMs + database.sidecarShutdownTimeoutMs).toBeLessThanOrEqual(
      budgets.database
    );
    expect(database.startDeadlineMs + database.migrationsDeadlineMs).toBeLessThanOrEqual(
      budgets.serviceStartup
    );
  });

  it("refuses budgets that break those bounds, a zero and a stray key", () => {
    const withBudgets = (over: Record<string, number>) => ({
      ...lifecycleConfig,
      shutdown: { ...lifecycleConfig.shutdown, stepBudgetsMs: { ...budgets, ...over } }
    });
    expect(LifecycleConfigSchema.safeParse(withBudgets({ database: 15_000 })).success).toBe(false);
    expect(LifecycleConfigSchema.safeParse(withBudgets({ serviceStartup: 60_000 })).success).toBe(
      false
    );
    expect(LifecycleConfigSchema.safeParse(withBudgets({ topicTree: 0 })).success).toBe(false);
    expect(LifecycleConfigSchema.safeParse({ ...lifecycleConfig, extra: 1 }).success).toBe(false);
  });

  it("is what the quit path's bound starts from: the grace alone, with no step", () => {
    expect(shutdownBoundMs([])).toBe(lifecycleConfig.shutdown.exitGraceMs);
  });
});
