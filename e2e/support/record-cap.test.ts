import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { recordPlan } from "./record.js";
import {
  capStopMessage,
  checkRecordCap,
  readRecordCapState,
  recordCapPath,
  recordCapPlan,
  recordCapSummary,
  recordSpend,
  type RecordCapPlan
} from "./record-cap.js";
import { summarizeRecord, writeRecordSummary, type LaunchRecord } from "./record-summary.js";

// Made-up numbers and paths only: no record, profile, app or provider is touched.
let scratch: string;
let capFile: string;
let writes = 0;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), "journeys-record-cap-"));
  capFile = join(scratch, "cap");
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** Writes the cap file as an operator's `mv` does: a temporary file renamed over it. */
async function writeCap(content: string) {
  writes += 1;
  await writeFile(`${capFile}.tmp-${writes}`, content);
  await rename(`${capFile}.tmp-${writes}`, capFile);
}

/**
 * A launch's fragment as `startLaunchRecord(...).finish()` writes it (`record-summary.ts:379-399`: the
 * `LaunchRecord` of `record-summary.ts:284`, at `<run>/record/<started>-<profile>.json`), with `liveTokens` in its
 * audit per task type (`auditByTask`), or no audit when the profile's database could not be read.
 */
async function fragment(profile: string, n: number, liveTokens: number | null) {
  const startedAt = new Date(Date.UTC(2026, 10, 25, 23, n)).toISOString();
  const record: LaunchRecord = {
    profile,
    startedAt,
    endedAt: startedAt,
    recordedByTask: {},
    audit:
      liveTokens === null
        ? null
        : {
            summarization: { served: 1, live: 1, failed: 0, retried: 0, liveTokens },
            embedding: { served: 0, live: 3, failed: 0, retried: 0, liveTokens: 0 }
          },
    failedJobs: {},
    repeatedJobs: {},
    log: { recordMode: 1, cassetteMiss: 0, liveTokenCap: 0, oauthRefresh: 0, cassetteRefused: 0 },
    problems: []
  };
  await mkdir(join(scratch, "record"), { recursive: true });
  await writeFile(
    join(scratch, "record", `${startedAt.replace(/[-:.]/gu, "")}-${profile}.json`),
    `${JSON.stringify(record, null, 2)}\n`
  );
}

function check(plan: RecordCapPlan, profile: string) {
  const lines: string[] = [];
  let tick = 0;
  return {
    lines,
    run: () =>
      checkRecordCap({
        scratchDir: scratch,
        plan,
        profile,
        now: () => new Date(Date.UTC(2026, 10, 25, 23, 30, tick++)),
        print: (line) => lines.push(line)
      })
  };
}
const events = (lines: readonly string[]) =>
  lines.map(
    (line) => (JSON.parse(line.replace(/^journeys record cap: /u, "")) as { event: string }).event
  );

const record = {
  MEMORA_JOURNEYS_RECORD: "1",
  MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE: "/secure/codex.json"
};

describe("the cap knobs of a journeys record run", () => {
  it("are off when neither is set: the plan is exactly today's, with no cap", () => {
    expect(recordCapPlan({}, true)).toBeNull();
    expect(recordCapPlan({}, false)).toBeNull();
    expect(recordCapPlan({ MEMORA_JOURNEYS_MAX_TOKENS: " " }, true)).toBeNull();
    expect(recordPlan(record)).toEqual({
      cassette: "journeys-f6",
      credentialFile: "/secure/codex.json"
    });
    expect(recordPlan({})).toBeNull();
  });

  it("take a start cap and an absolute cap file in a record run", () => {
    expect(recordCapPlan({ MEMORA_JOURNEYS_MAX_TOKENS: "700000" }, true)).toEqual({
      start: 700_000,
      file: null
    });
    expect(
      recordPlan({
        ...record,
        MEMORA_JOURNEYS_MAX_TOKENS: "700000",
        MEMORA_JOURNEYS_MAX_TOKENS_FILE: "/orec/j-cap"
      })
    ).toEqual({
      cassette: "journeys-f6",
      credentialFile: "/secure/codex.json",
      cap: { start: 700_000, file: "/orec/j-cap" }
    });
  });

  it("are refused in a replay, the file without a start cap, a cap that is not a whole number, a relative file", () => {
    expect(() => recordPlan({ MEMORA_JOURNEYS_MAX_TOKENS: "5" })).toThrow(
      "MEMORA_JOURNEYS_MAX_TOKENS only applies to a record run"
    );
    expect(() => recordPlan({ MEMORA_JOURNEYS_MAX_TOKENS_FILE: "/orec/j-cap" })).toThrow(
      "MEMORA_JOURNEYS_MAX_TOKENS_FILE only applies to a record run"
    );
    expect(() => recordPlan({ ...record, MEMORA_JOURNEYS_MAX_TOKENS_FILE: "/orec/j-cap" })).toThrow(
      "needs MEMORA_JOURNEYS_MAX_TOKENS"
    );
    for (const bad of ["0", "-1", "1.5", "1e6", "lots"])
      expect(() => recordPlan({ ...record, MEMORA_JOURNEYS_MAX_TOKENS: bad })).toThrow(
        "must be a positive whole number"
      );
    expect(() =>
      recordPlan({
        ...record,
        MEMORA_JOURNEYS_MAX_TOKENS: "5",
        MEMORA_JOURNEYS_MAX_TOKENS_FILE: "orec/j-cap"
      })
    ).toThrow("must be an absolute path");
  });
});

