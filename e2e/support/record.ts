// The cassette of a journeys run and its record mode (F5 spec R4, JF5). `npm run journeys` replays an
// AI cassette, `journeys-f6` unless MEMORA_JOURNEYS_CASSETTE names another folder of
// `.cache/topics/cassettes/`. With MEMORA_JOURNEYS_RECORD=1 the same run records instead, through the
// real built app: every launch runs with MEMORA_AI_CASSETTE=record on the run's own clone of that
// cassette (`<run>/cassettes/<name>`: the source folder is never written; a good take is promoted by
// hand), so the calls the cassette holds are served and only new ones reach the providers, the writer
// being the real ChatGPT / Codex sign-in read from MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE.
//
// The credential file is the one `export-codex-cred.cjs` writes (`{access, expires, accountId,
// refresh?}`, `expires` in milliseconds). It is refused before anything launches unless it is a
// regular file, owner-only (mode 600, owned by this user), outside the repository and every one of its
// worktrees, and its access token outlives the run by a day: a token refresh during a record would
// rotate the refresh token the owner's other profiles hold. The real refresh token is never used: the
// product is given a placeholder (as the first-run harness does), so a refresh, should one ever start,
// fails instead of rotating the real one. No value of the credential is printed, logged or written
// anywhere but the profile's own encrypted credential file; errors name the file, never its content.
//
// A record run launches only BASE-J (global setup) and the profiles of the journeys whose AI calls the
// gate replays: J1's and J2's (the first run, an import), J3's walk (a Topic panel's overview), J4's
// (the edited note's embedding, a relation's explanation), J8's (a Topic panel's overview) and J0's
// second test (`j0-second-source`: FR2's second source imported on a BASE-J clone, D79), plus the
// source figures journey (`f7-figures`, the owner's order of 12-11: its figure descriptions, which are
// `text-generation` calls with an image, and its formula reading, `document-ocr`; not a gating
// journey, but a replay of it needs those calls) and the structure reading journey (`f7-structure`,
// the owner's ruling of 12-11: the AI's reading of a paper's divisions, one `structured-output` call,
// then the child sources' work of the import it confirms; not gating either), each with the take and
// on clones of the run's own base, which holds the real credential. It refuses
// every other profile (J3's X2 test, J6 and the journeys of the DEV fake remote or of no cassette, J5,
// J7, J-idle, J0's smoke test, the live screens), a launch without the take or with the fake remote, and
// MEMORA_JOURNEYS_BASE_FROM: the take must hold the base's calls, so the base is built in it. Its
// teardown makes the stub base the gate replays on (`stub-base.ts`).
import { execFileSync } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { recordCapPlan, type RecordCapPlan } from "./record-cap.js";

export const defaultCassette = "journeys-f6";
export const cassetteKnob = "MEMORA_JOURNEYS_CASSETTE";
export const recordKnob = "MEMORA_JOURNEYS_RECORD";
export const credentialFileKnob = "MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE";
export const baseFromKnob = "MEMORA_JOURNEYS_BASE_FROM";
const cassetteNamePattern = /^[a-z0-9][a-z0-9.-]*$/u;

/** How much longer a record run waits for AI-bound work than a replay: live calls are slower. */
export const recordTimeoutFactor = 4;
/** A record run's journeys may take this long (the import's work settles inside it). */
export const recordTestTimeoutMs = 4 * 3_600_000;
/**
 * The profiles a record run launches: BASE-J's and those of the source figures journey, the structure reading
 * journey, J1, J2, J3's walk, J4, J8 and J0's second test. The order is the run's own: Playwright runs the spec
 * files alphabetically, so `f7-source-figures.spec.ts` and `f7-structure-reading.spec.ts` launch right after the
 * base and `smoke.spec.ts` last.
 */
export const recordProfiles: readonly string[] = [
  "base",
  "f7-figures",
  "f7-structure",
  "j1",
  "j2",
  "j3",
  "j4",
  "j8",
  "j0-second-source"
];
/**
 * The `--grep` of a record run: its journeys and no other (J3's X2 test runs on the fake remote; J0's smoke test calls
 * no AI and its profile `j0` is refused). A narrower grep records a seed, never a take to promote: every profile of
 * `recordProfiles` must leave a record (`expectedLaunches`, `record-summary.ts`) or the take is void.
 */
export const recordGrep =
  "F7 source figures|F7 structure reading|J1|J2|J3 read|J4|J8|J0 second source";
/** J0's second test, named after the cassette in use (`recordGrep` selects it by its first words). */
export function j0SecondSourceTitle(cassette: string): string {
  return `J0 second source: ${cassette} serves FR2's second source on a BASE-J clone`;
}
/** The access token must outlive the run by this much (a refresh would rotate the real token). */
export const minimumCredentialLifeMs = 24 * 3_600_000;
/** The refresh token the product is given instead of the real one (the first-run harness's rule). */
export const harnessRefreshToken = "refresh-unavailable-in-the-journeys-harness";

