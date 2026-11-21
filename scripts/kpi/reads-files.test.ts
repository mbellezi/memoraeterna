import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
  tpgLines
} from "./reads-files.js";
import type { KpiLine } from "./lines.js";

const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "kpi-files-"));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("the matching fixture (ENV-F, S0)", () => {
  const evaluation = (found: number, accepted: number, extra: object = {}) => ({
    format: "memora-golden-matching-evaluation",
    version: 1,
    exit: {
      layer: "notes",
      expected: { found, total: 28, evaluable: 28, minimum: 27, pass: found >= 27, ...extra },
      forbidden: { accepted, total: 35, evaluable: 35, maximum: 0, pass: accepted <= 0 },
      pass: true
    }
  });

  it("reads held-out found and forbidden found, judged by 27 of 28 and 0 of 35", () => {
    const lines = byId(matchingLines(evaluation(27, 0), "s0"));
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
    const short = byId(matchingLines(evaluation(26, 1), "s0"));
    expect(short.get("matching.heldOutFound")).toMatchObject({ value: 26, within: false });
    expect(short.get("matching.forbiddenFound")).toMatchObject({ value: 1, within: false });
  });

  it("is MISSING when the evaluation did not decide (a sealed partition, roots absent)", () => {
    const sealed = evaluation(0, 0, { note: "the held-out partition is sealed" });
    sealed.exit.expected.pass = null as never;
    sealed.exit.forbidden.pass = null as never;
    const lines = byId(matchingLines(sealed, "s0"));
    expect(lines.get("matching.heldOutFound")).toMatchObject({
      status: "missing",
      value: null,
      reason: "the held-out partition is sealed"
    });
    expect(lines.get("matching.forbiddenFound")?.status).toBe("missing");
    expect(lines.get("matching.forbiddenFound")?.reason).toBe("the evaluation did not decide it");
  });

  it("is MISSING when the file is not there, not JSON, or not an evaluation", async () => {
    const absent = await readMatchingLines(join(directory, "none.json"), "s0");
    expect(absent.map((line) => line.reason)).toEqual([
      "the matching evaluation not found",
      "the matching evaluation not found"
    ]);
    await writeFile(join(directory, "bad.json"), "{");
    expect((await readMatchingLines(join(directory, "bad.json"), "s0"))[0]?.reason).toContain(
      "not valid JSON"
    );
    expect(
      matchingLines({ format: "other" }, "s0").every((line) => line.status === "missing")
    ).toBe(true);
    for (const line of absent)
      expect(line).toMatchObject({ gating: true, step: "s0", value: null });
  });

  it("reads a file written by the tool", async () => {
    await writeFile(join(directory, "match.json"), JSON.stringify(evaluation(28, 0)));
    const lines = await readMatchingLines(join(directory, "match.json"), "s0");
    expect(lines[0]).toMatchObject({ value: 28, within: true });
  });
});

