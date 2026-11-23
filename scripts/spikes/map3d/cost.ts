// (d) Layout and update cost (§3 (d)), measured in a worker thread (cost-worker.ts) while this thread
// keeps the load record. The load rule: every timed part records, before it starts and every 10 s, the
// 1-minute load average (`sysctl -n vm.loadavg`) and the HID idle time (`ioreg -c IOHIDSystem`,
// HIDIdleTime). If the load at its start exceeds the performance cores (`sysctl -n
// hw.perflevel0.physicalcpu`), or the HID idle time drops under 60 s during it, or more than two other
// agents run commands (stated by the operator: `--other-agents`), the part runs once more after 10
// minutes and the second result counts, whatever it is.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";

import { map3dCriterion } from "./criterion.js";
import { distribution } from "./stability.js";
import type { Distribution } from "./stability.js";

const run = promisify(execFile);

export interface LoadSample {
  at: string;
  load1: number;
  hidIdleSeconds: number;
}

export interface LoadProbe {
  perfCores(): Promise<number>;
  sample(): Promise<LoadSample>;
}

export const macLoadProbe: LoadProbe = {
  async perfCores() {
    try {
      const { stdout } = await run("sysctl", ["-n", "hw.perflevel0.physicalcpu"]);
      return Number(stdout.trim());
    } catch {
      return Number.NaN;
    }
  },
  async sample() {
    let load1 = Number.NaN;
    let hidIdleSeconds = Number.NaN;
    try {
      const { stdout } = await run("sysctl", ["-n", "vm.loadavg"]);
      load1 = Number(stdout.replace(/[{}]/gu, "").trim().split(/\s+/u)[0]);
    } catch {
      // No load average: the sample stays NaN.
    }
    try {
      const { stdout } = await run("ioreg", ["-c", "IOHIDSystem"], { maxBuffer: 16 * 1024 * 1024 });
      const match = /"HIDIdleTime"\s*=\s*(\d+)/u.exec(stdout);
      if (match) hidIdleSeconds = Number(match[1]) / 1e9;
    } catch {
      // No HID idle time: the sample stays NaN.
    }
    return { at: new Date().toISOString(), load1, hidIdleSeconds };
  }
};

export interface Attempt<T> {
  samples: LoadSample[];
  perfCores: number;
  violations: string[];
  result: T;
}

export interface RuledResult<T> {
  attempts: Attempt<T>[];
  /** The attempt that counts: the second when the first broke the load rule. */
  counted: number;
  result: T;
}

export interface RuleOptions {
  probe?: LoadProbe;
  otherAgents?: number;
  /** Minutes to wait before the second attempt (the rule's 10; a smoke run may shorten it). */
  waitMinutes?: number;
  sampleSeconds?: number;
  log?: (line: string) => void;
}

export function loadViolations(
  samples: readonly LoadSample[],
  perfCores: number,
  otherAgents: number
): string[] {
  const rule = map3dCriterion.d.loadRule;
  const out: string[] = [];
  const first = samples[0];
  // A reading that failed (NaN) cannot show the rule held: it counts as a broken rule.
  if (!Number.isFinite(perfCores)) out.push("no performance-core count");
  if (!first || !Number.isFinite(first.load1)) out.push("no load reading at the start");
  else if (Number.isFinite(perfCores) && first.load1 > perfCores)
    out.push(`load ${first.load1} at the start exceeds ${perfCores} performance cores`);
  if (samples.some((s) => !Number.isFinite(s.hidIdleSeconds)))
    out.push("a HID idle reading failed");
  const idle = samples.map((s) => s.hidIdleSeconds).filter((v) => Number.isFinite(v));
  if (idle.length > 0 && Math.min(...idle) < rule.minHidIdleSeconds)
    out.push(
      `HID idle ${Math.min(...idle).toFixed(0)} s < ${rule.minHidIdleSeconds} s (someone used the Mac)`
    );
  if (otherAgents > rule.maxOtherAgents) out.push(`${otherAgents} other agents ran commands`);
  return out;
}

async function attempt<T>(part: () => Promise<T>, options: RuleOptions): Promise<Attempt<T>> {
  const probe = options.probe ?? macLoadProbe;
  const perfCores = await probe.perfCores();
  const samples: LoadSample[] = [await probe.sample()];
  const every = (options.sampleSeconds ?? map3dCriterion.d.loadRule.sampleSeconds) * 1000;
  let sampling = Promise.resolve();
  const timer = setInterval(() => {
    sampling = sampling.then(async () => {
      samples.push(await probe.sample());
    });
  }, every);
  try {
    const result = await part();
    return { samples, perfCores, violations: [], result };
  } finally {
    clearInterval(timer);
    await sampling;
    samples.push(await probe.sample());
  }
}

/** Runs a timed part under the load rule. */
export async function underLoadRule<T>(
  name: string,
  part: () => Promise<T>,
  options: RuleOptions = {}
): Promise<RuledResult<T>> {
  const otherAgents = options.otherAgents ?? 0;
  const first = await attempt(part, options);
  first.violations = loadViolations(first.samples, first.perfCores, otherAgents);
  if (first.violations.length === 0) return { attempts: [first], counted: 0, result: first.result };
  const wait = options.waitMinutes ?? map3dCriterion.d.loadRule.rerunAfterMinutes;
  options.log?.(
    `${name}: load rule broken (${first.violations.join("; ")}); running again in ${wait} min`
  );
  await new Promise((resolve) => setTimeout(resolve, wait * 60_000));
  const second = await attempt(part, options);
  second.violations = loadViolations(second.samples, second.perfCores, otherAgents);
  return { attempts: [first, second], counted: 1, result: second.result };
}

export type CostPart =
  | { part: "layout"; input: string; sample?: number; repeats: number }
  | { part: "note-insert"; input: string; count: number }
  | { part: "topic-insert"; input: string; count: number }
  | { part: "relief"; input: string; repeats: number }
  | { part: "reported-events"; input: string; count: number };

export interface CostTimes {
  /** Milliseconds of each repetition or event. */
  ms: number[];
  facts: Record<string, number | string>;
}

/** Runs one part in a fresh worker thread and returns its times. */
export function inWorker(task: CostPart): Promise<CostTimes> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./cost-worker.ts", import.meta.url), { workerData: task });
    worker.once("message", (times: CostTimes) => {
      void worker.terminate();
      resolve(times);
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(new Error(`The cost worker exited with ${code}.`));
    });
  });
}

export interface CostSummary {
  name: string;
  task: CostPart;
  distribution: Distribution;
  facts: Record<string, number | string>;
  attempts: { violations: string[]; samples: LoadSample[]; perfCores: number; ms: number[] }[];
  counted: number;
}

export async function measure(
  name: string,
  task: CostPart,
  options: RuleOptions = {}
): Promise<CostSummary> {
  const ruled = await underLoadRule(name, () => inWorker(task), options);
  return {
    name,
    task,
    distribution: distribution(ruled.result.ms),
    facts: ruled.result.facts,
    attempts: ruled.attempts.map((a) => ({
      violations: a.violations,
      samples: a.samples,
      perfCores: a.perfCores,
      ms: a.result.ms
    })),
    counted: ruled.counted
  };
}
