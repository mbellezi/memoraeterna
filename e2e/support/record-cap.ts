// The live-token cap of a journeys record run (F6 D54, card TCAP2). Optional, record mode only, by environment:
//
//   MEMORA_JOURNEYS_MAX_TOKENS=<n>              the start cap on the record's live remote tokens (all its launches)
//   MEMORA_JOURNEYS_MAX_TOKENS_FILE=<abs path>  a cap file re-read at every check with the golden runner's resolver
//                                               (`golden-token-cap.ts`): only a HIGHER valid value raises the cap; a
//                                               missing, unreadable, malformed or lower file changes nothing
//
// With neither set nothing here runs and the record is what it was. A replay refuses both (it spends nothing), and
// the file without a start cap is refused (the file only raises the cap in force), as TCAP refuses them.
//
// Where the cap is enforced, and what it cannot do. The record's AI calls run inside the built app, whose DEV
// cassette has no cap (`apps/desktop/src/main/index.ts`, `installDevelopmentAiCassette`: the cassette from the
// environment, never `limitLiveTokens`), and the harness learns a launch's live tokens from the profile's AI audit,
// read just before the app quits (`record-summary.ts`, `readAudit`). So the cap is checked BETWEEN launches: before
// each launch of the record (`launchMemora`), the live tokens of every launch so far (their fragments) are compared
// with the cap in force. A launch already running is never stopped: the record can pass the cap by what one launch
// spends. When the cap is reached the launch is not made, the stop is kept in `<run>/record-cap.json` (so every later
// launch of the run is refused too: a stop taken is final, whatever the file says later) and printed on stderr, and
// the teardown writes it into `record.json` (`tokenCap`, and one reason to void). Nothing ran after the last complete
// launch, so the take holds only whole recorded calls: it is the next pass's seed, as a failed pass's is.
//
// Every raise is logged once on stderr with its old and new values and listed in `record.json` (`tokenCap.capRaises`);
// `token_limit_near` is logged once at 80 % and once at 90 % of each cap in force. The launches run in two processes
// (the global setup's and the worker's), so what was logged is kept in `record-cap.json`, not in memory.
import { existsSync } from "node:fs";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import {
  createLiveTokenCap,
  parseLiveTokenCap,
  type LiveTokenCapRaise
} from "../../apps/desktop/src/main/services/golden-token-cap.js";

export const maxTokensKnob = "MEMORA_JOURNEYS_MAX_TOKENS";
export const maxTokensFileKnob = "MEMORA_JOURNEYS_MAX_TOKENS_FILE";
/** The cap's state beside the take, `<run>/record-cap.json`. */
export const recordCapFileName = "record-cap.json";

export interface RecordCapPlan {
  /** MEMORA_JOURNEYS_MAX_TOKENS. */
  start: number;
  /** MEMORA_JOURNEYS_MAX_TOKENS_FILE (absolute), or null. */
  file: string | null;
}

/**
 * The cap plan from the environment: null when neither knob is set. Throws on a knob given to a replay, a cap file
 * without a start cap, a start cap that is not a positive whole number, or a cap file path that is not absolute.
 */
export function recordCapPlan(
  env: Readonly<Record<string, string | undefined>>,
  recording: boolean
): RecordCapPlan | null {
  const startRaw = env[maxTokensKnob]?.trim() ?? "";
  const fileRaw = env[maxTokensFileKnob]?.trim() ?? "";
  if (startRaw === "" && fileRaw === "") return null;
  if (!recording)
    throw new Error(
      `${startRaw !== "" ? maxTokensKnob : maxTokensFileKnob} only applies to a record run (MEMORA_JOURNEYS_RECORD=1): a replay spends nothing`
    );
  if (startRaw === "")
    throw new Error(
      `${maxTokensFileKnob} needs ${maxTokensKnob}: the file raises the cap in force`
    );
  const start = parseLiveTokenCap(startRaw);
  if (start === null) throw new Error(`${maxTokensKnob} must be a positive whole number`);
  if (fileRaw !== "" && !isAbsolute(fileRaw))
    throw new Error(`${maxTokensFileKnob} must be an absolute path`);
  return { start, file: fileRaw === "" ? null : fileRaw };
}

/** The live tokens of the record's launches so far, from their fragments (`<run>/record/*.json`). */
export interface RecordSpend {
  liveTokens: number;
  launches: number;
  /** Launches whose audit could not be read: their tokens are not counted, so `liveTokens` is a floor. */
  unaudited: number;
}

/** Adds up the live tokens the fragments' audits hold (`LaunchRecord.audit`, `auditByTask`). */
export async function recordSpend(scratchDir: string): Promise<RecordSpend> {
  const folder = join(scratchDir, "record");
  const spend: RecordSpend = { liveTokens: 0, launches: 0, unaudited: 0 };
  if (!existsSync(folder)) return spend;
  for (const name of (await readdir(folder)).filter((entry) => entry.endsWith(".json"))) {
    spend.launches += 1;
    let audit: Record<string, { liveTokens?: unknown }> | null;
    try {
      audit =
        (
          JSON.parse(await readFile(join(folder, name), "utf8")) as {
            audit?: Record<string, { liveTokens?: unknown }> | null;
          }
        ).audit ?? null;
    } catch {
      // A torn fragment counts as a launch with no audit.
      audit = null;
    }
    if (!audit) {
      spend.unaudited += 1;
      continue;
    }
    for (const task of Object.values(audit))
      if (typeof task.liveTokens === "number" && Number.isFinite(task.liveTokens))
        spend.liveTokens += task.liveTokens;
  }
  return spend;
}

