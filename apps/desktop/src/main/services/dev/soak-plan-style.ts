import { z } from "zod";

/**
 * The soak-style part of a soak plan profile (F6 T195, D23): what a compressed 2 h day on a clone of
 * the Local preset's base reads at its end besides the report's own checks. Kept apart from
 * `soak-plan.ts` (which pulls the app's packages in) so that `scripts/soak/report-style.ts` can read
 * the plan a run recorded with the same schema.
 *
 * The end state is read for four things: stuck jobs (gating), the quarantine share (gating, E2's own
 * bar), the topic tree's shape and Unsorted share (reported against the plan 8 bars, gating only when
 * `shape.gating` says so, which I-01 decides), and E1's blocked count with its exposure (gating at
 * 0 events, exposure reported). Its presence also turns the job ledger on (`job_done` and `outcome`
 * records, which the 7-day soak keeps through its `f4` section), so the quarantine share and the
 * topic-areas line have a source.
 */
export const soakEndStateSchema = z
  .object({
    /** Jobs still running or due and unclaimed at the end of the run, over the stuck bound; 0 is the bar. */
    stuckJobsMax: z.number().int().nonnegative().default(0),
    /** A running or due job unchanged this long at the last sample is stuck (F4's bar: an hour). */
    stuckAfterMinutes: z.number().positive().default(60),
    /**
     * The exact-undo drill's retries: a drill another commit overlapped is inconclusive and runs
     * again, up to `attempts` times in all, about `retrySeconds` apart (seeded), inside its slot.
     */
    undoDrill: z
      .object({
        attempts: z.number().int().min(1).max(5).default(3),
        retrySeconds: z.number().positive().max(120).default(20)
      })
      .strict()
      .default({ attempts: 3, retrySeconds: 20 }),
    /**
     * The drills that must read exact for the drill check to pass (the plan has four; one inconclusive
     * drill is tolerated, two are not).
     */
    undoDrillExactMin: z.number().int().min(1).default(2),
    /**
     * Whether the run's first start asks the Areas grouping once (`expected`: the per-run clone keeps
     * no answer) or provisioning asked it already (`settled`: a job that asks the model again reads REVIEW).
     */
    areasAtStart: z.enum(["expected", "settled"]).default("expected"),
    /**
     * The run's time budget (the spec's "about 2 h 30") and what its start (clone, app, models) and
     * quit take beside the plan's hours and the driver's settle; the plan test holds their sum to it.
     */
    budgetMinutes: z.number().positive().default(150),
    startAndQuitMinutes: z.number().nonnegative().default(15),
    shape: z
      .object({
        /** A miss fails the run when true; reported (a miss reads REVIEW) otherwise. */
        gating: z.boolean().default(false),
        meanDepthMax: z.number().positive().default(4.5),
        /** The share of internal nodes with 4 to 9 children. */
        internalAt4to9Min: z.number().min(0).max(1).default(0.8),
        singleChildChainsMax: z.number().int().nonnegative().default(0),
        unsortedShareMax: z.number().min(0).max(1).default(0.02),
        /** Unsorted is read from this many placed items upward; below it the read says "too few". */
        minItems: z.number().int().positive().default(50),
        /** I-01 qualifies a figure for gating when it is in bar with this margin (spec 4.1): reported only. */
        qualifyMargin: z.number().min(0).max(0.5).default(0.1)
      })
      .strict()
      .default({
        gating: false,
        meanDepthMax: 4.5,
        internalAt4to9Min: 0.8,
        singleChildChainsMax: 0,
        unsortedShareMax: 0.02,
        minItems: 50,
        qualifyMargin: 0.1
      })
  })
  .strict();
export type SoakEndStateSpec = z.infer<typeof soakEndStateSchema>;
