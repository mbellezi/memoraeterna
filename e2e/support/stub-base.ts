// The stub base of a record run (F5 R4, JF5). A replay-built base differs from a record-built one (a
// topic more or less changes every later request), so the gate replays on the record run's OWN base;
// but that base holds the real ChatGPT / Codex credential and is never cloned. The record run's
// teardown therefore makes, from its closed `profiles/base` and `profiles/base-empty`:
//
//   <run>/stub/profiles/base        APFS clones whose one `credentials/ai-secrets.json` entry is
//   <run>/stub/profiles/base-empty  the DEV Codex credential stub, encrypted as `signInWriter` does
//   <run>/stub/base-j.json          the run's record, not `recording`, naming the cassette and the
//                                   record it was made from (`stubBaseRecord`)
//
// `stub/profiles/<name>` keeps the layout MEMORA_JOURNEYS_BASE_FROM reads (`<from>/../base-empty`,
// `<from>/../../base-j.json`), inside the record run's folder, so it goes when that run is deleted.
// The record is written last: a stub whose credential was not replaced has no `base-j.json`, and
// BASE_FROM refuses a base without one. The swap runs under the harness's own Electron binary
// (`stub-writer-credential.cjs`), whose `safeStorage` key is the journeys' app's; it never decrypts
// the entry it replaces.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { electronBinary, journeyEnvironment } from "./app.js";
import { redactSecrets } from "./app-log.js";
import { stubBaseRecord, type BaseJRecord } from "./base-record.js";
import { devCodexCredential } from "./codex-sign-in.js";
import { assertJourneysScratchPath, cloneProfile, type JourneysRun } from "./profile.js";

const execFileAsync = promisify(execFile);

/** The one-shot Electron main file. */
export const stubWriterScript = join(
  dirname(fileURLToPath(import.meta.url)),
  "stub-writer-credential.cjs"
);
/** The variable the one-shot reads the stub from (`stubKnob` of the one-shot). */
export const stubWriterKnob = "MEMORA_JOURNEYS_WRITER_STUB";
/** The profiles a stub base holds. */
export const stubProfiles = ["base", "base-empty"] as const;

/** `<run>/stub`: the stub base's run-like folder (its `profiles/` and `base-j.json`). */
export function stubBaseDir(run: Pick<JourneysRun, "scratchDir">): string {
  return join(run.scratchDir, "stub");
}

/**
 * The real path of `dir` when it is `<run>/stub/profiles/<name>` of this run; throws otherwise (another
 * run's folder, a deeper one, a link out of the run, the record's own `profiles/`).
 */
export async function assertStubTarget(
  run: Pick<JourneysRun, "repoRoot" | "scratchDir"> & Partial<Pick<JourneysRun, "phase">>,
  dir: string
): Promise<string> {
  const refusal = () =>
    new Error(
      `Refusing to stub ${dir}: it must be a profile folder directly inside ${join(stubBaseDir(run), "profiles")}${sep}`
    );
  if (!isAbsolute(dir)) throw refusal();
  const real = await assertJourneysScratchPath(dir, run.repoRoot, run.phase);
  const profiles = join(stubBaseDir(run), "profiles");
  if (!existsSync(profiles)) throw refusal();
  const inside = relative(await realpath(profiles), real);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside) || inside.includes(sep))
    throw refusal();
  return real;
}

async function runElectronOneShot(
  run: Pick<JourneysRun, "repoRoot">,
  dir: string,
  timeoutMs: number
): Promise<void> {
  try {
    await execFileAsync(electronBinary(), [stubWriterScript, dir], {
      cwd: run.repoRoot,
      env: journeyEnvironment(
        process.env,
        {},
        {
          [stubWriterKnob]: JSON.stringify(devCodexCredential)
        }
      ),
      timeout: timeoutMs
    });
  } catch (error) {
    const { code, killed, stderr } = error as {
      code?: unknown;
      killed?: boolean;
      stderr?: unknown;
    };
    const detail = redactSecrets(String(stderr ?? "").trim()).slice(-400);
    throw new Error(
      `The writer credential of ${dir} could not be replaced by the stub (${killed ? "timed out" : `exit ${String(code)}`})` +
        (detail ? `: ${detail}` : ""),
      { cause: error }
    );
  }
}

export interface StubBaseOptions {
  /** The cassette the record run recorded (its take's source name). */
  cassette: string;
  /** Replaces the credential in one clone (tests inject one; the default launches Electron). */
  runOneShot?: (dir: string) => Promise<void>;
  now?: () => Date;
  timeoutMs?: number;
}

/**
 * Makes `<run>/stub/` from a record run's closed base and its empty twin (see the header). Throws when
 * the run's `base-j.json` is not a record run's, when the stub exists already, or when a swap fails;
 * the record is written only after both swaps succeeded. Returns the stub base's folder and record.
 */
export async function makeStubBase(
  run: Pick<JourneysRun, "id" | "repoRoot" | "scratchDir" | "profilesDir"> &
    Partial<Pick<JourneysRun, "phase">>,
  options: StubBaseOptions
): Promise<{ base: string; record: string }> {
  const recordPath = join(run.scratchDir, "base-j.json");
  if (!existsSync(recordPath))
    throw new Error(`${run.id} has no base-j.json: its base is not built`);
  const source = JSON.parse(await readFile(recordPath, "utf8")) as BaseJRecord;
  const now = options.now ?? (() => new Date());
  // Checked before anything is cloned: only a record run's base is stubbed.
  const record = stubBaseRecord(source, {
    cassette: options.cassette,
    madeAt: now().toISOString()
  });
  const stub = stubBaseDir(run);
  if (existsSync(stub)) throw new Error(`Refusing to make ${stub}: it exists`);
  const runOneShot =
    options.runOneShot ?? ((dir) => runElectronOneShot(run, dir, options.timeoutMs ?? 60_000));
  for (const name of stubProfiles) {
    const target = join(stub, "profiles", name);
    await cloneProfile(join(run.profilesDir, name), target, run.repoRoot, run.phase);
    await runOneShot(await assertStubTarget(run, target));
  }
  const written = join(stub, "base-j.json");
  await writeFile(written, `${JSON.stringify(record, null, 2)}\n`);
  return { base: join(stub, "profiles", "base"), record: written };
}
