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
import {
  soakEndStateSchema,
  type SoakEndStateSpec
} from "../../apps/desktop/src/main/services/dev/soak-plan-style.ts";
import type {
  ActionRecord,
  EndStateRecord,
  JobDoneRecord
} from "../../apps/desktop/src/main/services/dev/soak-records.ts";
import { computeE1, e2Check, type F4Context } from "./report-f4.ts";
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
  const bar = `<= ${spec.stuckJobsMax} job(s) running or due and unchanged for more than ${spec.stuckAfterMinutes} min at the last sample (the 7-day soak's hour, compressed)`;
  if (!last)
    return {
      id: "style-stuck",
      title: "Soak-style end: stuck jobs",
      bar,
      status: "review",
      value: "no sample",
      details: []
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
    data: { count: stuck.length }
  };
}

/** The exact-undo drill: every drill that could be read is exact, none failed. */
function undoDrillCheck(run: LoadedRun): Check {
  const drills = run.events.filter(
    (event): event is ActionRecord => event.type === "action" && event.kind === "undo_drill"
  );
  const ran = drills.filter((drill) => drill.status === "ok");
  const outcome = (drill: ActionRecord) => String(drill.detail.outcome ?? "?");
  const exact = ran.filter((drill) => outcome(drill) === "exact");
  const inconclusive = ran.filter((drill) => outcome(drill) === "inconclusive");
  const failed = drills.filter((drill) => drill.status === "failed");
  const skipped = drills.filter((drill) => drill.status === "skipped");
  const read = exact.length + failed.length;
  const status: CheckStatus = failed.length > 0 ? "fail" : exact.length > 0 ? "pass" : "review";
  return {
    id: "style-undo-drill",
    title: "Soak-style exact-undo drill",
    bar: "every drill that could be read restores the stored records exactly (apply, undo, compare); a drill another commit overlapped is inconclusive, not exact",
    status,
    value: `${exact.length} exact, ${failed.length} failed, ${inconclusive.length} inconclusive, ${skipped.length} skipped of ${drills.length}; rate ${read === 0 ? "-" : pct(exact.length / read)} (reported)`,
    details: [
      ...failed
        .slice(0, 12)
        .map(
          (drill) => `drill ${drill.index} at ${drill.startedAt}: ${drill.error ?? outcome(drill)}`
        ),
      ...(drills.length === 0 ? ["no drill ran: the plan's undoDrill step never fired"] : []),
      ...(drills.length > 0 && exact.length === 0 && failed.length === 0
        ? ["no drill could be read as exact: a person decides whether that is enough"]
        : [])
    ],
    data: {
      drills: drills.length,
      exact: exact.length,
      failed: failed.length,
      inconclusive: inconclusive.length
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
    data: {
      events,
      exposure: Math.round(exposure * 100) / 100,
      scopedExposure: Math.round(scoped * 100) / 100
    }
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
  const unread = (id: string, title: string, bar: string, why: string): Check => ({
    id,
    title,
    bar,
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
  const unsorted: Check = {
    id: "style-unsorted",
    title: "Soak-style end: Unsorted",
    bar: unsortedBar,
    status: tooFew
      ? "n/a"
      : read.unsortedShare <= spec.shape.unsortedShareMax
        ? "pass"
        : missStatus,
    value: tooFew
      ? `${read.items} placed item(s), under ${spec.shape.minItems}: not read (unsorted ${pct(read.unsortedShare)})`
      : `${pct(read.unsortedShare)} of ${read.items} placed item(s)`,
    details: [],
    data: { items: read.items, unsortedShare: read.unsortedShare }
  };
  const share = read.internalNodes === 0 ? null : read.internalAt4to9 / read.internalNodes;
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
    status: misses.length === 0 ? "pass" : missStatus,
    value: `mean depth ${read.meanDepth.toFixed(2)}, ${share === null ? "no internal node" : `${pct(share)} of ${read.internalNodes} internal node(s) at 4-9 children`}, ${read.singleChildChains} single-child chain(s), ${read.topics} topic(s)`,
    details: [...misses, ...cut],
    data: {
      meanDepth: read.meanDepth,
      internalNodes: read.internalNodes,
      internalAt4to9: read.internalAt4to9,
      singleChildChains: read.singleChildChains,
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
    status: askedAgain ? "review" : "pass",
    value: `${jobs.length} topic-areas job(s): ${listed}; ${asked.length} asked the model (${calls} call(s), ${repairs} repair call(s))`,
    details: askedAgain
      ? [`${asked.length} Areas job(s) asked the model although provisioning settled the answer`]
      : [],
    data: { jobs: jobs.length, asked: asked.length, calls, repairCalls: repairs }
  };
}

/** The Mac's Sleep lines inside the run, from the watchdog's `pmset-sleep.log` (a Sleep voids what follows). */
export function sleepCheck(run: LoadedRun): Check | null {
  if (run.sleepLines === undefined) return null;
  const start = toMs(run.meta.startedAt);
  const end = run.meta.endedAt ? toMs(run.meta.endedAt) : Number.POSITIVE_INFINITY;
  const entering = run.sleepLines.filter((line) => {
    const stamp = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}) +Sleep(?:\s{2,}|\t)/u.exec(
      line
    );
    if (!stamp) return false;
    const at = Date.parse(stamp[1]!.replace(" ", "T").replace(/ ([+-]\d{2})(\d{2})$/u, "$1:$2"));
    // A stamp that does not parse still counts: the watchdog filtered the log to the run's own span.
    return Number.isNaN(at) || (at >= start - minute && at <= end + minute);
  });
  return {
    id: "host-sleep",
    title: "Mac sleep during the run",
    bar: "0 Sleep lines in `pmset -g log` between the run's start and end (a Sleep voids the timings after it: the run reads inconclusive)",
    status: entering.length === 0 ? "pass" : "review",
    value: `${entering.length} Sleep line(s) among ${run.sleepLines.length} power line(s) recorded`,
    details: entering.slice(0, 12)
  };
}

/** Every soak-style check of a run, or null when its plan has no `endState` section and no sleep record. */
export function soakStyleChecks(run: LoadedRun, context: F4Context): Check[] | null {
  const spec = endStateSpecOf(run);
  const sleep = sleepCheck(run);
  if (!spec) return sleep ? [sleep] : null;
  return [
    stuckAtEnd(run, spec),
    quarantineCheck(run, context),
    e1Reading(run),
    undoDrillCheck(run),
    ...shapeChecks(run, spec),
    topicAreasCheck(run, spec),
    ...(sleep ? [sleep] : [])
  ];
}

/** E2's own bar and reading of the quarantine share, under the end state's name. */
function quarantineCheck(run: LoadedRun, context: F4Context): Check {
  const e2 = e2Check(run, context);
  return { ...e2, id: "style-quarantine", title: "Soak-style end: quarantine share" };
}
