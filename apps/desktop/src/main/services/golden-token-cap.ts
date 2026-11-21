import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The live-token cap of a golden recording, raisable while the run is alive (F6 D54, card TCAP).
 *
 * The start cap is `MEMORA_GOLDEN_MAX_TOKENS`. With `MEMORA_GOLDEN_MAX_TOKENS_FILE=<path>` (DEV only, refused in packaged
 * builds, never read by a replay) the cap in force is re-read from that file at every check: the file holds one positive
 * integer, and it can only RAISE the cap. A missing file keeps the cap in force; an unreadable, malformed or lower value is
 * ignored and logged once per distinct value (a lower value's digits are logged, a malformed file only by its size: its
 * content never reaches a log), never thrown. Every raise is a `token_limit_raised` event and is listed in the run's
 * summary; `token_limit_near` is logged once at 80 % and once at 90 % of the cap in force (re-armed after a raise), so a
 * watcher can wake the operator in time. A stop already taken is final: a live call the cassette refused at the cap
 * (`tokenLimitRefusals`) stops the run as `token_limit` whatever the cap in force becomes.
 *
 * The knob is read only on the golden paths (`MEMORA_GOLDEN_RUN`, `MEMORA_GOLDEN_NOTE_PAIRS`, the relation re-match): a
 * packaged build never enters them, and a run without the golden knobs never reads the cap-file knob at all.
 *
 * Without a cap file the resolver is the start cap and nothing else: no event, no summary field, the cassette is armed with
 * the same number as before.
 */

export const liveTokenCapKnob = "MEMORA_GOLDEN_MAX_TOKENS";
export const liveTokenCapFileKnob = "MEMORA_GOLDEN_MAX_TOKENS_FILE";

/** The percentages of the cap in force at which `token_limit_near` is logged, once each per cap. */
const nearPercents = [80, 90] as const;
/** A cap file longer than this is not one positive integer; it is not read. */
const capFileCharacters = 64;

/** One raise of the cap in force: when, from what, to what, and the live tokens spent at the time. */
export interface LiveTokenCapRaise {
  at: string;
  from: number;
  to: number;
  liveTokens: number;
}

/** What a run's summary carries of the cap when a cap file was given. */
export interface LiveTokenCapRecord {
  /** The cap file the run re-read. */
  file: string;
  /** `MEMORA_GOLDEN_MAX_TOKENS` at the start. */
  start: number | null;
  /** The cap in force when the summary was written. */
  final: number | null;
  capRaises: LiveTokenCapRaise[];
}

/** What the cassette's guard is armed with: a fixed cap, none, or a reader of the cap in force. */
export type LiveTokenLimit = number | null | ((liveTokens: number) => number | null);

export interface LiveTokenCap {
  /** The cap file, or null when there is none (or the run is a replay). */
  readonly filePath: string | null;
  /** The start cap (`MEMORA_GOLDEN_MAX_TOKENS`). */
  readonly start: number | null;
  /** The cap in force now; with a cap file it re-reads the file (stat first) and logs raises and near events. */
  current(liveTokens: number): number | null;
  /** What `AiCassette.limitLiveTokens` takes: the start cap itself without a file, a reader of `current` with one. */
  limit(): LiveTokenLimit;
  /** The raises so far, oldest first. */
  raises(): LiveTokenCapRaise[];
  /** The summary's record, or null without a cap file (summaries without one stay as they were). */
  record(): LiveTokenCapRecord | null;
}

export interface LiveTokenCapOptions {
  start: number | null;
  /** The cap file (absolute), or null. */
  filePath: string | null;
  /** The run's own log channel. */
  log: (event: string, data: Record<string, unknown>) => void;
  now?: () => Date;
}

/**
 * Reads `MEMORA_GOLDEN_MAX_TOKENS_FILE` for a recording context (`MEMORA_GOLDEN_RUN`, `MEMORA_GOLDEN_NOTE_PAIRS`): null
 * when unset, the absolute path otherwise. Packaged builds refuse it, and so does a run with no start cap, since the file
 * only raises a cap in force.
 */
