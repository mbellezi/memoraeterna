// The live-token cap of a `topics:e2e` or `firstrun:e2e` recording (F6 D54, card TCAP2). Both harnesses run the
// product's services in their own process and wrap every AI adapter in their own cassette (`run.ts`, the
// `setAiAdapterDecorator` call), so the cap is enforced here, in the harness, at three places: the cassette's guard
// (a live call past the cap fails before it reaches the provider), the record retry's `allow` (no retry past the cap)
// and the run's stop check (`token_limit`).
//
// `--max-tokens` is the start cap. `--max-tokens-file <path>` names a cap file that is re-read at every one of those
// checks with the golden runner's resolver (`golden-token-cap.ts`, TCAP): only a HIGHER valid value takes effect; a
// missing, unreadable, malformed or lower file changes nothing and is logged once; each raise is a
// `token_limit_raised` event (from, to, live tokens) and lands in the run's report; `token_limit_near` is logged once
// at 80 % and once at 90 % of the cap in force. A live call the cassette refused at the cap is a stop already taken,
// whatever the cap becomes. Without a cap file every check is the expression the harnesses used before, and nothing
// new is logged or reported.
import type { AiCassette, AiCassetteStats } from "@app/ai";

import {
  createLiveTokenCap,
  reachedLiveTokenCap,
  type LiveTokenCapRecord
} from "../golden-token-cap.js";

export interface HarnessTokenCapOptions {
  mode: "record" | "replay";
  /** `--max-tokens`: the start cap (null when none was given). */
  maxTokens: number | null;
  /** `--max-tokens-file`, resolved (null when none was given). */
  maxTokensFile: string | null;
  /** The run's own log channel. */
  log: (event: string, data: Record<string, unknown>) => void;
  now?: () => Date;
}

export interface HarnessTokenCap {
  /** The cap file this pass re-reads: null in a replay or without `--max-tokens-file`. */
  readonly file: string | null;
  /** Arms the cassette's guard: in a recording with a cap, the start cap (no file) or the cap file's reader. */
  arm(cassette: Pick<AiCassette, "limitLiveTokens">): void;
  /** The record retry's `allow`: whether a call may be tried again at these live tokens. */
  allows(liveTokens: number): boolean;
  /** Whether a recording's stats reached its cap (the caller checks the mode, as before). */
  reached(
    stats: Pick<AiCassetteStats, "liveTokens" | "maxLiveTokens" | "tokenLimitRefusals">
  ): boolean;
  /** What the report carries: the file, the start cap, the cap in force and the raises; null without a cap file. */
  record(): LiveTokenCapRecord | null;
}

export function harnessTokenCap(options: HarnessTokenCapOptions): HarnessTokenCap {
  const start = options.mode === "record" ? options.maxTokens : null;
  // A replay spends nothing and has no cap; the file only raises a start cap, so it needs one (the config refuses it
  // without `--max-tokens` and in a replay; this is the second lock).
  const resolver =
    start !== null && options.maxTokensFile !== null
      ? createLiveTokenCap({
          start,
          filePath: options.maxTokensFile,
          log: options.log,
          ...(options.now ? { now: options.now } : {})
        })
      : null;
  return {
    file: resolver?.filePath ?? null,
    arm(cassette) {
      if (start === null) return;
      cassette.limitLiveTokens(resolver ? resolver.limit() : start);
    },
    allows(liveTokens) {
      if (resolver) {
        const cap = resolver.current(liveTokens);
        return cap === null || liveTokens < cap;
      }
      return options.maxTokens === null || liveTokens < options.maxTokens;
    },
    reached(stats) {
      if (resolver) return reachedLiveTokenCap(stats, resolver);
      return options.maxTokens !== null && stats.liveTokens >= options.maxTokens;
    },
    record: () => resolver?.record() ?? null
  };
}
