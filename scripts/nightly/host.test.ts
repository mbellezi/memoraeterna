import { describe, expect, it } from "vitest";

import {
  c1Processes,
  c1Refusals,
  checkPower,
  checkSlotHeld,
  checkStartConditions,
  createSleepDetector,
  defaultMinFreeDiskGiB,
  defaultStartLoadThreshold,
  firstRefusal,
  isMemoraElectron,
  mergeSleepEvents,
  parseBootTime,
  parseDfAvailableGiB,
  parseLoadAverage,
  parsePowerSource,
  parsePsRows,
  parseWorktreeList,
  pidLive,
  pmsetSleepLines,
  readerEnvironment,
  runsFromWorktree,
  sightSlotConflicts,
  sleepEventsFromPmset,
  sleepLeadMs,
  type SleepEvent,
  zoneLabel,
  zoneOf,
  type HostProcess
} from "./host.ts";
import { minute, t0 } from "./test-fixtures.ts";

const thresholds = {
  startLoadThreshold: defaultStartLoadThreshold,
  minFreeDiskGiB: defaultMinFreeDiskGiB
};
const repo = "/Users/x/memoraeterna";
const npmElectron = `${repo}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`;
const otherElectron =
  "/Users/x/other/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron main.js";
const roots = [repo, "/w/nightly", `${repo}/.claude/worktrees/agent-1`];