export function readLiveTokenCapFile(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean; workspaceRoot: string }
): string | null {
  const raw = env[liveTokenCapFileKnob]?.trim();
  if (!raw) return null;
  if (options.isPackaged) throw new Error(`${liveTokenCapFileKnob} is refused in packaged builds`);
  if (!env[liveTokenCapKnob]?.trim())
    throw new Error(
      `${liveTokenCapFileKnob} only applies with ${liveTokenCapKnob}: the file raises the cap in force`
    );
  return resolve(options.workspaceRoot, raw);
}

/** Reads a cap file's content: the positive safe integer it holds, or null when it holds anything else. */
export function parseLiveTokenCap(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[0-9]+$/u.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function createLiveTokenCap(options: LiveTokenCapOptions): LiveTokenCap {
  const now = options.now ?? (() => new Date());
  const filePath = options.start === null ? null : options.filePath;
  let cap = options.start;
  let signature: string | null = null;
  const raises: LiveTokenCapRaise[] = [];
  const ignored = new Set<string>();
  const announced = new Set<number>();

  /** Logs an ignored file once per distinct value; `seen` tells values apart and is never logged. */
  const ignore = (reason: string, details: Record<string, unknown>, seen = "") => {
    const key = `${reason}:${JSON.stringify(details)}:${seen}`;
    if (ignored.has(key)) return;
    ignored.add(key);
    options.log("token_limit_file_ignored", { reason, ...details, cap, file: filePath });
  };

  const poll = (path: string, liveTokens: number) => {
    let info;
    try {
      info = statSync(path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      // A missing file keeps the cap in force; a file that comes back later is read again.
      if (code === "ENOENT") signature = null;
      else ignore("unreadable", { error: code });
      return;
    }
    const next = `${info.ino}:${info.size}:${info.mtimeMs}`;
    if (next === signature) return;
    signature = next;
    if (!info.isFile() || info.size > capFileCharacters) {
      ignore("malformed", { size: info.size });
      return;
    }
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      ignore("unreadable", { error: (error as NodeJS.ErrnoException).code ?? "unknown" });
      return;
    }
    const value = parseLiveTokenCap(text);
    if (value === null) {
      // The size only: a file that is not a cap may hold anything, and none of it is logged.
      ignore("malformed", { size: info.size }, text.trim());
      return;
    }
    if (cap === null || value === cap) return;
    if (value < cap) {
      ignore("lower", { content: String(value) });
      return;
    }
    const raise = { at: now().toISOString(), from: cap, to: value, liveTokens };
    cap = value;
    raises.push(raise);
    announced.clear();
    options.log("token_limit_raised", { from: raise.from, to: raise.to, liveTokens });
  };

  const current = (liveTokens: number): number | null => {
    if (filePath === null || cap === null) return cap;
    poll(filePath, liveTokens);
    for (const percent of nearPercents)
      if (!announced.has(percent) && liveTokens * 100 >= cap * percent) {
        announced.add(percent);
        options.log("token_limit_near", { percent, cap, liveTokens });
      }
    return cap;
  };

  return {
    filePath,
    start: options.start,
    current,
    limit: () => (filePath === null ? options.start : current),
    raises: () => raises.map((raise) => ({ ...raise })),
    record: () =>
      filePath === null
        ? null
        : {
            file: filePath,
            start: options.start,
            final: cap,
            capRaises: raises.map((r) => ({ ...r }))
          }
  };
}

/**
 * Whether a recording stopped on its cap: the cassette refused a live call at the cap (a stop taken is final, whatever
 * the cap in force is now), or its live tokens reached the cap in force (the resolver's when the run has one, else the
 * cap the cassette reports).
 */
export function reachedLiveTokenCap(
  stats: { liveTokens: number; maxLiveTokens: number | null; tokenLimitRefusals?: number },
  tokenCap: LiveTokenCap | undefined
): boolean {
  if ((stats.tokenLimitRefusals ?? 0) > 0) return true;
  const cap = tokenCap ? tokenCap.current(stats.liveTokens) : stats.maxLiveTokens;
  return cap !== null && stats.liveTokens >= cap;
}
