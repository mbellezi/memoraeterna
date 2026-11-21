/**
 * The checks of a soak-style run (F6 T195, D23; spec 4.2 and 4.5): a compressed 2 h day on the Local
 * preset whose plan profile carries an `endState` section (`soak-plan-style.ts`). They are the end
 * state of the day, read from the run directory like every other check:
 *
 * - gating: stuck jobs at the last sample, the quarantine share (E2's own bar and reading), E1's
 *   blocked count, and the exact-undo drill (every drill exact, none failed);
 * - reported: contention exposure (beside E1), Unsorted and the tree's shape (gating only when the
 *   plan's `shape.gating` says so, which I-01 decides), the topic-areas jobs' outcome and repair
 *   calls, and the Mac's sleep lines in the run (`pmset-sleep.log`, written by the watchdog).
 *
 * The naming line (R4) and the undecided source pairs (R2) are lines of `report.ts`' own repairs and
 * failure checks. A run whose plan has no `endState` section gets none of these.
 */
import { buildTimeline } from "../../apps/desktop/src/main/services/dev/soak-driver.ts";
import { soakProfileSchema } from "../../apps/desktop/src/main/services/dev/soak-plan.ts";
import {
  soakEndStateSchema,
  type SoakEndStateSpec
} from "../../apps/desktop/src/main/services/dev/soak-plan-style.ts";
import type {
  ActionRecord,
  EndStateRecord,
  JobDoneRecord
} from "../../apps/desktop/src/main/services/dev/soak-records.ts";
import { z } from "zod";

import { maxOf, minOf } from "./extremes.ts";
import { computeE1, e1BlockedMinutes, e2Check, type F4Context } from "./report-f4.ts";
import type { Check, CheckStatus, LoadedRun } from "./report.ts";

const minute = 60_000;
const toMs = (iso: string) => Date.parse(iso);

/** The end-state settings the run's plan recorded; null for a run whose plan has none. */
export function endStateSpecOf(run: LoadedRun): SoakEndStateSpec | null {
  const plan = run.meta.plan as { endState?: unknown } | null | undefined;
  const parsed = soakEndStateSchema.safeParse(plan?.endState);
  return parsed.success ? parsed.data : null;
}

const pct = (value: number) => `${(value * 100).toFixed(2)} %`;

/** Jobs running or due at the last sample whose last change is older than the bound. */
function stuckAtEnd(run: LoadedRun, spec: SoakEndStateSpec): Check {
  const last = run.samples.toSorted((a, b) => toMs(a.at) - toMs(b.at)).at(-1);
  const bar = `<= ${spec.stuckJobsMax} job(s) running or due and unchanged for more than ${spec.stuckAfterMinutes} min at the last sample (F4's bar)`;
  if (!last)
    return {
      id: "style-stuck",
      title: "Soak-style end: stuck jobs",
      bar,
      gating: true,
      status: "review",
      value: "no sample",
      details: [],
      data: { thresholdMinutes: spec.stuckAfterMinutes }
    };
  const at = toMs(last.at);
  const runStart = toMs(run.meta.startedAt);
  const limit = spec.stuckAfterMinutes * minute;
  const stuck = last.jobs.flatMap((job) => {
    const due = job.status === "queued" && job.runAfter <= at && !job.blockedClass;
    if (job.status !== "running" && !due) return [];
    const since =
      job.status === "queued"
        ? Math.max(job.updatedAt, job.runAfter, runStart)
        : Math.max(job.updatedAt, runStart);
    return at - since > limit
      ? [
          `${job.type} (${job.lane}, ${job.status}) unchanged for ${Math.round((at - since) / minute)} min`
        ]
      : [];
  });
  const truncated = last.jobsTruncated ?? 0;
  return {
    id: "style-stuck",
    title: "Soak-style end: stuck jobs",
    bar,
    gating: true,
    status: stuck.length <= spec.stuckJobsMax ? "pass" : "fail",
    value: `${stuck.length} of ${last.jobs.length} listed job(s) at ${last.at}`,
    details: [
      ...stuck.slice(0, 12),
      ...(truncated > 0
        ? [
            `${truncated} queued job(s) beyond the sample's bound were not listed: they are not read`
          ]
        : [])
    ],
    data: { count: stuck.length, thresholdMinutes: spec.stuckAfterMinutes }
  };
}