describe("parsers", () => {
  it("reads ps rows (LC_ALL=C TZ=UTC) with their start as UTC, and skips lines without pid and ppid", () => {
    const rows = parsePsRows(
      [
        "    1     0 Sat Nov 21 05:37:01 2026 /sbin/launchd",
        "  812   790 Sat Nov 21 05:40:09 2026 /usr/bin/caffeinate -i -s npx tsx scripts/nightly/run.ts\r",
        "  900   812 Sun Nov  1 23:01:00 2026 (node)",
        "garbage"
      ].join("\n")
    );
    expect(rows).toEqual([
      { pid: 1, ppid: 0, startedAtMs: Date.UTC(2026, 10, 21, 5, 37, 1), command: "/sbin/launchd" },
      {
        pid: 812,
        ppid: 790,
        startedAtMs: Date.UTC(2026, 10, 21, 5, 40, 9),
        command: "/usr/bin/caffeinate -i -s npx tsx scripts/nightly/run.ts"
      },
      { pid: 900, ppid: 812, startedAtMs: Date.UTC(2026, 10, 1, 23, 1, 0), command: "(node)" }
    ]);
  });

  it("P2: keeps a pt_BR ps line with its start unread (null: live) and its command whole", () => {
    const rows = parsePsRows(
      [
        "  700     1 seg 16 nov 14:27:42 2026 /usr/bin/python3 -c import os",
        "  701   700 Seg 16 Nov 14:27:42 2026 /w/nightly/node_modules/.bin/tsx scripts/x.ts",
        "  702     1 ??? /bin/odd"
      ].join("\n")
    );
    expect(rows).toEqual([
      { pid: 700, ppid: 1, startedAtMs: null, command: "/usr/bin/python3 -c import os" },
      {
        pid: 701,
        ppid: 700,
        startedAtMs: null,
        command: "/w/nightly/node_modules/.bin/tsx scripts/x.ts"
      },
      { pid: 702, ppid: 1, startedAtMs: null, command: "??? /bin/odd" }
    ]);
    expect(pidLive(700, { rows, isAlive: () => true, bootTimeMs: 0, notAfterMs: 0 })).toBe(true);
  });

  it("the real readers run with LC_ALL=C and TZ=UTC", () => {
    expect(readerEnvironment).toEqual({ LC_ALL: "C", TZ: "UTC" });
  });

  it("reads the worktree list (the main checkout first)", () => {
    expect(
      parseWorktreeList(
        [
          `worktree ${repo}`,
          "HEAD 0123",
          "branch refs/heads/refactoring",
          "",
          `worktree ${repo}/.claude/worktrees/agent-1\r`,
          "HEAD 4567",
          "detached",
          ""
        ].join("\n")
      )
    ).toEqual([repo, `${repo}/.claude/worktrees/agent-1`]);
  });

  it("reads kern.boottime, the load average, df and pmset batt", () => {
    expect(parseBootTime("{ sec = 1763700000, usec = 250000 } Fri Nov 21 01:00:00 2026")).toBe(
      1763700000250
    );
    expect(() => parseBootTime("nope")).toThrow();
    expect(parseLoadAverage("05:40  up 2 days, 3 users, load averages: 9.02 7.10 6.00")).toBe(9.02);
    expect(parseLoadAverage("{ 1.25 1.40 1.62 }")).toBe(1.25);
    expect(
      parseDfAvailableGiB(
        "Filesystem     1024-blocks      Used Available Capacity iused ifree %iused  Mounted on\n" +
          "/dev/disk3s5    971350180 700000000 158334976    82% 3000000 1583349760    0%   /System/Volumes/Data\n"
      )
    ).toBeCloseTo(151, 0);
    expect(() => parseDfAvailableGiB("Filesystem\n")).toThrow();
    expect(
      parsePowerSource("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged")
    ).toBe("ac");
    expect(parsePowerSource("Now drawing from 'Battery Power'\n")).toBe("battery");
    expect(parsePowerSource("Now drawing from 'UPS Power'\n")).toBe("battery");
    expect(parsePowerSource("")).toBe("unknown");
  });

  it("labels the zone as the record writes it", () => {
    expect(zoneLabel(-180)).toBe("-03");
    expect(zoneLabel(0)).toBe("+00");
    expect(zoneLabel(330)).toBe("+05:30");
    expect(zoneOf(new Date())).toMatch(/^[+-]\d{2}(?::\d{2})?$/u);
  });

  it("finds only the Sleep lines of pmset -g log inside the window", () => {
    const log = [
      "2026-11-17 04:37:12 -0300 Sleep               \tEntering Sleep state due to 'Clamshell Sleep':TCPKeepAlive=active Using AC (Charge:100%) 7200 secs",
      "2026-11-17 06:37:15 -0300 Wake                \tDarkWake to FullWake from Deep Idle [CDNVA] : due to UserActivity Assertion",
      "2026-11-17 04:30:00 -0300 Assertions          \tPID 88(Amphetamine) Created PreventUserIdleSystemSleep ClamshellSleep",
      "2026-11-17 04:36:00 -0300 Notification        \tDisplay is turned off",
      "2026-11-16 22:00:00 -0300 Sleep               \tEntering Sleep state due to 'Idle Sleep'"
    ].join("\n");
    const from = Date.parse("2026-11-17T00:00:00-03:00");
    const to = Date.parse("2026-11-17T09:00:00-03:00");
    const lines = pmsetSleepLines(log, from, to);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.atMs).toBe(Date.parse("2026-11-17T04:37:12-03:00"));
  });
});

describe("start conditions C2-C4 (5.1's registered thresholds)", () => {
  it("refuses load above 8, free disk under 40 GiB, and anything but AC", () => {
    expect(checkStartConditions({ load1: 8, freeDiskGiB: 40, power: "ac" }, thresholds)).toEqual(
      []
    );
    expect(
      checkStartConditions({ load1: 8.01, freeDiskGiB: 39.9, power: "battery" }, thresholds).map(
        (r) => r.condition
      )
    ).toEqual(["C2", "C3", "C4"]);
    expect(
      checkStartConditions({ load1: 1, freeDiskGiB: 100, power: "unknown" }, thresholds)[0]
        ?.condition
    ).toBe("C4");
    expect(
      checkStartConditions({ load1: Number.NaN, freeDiskGiB: Number.NaN, power: "ac" }, thresholds)
    ).toHaveLength(2);
  });

  it("takes the calibrated values as arguments", () => {
    expect(
      checkStartConditions(
        { load1: 9, freeDiskGiB: 60, power: "ac" },
        { startLoadThreshold: 10, minFreeDiskGiB: 66 }
      )
    ).toEqual([expect.objectContaining({ condition: "C3" })]);
  });
});

