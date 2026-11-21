// The quit path and the database's budgets (F6 D34, T190): how long each shutdown step may take,
// the grace the platform gets after the last step, and the bounds the database service puts on the
// sidecar and its pool. Values unchanged; nothing here is configurable by the owner (no environment
// override exists for them). `RULES.md` section 1: numbers live in typed configuration with tests.
import { z } from "zod";

const milliseconds = (max: number) => z.number().int().min(1).max(max);
const stepBudget = milliseconds(3_600_000);

/** The steps of the quit, in the order `index.ts` stops them (one budget each). */
export const shutdownStepNames = [
  "windowAndTray",
  "serviceStartup",
  "soakDriver",
  "integrationGateway",
  "jobSupervisor",
  "topicTree",
  "localModels",
  "obsidianSync",
  "questions",
  "aiRuntime",
  "settings",
  "eventBus",
  "database"
] as const;
export type ShutdownStepName = (typeof shutdownStepNames)[number];

export const LifecycleConfigSchema = z
  .object({
    shutdown: z
      .object({
        /** After the last step the platform still has to close its windows and exit. */
        exitGraceMs: milliseconds(600_000),
        /** The longest the quit waits for each step before it goes on without it. */
        stepBudgetsMs: z
          .object(
            Object.fromEntries(shutdownStepNames.map((name) => [name, stepBudget])) as Record<
              ShutdownStepName,
              typeof stepBudget
            >
          )
          .strict()
      })
      .strict(),
    database: z
      .object({
        /** The sidecar's own start and stop bounds, given to the sidecar manager. */
        sidecarStartupTimeoutMs: milliseconds(600_000),
        sidecarShutdownTimeoutMs: milliseconds(600_000),
        /** The bound the service puts on the whole sidecar start. */
        startDeadlineMs: milliseconds(600_000),
        /** The bound on the migrations of a start. */
        migrationsDeadlineMs: milliseconds(3_600_000),
        /** The pool is given this long to hand back its connections before the sidecar stops. */
        poolCloseTimeoutMs: milliseconds(600_000),
        /** A pooled connection idle this long is closed. */
        poolIdleTimeoutMs: milliseconds(3_600_000),
        /** A connection that is not made within this long fails. */
        poolConnectionTimeoutMs: milliseconds(600_000)
      })
      .strict()
  })
  .strict()
  .superRefine((value, context) => {
    // The database step is the last one: asking the pool to close and then the sidecar to stop must
    // fit in its own budget, or the quit would abandon the stop it exists to make.
    const stop = value.database.poolCloseTimeoutMs + value.database.sidecarShutdownTimeoutMs;
    if (stop > value.shutdown.stepBudgetsMs.database)
      context.addIssue({
        code: "custom",
        path: ["shutdown", "stepBudgetsMs", "database"],
        message: "lifecycle.config.databaseStepBelowStop"
      });
    // A quit during the first start waits for its migrations: the step must cover the start.
    const start = value.database.startDeadlineMs + value.database.migrationsDeadlineMs;
    if (start > value.shutdown.stepBudgetsMs.serviceStartup)
      context.addIssue({
        code: "custom",
        path: ["shutdown", "stepBudgetsMs", "serviceStartup"],
        message: "lifecycle.config.startupStepBelowStart"
      });
  });
export type LifecycleConfig = z.infer<typeof LifecycleConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const lifecycleConfig: Readonly<LifecycleConfig> = deepFreeze(
  LifecycleConfigSchema.parse({
    shutdown: {
      exitGraceMs: 15_000,
      stepBudgetsMs: {
        windowAndTray: 2_000,
        // A quit during the first start waits for the migrations the start runs, not for ever.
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
  })
);