/** The drills the plan scheduled, by index; null when the recorded plan cannot be read. */
function scheduledDrills(run: LoadedRun): number[] | null {
  const plan = soakProfileSchema.safeParse(run.meta.plan);
  if (!plan.success) return null;
  return buildTimeline(plan.data)
    .filter((entry) => entry.kind === "undo_drill")
    .map((entry) => entry.index);
}

/**
 * The exact-undo drill. Every drill the plan scheduled has a record (a drill that hung writes none,
 * and that is REVIEW), none failed (a failed drill is FAIL), and at least `undoDrillExactMin` read
 * exact; a drill another commit overlapped (even after its retries) is inconclusive, not exact.
 */
function undoDrillCheck(run: LoadedRun, spec: SoakEndStateSpec): Check {
  const scheduled = scheduledDrills(run);
  const drills = run.events.filter(
    (event): event is ActionRecord => event.type === "action" && event.kind === "undo_drill"
  );
  const ran = drills.filter((drill) => drill.status === "ok");
  const outcome = (drill: ActionRecord) => String(drill.detail.outcome ?? "?");
  const exact = ran.filter((drill) => outcome(drill) === "exact");
  const inconclusive = ran.filter((drill) => outcome(drill) === "inconclusive");
  const failed = drills.filter((drill) => drill.status === "failed");
  const skipped = drills.filter((drill) => drill.status === "skipped");
  const recorded = new Set(drills.map((drill) => drill.index));
  const missing = (scheduled ?? []).filter((index) => !recorded.has(index));
  const read = exact.length + failed.length;
  const enough = exact.length >= spec.undoDrillExactMin;
  const status: CheckStatus =
    failed.length > 0
      ? "fail"
      : scheduled === null || missing.length > 0 || !enough
        ? "review"
        : "pass";
  return {
    id: "style-undo-drill",
    title: "Soak-style exact-undo drill",
    bar: `every scheduled drill recorded, none failed, at least ${spec.undoDrillExactMin} exact (apply, undo, compare, with no other commit in the window); an overlapped drill is inconclusive`,
    gating: true,
    status,
    value: `${exact.length} exact, ${failed.length} failed, ${inconclusive.length} inconclusive, ${skipped.length} skipped, ${missing.length} unrecorded of ${scheduled?.length ?? "?"} scheduled; rate ${read === 0 ? "-" : pct(exact.length / read)} (reported)`,
    details: [
      ...failed
        .slice(0, 12)
        .map(
          (drill) =>
            `drill ${drill.index} at ${drill.startedAt}: ${drill.error ?? outcome(drill)}${typeof drill.detail.createdTopicId === "string" ? `; the topic ${drill.detail.createdTopicId} stays in the tree` : ""}`
        ),
      ...(scheduled === null ? ["the recorded plan cannot be read: the schedule is unknown"] : []),
      ...(missing.length > 0
        ? [`no record for drill(s) ${missing.join(", ")}: a hung or lost drill writes none`]
        : []),
      ...(drills.length === 0 ? ["no drill ran: the plan's undoDrill step never fired"] : []),
      ...(failed.length === 0 && !enough && drills.length > 0
        ? [`${exact.length} exact of the ${spec.undoDrillExactMin} the bar needs`]
        : [])
    ],
    data: {
      ...(scheduled === null ? {} : { scheduled: scheduled.length }),
      recorded: drills.length,
      exact: exact.length,
      failed: failed.length,
      inconclusive: inconclusive.length,
      unrecorded: missing.length,
      ...(failed.length > 0
        ? {
            firstFailureAt: new Date(
              minOf(failed.map((drill) => toMs(drill.startedAt)))
            ).toISOString()
          }
        : {})
    }
  };
}

