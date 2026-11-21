import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cmdkLines,
  interKeyWaits,
  matchingLines,
  omniLines,
  parseRatchetOutput,
  ratchetLines,
  readCmdkLines,
  readMatchingLines,
  readOmniLines,
  readRatchetLines,
  readTpgLines,
  tpgLines,
  type FileIdentity
} from "./reads-files.js";
import type { KpiLine } from "./lines.js";

const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));
const fixtures = join(import.meta.dirname, "fixtures");
const fixture = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(join(fixtures, name), "utf8"));

const notBefore = new Date("2026-11-27T00:00:00Z");
const during = "2026-11-27T01:30:00.000Z";
const identity = (step: string, profile: string): FileIdentity => ({ step, profile, notBefore });

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "kpi-files-"));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("the matching fixture (ENV-F, S0)", () => {
  const who = identity("s0", "env-f");
  const evaluation = (found: number, accepted: number, extra: object = {}) => ({
    format: "memora-golden-matching-evaluation",
    version: 1,
    context: { label: "env-f", generatedAt: during },
    exit: {
      layer: "notes",
      expected: { found, total: 28, evaluable: 28, minimum: 27, pass: found >= 27, ...extra },
      forbidden: { accepted, total: 35, evaluable: 35, maximum: 0, pass: accepted <= 0 },
      pass: true
    }
  });

  it("reads held-out found and forbidden found, judged by 27 of 28 and 0 of 35", () => {
    const lines = byId(matchingLines(evaluation(27, 0), who));
    expect(lines.get("matching.heldOutFound")).toMatchObject({
      value: 27,
      within: true,
      gating: true,
      step: "s0",
      profile: "env-f",
      detail: { total: 28, evaluable: 28 }
    });
    expect(lines.get("matching.forbiddenFound")).toMatchObject({
      value: 0,
      within: true,
      detail: { total: 35 }
    });
    const short = byId(matchingLines(evaluation(26, 1), who));
    expect(short.get("matching.heldOutFound")).toMatchObject({ value: 26, within: false });
    expect(short.get("matching.forbiddenFound")).toMatchObject({ value: 1, within: false });
  });

  it("is MISSING when the evaluation did not decide (a sealed partition, roots absent)", () => {
    const sealed = evaluation(0, 0, { note: "the held-out partition is sealed" });
    sealed.exit.expected.pass = null as never;
    sealed.exit.forbidden.pass = null as never;
    const lines = byId(matchingLines(sealed, who));
    expect(lines.get("matching.heldOutFound")).toMatchObject({
      status: "missing",
      value: null,
      reason: "the held-out partition is sealed"
    });
    expect(lines.get("matching.forbiddenFound")?.reason).toBe("the evaluation did not decide it");
  });

  it("is MISSING for a file of another label, an older file, one with no time, or another fixture", () => {
    const reasons = (raw: unknown) => matchingLines(raw, who).map((line) => line.reason);
    const base = evaluation(28, 0);
    expect(reasons({ ...base, context: { ...base.context, label: "env-g" } })[0]).toContain(
      'was read from "env-g", not "env-f"'
    );
    expect(reasons({ ...base, context: { generatedAt: during } })[0]).toContain("no named profile");
    expect(
      reasons({ ...base, context: { ...base.context, generatedAt: "2026-11-26T23:00:00.000Z" } })[0]
    ).toContain("before the run started");
    expect(reasons({ ...base, context: { label: "env-f" } })[0]).toContain("no time stamp");
    // Another total is another fixture: the 27 of 28 and 0 of 35 mean nothing against it.
    const small = evaluation(27, 0);
    small.exit.expected.total = 20;
    expect(reasons(small)[0]).toContain("20 held-out and 35 forbidden pairs, not 28 and 35");
    const other = evaluation(27, 0);
    other.exit.forbidden.total = 12;
    expect(matchingLines(other, who).every((line) => line.status === "missing")).toBe(true);
  });

  it("is MISSING when the file is not there, not JSON, or not an evaluation", async () => {
    const absent = await readMatchingLines(join(directory, "none.json"), who);
    expect(absent.map((line) => line.reason)).toEqual([
      "the matching evaluation not found",
      "the matching evaluation not found"
    ]);
    await writeFile(join(directory, "bad.json"), "{");
    expect((await readMatchingLines(join(directory, "bad.json"), who))[0]?.reason).toContain(
      "not valid JSON"
    );
    expect(matchingLines({ format: "other" }, who).every((line) => line.status === "missing")).toBe(
      true
    );
    for (const line of absent)
      expect(line).toMatchObject({ gating: true, step: "s0", value: null });
  });

  it("reads a file written by the tool", async () => {
    await writeFile(join(directory, "match.json"), JSON.stringify(evaluation(28, 0)));
    const lines = await readMatchingLines(join(directory, "match.json"), who);
    expect(lines[0]).toMatchObject({ value: 28, within: true });
  });

  it("reads the real F1a evaluation: 22 of 28 found is red", async () => {
    const real = (await fixture("matching-f1a-final.json")) as {
      context: { label: string; generatedAt: string };
    };
    const lines = matchingLines(real, {
      step: "s0",
      profile: real.context.label,
      notBefore: new Date("2026-10-01T00:00:00Z")
    });
    expect(byId(lines).get("matching.heldOutFound")).toMatchObject({
      status: "measured",
      value: 22,
      within: false,
      gating: true,
      detail: { total: 28, evaluable: 28 }
    });
    expect(byId(lines).get("matching.forbiddenFound")).toMatchObject({ value: 0, within: true });
    // Against the run's own start it is an older file of another profile.
    expect(matchingLines(real, who).every((line) => line.status === "missing")).toBe(true);
  });
});