describe("C1's processes", () => {
  const boot = t0 - 600 * minute;
  const lockAt = t0;
  const row = (
    pid: number,
    ppid: number,
    command: string,
    startedAtMs: number | null = t0 - 10 * minute
  ): HostProcess => ({
    pid,
    ppid,
    startedAtMs,
    command
  });

  it("ruling 1: a Memora Electron is the packaged app or an npm Electron naming the checkout or a worktree", () => {
    expect(isMemoraElectron(`${npmElectron} scripts/screens/capture.cjs`, roots)).toBe(true);
    expect(isMemoraElectron(`${npmElectron} /w/nightly/out/main/index.js`, roots)).toBe(true);
    expect(isMemoraElectron(`${npmElectron} --type=renderer`, roots)).toBe(false);
    expect(
      isMemoraElectron("/Applications/Memora Eterna.app/Contents/MacOS/Memora Eterna", roots)
    ).toBe(true);
    expect(
      isMemoraElectron("/Applications/Visual Studio Code.app/Contents/MacOS/Code", roots)
    ).toBe(false);
    expect(isMemoraElectron(otherElectron, roots)).toBe(false);
  });

  it("B3: runs code of the worktree when its executable or its interpreter's script lies inside", () => {
    const tree = "/w/nightly";
    expect(runsFromWorktree("/w/nightly/node_modules/.bin/tsx scripts/x.ts", tree)).toBe(true);
    expect(runsFromWorktree("/usr/local/bin/node /w/nightly/scripts/soak/run.ts", tree)).toBe(true);
    expect(runsFromWorktree("node --inspect /w/nightly/scripts/x.js", tree)).toBe(true);
    expect(runsFromWorktree("python3 -u /w/nightly/scripts/a.py", tree)).toBe(true);
    for (const command of [
      "vim /w/nightly/scripts/nightly/run.ts",
      "less /w/nightly/.cache/f6/nightly/X-01/run.log",
      "tail -f /w/nightly/.cache/f6/nightly/X-01/run.log",
      "git -C /w/nightly status",
      "/w/nightly-other/bin/thing",
      "node /w/nightly-other/x.js",
      "python3 -c import os"
    ])
      expect(runsFromWorktree(command, tree), command).toBe(false);
  });

  it("finds leftovers running code of the runner worktree, started after boot and by the lock (or unread), outside the runner's tree", () => {
    const rows = [
      row(700, 1, "python3 -c import os"),
      row(800, 700, "caffeinate -i -s npx tsx scripts/nightly/run.ts"),
      row(1000, 800, "/w/nightly/node_modules/.bin/tsx scripts/nightly/run.ts"),
      row(1001, 1000, `${npmElectron} /w/nightly/out/main/index.js`),
      row(2000, 1, "/w/nightly/vendor/sidecars/postgresql/bin/postgres -D /w/nightly/.cache/x"),
      row(2001, 1, "/w/nightly-other/bin/thing"),
      row(2002, 1, "/w/nightly/bin/old", boot - minute),
      row(2003, 1, "/w/nightly/bin/new", lockAt + minute),
      row(2004, 1, "/w/nightly/bin/unknown-start", null),
      row(2005, 1, "vim /w/nightly/scripts/nightly/run.ts"),
      row(3000, 1, `${npmElectron} ${repo}/scripts/verify-graph-webgl.mjs`),
      row(3001, 1, otherElectron),
      row(3002, 1, "/Applications/Visual Studio Code.app/Contents/MacOS/Code")
    ];
    const findings = c1Processes({
      rows,
      runnerPid: 1000,
      runnerWorktree: "/w/nightly/",
      repositoryRoots: roots,
      bootTimeMs: boot,
      lockAtMs: lockAt
    });
    expect(findings.leftovers.map((line) => Number(line.split(" ")[0]))).toEqual([2000, 2004]);
    expect(findings.foreignElectrons.map((line) => Number(line.split(" ")[0]))).toEqual([3000]);
    const refusals = c1Refusals(findings);
    expect(refusals.map((refusal) => refusal.condition)).toEqual(["C1-leftover", "C1-electron"]);
    expect(firstRefusal([...refusals].reverse())?.condition).toBe("C1-leftover");
    expect(firstRefusal([])).toBeNull();
  });

  it("B2: a pid is live when kill 0 finds it and no readable start proves it reused", () => {
    const rows = [row(10, 1, "x", t0), row(11, 1, "y", null)];
    const context = { rows, bootTimeMs: boot, notAfterMs: t0 };
    expect(pidLive(10, { ...context, isAlive: () => false })).toBe(false);
    expect(pidLive(10, { ...context, isAlive: () => true })).toBe(true);
    expect(pidLive(11, { ...context, isAlive: () => true })).toBe(true);
    expect(pidLive(12, { ...context, isAlive: () => true })).toBe(true);
    expect(pidLive(10, { ...context, notAfterMs: t0 - 2000, isAlive: () => true })).toBe(false);
    expect(pidLive(10, { ...context, notAfterMs: t0 - 1000, isAlive: () => true })).toBe(true);
    expect(pidLive(10, { ...context, bootTimeMs: t0, isAlive: () => true })).toBe(false);
  });
});