/** E1 (predicate v1) over the run's samples: the blocked count gates, the exposure is reported. */
function e1Reading(run: LoadedRun): Check {
  const result = computeE1(run);
  const events = result.events.length + result.lockEvents.length;
  const sum = (rows: ReadonlyArray<Record<string, number>>) =>
    rows.reduce((total, row) => total + Object.values(row).reduce((a, b) => a + b, 0), 0);
  const exposure = sum(result.exposure);
  const scoped = sum(result.scopedExposure);
  return {
    id: "style-e1",
    title: "Soak-style E1 blocked by another",
    bar: "0 tasks blocked by another task for 15 min (gating); contention exposure is reported, not a bar, in a 2 h day",
    gating: true,
    status: events > 0 ? "fail" : run.samples.length === 0 ? "review" : "pass",
    value: `${events} blocked task(s), ${result.lockEvents.length} lock wait(s); exposure ${Math.round(exposure)} lane-minutes (scoped ${Math.round(scoped)}) over the run`,
    details: [
      ...result.events
        .slice(0, 12)
        .map(
          (event) =>
            `${event.type} ${event.jobId.slice(0, 8)} (${event.worker}) due from ${new Date(event.since).toISOString()}, ${event.minutes} min, ${event.held}`
        ),
      ...(result.derivedWorkerStates
        ? ["Worker states were derived from the samples' jobs and lanes (they were not recorded)."]
        : [])
    ],
    // With no sample there is no reading: the data carries no event count (not a 0).
    ...(run.samples.length === 0
      ? {}
      : {
          data: {
            blocked: result.events.length,
            lockEvents: result.lockEvents.length,
            exposure: Math.round(exposure * 100) / 100,
            scopedExposure: Math.round(scoped * 100) / 100,
            ...(events > 0
              ? {
                  // The confirmation, not the start of the blocked window: a sleep inside the
                  // window may have caused the block, so it is not "after the failure".
                  firstFailureAt: new Date(
                    minOf([
                      ...result.events.map((event) => event.since + e1BlockedMinutes * minute),
                      ...result.lockEvents.map((event) => event.at)
                    ])
                  ).toISOString()
                }
              : {})
          }
        })
  };
}

/** The last end-state record of the run, the read of the tree's shape. */
const endStateOfRun = (run: LoadedRun): EndStateRecord | null =>
  run.events.findLast((event): event is EndStateRecord => event.type === "end_state") ?? null;