describe("the live tokens of a record so far", () => {
  it("are the sum of the launches' audits, a launch with no audit counted apart (the sum is then a floor)", async () => {
    expect(await recordSpend(scratch)).toEqual({ liveTokens: 0, launches: 0, unaudited: 0 });
    await fragment("base", 0, 1200);
    await fragment("base", 1, 50_000);
    await fragment("j1", 2, null);
    expect(await recordSpend(scratch)).toEqual({ liveTokens: 51_200, launches: 3, unaudited: 1 });
  });
});

describe("the check before each launch of a capped record", () => {
  it("lets a launch below the cap go, and keeps its state beside the take", async () => {
    await fragment("base", 0, 1000);
    const { run, lines } = check({ start: 5000, file: null }, "base");
    const { stop, state } = await run();
    expect(stop).toBeNull();
    expect(lines).toEqual([]);
    expect(state).toMatchObject({
      start: 5000,
      file: null,
      final: 5000,
      liveTokens: 1000,
      stop: null
    });
    expect(await readRecordCapState(scratch)).toEqual(state);
  });

  it("refuses the launch once the record's live tokens reached the cap, says why on stderr, and every later one too", async () => {
    await fragment("base", 0, 3000);
    await fragment("base", 1, 2500);
    const first = check({ start: 5000, file: capFile }, "j1");
    const { stop } = await first.run();
    expect(stop).toEqual({
      at: "2026-11-25T23:30:00.000Z",
      beforeLaunch: "j1",
      liveTokens: 5500,
      cap: 5000,
      launches: 2,
      unaudited: 0
    });
    expect(events(first.lines)).toEqual([
      "token_limit_near",
      "token_limit_near",
      "token_limit_stop"
    ]);
    expect(capStopMessage(stop!, "/run/cassettes/journeys-f6")).toBe(
      "The journeys record reached its live-token cap: 5500 live tokens over 2 launches of a cap of 5000 " +
        "(MEMORA_JOURNEYS_MAX_TOKENS, raised by MEMORA_JOURNEYS_MAX_TOKENS_FILE), so the j1 launch was not made and " +
        "no later launch of this run will be. The take /run/cassettes/journeys-f6 holds every call recorded so far " +
        "and is the next pass's seed."
    );
    // A stop taken is final: a raise afterwards does not let the next launch go.
    await writeCap("90000");
    const later = check({ start: 5000, file: capFile }, "j2");
    expect((await later.run()).stop).toMatchObject({ beforeLaunch: "j1", cap: 5000 });
    expect(events(later.lines)).toEqual(["token_limit_stop"]);
  });

  it("checks J0's second source like every other launch: it runs last, so a record that reached the cap never makes it", async () => {
    // Playwright runs `smoke.spec.ts` after the J1-J8 specs: `j0-second-source` is the record's last launch, and the
    // check names it when the launches before it spent the cap (the take is then the next pass's seed).
    for (const [n, profile] of ["base", "base", "j1", "j2", "j3", "j4", "j8"].entries())
      await fragment(profile, n, 800);
    const plan = { start: 5600, file: null };
    expect((await check(plan, "j0-second-source").run()).stop).toMatchObject({
      beforeLaunch: "j0-second-source",
      liveTokens: 5600,
      cap: 5600,
      launches: 7
    });
    const message = capStopMessage(
      (await readRecordCapState(scratch))!.stop!,
      "/run/cassettes/journeys-f6"
    );
    expect(message).toContain("so the j0-second-source launch was not made");
  });

  it("raises the cap from the file before the stop, logging the raise and each near warning once across checks (and processes)", async () => {
    await fragment("base", 0, 4200);
    const plan = { start: 5000, file: capFile };
    // 84 % of 5000: one near warning at 80 %; the cap file is missing, so the start cap holds.
    const a = check(plan, "base");
    expect((await a.run()).stop).toBeNull();
    expect(events(a.lines)).toEqual(["token_limit_near"]);
    // A second check (another process reads the same state): nothing new to say.
    const b = check(plan, "j1");
    expect((await b.run()).stop).toBeNull();
    expect(b.lines).toEqual([]);
    // A lower value changes nothing and is said once; the raise is said once, with both values.
    await writeCap("4000");
    const c = check(plan, "j2");
    expect((await c.run()).stop).toBeNull();
    expect(events(c.lines)).toEqual(["token_limit_file_ignored"]);
    await writeCap("20000\n");
    await fragment("j2", 1, 1000);
    const d = check(plan, "j3");
    expect((await d.run()).stop).toBeNull();
    expect(d.lines.map((line) => JSON.parse(line.replace(/^journeys record cap: /u, "")))).toEqual([
      { event: "token_limit_raised", from: 5000, to: 20000, liveTokens: 5200 }
    ]);
    const e = check(plan, "j4");
    const { state } = await e.run();
    expect(e.lines).toEqual([]);
    expect(state).toMatchObject({
      start: 5000,
      file: capFile,
      final: 20000,
      liveTokens: 5200,
      stop: null,
      capRaises: [{ from: 5000, to: 20000, liveTokens: 5200, at: expect.any(String) }]
    });
  });
});