describe("TP-G", () => {
  const who = identity("tpg", "env-g");
  type Summary = Record<string, unknown> & {
    profile: { name: string; kind: string };
    cassette: Record<string, unknown> | null;
    clock: Record<string, unknown>;
  };
  /** The real re-match summary of F4's T72PJ run (ENV-F, S0 order, 138 notes), re-profiled and re-dated. */
  const summary = async (overrides: Record<string, unknown> = {}): Promise<Summary> => ({
    ...((await fixture("rematch-summary-t72pj.json")) as Summary),
    profile: { name: "env-g", kind: "env-g" },
    startedAt: during,
    finishedAt: "2026-11-27T01:40:00.000Z",
    drainedAt: "2026-11-27T01:40:00.000Z",
    ...overrides
  });
  const withCassette = async (cassette: Record<string, unknown> | null): Promise<Summary> => {
    const base = await summary();
    return { ...base, cassette: cassette === null ? null : { ...base.cassette, ...cassette } };
  };

  it("reads W, the span of 200 notes, in minutes, against 4.0", async () => {
    const [line] = tpgLines(await summary(), who);
    expect(line).toMatchObject({
      id: "tpg.minutes",
      value: 4.2357,
      unit: "minutes",
      within: false,
      gating: true,
      step: "tpg",
      profile: "env-g",
      detail: { rawMinutes: 2.9226, notesReleased: 138, timing: "record" }
    });
    const quick = await summary({
      clock: { ...(await summary()).clock, normalized200Ms: 163_200 }
    });
    expect(tpgLines(quick, who)[0]).toMatchObject({ value: 2.72, within: true });
    const edge = await summary({ clock: { ...(await summary()).clock, normalized200Ms: 240_000 } });
    expect(tpgLines(edge, who)[0]).toMatchObject({ value: 4, within: true });
  });

  it("accepts a live run, a recording, and a replay with the recorded timing; nothing else", async () => {
    expect(tpgLines(await withCassette(null), who)[0]).toMatchObject({
      status: "measured",
      detail: { timing: "live" }
    });
    expect(tpgLines(await withCassette({ mode: "record", timing: null }), who)[0]?.status).toBe(
      "measured"
    );
    expect(
      tpgLines(await withCassette({ mode: "replay", timing: "recorded" }), who)[0]
    ).toMatchObject({ status: "measured", detail: { timing: "recorded" } });
    const replay = tpgLines(await withCassette({ mode: "replay", timing: null }), who)[0];
    expect(replay).toMatchObject({ status: "missing", value: null, gating: true });
    expect(replay?.reason).toContain("not latencies");
  });

  it("is MISSING for another profile, an older run, an unfinished one, or no timed span", async () => {
    expect(
      tpgLines(await summary({ profile: { name: "env-f", kind: "env-f" } }), who)[0]?.reason
    ).toContain('was read from "env-f", not "env-g"');
    expect(
      tpgLines(await summary({ startedAt: "2026-11-26T20:00:00.000Z" }), who)[0]?.reason
    ).toContain("before the run started");
    expect(tpgLines(await summary({ outcome: "drainTimeout" }), who)[0]).toMatchObject({
      status: "missing",
      reason: 'the re-match ended "drainTimeout", not completed'
    });
    const noSpan = await summary();
    noSpan.clock = { ...noSpan.clock, rawMs: null, normalized200Ms: null };
    expect(tpgLines(noSpan, who)[0]).toMatchObject({ status: "missing", value: null });
    // The profile's kind names it as well as its name.
    expect(
      tpgLines(await summary({ profile: { name: "clone-7", kind: "env-g" } }), who)[0]?.status
    ).toBe("measured");
  });

  it("is MISSING for a file the producer's schema refuses, and for none", async () => {
    expect(tpgLines({ format: "memora-relations-rematch" }, who)[0]).toMatchObject({
      status: "missing",
      reason: "the file is not a relation re-match summary"
    });
    expect(tpgLines({}, who)[0]?.status).toBe("missing");
    expect((await readTpgLines(join(directory, "summary-absent.json"), who))[0]).toMatchObject({
      status: "missing",
      reason: "the re-match summary not found",
      step: "tpg"
    });
    await writeFile(join(directory, "summary.json"), JSON.stringify(await summary()));
    expect((await readTpgLines(join(directory, "summary.json"), who))[0]).toMatchObject({
      status: "measured"
    });
  });
});

