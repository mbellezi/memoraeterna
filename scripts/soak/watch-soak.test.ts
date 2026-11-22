import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

// The hourly watchdog of the 7-day soak (F4 T89), rehearsed at the scale of seconds: a fake `npm`
// stands for the report's `--status` digest, a `sleep` for the app, and the plan is a copy with a
// profile that lasts a few seconds. What it proves: the stop checks write STOP (E1 and the token
// budget among them), the hard stop is the profile's duration plus an hour (read from the plan, not
// 25 h), the app is ended at the hard stop, and the local-model lock is given up only when it names
// the run.
const script = resolve(import.meta.dirname, "watch-soak.sh");
const scratch: string[] = [];
const children: number[] = [];
afterEach(() => {
  for (const pid of children.splice(0))
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

function rehearsal(status: string, durationHours = 0.0006) {
  const root = mkdtempSync(join(tmpdir(), "watch-soak-"));
  scratch.push(root);
  const data = join(root, "data");
  const run = join(data, "f4", "soak", "run1");
  mkdirSync(run, { recursive: true });
  mkdirSync(join(data, "f2"), { recursive: true });
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(root, "status.txt"), `${status}\n`);
  writeFileSync(join(bin, "npm"), `#!/bin/sh\ncat "${join(root, "status.txt")}"\n`);
  chmodSync(join(bin, "npm"), 0o755);
  // A `pmset` of the rehearsal: the real one would read the machine's power log (F6 T195).
  writeFileSync(join(root, "pmset.txt"), "");
  writeFileSync(join(bin, "pmset"), `#!/bin/sh\ncat "${join(root, "pmset.txt")}"\n`);
  chmodSync(join(bin, "pmset"), 0o755);
  const plan = join(root, "plan.json");
  writeFileSync(
    plan,
    JSON.stringify({
      profiles: {
        quick: { durationHours },
        long: { durationHours: 168 },
        styled: { durationHours, endState: {} }
      }
    })
  );
  return { root, data, run, bin, plan, lock: join(data, "f2", "LOCAL_MODEL_BUSY") };
}

function watch(
  setup: ReturnType<typeof rehearsal>,
  profile: string,
  pid: number,
  env: Record<string, string> = {}
) {
  return spawn("zsh", [script, profile, setup.run, String(pid)], {
    env: {
      ...process.env,
      PATH: `${setup.bin}:${process.env.PATH}`,
      WATCH_PLAN: setup.plan,
      WATCH_INTERVAL_SECONDS: "1",
      WATCH_GRACE_HOURS: "0",
      WATCH_STOP_WAIT_SECONDS: "1",
      WATCH_TERM_WAIT_SECONDS: "1",
      // The rehearsal ends only its own `sleep`: never a dev server of the checkout it runs in.
      WATCH_KILL_PATTERN: "",
      ...env
    }
  });
}

const app = () => {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  children.push(child.pid!);
  return child;
};

const output = (child: ReturnType<typeof spawn>) => {
  let text = "";
  child.stdout?.on("data", (chunk: Buffer) => (text += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (text += chunk.toString()));
  return () => text;
};

const exited = (child: ReturnType<typeof spawn>) =>
  new Promise<number | null>((resolveExit) => child.once("exit", resolveExit));

/**
 * Waits for the watchdog's own evidence instead of a fixed pause: under a loaded machine the first
 * pass of the script can take longer than any pause one would pick.
 */
const until = async (seen: () => boolean, withinMs = 15_000) => {
  const deadline = Date.now() + withinMs;
  while (!seen() && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 50));
  }
};