/** Unsorted and shape: read against the plan 8 bars, a miss REVIEW or, when the plan says so, FAIL. */
function shapeChecks(run: LoadedRun, spec: SoakEndStateSpec): Check[] {
  const record = endStateOfRun(run);
  const missStatus: CheckStatus = spec.shape.gating ? "fail" : "review";
  const gatingNote = spec.shape.gating ? "gating" : "reported";
  const unsortedBar = `Unsorted share <= ${pct(spec.shape.unsortedShareMax)} from ${spec.shape.minItems} items (${gatingNote})`;
  const shapeBar = `mean depth <= ${spec.shape.meanDepthMax}, >= ${pct(spec.shape.internalAt4to9Min)} of internal nodes at 4-9 children, <= ${spec.shape.singleChildChainsMax} single-child chains (${gatingNote})`;
  const gating = spec.shape.gating;
  const unread = (id: string, title: string, bar: string, why: string): Check => ({
    id,
    title,
    bar,
    gating,
    status: "review",
    value: why,
    details: []
  });
  if (!record)
    return [
      unread(
        "style-unsorted",
        "Soak-style end: Unsorted",
        unsortedBar,
        "the end-state read never ran"
      ),
      unread("style-shape", "Soak-style end: tree shape", shapeBar, "the end-state read never ran")
    ];
  const read = record.shape;
  if (!read) {
    const why = `no tree shape was read${record.error ? `: ${record.error}` : " (no active tree)"}`;
    return [
      unread("style-unsorted", "Soak-style end: Unsorted", unsortedBar, why),
      unread("style-shape", "Soak-style end: tree shape", shapeBar, why)
    ];
  }
  const cut = read.truncated
    ? [
        "the read listed only part of the tree (its node limit): the shape counts are of what it listed"
      ]
    : [];
  const tooFew = read.items < spec.shape.minItems;
  const margin = spec.shape.qualifyMargin;
  const yes = (value: boolean) => (value ? "qualifies: yes" : "qualifies: no");
  const unsorted: Check = {
    id: "style-unsorted",
    title: "Soak-style end: Unsorted",
    bar: unsortedBar,
    gating,
    status: tooFew
      ? "n/a"
      : read.unsortedShare <= spec.shape.unsortedShareMax
        ? "pass"
        : missStatus,
    value: tooFew
      ? `${read.items} placed item(s), under ${spec.shape.minItems}: not read (unsorted ${pct(read.unsortedShare)})`
      : `${pct(read.unsortedShare)} of ${read.items} placed item(s)`,
    details: [
      `I-01 qualification (${pct(margin)} margin, reported only): Unsorted <= ${pct(spec.shape.unsortedShareMax * (1 - margin))}: ${tooFew ? "not read" : yes(read.unsortedShare <= spec.shape.unsortedShareMax * (1 - margin))}`
    ],
    data: { items: read.items, ...(tooFew ? {} : { share: read.unsortedShare }) }
  };
  const share = read.internalNodes === 0 ? null : read.internalAt4to9 / read.internalNodes;
  // No internal node below the root over placed items is a tree that was never grouped: not a pass.
  const ungrouped = read.internalNodes === 0 && read.items > 0;
  const misses = [
    ...(read.meanDepth > spec.shape.meanDepthMax
      ? [`mean depth ${read.meanDepth.toFixed(2)} > ${spec.shape.meanDepthMax}`]
      : []),
    ...(share !== null && share < spec.shape.internalAt4to9Min
      ? [`${pct(share)} of internal nodes at 4-9 children < ${pct(spec.shape.internalAt4to9Min)}`]
      : []),
    ...(read.singleChildChains > spec.shape.singleChildChainsMax
      ? [`${read.singleChildChains} single-child chain(s) > ${spec.shape.singleChildChainsMax}`]
      : [])
  ];
  const shape: Check = {
    id: "style-shape",
    title: "Soak-style end: tree shape",
    bar: shapeBar,
    gating,
    status: ungrouped ? "review" : misses.length === 0 ? "pass" : missStatus,
    value: `mean depth ${read.meanDepth.toFixed(2)}, ${share === null ? "no internal node" : `${pct(share)} of ${read.internalNodes} internal node(s) at 4-9 children`}, ${read.singleChildChains} single-child chain(s), ${read.topics} topic(s)`,
    details: [
      ...misses,
      ...(ungrouped
        ? ["no internal topic below the root over placed items: the tree was not grouped"]
        : []),
      ...cut,
      `I-01 qualification (${pct(margin)} margin, reported only): mean depth <= ${(spec.shape.meanDepthMax * (1 - margin)).toFixed(2)}: ${yes(read.meanDepth <= spec.shape.meanDepthMax * (1 - margin))}; internal nodes at 4-9 children >= ${pct(Math.min(1, spec.shape.internalAt4to9Min * (1 + margin)))}: ${share === null ? "not read" : yes(share >= Math.min(1, spec.shape.internalAt4to9Min * (1 + margin)))}; single-child chains <= ${spec.shape.singleChildChainsMax}: ${yes(read.singleChildChains <= spec.shape.singleChildChainsMax)}`
    ],
    data: {
      meanDepth: read.meanDepth,
      ...(share === null ? {} : { fanOutInTarget: share }),
      singleChildChains: read.singleChildChains,
      internalNodes: read.internalNodes,
      internalAt4to9: read.internalAt4to9,
      topics: read.topics
    }
  };
  return [unsorted, shape];
}

/**
 * The Areas jobs' outcome and repair calls (spec 4.5): the jobs by the status they ended with, how
 * many asked the model and how many of their calls were repairs (a job's second call). Reported;
 * in a run whose base provisioning asked Areas once (`settled`) a job that asks the model again reads
 * REVIEW, since the answer was meant to be settled.
 */