describe("the quality ratchet", () => {
  const output = `  ok        rawPaletteClasses: 120
  ok        rawColourClassesAll: 532
  ok        arbitraryFontSizes: 7
  ok        windowDialogs: 1
  ok        rendererSetIntervals: 0
  ok        rendererPollLoops: 0
  ok        productLinesOver200: 121
  ok        untypedTunables: 26
  ok        ruleLines: 804 (budget 900)
`;

  it("reads the metrics out of every form of line the ratchet prints", () => {
    const counts = parseRatchetOutput(
      [
        "  ok        rawPaletteClasses: 120",
        "  FAIL      rendererSetIntervals: 2 > recorded 0  (setInterval calls in renderer code (non-test))",
        "              2  apps/desktop/src/renderer/a.tsx",
        "  improved  rendererPollLoops: 1 < recorded 3 (run: npm run ratchet -- --update)",
        "  MISSING   windowDialogs: current 4, no recorded value (not a failure; run: npm run ratchet -- --update)",
        "  lowered   untypedTunables: 30 -> 26"
      ].join("\n")
    );
    expect(Object.fromEntries(counts)).toEqual({
      rawPaletteClasses: 120,
      rendererSetIntervals: 2,
      rendererPollLoops: 1,
      windowDialogs: 4,
      untypedTunables: 26
    });
  });

  it("sums the two poller metrics by value and reports the exit code", () => {
    const lines = byId(ratchetLines(output, 0, "static"));
    expect(lines.get("pollers")).toMatchObject({
      value: 0,
      within: true,
      gating: true,
      step: "static",
      detail: { rendererSetIntervals: 0, rendererPollLoops: 0 }
    });
    expect(lines.get("rawPaletteClasses")).toMatchObject({
      value: 120,
      within: true,
      gating: true
    });
    expect(lines.get("ratchet.exitCode")).toMatchObject({ value: 0, gating: false, within: null });

    const grown = byId(
      ratchetLines(
        output
          .replace("rendererSetIntervals: 0", "rendererSetIntervals: 1")
          .replace("rendererPollLoops: 0", "rendererPollLoops: 2")
          .replace(
            "ok        rawPaletteClasses: 120",
            "FAIL      rawPaletteClasses: 300 > recorded 120"
          ),
        1,
        "static"
      )
    );
    expect(grown.get("pollers")).toMatchObject({ value: 3, within: false });
    expect(grown.get("rawPaletteClasses")).toMatchObject({ value: 300, within: false });
    expect(grown.get("ratchet.exitCode")).toMatchObject({ value: 1 });
  });

  it("is MISSING for what the output does not say, and for an unrecorded exit status", () => {
    const partial = byId(ratchetLines("  ok        rendererSetIntervals: 0\n", null, "static"));
    expect(partial.get("pollers")).toMatchObject({
      status: "missing",
      reason: "the ratchet's output has no line for rendererPollLoops"
    });
    expect(partial.get("rawPaletteClasses")).toMatchObject({ status: "missing" });
    expect(partial.get("ratchet.exitCode")).toMatchObject({
      status: "missing",
      reason: "the ratchet's exit status was not recorded"
    });
    const none = ratchetLines(null, 2, "static");
    expect(none.filter((line) => line.status === "missing").map((line) => line.id)).toEqual([
      "pollers",
      "rawPaletteClasses"
    ]);
    expect(none[2]).toMatchObject({ value: 2 });
  });

  it("reads the output and the exit status from files", async () => {
    await writeFile(join(directory, "ratchet.txt"), output);
    await writeFile(join(directory, "ratchet.exit"), "0\n");
    const lines = byId(
      await readRatchetLines(
        { output: join(directory, "ratchet.txt"), exitCode: join(directory, "ratchet.exit") },
        "static"
      )
    );
    expect(lines.get("pollers")?.status).toBe("measured");
    expect(lines.get("ratchet.exitCode")).toMatchObject({ value: 0 });
    const noStatus = byId(
      await readRatchetLines({ output: join(directory, "ratchet.txt") }, "static")
    );
    expect(noStatus.get("ratchet.exitCode")?.status).toBe("missing");
    const noOutput = byId(
      await readRatchetLines({ output: join(directory, "absent.txt") }, "static")
    );
    expect(noOutput.get("pollers")?.status).toBe("missing");
  });
});

