// The power record of a run nothing watched (the nightly runner's soak-style step): the first real
// run read the soak-style verdict inconclusive ("power record missing") because only watch-soak.sh
// wrote the file.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { pmsetSleepFile, powerRecordText, writePowerRecord } from "./power-record.ts";
import { loadRun } from "./report.ts";
import { sleepCheck } from "./report-style.ts";

const log = [
  "Total Sleep/Wakes since boot at 2026-11-26 11:22:01 -0300 :12",
  "2026-11-26 19:10:00 -0300 Sleep               \tEntering Sleep state due to 'Clamshell Sleep':TCPKeepAlive=active Using AC (Charge:100%) 1800 secs",
  "2026-11-26 19:40:00 -0300 Wake                \tWake from Deep Idle [CDNVA] : due to EC.LidOpen/Lid Open Using AC (Charge:100%)",
  "2026-11-26 22:30:00 -0300 Sleep               \tEntering Sleep state due to 'Maintenance Sleep':TCPKeepAlive=active Using AC (Charge:100%) 12 secs",
  "2026-11-26 22:30:12 -0300 DarkWake            \tDarkWake from Deep Idle [CDNPB] : due to RTC/Maintenance Using AC (Charge:100%) 45 secs",
  "2026-11-26 22:31:00 -0300 Assertions          \tPID 409(bluetoothd) Created PreventUserIdleSystemSleep",
  "bad stamp here -0300 Sleep               \tnot a power line",
  ""
].join("\n");
const start = Date.parse("2026-11-27T01:00:03.000Z"); // 22:00:03 -03
const readAt = new Date("2026-11-27T03:00:11.630Z");

describe("powerRecordText", () => {
  it("stamps the read and keeps the power lines from the run's start on, nothing else", () => {
    const text = powerRecordText(log, start, readAt);
    expect(text.split("\n")).toEqual([
      "# pmset-read-at 2026-11-27T03:00:11Z",
      "2026-11-26 22:30:00 -0300 Sleep               \tEntering Sleep state due to 'Maintenance Sleep':TCPKeepAlive=active Using AC (Charge:100%) 12 secs",
      "2026-11-26 22:30:12 -0300 DarkWake            \tDarkWake from Deep Idle [CDNPB] : due to RTC/Maintenance Using AC (Charge:100%) 45 secs",
      ""
    ]);
  });

  it("a log without a power line in the run still gives a stamped record: that is 'no sleep', said", () => {
    expect(powerRecordText(log, Date.parse("2026-11-27T02:00:00Z"), readAt)).toBe(
      "# pmset-read-at 2026-11-27T03:00:11Z\n"
    );
  });
});

describe("writePowerRecord", () => {
  const runDir = async (meta: string | null) => {
    const dir = await mkdtemp(join(tmpdir(), "soak-power-"));
    if (meta !== null) await writeFile(join(dir, "meta.json"), meta);
    return dir;
  };
  const ports = (pmsetLog: () => Promise<string>) => ({ pmsetLog, now: () => readAt });

  it("writes the record the report's own sleep check reads: a Sleep in the run is found", async () => {
    const dir = await runDir(JSON.stringify({ startedAt: "2026-11-27T01:00:03.000Z" }));
    expect(
      await writePowerRecord(
        dir,
        ports(async () => log)
      )
    ).toBeNull();
    const lines = (await readFile(join(dir, pmsetSleepFile), "utf8")).split("\n").filter(Boolean);
    const check = sleepCheck(
      {
        meta: { startedAt: "2026-11-27T01:00:03.000Z", endedAt: "2026-11-27T03:00:06.942Z" },
        samples: [],
        sleepLines: lines
      } as unknown as Awaited<ReturnType<typeof loadRun>>,
      { requireStamp: true }
    );
    expect(check).toMatchObject({ status: "review", data: { sleepLines: 1 } });
  });

  it("a run with no Sleep reads pass with the stamp at or after its end", async () => {
    const dir = await runDir(JSON.stringify({ startedAt: "2026-11-27T02:00:00.000Z" }));
    expect(
      await writePowerRecord(
        dir,
        ports(async () => log)
      )
    ).toBeNull();
    const lines = (await readFile(join(dir, pmsetSleepFile), "utf8")).split("\n").filter(Boolean);
    const check = sleepCheck(
      {
        meta: { startedAt: "2026-11-27T02:00:00.000Z", endedAt: "2026-11-27T03:00:06.942Z" },
        samples: [],
        sleepLines: lines
      } as unknown as Awaited<ReturnType<typeof loadRun>>,
      { requireStamp: true }
    );
    expect(check).toMatchObject({ status: "pass", data: { sleepLines: 0 } });
  });

  it("a pmset that fails writes nothing and keeps an earlier record as it was", async () => {
    const dir = await runDir(JSON.stringify({ startedAt: "2026-11-27T01:00:03.000Z" }));
    await writeFile(join(dir, pmsetSleepFile), "# pmset-read-at 2026-11-27T01:30:00Z\n");
    const problem = await writePowerRecord(
      dir,
      ports(async () => {
        throw new Error("spawn pmset ETIMEDOUT");
      })
    );
    expect(problem).toContain("no power record written");
    expect(await readFile(join(dir, pmsetSleepFile), "utf8")).toBe(
      "# pmset-read-at 2026-11-27T01:30:00Z\n"
    );
  });

  it("a folder without a readable start writes nothing", async () => {
    expect(
      await writePowerRecord(
        await runDir(null),
        ports(async () => log)
      )
    ).toContain("not readable");
    const dir = await runDir(JSON.stringify({ profile: "nightly2h" }));
    expect(
      await writePowerRecord(
        dir,
        ports(async () => log)
      )
    ).toContain("no start");
    await expect(readFile(join(dir, pmsetSleepFile), "utf8")).rejects.toThrow();
  });
});