describe("minute checks", () => {
  it("a foreign Electron with a readable command line is a slot conflict, with its identity at the sighting", () => {
    const sighting = sightSlotConflicts(
      [
        { pid: 1000, ppid: 1, startedAtMs: t0, command: "node run.ts" },
        {
          pid: 1001,
          ppid: 1000,
          startedAtMs: t0,
          command: `${npmElectron} /w/nightly/out/main/index.js`
        },
        {
          pid: 4000,
          ppid: 1,
          startedAtMs: t0 + minute,
          command: `${npmElectron} ${repo}/out/main/index.js`
        },
        { pid: 4005, ppid: 1, startedAtMs: t0, command: otherElectron },
        { pid: 4006, ppid: 1, startedAtMs: t0, command: "tail -f /w/nightly/run.log" },
        { pid: 4001, ppid: 1, startedAtMs: null, command: "" },
        { pid: 4002, ppid: 1, startedAtMs: t0, command: "(Electron)" },
        { pid: 4003, ppid: 1, startedAtMs: t0, command: "(zsh)" },
        {
          pid: 4004,
          ppid: 1,
          startedAtMs: t0,
          command: "/w/nightly/node_modules/.bin/tsx scripts/soak/run.ts"
        }
      ],
      { pid: 1000, worktree: "/w/nightly", repositoryRoots: roots },
      t0 + 2 * minute
    );
    expect(sighting.events).toEqual([
      {
        kind: "slot-conflict",
        atMs: t0 + 2 * minute,
        evidence: `4000 started ${new Date(t0 + minute).toISOString()} ${npmElectron} ${repo}/out/main/index.js`
      }
    ]);
    expect(sighting.unreadable).toEqual([4001, 4002]);
    expect(sighting.runnerOrphans.map((line) => Number(line.split(" ")[0]))).toEqual([4004]);
  });

  it("a lock that is not the run's line is a lost slot; battery is a host event", () => {
    const line = "nightly:X-01 pid 812 run X-01";
    expect(checkSlotHeld(`${line}\n`, line, t0)).toBeNull();
    expect(checkSlotHeld(null, line, t0)).toMatchObject({
      kind: "slot-lost",
      evidence: "the lock is gone"
    });
    expect(checkSlotHeld("journeys:x pid 9 run x\n", line, t0)).toMatchObject({
      kind: "slot-lost"
    });
    expect(checkPower("ac", t0, "")).toBeNull();
    expect(checkPower("battery", t0, "Now drawing from 'Battery Power'")).toMatchObject({
      kind: "battery",
      atMs: t0
    });
  });
});