export function topicAreasCheck(run: LoadedRun, spec: SoakEndStateSpec): Check {
  const jobs = run.events.filter(
    (event): event is JobDoneRecord => event.type === "job_done" && event.jobType === "topic-areas"
  );
  const byStatus = new Map<string, number>();
  for (const job of jobs) {
    const key = job.status === "succeeded" ? (job.resultStatus ?? "no status") : job.status;
    byStatus.set(key, (byStatus.get(key) ?? 0) + 1);
  }
  const asked = jobs.filter((job) => (job.areas?.calls ?? 0) > 0);
  const calls = asked.reduce((total, job) => total + (job.areas?.calls ?? 0), 0);
  const repairs = asked.reduce((total, job) => total + Math.max(0, (job.areas?.calls ?? 0) - 1), 0);
  const listed =
    [...byStatus]
      .toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([key, n]) => `${key} ${n}`)
      .join(", ") || "none";
  const askedAgain = spec.areasAtStart === "settled" && asked.length > 0;
  return {
    id: "style-areas",
    title: "Soak-style topic areas",
    bar:
      spec.areasAtStart === "expected"
        ? "reported: the first start asks the Areas grouping once (the per-run clone keeps no answer), so a job is expected"
        : "reported: provisioning asked the Areas grouping once, so no job asks the model again",
    gating: false,
    status: askedAgain ? "review" : "pass",
    value: `${jobs.length} topic-areas job(s): ${listed}; ${asked.length} asked the model (${calls} call(s), ${repairs} repair call(s))`,
    details: [
      ...(askedAgain
        ? [`${asked.length} Areas job(s) asked the model although provisioning settled the answer`]
        : []),
      // The jobs of the app's lifetime, the one the first start asks included (expected) or not.
      ...jobs
        .slice(0, 12)
        .map(
          (job) =>
            `job ${job.id.slice(0, 8)} finished ${job.finishedAt ?? "-"}: ${job.status === "succeeded" ? (job.resultStatus ?? "no status") : job.status}, ${job.areas?.calls ?? 0} call(s)`
        ),
      ...(jobs.length === 0 && spec.areasAtStart === "expected"
        ? ["no Areas job recorded: the first start was expected to ask once"]
        : [])
    ],
    data: { jobs: jobs.length, asked: asked.length, calls, repairCalls: repairs }
  };
}

const powerStampPattern = /^# pmset-read-at (\S+)$/u;

/**
 * The Mac's Sleep lines inside the run, from the watchdog's `pmset-sleep.log` (a Sleep voids what
 * follows). With `requireStamp` (a plan with an `endState` section) the record must also say it was
 * kept to the end: its first line stamps the time of the watchdog's last SUCCESSFUL `pmset` read, and
 * that must be at or after the run's end, else a record that stopped early would read "no sleep".
 */
