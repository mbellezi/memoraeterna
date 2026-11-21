// Re-keys a cloned profile's database credential for the journeys' app (REKEY, triage X3B). A profile
// made by the DEV app holds `database/credentials.json` encrypted by `safeStorage` under the DEV app's
// name; the journeys' app (a file launch, name "Electron") cannot decrypt it, and the database reads
// "failed" after 2 s. `rekey-credentials.cjs` runs under the harness's own Electron binary, launched
// as a file like the app, so its `safeStorage` key is the one the journeys' app reads; it rewrites the
// file from the clone's `dev-connection.json` in the product's exact shape. The password is never
// printed, logged or returned.
//
// Use it only for a clone whose source was NOT made by the journeys' own app (the cmdk-latency
// spec's ENV-C clone). BASE-J and its clones were written by the journeys' app and open as they are.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { electronBinary, journeyEnvironment } from "./app.js";
import { redactSecrets } from "./app-log.js";
import { assertJourneysScratchPath, type JourneysRun } from "./profile.js";

const execFileAsync = promisify(execFile);

/** The one-shot Electron main file. */
export const rekeyScript = join(dirname(fileURLToPath(import.meta.url)), "rekey-credentials.cjs");

export interface RekeyResult {
  rekeyed: boolean;
  /** A fixed sentence: it never carries a credential. */
  message: string;
}

export interface RekeyOptions {
  /** Runs the one-shot on the real folder (tests inject one; the default launches Electron). */
  runOneShot?: (cloneDir: string) => Promise<void>;
  timeoutMs?: number;
}

/**
 * Returns the real path of `cloneDir` when it is a profile folder of this run, `<run>/profiles/<name>`,
 * and throws otherwise. `.cache/profiles/*`, the owner's Application Support, another run's profile,
 * a deeper folder and a symbolic link out of the run all refuse.
 */
export async function assertRekeyTarget(
  run: Pick<JourneysRun, "repoRoot" | "profilesDir"> & Partial<Pick<JourneysRun, "phase">>,
  cloneDir: string
): Promise<string> {
  const refusal = () =>
    new Error(
      `Refusing to re-key ${cloneDir}: it must be a profile folder directly inside ${run.profilesDir}${sep}`
    );
  if (!isAbsolute(cloneDir)) throw refusal();
  const real = await assertJourneysScratchPath(cloneDir, run.repoRoot, run.phase);
  if (!existsSync(run.profilesDir)) throw refusal();
  const inside = relative(await realpath(run.profilesDir), real);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside) || inside.includes(sep))
    throw refusal();
  return real;
}

async function runElectronOneShot(
  run: Pick<JourneysRun, "repoRoot">,
  cloneDir: string,
  timeoutMs: number
): Promise<void> {
  try {
    await execFileAsync(electronBinary(), [rekeyScript, cloneDir], {
      cwd: run.repoRoot,
      env: journeyEnvironment(process.env, {}),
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
      `The database credential re-key of ${cloneDir} failed (${killed ? "timed out" : `exit ${String(code)}`})` +
        (detail ? `: ${detail}` : ""),
      { cause: error }
    );
  }
}

/**
 * Makes the clone's `database/credentials.json` readable by the journeys' app. A no-op (with a message
 * that says so) when the clone has no `database/dev-connection.json`: then there is no password to
 * re-key and the clone's own credential is left as it is.
 */
export async function rekeyDatabaseCredentials(
  run: Pick<JourneysRun, "repoRoot" | "profilesDir"> & Partial<Pick<JourneysRun, "phase">>,
  cloneDir: string,
  options: RekeyOptions = {}
): Promise<RekeyResult> {
  const real = await assertRekeyTarget(run, cloneDir);
  if (!existsSync(join(real, "database", "dev-connection.json")))
    return {
      rekeyed: false,
      message: `${real} has no database/dev-connection.json: its credential was not re-keyed`
    };
  const runOneShot =
    options.runOneShot ?? ((dir) => runElectronOneShot(run, dir, options.timeoutMs ?? 60_000));
  await runOneShot(real);
  return {
    rekeyed: true,
    message: `${real}/database/credentials.json was re-keyed for the journeys' app`
  };
}