/** The stop, once taken. */
export interface RecordCapStop {
  at: string;
  /** The launch that was not made (its profile). */
  beforeLaunch: string;
  liveTokens: number;
  cap: number;
  /** Launches already recorded, and how many of them had no readable audit. */
  launches: number;
  unaudited: number;
}

/** `<run>/record-cap.json`: the cap's state across the record's processes; `record.json` carries it as `tokenCap`. */
export interface RecordCapState {
  /** MEMORA_JOURNEYS_MAX_TOKENS. */
  start: number;
  /** The cap file, or null. */
  file: string | null;
  /** The cap in force at the last check. */
  final: number;
  capRaises: LiveTokenCapRaise[];
  /** The live tokens at the last check (the fragments' sum; a floor when a launch had no audit). */
  liveTokens: number;
  checkedAt: string;
  stop: RecordCapStop | null;
  /** Keys of what was already logged once (near events per cap, ignored file values). */
  logged: string[];
}

export function recordCapPath(scratchDir: string): string {
  return join(scratchDir, recordCapFileName);
}

/** The cap's state of a run, or null when the run has none (no knob was set). */
export async function readRecordCapState(scratchDir: string): Promise<RecordCapState | null> {
  const path = recordCapPath(scratchDir);
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf8")) as RecordCapState;
}

async function writeState(scratchDir: string, state: RecordCapState) {
  const path = recordCapPath(scratchDir);
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temporary, path);
}

/** The stderr line of a cap event (numbers and the file's path only). */
export function capLine(event: string, data: Record<string, unknown>): string {
  return `journeys record cap: ${JSON.stringify({ event, ...data })}`;
}

/** What a stop says, on stderr and in the error that refuses the launch. */
export function capStopMessage(stop: RecordCapStop, take: string): string {
  const floor =
    stop.unaudited > 0 ? ` (at least: ${stop.unaudited} launches had no readable audit)` : "";
  return (
    `The journeys record reached its live-token cap: ${stop.liveTokens} live tokens over ${stop.launches} launches${floor} ` +
    `of a cap of ${stop.cap} (${maxTokensKnob}, raised by ${maxTokensFileKnob}), so the ${stop.beforeLaunch} launch was not made ` +
    `and no later launch of this run will be. The take ${take} holds every call recorded so far and is the next pass's seed.`
  );
}

export interface RecordCapCheck {
  /** Null when the launch may be made. */
  stop: RecordCapStop | null;
  state: RecordCapState;
}

/**
 * The check before a launch of a record run: the live tokens so far against the cap in force (the cap file re-read
 * with TCAP's resolver). Keeps the state in `<run>/record-cap.json` and prints each new event on stderr. The caller
 * refuses the launch when `stop` is set.
 */
export async function checkRecordCap(input: {
  scratchDir: string;
  plan: RecordCapPlan;
  /** The profile about to launch. */
  profile: string;
  now?: () => Date;
  /** Where the lines go (stderr unless a test gives one). */
  print?: (line: string) => void;
}): Promise<RecordCapCheck> {
  const now = input.now ?? (() => new Date());
  const print = input.print ?? ((line: string) => console.error(line));
  const at = now().toISOString();
  const earlier = await readRecordCapState(input.scratchDir);
  const state: RecordCapState = earlier ?? {
    start: input.plan.start,
    file: input.plan.file,
    final: input.plan.start,
    capRaises: [],
    liveTokens: 0,
    checkedAt: at,
    stop: null,
    logged: []
  };
  if (state.stop) {
    print(capLine("token_limit_stop", { ...state.stop, launchRefused: input.profile }));
    return { stop: state.stop, state };
  }
  const spend = await recordSpend(input.scratchDir);
  const logged = new Set(state.logged);
  let cap = state.final;
  if (input.plan.file) {
    // One resolver per check, started at the cap in force: the file can only raise it (TCAP's semantics), and what
    // it logs is deduplicated across checks and processes through the state.
    const resolver = createLiveTokenCap({
      start: state.final,
      filePath: input.plan.file,
      now,
      log: (event, data) => {
        if (event === "token_limit_raised") return; // listed from `raises()` below, with its time
        const { cap: inForce, ...rest } = data;
        const key =
          event === "token_limit_near"
            ? `${event}:${String(inForce)}:${String(data.percent)}`
            : `${event}:${JSON.stringify(rest)}`;
        if (logged.has(key)) return;
        logged.add(key);
        print(capLine(event, data));
      }
    });
    cap = resolver.current(spend.liveTokens) ?? cap;
    for (const raise of resolver.raises()) {
      state.capRaises.push(raise);
      print(
        capLine("token_limit_raised", {
          from: raise.from,
          to: raise.to,
          liveTokens: raise.liveTokens
        })
      );
    }
  }
  state.final = cap;
  state.liveTokens = spend.liveTokens;
  state.checkedAt = at;
  state.logged = [...logged];
  if (spend.liveTokens >= cap) {
    state.stop = {
      at: state.checkedAt,
      beforeLaunch: input.profile,
      liveTokens: spend.liveTokens,
      cap,
      launches: spend.launches,
      unaudited: spend.unaudited
    };
    print(capLine("token_limit_stop", { ...state.stop }));
  }
  await writeState(input.scratchDir, state);
  return { stop: state.stop, state };
}

/** What `record.json` carries of the cap (the state without its log bookkeeping); null when the run had none. */
export type RecordCapSummary = Omit<RecordCapState, "logged">;

export function recordCapSummary(state: RecordCapState | null): RecordCapSummary | null {
  if (!state) return null;
  return {
    start: state.start,
    file: state.file,
    final: state.final,
    capRaises: state.capRaises,
    liveTokens: state.liveTokens,
    checkedAt: state.checkedAt,
    stop: state.stop
  };
}