export function sleepCheck(
  run: LoadedRun,
  options: { requireStamp?: boolean; inProgress?: boolean } = {}
): Check | null {
  if (run.sleepLines === undefined) return null;
  const start = toMs(run.meta.startedAt);
  // The run's end: its end time, or the last sample's when it never wrote one (a dead run). A Sleep
  // line after it is no part of the run, so it cannot soften a dead run's verdict.
  const runEnd = run.meta.endedAt
    ? toMs(run.meta.endedAt)
    : maxOf(
        run.samples.map((sample) => toMs(sample.at)),
        start
      );
  const end = runEnd;
  const powerLines = run.sleepLines.filter((line) => !line.startsWith("#"));
  const stampMatch = run.sleepLines.map((line) => powerStampPattern.exec(line)).find(Boolean);
  const stampMs = stampMatch ? Date.parse(stampMatch[1]!) : Number.NaN;
  const sleeps = powerLines.flatMap((line) => {
    const stamp = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}) +Sleep(?:\s{2,}|\t)/u.exec(
      line
    );
    if (!stamp) return [];
    const at = Date.parse(stamp[1]!.replace(" ", "T").replace(/ ([+-]\d{2})(\d{2})$/u, "$1:$2"));
    // A stamp that does not parse still counts: the watchdog filtered the log to the run's own span.
    return Number.isNaN(at) || (at >= start - minute && at <= end + minute) ? [{ line, at }] : [];
  });
  const firstSleep = sleeps
    .filter((entry) => !Number.isNaN(entry.at))
    .toSorted((a, b) => a.at - b.at)[0];
  // The record must reach the run's end.
  const stampProblem =
    options.requireStamp !== true || options.inProgress === true
      ? null
      : Number.isNaN(stampMs)
        ? "the power record has no read stamp: it does not say it was kept to the run's end"
        : stampMs < runEnd
          ? `power record ends before the run: its last successful pmset read was at ${new Date(stampMs).toISOString()}, the run ended at ${new Date(runEnd).toISOString()}`
          : null;
  return {
    id: "host-sleep",
    title: "Mac sleep during the run",
    bar: "0 Sleep lines in `pmset -g log` between the run's start and end, and a power record kept to the run's end (a Sleep voids the timings after it: the style verdict reads inconclusive)",
    gating: true,
    status: sleeps.length === 0 && stampProblem === null ? "pass" : "review",
    value: `${sleeps.length} Sleep line(s) among ${powerLines.length} power line(s) recorded${stampProblem ? "; power record incomplete" : ""}`,
    details: [
      ...sleeps
        .slice(0, 12)
        .map(
          (entry) => `inconclusive: the Mac slept at ${entry.line.slice(0, 25)} (${entry.line})`
        ),
      ...(stampProblem ? [`inconclusive: ${stampProblem}`] : [])
    ],
    data: {
      sleepLines: sleeps.length,
      ...(firstSleep ? { firstSleepAt: new Date(firstSleep.at).toISOString() } : {}),
      ...(Number.isNaN(stampMs) ? {} : { recordEndsAt: new Date(stampMs).toISOString() })
    }
  };
}

/** A soak-style run with no power record at all: the watchdog was not there, so "no sleep" is unknown. */
function missingPowerRecord(inProgress: boolean): Check {
  return {
    id: "host-sleep",
    title: "Mac sleep during the run",
    bar: "a power record (`pmset-sleep.log`, kept by watch-soak.sh) with 0 Sleep lines in the run's window",
    gating: true,
    status: inProgress ? "n/a" : "review",
    value: inProgress ? "in progress" : "power record missing",
    details: inProgress
      ? []
      : [
          "inconclusive: power record missing (the soak-style step must run under watch-soak.sh, or write pmset-sleep.log itself); the Mac may have slept"
        ]
  };
}

/** E2's own bar and reading of the quarantine share, under the end state's name. */
function quarantineCheck(run: LoadedRun, context: F4Context): Check {
  const e2 = e2Check(run, context);
  return { ...e2, id: "style-quarantine", title: "Soak-style end: quarantine share", gating: true };
}

/**
 * Whether the run reached its end: it ended by its duration (not a stop file, a signal, an error or
 * the token cap), wrote its end time and read the tree's end state. A run that died early must never
 * produce a passing style verdict, so this is gating, and when it fails the gating readings below it
 * cannot pass.
 */
function completeCheck(run: LoadedRun, inProgress: boolean): Check {
  const reason = run.meta.endReason;
  const record = endStateOfRun(run);
  const problems = [
    ...(reason !== "duration"
      ? [`ended by ${reason ?? "no end reason (the run did not end)"}`]
      : []),
    ...(run.meta.endedAt === null ? ["no end time in the run's metadata"] : []),
    ...(record === null ? ["no end-state record: the end read never ran"] : [])
  ];
  return {
    id: "style-complete",
    title: "Soak-style run complete",
    bar: "ended by its duration, with an end time and an end-state record (gating: an early end cannot pass)",
    gating: true,
    status: inProgress ? "n/a" : problems.length === 0 ? "pass" : "fail",
    value: inProgress
      ? "in progress"
      : problems.length === 0
        ? `ended by duration at ${run.meta.endedAt}`
        : "the run did not complete",
    details: inProgress ? [] : problems,
    data: {
      endReason: reason ?? "none",
      ...(run.meta.endedAt === null ? {} : { endedAt: run.meta.endedAt }),
      endState: record !== null
    }
  };
}