describe("record.json of a capped record", () => {
  const launches: LaunchRecord[] = [];
  it("carries no cap at all when the run had none (the record of today)", async () => {
    const summary = summarizeRecord({ run: "r", cassette: "c", take: "/t", launches });
    expect(Object.keys(summary)).toEqual([
      "run",
      "cassette",
      "take",
      "writtenAt",
      "totals",
      "void",
      "setAside",
      "launches"
    ]);
    const written = await writeRecordSummary({
      run: "r",
      scratchDir: scratch,
      cassette: "c",
      take: "/t"
    });
    expect("tokenCap" in written).toBe(false);
    expect(written.void).toEqual(["no launch left a record"]);
  });

  it("carries the cap, every raise and the stop, with one reason to void naming the numbers", async () => {
    await fragment("base", 0, 6000);
    await check({ start: 5000, file: null }, "j1").run();
    const written = await writeRecordSummary({
      run: "r",
      scratchDir: scratch,
      cassette: "c",
      take: "/t"
    });
    expect(written.tokenCap).toEqual(recordCapSummary(await readRecordCapState(scratch)));
    expect(written.tokenCap).toMatchObject({
      start: 5000,
      final: 5000,
      capRaises: [],
      stop: { beforeLaunch: "j1", liveTokens: 6000, cap: 5000 }
    });
    expect(written.tokenCap).not.toHaveProperty("logged");
    expect(written.void).toContain(
      "the live-token cap stopped the record before the j1 launch: 6000 live tokens of a cap of 5000"
    );
    const onDisk = JSON.parse(await readFile(written.path, "utf8")) as { tokenCap?: unknown };
    expect(onDisk.tokenCap).toEqual(written.tokenCap);
  });

  it("says when the cap's state could not be read", async () => {
    await writeFile(recordCapPath(scratch), "{ torn");
    const written = await writeRecordSummary({
      run: "r",
      scratchDir: scratch,
      cassette: "c",
      take: "/t"
    });
    expect(written.void).toContain("the live-token cap's record-cap.json could not be read");
  });
});