/** A pass prints its lines and then, in the same breath, writes STOP or not: a short settle is enough. */
const settle = () => new Promise((done) => setTimeout(done, 400));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("the watchdog of a soak", () => {
  it("reads the hard stop from the plan: the profile's duration plus an hour", () => {
    const { plan, run, bin } = rehearsal("Soak x: PASS so far");
    const result = spawnSync("zsh", [script, "long", run, "999999"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, WATCH_PLAN: plan },
      encoding: "utf8"
    });
    // The app (pid 999999) does not exist: the loop never starts, so the line below is all it prints.
    expect(result.stdout).toContain("hard stop after 169 h 0 min");
    expect(
      spawnSync("zsh", [script, "nope", run, "1"], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, WATCH_PLAN: plan },
        encoding: "utf8"
      }).stdout
    ).toContain("the plan has no profile nope");
  });

  it.each([
    "FAIL E1 blocked by another: 1 blocked task(s), 0 lock wait(s)",
    "FAIL Tokens and cap: 4700000 tokens",
    "FAIL Calls past deadline: 2 audited",
    "FAIL Helper restarts: 3 restart(s) for 2 injected kill(s)"
  ])(
    "writes STOP on %s",
    async (line) => {
      const setup = rehearsal(`Soak run: FAIL so far\n${line}`, 0.01);
      const target = app();
      const child = watch(setup, "quick", target.pid!);
      const text = output(child);
      await until(() => text().includes("STOP file written"));
      expect(existsSync(join(setup.run, "STOP"))).toBe(true);
      expect(text()).toContain("STOP file written");
      expect(readFileSync(join(setup.run, "status-hourly.log"), "utf8")).toContain(line);
      process.kill(target.pid!, "SIGKILL");
      await exited(child);
    },
    20_000
  );

  it.each([
    ["FAIL Swap: worst 24 h 80.0 MB"],
    ["FAIL P0 wait: 2 lane/class group(s) over the bound"],
    ["FAIL Helper restarts: 3 restart(s) for 2 injected kill(s)"],
    ["FAIL Remote deadlines: 1 of 3 stalls did not end at the 20000 ms bound"],
    ["FAIL Jobs stuck over 1 h: 1"],
    // The end-state ratios are final only at the end: a mid-run 1.7 % is not the run's 0.6 %.
    ["FAIL Soak-style end: quarantine share: 1 quarantined of 60 input(s) = 1.67 %"],
    ["FAIL Soak-style end: stuck jobs: 2 of 14 listed job(s)"],
    ["FAIL Soak-style end: tree shape: mean depth 4.80"]
  ])(
    "leaves %s as reported for a plan with an endState section: no STOP",
    async (line) => {
      const setup = rehearsal(`Soak run: FAIL so far\n${line}`, 0.01);
      const target = app();
      const child = watch(setup, "styled", target.pid!);
      const text = output(child);
      await until(() => text().includes(line));
      await settle();
      expect(text()).toContain(line);
      expect(existsSync(join(setup.run, "STOP"))).toBe(false);
      expect(text()).not.toContain("STOP file written");
      process.kill(target.pid!, "SIGKILL");
      await exited(child);
    },
    20_000
  );

  it.each([
    ["FAIL Soak-style exact-undo drill: 3 exact, 1 failed"],
    ["FAIL Soak-style E1 blocked by another: 1 blocked task(s)"]
  ])(
    "writes STOP on %s for a plan with an endState section",
    async (line) => {
      const setup = rehearsal(`Soak run: FAIL so far\n${line}`, 0.01);
      const target = app();
      const child = watch(setup, "styled", target.pid!);
      const text = output(child);
      await until(() => text().includes("STOP file written"));
      expect(existsSync(join(setup.run, "STOP"))).toBe(true);
      expect(text()).toContain("STOP file written");
      process.kill(target.pid!, "SIGKILL");
      await exited(child);
    },
    20_000
  );

  it("makes its final power read the moment the app is gone, not an interval later", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.01);
    const target = app();
    // An hour between wakes: only noticing the end at once can stamp a read after it.
    const child = watch(setup, "quick", target.pid!, { WATCH_INTERVAL_SECONDS: "3600" });
    await new Promise((done) => setTimeout(done, 1_500));
    const killedAt = Date.now();
    process.kill(target.pid!, "SIGKILL");
    expect(await exited(child)).toBe(0);
    expect(Date.now() - killedAt).toBeLessThan(15_000);
    const stamp = /^# pmset-read-at (\S+)$/mu.exec(
      readFileSync(join(setup.run, "pmset-sleep.log"), "utf8")
    );
    // The stamp has whole-second resolution: one second of slack.
    expect(Date.parse(stamp![1]!)).toBeGreaterThanOrEqual(killedAt - 1_000);
  }, 40_000);

  it("still writes STOP on a Swap FAIL for a plan without an endState section", async () => {
    const setup = rehearsal("Soak run: FAIL so far\nFAIL Swap: worst 24 h 80.0 MB", 0.01);
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    await until(() => existsSync(join(setup.run, "STOP")));
    expect(existsSync(join(setup.run, "STOP"))).toBe(true);
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
  }, 20_000);

  it("ends an app that does not quit after a stop check's STOP (a wedged driver), so the spending stops", async () => {
    const setup = rehearsal("Soak run: FAIL so far\nFAIL Tokens and cap: 4700000 tokens", 0.01);
    const target = app();
    const child = watch(setup, "quick", target.pid!, { WATCH_FAIL_WAIT_SECONDS: "1" });
    const text = output(child);
    expect(await exited(child)).toBe(0);
    expect(existsSync(join(setup.run, "STOP"))).toBe(true);
    expect(text()).toContain("did not quit 1 s after STOP");
    expect(alive(target.pid!)).toBe(false);
  }, 30_000);

  it("writes no STOP for a review: a lane that is not exercised, or an E5 mismatch to look at", async () => {
    const setup = rehearsal(
      "Soak run: REVIEW so far\nREVIEW E1 blocked by another: not exercised",
      0.01
    );
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    const text = output(child);
    await until(() => text().includes("REVIEW E1 blocked by another"));
    await settle();
    expect(existsSync(join(setup.run, "STOP"))).toBe(false);
    expect(text()).toContain("REVIEW E1 blocked by another");
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
  }, 20_000);

  it("ends the app at the hard stop after asking for a graceful end", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.0006);
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    const text = output(child);
    expect(await exited(child)).toBe(0);
    expect(text()).toContain("hard stop reached");
    expect(existsSync(join(setup.run, "STOP"))).toBe(true);
    expect(alive(target.pid!)).toBe(false);
  }, 30_000);

  it("keeps the Sleep, Wake and DarkWake lines of the power log since it started, beside the run (FU-25)", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.01);
    const stamp = (offsetMs: number) => {
      const date = new Date(Date.now() + offsetMs);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} -0300`;
    };
    const hourMs = 3_600_000;
    const before = `${stamp(-hourMs)} Sleep               \tEntering Sleep state due to 'Idle Sleep'`;
    const lines = [
      before,
      `${stamp(hourMs)} Sleep               \tEntering Sleep state due to 'Clamshell Sleep'`,
      `${stamp(hourMs + 30_000)} DarkWake            \tDarkWake from Deep Idle [CDNP]`,
      `${stamp(hourMs + 40_000)} Wake                \tDarkWake to FullWake from Deep Idle`,
      // Not power events: an assertion about a wake lock, and a wake request.
      `${stamp(hourMs)} Assertions          \tPID 15017(Brave) Created NoDisplaySleepAssertion "Video Wake Lock"`,
      `${stamp(hourMs)} Wake Requests       \t[process=dasd request=SleepService deltaSecs=936]`
    ];
    writeFileSync(join(setup.root, "pmset.txt"), `${lines.join("\n")}\n`);
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    await new Promise((done) => setTimeout(done, 1_800));
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
    const kept = readFileSync(join(setup.run, "pmset-sleep.log"), "utf8").trimEnd().split("\n");
    // The first line stamps the successful read; the rest are the power events since the start.
    expect(kept[0]).toMatch(/^# pmset-read-at [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$/u);
    expect(kept.slice(1)).toEqual(lines.slice(1, 4));
  }, 20_000);

  it("writes an empty power record for a run that never slept, so a missing file means no watchdog", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.01);
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    await new Promise((done) => setTimeout(done, 1_800));
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
    expect(readFileSync(join(setup.run, "pmset-sleep.log"), "utf8")).toMatch(
      /^# pmset-read-at [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z\n$/u
    );
  }, 20_000);

  it("creates the run folder before its first power record", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.01);
    rmSync(setup.run, { recursive: true, force: true });
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    await new Promise((done) => setTimeout(done, 1_200));
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
    expect(existsSync(join(setup.run, "pmset-sleep.log"))).toBe(true);
  }, 20_000);

  it("leaves the power record alone when pmset fails, and says so", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.01);
    writeFileSync(join(setup.bin, "pmset"), "#!/bin/sh\nexit 1\n");
    const target = app();
    const child = watch(setup, "quick", target.pid!);
    const text = output(child);
    await new Promise((done) => setTimeout(done, 1_800));
    process.kill(target.pid!, "SIGKILL");
    await exited(child);
    // No file: "not recorded", never an empty record that would read "the Mac never slept".
    expect(existsSync(join(setup.run, "pmset-sleep.log"))).toBe(false);
    expect(text()).toContain("pmset failed");
  }, 20_000);

  it("does not let a hung pmset stall the hard stop", async () => {
    const setup = rehearsal("Soak run: PASS so far", 0.0006);
    writeFileSync(join(setup.bin, "pmset"), "#!/bin/sh\nexec sleep 60\n");
    const target = app();
    const child = watch(setup, "quick", target.pid!, { WATCH_PMSET_SECONDS: "1" });
    const text = output(child);
    const began = Date.now();
    expect(await exited(child)).toBe(0);
    expect(Date.now() - began).toBeLessThan(25_000);
    expect(text()).toContain("pmset did not answer in 1 s");
    expect(text()).toContain("hard stop reached");
    expect(existsSync(join(setup.run, "pmset-sleep.log"))).toBe(false);
    expect(alive(target.pid!)).toBe(false);
  }, 40_000);

  it("gives up the lock when it names the run, and leaves another holder's lock alone", async () => {
    for (const [content, kept] of [
      ["soak:soak7 pid 11 run run1\n", false],
      ["T69 pid 12\n", true],
      // Another run whose name begins with this one's is not this run.
      ["soak:soak7 pid 13 run run12\n", true]
    ] as const) {
      const setup = rehearsal("Soak run: PASS so far", 0.01);
      writeFileSync(setup.lock, content);
      const target = app();
      const child = watch(setup, "quick", target.pid!);
      await new Promise((done) => setTimeout(done, 300));
      process.kill(target.pid!, "SIGKILL");
      await exited(child);
      expect(existsSync(setup.lock)).toBe(kept);
    }
  }, 30_000);
});