/** A gating reading of an incomplete run: it cannot pass, so a pass reads REVIEW. */
function demoted(check: Check): Check {
  return check.status === "pass"
    ? {
        ...check,
        status: "review",
        value: `run incomplete: ${check.value}`,
        details: [
          "run incomplete: this reading cannot pass a run that ended early",
          ...check.details
        ]
      }
    : check;
}

/** An end-state ratio read mid-run: a FAIL is not final, so it reads REVIEW. */
function midRun(check: Check): Check {
  return check.status === "fail"
    ? {
        ...check,
        status: "review",
        value: `mid-run reading: ${check.value}`,
        details: [
          "mid-run reading: the end state is final only at the end of the run",
          ...check.details
        ]
      }
    : check;
}

export interface SoakStyleOptions {
  /** A run still going (`--status`): its end is not yet expected. */
  inProgress?: boolean;
}

/** Every soak-style check of a run, or null when its plan has no `endState` section and no sleep record. */
export function soakStyleChecks(
  run: LoadedRun,
  context: F4Context,
  options: SoakStyleOptions = {}
): Check[] | null {
  const spec = endStateSpecOf(run);
  const inProgress = options.inProgress === true;
  if (!spec) {
    const sleep = sleepCheck(run);
    return sleep ? [sleep] : null;
  }
  const sleep =
    sleepCheck(run, { requireStamp: true, inProgress }) ?? missingPowerRecord(inProgress);
  const complete = completeCheck(run, options.inProgress === true);
  const incomplete = complete.status === "fail";
  const gate = (check: Check) => (incomplete ? demoted(check) : check);
  // Mid-run (`--status`) the end-state ratios are not final: a FAIL then reads REVIEW (1 quarantined
  // of 60 inputs at minute 60 is 1.7 %, and the run would end near 0.6 %). The drill and E1 are final.
  const final = (check: Check) => (inProgress ? midRun(check) : check);
  return [
    complete,
    final(gate(stuckAtEnd(run, spec))),
    final(gate(quarantineCheck(run, context))),
    gate(e1Reading(run)),
    gate(undoDrillCheck(run, spec)),
    ...shapeChecks(run, spec).map(final),
    topicAreasCheck(run, spec),
    sleep
  ];
}

export type StyleVerdict = "pass" | "fail" | "inconclusive";

/**
 * The verdict of a soak-style run, from the gating checks alone (reported checks never move it).
 * A failure BEFORE a host event is red; only a failure after one is inconclusive (`exit-runs.md`):
 * with a Sleep line in the run's window, a gating FAIL that carries the time it happened
 * (`data.firstFailureAt`: a drill's start, an E1 event's due time) and precedes the first Sleep stays
 * `fail`; the end-of-run readings (stuck, quarantine, complete, the end state) come after any sleep in
 * the window, so with a Sleep line they read `inconclusive`. A power record that is missing or ends
 * before the run says nothing of when the Mac slept, so it too reads `inconclusive`. Otherwise any
 * gating FAIL is `fail`, a gating reading that could not be taken (REVIEW) is `inconclusive`, else
 * `pass`. Null for a run whose plan has no `endState`.
 */
export function styleVerdictOf(run: LoadedRun, checks: readonly Check[]): StyleVerdict | null {
  if (endStateSpecOf(run) === null) return null;
  const gating = checks.filter((check) => check.gating === true);
  const power = gating.find((check) => check.id === "host-sleep");
  // With at least one Sleep line in the window the time rule applies; a record that is missing, stale
  // or short (no Sleep line) says nothing of when the Mac slept, so it only stops a PASS below.
  if (power?.status === "review" && Number(power.data?.sleepLines ?? 0) > 0) {
    const sleptAt = Date.parse(String(power.data?.firstSleepAt ?? ""));
    // A timestamped failure before the first Sleep line is red whatever the Mac did afterwards.
    if (
      !Number.isNaN(sleptAt) &&
      gating.some(
        (check) =>
          check.status === "fail" && Date.parse(String(check.data?.firstFailureAt ?? "")) < sleptAt
      )
    )
      return "fail";
    return "inconclusive";
  }
  if (gating.some((check) => check.status === "fail")) return "fail";
  if (gating.some((check) => check.status === "review")) return "inconclusive";
  return "pass";
}