/** Refuses anything but a plain cassette folder name (no path, no dot first). */
export function assertCassetteName(name: string): string {
  if (!cassetteNamePattern.test(name)) throw new Error(`Not a cassette name: ${name}`);
  return name;
}

/** The cassette this run replays or records: MEMORA_JOURNEYS_CASSETTE, else `journeys-f6`. */
export function journeysCassette(env: Readonly<Record<string, string | undefined>> = process.env) {
  const given = env[cassetteKnob]?.trim();
  return given ? assertCassetteName(given) : defaultCassette;
}

/** Whether this run records (MEMORA_JOURNEYS_RECORD=1); any other non-empty value is refused. */
export function recordMode(env: Readonly<Record<string, string | undefined>> = process.env) {
  const raw = env[recordKnob]?.trim() ?? "";
  if (raw === "") return false;
  if (raw !== "1") throw new Error(`${recordKnob} must be 1 or unset`);
  return true;
}

/** A wait for AI-bound work: as given in a replay, `recordTimeoutFactor` times longer in a record. */
export function recordTimeout(ms: number, recording: boolean = recordMode()): number {
  return recording ? ms * recordTimeoutFactor : ms;
}

/** Why a record run must not make this launch, or null when it may. */
export function recordLaunchRefusal(input: {
  profile: string;
  cassette: string | false;
  selected: string;
  fakeRemote: boolean;
}): string | null {
  if (!recordProfiles.includes(input.profile))
    return `A record run launches only ${recordProfiles.join(", ")} (not ${input.profile}): run it with --grep "${recordGrep}"`;
  if (input.cassette === false || input.fakeRemote)
    return "A record run launches every profile on its take, never without a cassette or with the fake remote";
  if (input.cassette !== input.selected)
    return `A record run records one take (${input.selected}), not ${input.cassette}`;
  return null;
}

export interface RecordPlan {
  /** The source cassette the take starts from (`.cache/topics/cassettes/<cassette>`). */
  cassette: string;
  /** The absolute path of the credential file (checked by `readCodexCredentialFile`). */
  credentialFile: string;
  /**
   * The live-token cap (MEMORA_JOURNEYS_MAX_TOKENS, MEMORA_JOURNEYS_MAX_TOKENS_FILE; `record-cap.ts`), checked before
   * every launch; absent when neither knob is set.
   */
  cap?: RecordCapPlan;
}

/** The record plan from the environment: null in a replay; throws on a knob a record cannot take. */
export function recordPlan(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (!recordMode(env)) {
    // A replay spends nothing: the cap knobs are refused there, before anything starts.
    recordCapPlan(env, false);
    return null;
  }
  if (env[baseFromKnob]?.trim())
    throw new Error(
      `${recordKnob} refuses ${baseFromKnob}: the take must hold BASE-J's calls, so a record run builds its base`
    );
  const file = env[credentialFileKnob]?.trim();
  if (!file) throw new Error(`${recordKnob} needs ${credentialFileKnob}=<absolute path>`);
  if (!isAbsolute(file)) throw new Error(`${credentialFileKnob} must be an absolute path`);
  const cap = recordCapPlan(env, true);
  return {
    cassette: journeysCassette(env),
    credentialFile: file,
    ...(cap ? { cap } : {})
  } satisfies RecordPlan;
}

/** The credential a record run signs the writer in with (the refresh token is never kept). */
export interface RecordCredential {
  access: string;
  expires: number;
  accountId: string;
}

/** The account a ChatGPT / Codex access token names in its claims (as the product reads it). */
function tokenAccount(access: string): string | null {
  const parts = access.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8")) as {
      "https://api.openai.com/auth"?: { chatgpt_account_id?: unknown };
    };
    const account = payload["https://api.openai.com/auth"]?.chatgpt_account_id;
    return typeof account === "string" ? account : null;
  } catch {
    return null;
  }
}

/**
 * The credential from the file's content. Needs `access` (a JWT naming `accountId`, since the product
 * reads the account from it), `expires` in milliseconds and `accountId`; refused when the access token
 * expires within `minimumLifeMs`. An error names what is wrong, never a value.
 */
