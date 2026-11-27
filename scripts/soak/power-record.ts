/**
 * The power record of a soak run (`pmset-sleep.log`, F6 T195): the Mac's Sleep, Wake and DarkWake
 * lines since the run started, under a first line that stamps the time of the read. `watch-soak.sh`
 * keeps it for a run it watches; a run nothing watches (the nightly runner's soak-style step) gets
 * it written once, after the run's end, by `report.ts --power-record`. Without a record the
 * soak-style verdict is inconclusive: no record is not "no sleep".
 */
import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The file beside a run: its power lines (the watchdog's name for it). */
export const pmsetSleepFile = "pmset-sleep.log";

/** `pmset -g log` is slow on a long log; past this bound the record is not written. */
export const pmsetReadTimeoutMs = 60_000;

const powerLinePattern =
  /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}) (?:Sleep|Wake|DarkWake)\s{2,}/u;

/** A `pmset -g log` stamp (`2026-11-27 00:00:06 -0300`) as epoch ms, or NaN. */
const stampMs = (stamp: string): number =>
  Date.parse(stamp.replace(" ", "T").replace(/ ([+-]\d{2})(\d{2})$/u, "$1:$2"));

/**
 * The record's text: the read stamp, then the log's power lines at or after `fromMs` (the run's
 * start). A power line whose stamp does not parse is kept: left out, a Sleep could be lost.
 */
export function powerRecordText(pmsetLog: string, fromMs: number, readAt: Date): string {
  const lines = pmsetLog.split("\n").filter((line) => {
    const match = powerLinePattern.exec(line);
    if (!match) return false;
    const at = stampMs(match[1] as string);
    return Number.isNaN(at) || at >= fromMs;
  });
  return `${[`# pmset-read-at ${readAt.toISOString().replace(/\.\d{3}Z$/u, "Z")}`, ...lines].join("\n")}\n`;
}

export interface PowerRecordPorts {
  /** `pmset -g log`, bounded; rejects when it fails or does not answer. */
  pmsetLog(): Promise<string>;
  now(): Date;
}

export const realPowerRecordPorts: PowerRecordPorts = {
  pmsetLog: () =>
    new Promise<string>((resolveLog, rejectLog) => {
      execFile(
        "pmset",
        ["-g", "log"],
        {
          encoding: "utf8",
          maxBuffer: 512 * 1024 * 1024,
          timeout: pmsetReadTimeoutMs,
          killSignal: "SIGKILL"
        },
        (error, stdout) => (error ? rejectLog(error) : resolveLog(stdout))
      );
    }),
  now: () => new Date()
};

/**
 * Writes `<run>/pmset-sleep.log` whole (through a temporary file) from one `pmset -g log` read
 * taken now. Returns null when written, else why not: a read that failed or a run without a start
 * leaves the record as it was, never an empty one that would read "no sleep".
 */
export async function writePowerRecord(
  directory: string,
  ports: PowerRecordPorts = realPowerRecordPorts
): Promise<string | null> {
  let startedAt: unknown;
  try {
    startedAt = (
      JSON.parse(await readFile(join(directory, "meta.json"), "utf8")) as { startedAt?: unknown }
    ).startedAt;
  } catch {
    return `${join(directory, "meta.json")} is not readable: no power record written`;
  }
  const fromMs = typeof startedAt === "string" ? Date.parse(startedAt) : Number.NaN;
  if (Number.isNaN(fromMs)) return "the run's meta.json has no start: no power record written";
  let log: string;
  try {
    log = await ports.pmsetLog();
  } catch (error) {
    return `pmset -g log failed or did not answer in ${pmsetReadTimeoutMs / 1000} s (${(error as Error).message.split("\n")[0]}): no power record written`;
  }
  // Stamped after the read: the report requires the stamp at or after the run's end.
  const text = powerRecordText(log, fromMs, ports.now());
  const target = join(directory, pmsetSleepFile);
  await writeFile(`${target}.tmp`, text);
  await rename(`${target}.tmp`, target);
  return null;
}