// --- the report's shape for the KPI collector ----------------------------------------------------

const count = z.number().int().nonnegative();
const checkBase = {
  title: z.string(),
  bar: z.string(),
  status: z.enum(["pass", "fail", "review", "n/a"]),
  gating: z.boolean(),
  value: z.string(),
  details: z.array(z.string())
};
const isoTime = z.string().datetime();

/**
 * Each soak-style check with the structured data it carries (F6 T195; card T193 reads them, never the
 * text). A field that could not be read is absent, never a 0: `style-e1` with no sample has no `data`,
 * `style-stuck` has no `count` with no sample, `style-undo-drill` has no `scheduled` when the plan
 * cannot be read, `style-unsorted` has no `share` under the plan's minimum items, `style-shape` has
 * no `fanOutInTarget` with no internal node, and `host-sleep` has no `data` when there is no power
 * record. `firstFailureAt` is the time of the earliest failure, when the check has one.
 */
export const styleCheckSchema = z.discriminatedUnion("id", [
  z
    .object({
      id: z.literal("style-complete"),
      ...checkBase,
      data: z
        .object({ endReason: z.string(), endedAt: isoTime.optional(), endState: z.boolean() })
        .strict()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-stuck"),
      ...checkBase,
      data: z.object({ count: count.optional(), thresholdMinutes: z.number().positive() }).strict()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-quarantine"),
      ...checkBase,
      data: z.object({ quarantined: count, inputs: count }).strict()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-e1"),
      ...checkBase,
      data: z
        .object({
          blocked: count,
          lockEvents: count,
          exposure: z.number().nonnegative(),
          scopedExposure: z.number().nonnegative(),
          firstFailureAt: isoTime.optional()
        })
        .strict()
        .optional()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-undo-drill"),
      ...checkBase,
      data: z
        .object({
          scheduled: count.optional(),
          recorded: count,
          exact: count,
          failed: count,
          inconclusive: count,
          unrecorded: count,
          firstFailureAt: isoTime.optional()
        })
        .strict()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-unsorted"),
      ...checkBase,
      data: z
        .object({ items: count, share: z.number().min(0).max(1).optional() })
        .strict()
        .optional()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-shape"),
      ...checkBase,
      data: z
        .object({
          meanDepth: z.number().nonnegative(),
          fanOutInTarget: z.number().min(0).max(1).optional(),
          singleChildChains: count,
          internalNodes: count,
          internalAt4to9: count,
          topics: count
        })
        .strict()
        .optional()
    })
    .strict(),
  z
    .object({
      id: z.literal("style-areas"),
      ...checkBase,
      data: z.object({ jobs: count, asked: count, calls: count, repairCalls: count }).strict()
    })
    .strict(),
  z
    .object({
      id: z.literal("host-sleep"),
      ...checkBase,
      data: z
        .object({
          sleepLines: count,
          firstSleepAt: isoTime.optional(),
          recordEndsAt: isoTime.optional()
        })
        .strict()
        .optional()
    })
    .strict()
]);

const otherCheckSchema = z.object({
  id: z
    .string()
    .refine(
      (id) => !id.startsWith("style-") && id !== "host-sleep",
      "a style check has its own schema"
    ),
  ...checkBase,
  data: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional()
});

/**
 * The part of a soak-style run's `report.json` the KPI collector reads: the run, the profile, when it
 * was generated, the style verdict (the gating checks alone) and the checks, each style check with
 * its own data. The report's other fields are not part of it.
 */
export const styleReportSchema = z.object({
  run: z.string(),
  profile: z.string(),
  generatedAt: isoTime,
  styleVerdict: z.enum(["pass", "fail", "inconclusive"]),
  checks: z.array(z.union([styleCheckSchema, otherCheckSchema]))
});
export type StyleReport = z.infer<typeof styleReportSchema>;