describe("sleep by the wall clock's lead over the monotonic clock (fake clocks)", () => {
  function clocks() {
    const state = { wall: t0, mono: 5_000 };
    return {
      state,
      detector: createSleepDetector({ wall: () => state.wall, monotonic: () => state.mono })
    };
  }

  it("a normal 30 s beat is no event", () => {
    const { state, detector } = clocks();
    state.wall += 30_000;
    state.mono += 30_000;
    expect(detector.beat()).toBeNull();
  });

  it("a lead of 60 s is a sleep at the previous beat's wall time; 59.999 s is not", () => {
    const { state, detector } = clocks();
    state.wall += 30_000 + sleepLeadMs - 1;
    state.mono += 30_000;
    expect(detector.beat()).toBeNull();
    const before = state.wall;
    state.wall += 30_000 + sleepLeadMs;
    state.mono += 30_000;
    expect(detector.beat()).toMatchObject({ kind: "sleep", atMs: before });
  });

  it("a stall (both clocks advance together) and a wall clock stepping back are no event", () => {
    const { state, detector } = clocks();
    state.wall += 15 * minute;
    state.mono += 15 * minute;
    expect(detector.beat()).toBeNull();
    state.wall -= 10 * minute;
    state.mono += 30_000;
    expect(detector.beat()).toBeNull();
  });
});

describe("sleep from pmset Sleep lines, merged with the heartbeat's (ruling 3)", () => {
  const line = (stamp: string) =>
    `${stamp} Sleep               \tEntering Sleep state due to 'Clamshell Sleep':TCPKeepAlive=active`;
  const beat = (atMs: number, wokeAtMs: number, evidence = "beat"): SleepEvent => ({
    kind: "sleep",
    atMs,
    wokeAtMs,
    evidence
  });

  it("reads each Sleep line inside the window as a sleep event at its own instant", () => {
    const log = [line("2026-12-03 00:41:00 +0000"), line("2026-12-03 03:00:00 +0000")].join("\n");
    expect(sleepEventsFromPmset(log, t0, t0 + 120 * minute)).toEqual([
      expect.objectContaining({
        kind: "sleep",
        atMs: t0 + 11 * minute,
        evidence: expect.stringContaining("pmset:")
      })
    ]);
  });

  it("a Sleep line inside a heartbeat's interval is the same sleep, at the earlier instant", () => {
    const heartbeat = [beat(t0 + 10 * minute, t0 + 130 * minute)];
    const inside = t0 + 10 * minute + 20_000;
    expect(mergeSleepEvents(heartbeat, [beat(inside, inside, "pmset")])).toEqual([
      expect.objectContaining({ atMs: t0 + 10 * minute, evidence: "beat; pmset" })
    ]);
    const early = t0 + 10 * minute - 500;
    expect(mergeSleepEvents(heartbeat, [beat(early, early, "pmset")])).toEqual([
      expect.objectContaining({ atMs: early })
    ]);
  });

  it("either signal alone is a sleep; events that do not overlap all stand, in time order", () => {
    const heartbeat = [beat(t0 + 100 * minute, t0 + 160 * minute)];
    const pmset = [beat(t0 + 5 * minute, t0 + 5 * minute, "pmset")];
    expect(mergeSleepEvents(heartbeat, pmset).map((event) => event.atMs)).toEqual([
      t0 + 5 * minute,
      t0 + 100 * minute
    ]);
    expect(mergeSleepEvents([], pmset)).toHaveLength(1);
    expect(mergeSleepEvents(heartbeat, [])).toHaveLength(1);
  });

  it("P22: a late beat (a stall) is no sleep; an NTP step forward of 60 s reads as one (inconclusive, never red)", () => {
    const state = { wall: t0, mono: 0 };
    const detector = createSleepDetector({ wall: () => state.wall, monotonic: () => state.mono });
    state.wall += 5 * minute;
    state.mono += 5 * minute;
    expect(detector.beat()).toBeNull();
    state.wall += 30_000 + 60_000;
    state.mono += 30_000;
    expect(detector.beat()).toMatchObject({ kind: "sleep", atMs: t0 + 5 * minute });
  });
});