describe("TP-G", () => {
  const summary = (overrides: object = {}) => ({
    format: "memora-relations-rematch",
    version: 1,
    outcome: "completed",
    clock: { t0Ms: 10, t1Ms: 100, rawMs: 90_000, notesReleased: 160, normalized200Ms: 163_200 },
    cassette: { mode: "replay", timing: "recorded", misses: 0 },
    ...overrides
  });

  it("reads W, the span of 200 notes, in minutes, against 4.0", () => {
    const [line] = tpgLines(summary(), "tpg");
    expect(line).toMatchObject({
      id: "tpg.minutes",
      value: 2.72,
      unit: "minutes",
      within: true,
      gating: true,
      step: "tpg",
      profile: "env-g",
      detail: { rawMinutes: 1.5, notesReleased: 160, timing: "recorded" }
    });
    const [slow] = tpgLines(
      summary({ clock: { rawMs: 1, notesReleased: 1, normalized200Ms: 264_000 } }),
      "tpg"
    );
    expect(slow).toMatchObject({ value: 4.4, within: false });
    const [edge] = tpgLines(
      summary({ clock: { rawMs: 1, notesReleased: 1, normalized200Ms: 240_000 } }),
      "tpg"
    );
    expect(edge).toMatchObject({ value: 4, within: true });
  });

  it("is MISSING for a run that did not complete, has no timed span, or is not a summary", () => {
    expect(tpgLines(summary({ outcome: "drainTimeout" }), "tpg")[0]).toMatchObject({
      status: "missing",
      reason: 'the re-match ended "drainTimeout", not completed'
    });
    expect(
      tpgLines(
        summary({ clock: { rawMs: null, notesReleased: 0, normalized200Ms: null } }),
        "tpg"
      )[0]
    ).toMatchObject({ status: "missing", value: null });
    expect(tpgLines({}, "tpg")[0]).toMatchObject({ status: "missing" });
  });

  it("is MISSING when the summary is absent, and reads one from a file", async () => {
    expect((await readTpgLines(join(directory, "summary-absent.json"), "tpg"))[0]).toMatchObject({
      status: "missing",
      reason: "the re-match summary not found",
      step: "tpg"
    });
    await writeFile(join(directory, "summary.json"), JSON.stringify(summary()));
    expect((await readTpgLines(join(directory, "summary.json"), "tpg"))[0]).toMatchObject({
      value: 2.72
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

describe("the omni bench: Ask and locate", () => {
  const spread = (p95: number | null) => ({ count: 250, p50: 10, p95, p99: 40, max: 50, mean: 12 });
  const bench = (byKind: Record<string, ReturnType<typeof spread>>) => ({
    bench: "omni",
    bar: "X3(a)",
    profile: "env-c",
    runs: 5,
    latencyMs: { all: spread(31), byKind }
  });

  it("reads Ask from the question queries and locate as the worst locating kind", () => {
    const lines = byId(
      omniLines(
        bench({
          source: spread(21),
          topic: spread(34),
          note: spread(28),
          entity: spread(12),
          question: spread(55)
        }),
        "envc-bench"
      )
    );
    expect(lines.get("omni.ask.p95")).toMatchObject({
      value: 55,
      unit: "milliseconds",
      gating: false,
      within: null,
      step: "envc-bench",
      profile: "env-c",
      detail: { allP95: 31, runs: 5 }
    });
    expect(lines.get("omni.locate.p95")).toMatchObject({
      value: 34,
      detail: { worstKind: "topic" }
    });
  });

  it("is MISSING for the kind the bench had no queries of", () => {
    const lines = byId(omniLines(bench({ note: spread(20) }), "envc-bench"));
    expect(lines.get("omni.ask.p95")).toMatchObject({
      status: "missing",
      reason: "the bench has no question queries"
    });
    expect(lines.get("omni.locate.p95")).toMatchObject({ value: 20 });
    const empty = byId(omniLines(bench({ note: spread(null) }), "envc-bench"));
    expect(empty.get("omni.locate.p95")?.status).toBe("missing");
  });

  it("is MISSING when the file is absent or another bench's", async () => {
    expect(
      omniLines({ bench: "ask" }, "envc-bench").every((line) => line.status === "missing")
    ).toBe(true);
    const absent = await readOmniLines(join(directory, "omni-absent.json"), "envc-bench");
    expect(absent.map((line) => line.reason)).toEqual([
      "the omni bench report not found",
      "the omni bench report not found"
    ]);
    await writeFile(join(directory, "omni.json"), JSON.stringify(bench({ question: spread(9) })));
    expect((await readOmniLines(join(directory, "omni.json"), "envc-bench"))[0]).toMatchObject({
      value: 9
    });
  });
});

describe("Cmd-K latency", () => {
  const report = (p95: number | null, keys = 942) => ({
    bar: { p95Ms: 100 },
    profile: "env-c",
    queries: 250,
    report: {
      keys,
      resolved: keys,
      unresolved: 0,
      latency: { count: keys, p50: 20, p95, max: 90 }
    },
    idleKeys: 12,
    byKeyPosition: {}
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
    ).toEqual({
      gaps: 2,
      longestMs: 85,
      over1s: 0
    });
    expect(interKeyWaits([{ name: "omni:paint", startTime: 5 }])).toEqual({
      gaps: 0,
      longestMs: null,
      over1s: 0
    });
  });

  it("reads p95 and both waits, all reported with no bar", () => {
    const lines = byId(cmdkLines(report(87.5), { queries: [], marks }, "base-j"));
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
    const noMarks = byId(cmdkLines(report(87.5), null, "base-j"));
    expect(noMarks.get("cmdk.p95")?.status).toBe("measured");
    expect(noMarks.get("cmdk.longestInterKeyWait")).toMatchObject({
      status: "missing",
      value: null,
      reason: "marks.json not found beside report.json"
    });
    const noKeys = byId(cmdkLines(report(null, 0), { marks: [] }, "base-j"));
    expect(noKeys.get("cmdk.p95")?.status).toBe("missing");
    expect(noKeys.get("cmdk.longestInterKeyWait")?.reason).toContain("no two consecutive keys");
    const bad = byId(cmdkLines(report(10), { notMarks: 1 }, "base-j"));
    expect(bad.get("cmdk.keysWaitedOver1s")?.reason).toContain("not a list of marks");
    expect(
      cmdkLines({ nothing: true }, null, "base-j").every((line) => line.status === "missing")
    ).toBe(true);
  });

  it("reads the evidence folder: report.json and, beside it, marks.json", async () => {
    const evidence = join(directory, "cmdk-latency");
    await import("node:fs/promises").then((fs) => fs.mkdir(evidence, { recursive: true }));
    await writeFile(join(evidence, "report.json"), JSON.stringify(report(70)));
    const withoutMarks = byId(await readCmdkLines(evidence, "base-j"));
    expect(withoutMarks.get("cmdk.p95")).toMatchObject({ value: 70 });
    expect(withoutMarks.get("cmdk.keysWaitedOver1s")?.status).toBe("missing");
    await writeFile(join(evidence, "marks.json"), JSON.stringify({ queries: [], marks }));
    const withMarks = byId(await readCmdkLines(evidence, "base-j"));
    expect(withMarks.get("cmdk.keysWaitedOver1s")).toMatchObject({ value: 2 });
    const absent = await readCmdkLines(join(directory, "no-evidence"), "base-j");
    expect(absent).toHaveLength(3);
    expect(
      absent.every(
        (line) => line.status === "missing" && line.reason === "the Cmd-K report not found"
      )
    ).toBe(true);
  });
});