export function parseCodexCredential(
  content: string,
  now: number,
  minimumLifeMs: number = minimumCredentialLifeMs
): RecordCredential {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new Error("The credential file is not JSON");
  }
  const value = (json ?? {}) as Record<string, unknown>;
  if (
    typeof value.access !== "string" ||
    value.access.length === 0 ||
    typeof value.expires !== "number" ||
    !Number.isFinite(value.expires) ||
    typeof value.accountId !== "string" ||
    value.accountId.length === 0
  )
    throw new Error(
      'The credential file is not a Codex credential: it needs "access", "expires" (milliseconds) and "accountId"'
    );
  if (value.expires < 1e12)
    throw new Error('The credential file\'s "expires" is not in milliseconds since the epoch');
  const hours = (value.expires - now) / 3_600_000;
  if (value.expires - now < minimumLifeMs)
    throw new Error(
      `The access token expires in ${hours.toFixed(1)} h, less than ${minimumLifeMs / 3_600_000} h: ` +
        "a refresh during the record would rotate the owner's refresh token; sign in again and export a fresh credential"
    );
  if (tokenAccount(value.access) !== value.accountId)
    throw new Error(
      'The credential\'s access token does not name its "accountId" (the product reads the account from the token)'
    );
  return { access: value.access, expires: value.expires, accountId: value.accountId };
}

/** The worktree paths of `git worktree list --porcelain`. */
export function worktreePaths(porcelain: string): string[] {
  return porcelain
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length).trim())
    .filter((path) => path.length > 0);
}

/** The first of `roots` that holds `path` (both real paths), or null. */
export function containingRoot(path: string, roots: readonly string[]): string | null {
  for (const root of roots) {
    const inside = relative(root, path);
    if (inside === "" || (!inside.startsWith(`..${sep}`) && inside !== ".." && !isAbsolute(inside)))
      return root;
  }
  return null;
}

/** The checkout `repoRoot`, its main checkout and every worktree git knows of, as real paths. */
export async function checkoutRoots(repoRoot: string): Promise<string[]> {
  const listed = worktreePaths(
    execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot, encoding: "utf8" })
  );
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: repoRoot,
    encoding: "utf8"
  }).trim();
  const roots = new Set<string>();
  for (const path of [repoRoot, resolve(common, ".."), ...listed]) {
    try {
      roots.add(await realpath(path));
    } catch {
      roots.add(resolve(path));
    }
  }
  return [...roots];
}

/**
 * Reads and checks the credential file of a record run: an absolute path to a regular file owned by
 * this user and readable by no one else (mode 600), outside every checkout in `forbiddenRoots`, whose
 * content `parseCodexCredential` accepts. Errors name the path, never the content.
 */
export async function readCodexCredentialFile(
  path: string,
  options: {
    forbiddenRoots: readonly string[];
    now?: number;
    uid?: number | null;
    minimumLifeMs?: number;
  }
): Promise<RecordCredential> {
  if (!isAbsolute(path)) throw new Error(`${credentialFileKnob} must be an absolute path`);
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new Error(`The credential file ${path} does not exist or cannot be reached`);
  }
  const root = containingRoot(real, options.forbiddenRoots);
  if (root !== null)
    throw new Error(
      `The credential file ${path} is inside the checkout ${root}: keep it outside the repository and its worktrees`
    );
  const info = await stat(real);
  if (!info.isFile()) throw new Error(`The credential file ${path} is not a regular file`);
  if ((info.mode & 0o077) !== 0)
    throw new Error(`The credential file ${path} is readable by others: chmod 600 it`);
  const uid = options.uid === undefined ? (process.getuid?.() ?? null) : options.uid;
  if (uid !== null && info.uid !== uid)
    throw new Error(`The credential file ${path} is not owned by this user`);
  let content: string;
  try {
    content = await readFile(real, "utf8");
  } catch {
    throw new Error(`The credential file ${path} could not be read`);
  }
  return parseCodexCredential(content, options.now ?? Date.now(), options.minimumLifeMs);
}

/** What the product stores for the writer: the real access token, the harness's refresh token. */
export function storedCodexCredential(credential: RecordCredential) {
  return {
    access: credential.access,
    refresh: harnessRefreshToken,
    expires: credential.expires,
    accountId: credential.accountId
  };
}

/** The credential's values a log line must never show (`createAppLogSink`'s literals). */
export function credentialLiterals(credential: RecordCredential | null): string[] {
  return credential ? [credential.access, credential.accountId] : [];
}

export interface RecordRun {
  plan: RecordPlan;
  credential: RecordCredential;
}

const loaded = new Map<string, Promise<RecordRun | null>>();

/**
 * The record run of this process (null in a replay), checked once per process: the knobs, then the
 * credential file. Global setup calls it before it takes the slots; each worker reads it again.
 */
export function loadRecordRun(
  repoRoot: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<RecordRun | null> {
  let run = loaded.get(repoRoot);
  if (!run) {
    run = (async () => {
      const plan = recordPlan(env);
      if (!plan) return null;
      const credential = await readCodexCredentialFile(plan.credentialFile, {
        forbiddenRoots: await checkoutRoots(repoRoot)
      });
      return { plan, credential };
    })();
    loaded.set(repoRoot, run);
  }
  return run;
}