describe("the omni bench: the question and the worst search kind", () => {
  const who = identity("envc-bench", "env-c");
  const spread = (p95: number | null) => ({ count: 250, p50: 10, p95, p99: 40, max: 50, mean: 12 });
  const bench = (byKind: Record<string, ReturnType<typeof spread>>, extra: object = {}) => ({
    bench: "omni",
    bar: "X3(a)",
    profile: "env-c",
    at: during,
    runs: 5,
    latencyMs: { all: spread(31), byKind },
    ...extra
  });

  it("reads the question queries and the worst of the four locating kinds", () => {
    const lines = byId(
      omniLines(
        bench({
          source: spread(21),
          topic: spread(34),
          note: spread(28),
          entity: spread(12),
          question: spread(55)
        }),
        who
      )
    );
    expect(lines.get("omni.question.p95")).toMatchObject({
      value: 55,
      unit: "milliseconds",
      gating: false,
      within: null,
      step: "envc-bench",
      profile: "env-c",
      detail: { allP95: 31, runs: 5 }
    });
    expect(lines.get("omni.search.worstKind.p95")).toMatchObject({
      value: 34,
      detail: { worstKind: "topic" }
    });
    expect(lines.has("omni.ask.p95")).toBe(false);
  });

  it("is MISSING for the kind the bench had no queries of", () => {
    const lines = byId(omniLines(bench({ note: spread(20) }), who));
    expect(lines.get("omni.question.p95")).toMatchObject({
      status: "missing",
      reason: "the bench has no question queries"
    });
    expect(lines.get("omni.search.worstKind.p95")).toMatchObject({ value: 20 });
    const empty = byId(omniLines(bench({ note: spread(null) }), who));
    expect(empty.get("omni.search.worstKind.p95")?.status).toBe("missing");
  });

  it("is MISSING for another profile or an older bench, and for a file that is absent or another bench's", async () => {
    const reasons = (raw: unknown) => omniLines(raw, who).map((line) => line.reason);
    expect(reasons(bench({ note: spread(1) }, { profile: "env-g" }))[0]).toContain(
      'was read from "env-g", not "env-c"'
    );
    expect(reasons(bench({ note: spread(1) }, { at: "2026-11-01T00:00:00.000Z" }))[0]).toContain(
      "before the run started"
    );
    expect(reasons(bench({ note: spread(1) }, { at: undefined }))[0]).toContain("no time stamp");
    expect(omniLines({ bench: "ask" }, who).every((line) => line.status === "missing")).toBe(true);
    const absent = await readOmniLines(join(directory, "omni-absent.json"), who);
    expect(absent.map((line) => line.reason)).toEqual([
      "the omni bench report not found",
      "the omni bench report not found"
    ]);
    await writeFile(join(directory, "omni.json"), JSON.stringify(bench({ question: spread(9) })));
    expect((await readOmniLines(join(directory, "omni.json"), who))[0]).toMatchObject({ value: 9 });
  });
});

describe("Cmd-K latency", () => {
  const who = { ...identity("base-j", "env-c-cmdk"), modifiedAt: new Date(during) };
  const report = (p95: number | null, keys = 942, extra: object = {}) => ({
    bar: { p95Ms: 100 },
    profile: "env-c-cmdk",
    queries: 250,
    report: {
      keys,
      resolved: keys,
      unresolved: 0,
      latency: { count: keys, p50: 20, p95, max: 90 }
    },
    idleKeys: 12,
    byKeyPosition: {},
    ...extra
  });
  const key = (startTime: number, query: string, seq: number) => ({
    name: "omni:key",
    startTime,
    detail: { seq, query }
  });
  // Two queries: the first typed at the journey's pace, with one 2.4 s stall before its third key;
  // the second starts 5 s later (the gap between queries is not a wait).
  const marks = [
    key(1000, "", 1),
    key(1090, "a", 2),
    key(3490, "ab", 3),
    key(3580, "abc", 4),
    { name: "omni:paint", startTime: 3600, detail: { seq: 4 } },
    key(8000, "", 5),
    key(8085, "t", 6),
    key(9100, "te", 7)
  ];

  it("measures the longest wait between two keys of one query and the keys that waited over a second", () => {
    expect(interKeyWaits(marks)).toEqual({ gaps: 5, longestMs: 2400, over1s: 2 });
  });

  it("does not count the time between queries, and ignores marks that are not keys", () => {
    expect(
      interKeyWaits([key(0, "", 1), key(80, "a", 2), key(10_000, "", 3), key(10_085, "b", 4)])
    ).toEqual({ gaps: 2, longestMs: 85, over1s: 0 });
    expect(interKeyWaits([{ name: "omni:paint", startTime: 5 }])).toEqual({
      gaps: 0,
      longestMs: null,
      over1s: 0
    });
  });

  it("reads p95 and both waits, all reported with no bar", () => {
    const lines = byId(cmdkLines(report(87.5), { queries: [], marks }, who));
    expect(lines.get("cmdk.p95")).toMatchObject({
      value: 87.5,
      within: null,
      gating: false,
      step: "base-j",
      detail: { keys: 942, idleKeys: 12 }
    });
    expect(lines.get("cmdk.longestInterKeyWait")).toMatchObject({
      value: 2400,
      within: null,
      gating: false
    });
    expect(lines.get("cmdk.keysWaitedOver1s")).toMatchObject({
      value: 2,
      within: null,
      gating: false
    });
  });

  it("is MISSING for the waits without the marks, and for p95 without a resolved key", () => {
    const noMarks = byId(cmdkLines(report(87.5), null, who));
    expect(noMarks.get("cmdk.p95")?.status).toBe("measured");
    expect(noMarks.get("cmdk.longestInterKeyWait")).toMatchObject({
      status: "missing",
      value: null,
      reason: "marks.json not found beside report.json"
    });
    const noKeys = byId(cmdkLines(report(null, 0), { marks: [] }, who));
    expect(noKeys.get("cmdk.p95")?.status).toBe("missing");
    expect(noKeys.get("cmdk.longestInterKeyWait")?.reason).toContain("no two consecutive keys");
    const bad = byId(cmdkLines(report(10), { notMarks: 1 }, who));
    expect(bad.get("cmdk.keysWaitedOver1s")?.reason).toContain("not a list of marks");
    expect(cmdkLines({ nothing: true }, null, who).every((line) => line.status === "missing")).toBe(
      true
    );
  });

  it("is MISSING for every line when the report is of another profile or older than the run", () => {
    const other = cmdkLines(report(10, 942, { profile: "base-j" }), { marks }, who);
    expect(other).toHaveLength(3);
    expect(other.every((line) => line.status === "missing")).toBe(true);
    expect(other[0]?.reason).toContain('was read from "base-j", not "env-c-cmdk"');
    const older = cmdkLines(
      report(10),
      { marks },
      { ...who, modifiedAt: new Date("2026-11-16T00:00:00Z") }
    );
    expect(older.every((line) => line.status === "missing")).toBe(true);
    expect(older[0]?.reason).toContain("before the run started");
    const noTime = cmdkLines(report(10), { marks }, { ...who, modifiedAt: null });
    expect(noTime[0]?.reason).toContain("no time stamp");
  });

  it("reads the evidence folder: report.json and, beside it, marks.json, by their modification time", async () => {
    const evidence = join(directory, "cmdk-latency");
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, "report.json"), JSON.stringify(report(70)));
    await utimes(join(evidence, "report.json"), new Date(during), new Date(during));
    const withoutMarks = byId(await readCmdkLines(evidence, identity("base-j", "env-c-cmdk")));
    expect(withoutMarks.get("cmdk.p95")).toMatchObject({ value: 70 });
    expect(withoutMarks.get("cmdk.keysWaitedOver1s")?.status).toBe("missing");
    await writeFile(join(evidence, "marks.json"), JSON.stringify({ queries: [], marks }));
    await utimes(join(evidence, "marks.json"), new Date(during), new Date(during));
    const withMarks = byId(await readCmdkLines(evidence, identity("base-j", "env-c-cmdk")));
    expect(withMarks.get("cmdk.keysWaitedOver1s")).toMatchObject({ value: 2 });
    // An older marks file makes the whole read older: the files are one run's or none.
    await utimes(
      join(evidence, "marks.json"),
      new Date("2026-11-16T00:00:00Z"),
      new Date("2026-11-16T00:00:00Z")
    );
    const stale = await readCmdkLines(evidence, identity("base-j", "env-c-cmdk"));
    expect(stale.every((line) => line.status === "missing")).toBe(true);
    const absent = await readCmdkLines(
      join(directory, "no-evidence"),
      identity("base-j", "env-c-cmdk")
    );
    expect(absent).toHaveLength(3);
    expect(
      absent.every(
        (line) => line.status === "missing" && line.reason === "the Cmd-K report not found"
      )
    ).toBe(true);
  });

  it("reads the real journey of 2026-11-16 (x3b): 878 keys, p95 73 ms, and the stall in its marks", async () => {
    const real = await fixture("cmdk-latency-report.json");
    const realMarks = await fixture("cmdk-latency-marks.json");
    const lines = byId(
      cmdkLines(real, realMarks, {
        ...identity("base-j", "env-c-cmdk"),
        notBefore: new Date("2026-11-01T00:00:00Z"),
        modifiedAt: new Date("2026-11-16T05:55:00Z")
      })
    );
    expect(lines.get("cmdk.p95")).toMatchObject({
      status: "measured",
      value: 73.39999985694885,
      detail: { keys: 878, idleKeys: 31 }
    });
    // The first 600 marks of the journey: the waits between keys of a query, as typed.
    expect(lines.get("cmdk.longestInterKeyWait")?.status).toBe("measured");
    expect(lines.get("cmdk.keysWaitedOver1s")?.status).toBe("measured");
    // Against a run that started later it is an older file.
    expect(
      cmdkLines(real, realMarks, {
        ...identity("base-j", "env-c-cmdk"),
        modifiedAt: new Date("2026-11-16T05:55:00Z")
      }).every((line) => line.status === "missing")
    ).toBe(true);
  });
});
