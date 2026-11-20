// The writer and the record of the first-run end-to-end test (F4 T90): the credential a recording
// signs in with, and what a recording keeps next to its cassette for the replays to rebuild from.
//
// The credential of a Codex sign-in belongs to the Electron app (safeStorage) and is never copied
// out of it by this harness. A recording is given an OAuth credential in a file the person put
// outside the repository; the harness reads it, keeps it in memory and in the scratch profile's own
// store, and drops its refresh token: it never refreshes, so it cannot rotate the real one and sign
// the app out. The access token must outlive the run.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

import { RecordedFirstRunSchema, UsageError, recordFileName } from "./config.js";
import type { FirstRunConfig, RecordedFirstRun, WriterRoute } from "./config.js";
import type { FirstRunModelPlan } from "./models.js";
import { releaseMismatch } from "./topic-release.js";

// The Codex credential is read as `topics:e2e` reads it (`topics-e2e/codex-writer.ts`).
export {
  harnessRefreshToken,
  parseCodexCredentialFile,
  placeholderCodexCredential,
  readCodexCredential
} from "../topics-e2e/codex-writer.js";

/** The API key of a remote writer: a file, else the named environment variable; never a flag. */
export async function readApiKey(
  writer: Extract<WriterRoute, { kind: "remote" }>,
  env: Readonly<Record<string, string | undefined>>,
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<string> {
  const key = writer.apiKeyFile
    ? (await read(writer.apiKeyFile)).trim()
    : env[writer.apiKeyEnv]?.trim();
  if (!key)
    throw new UsageError(
      `The writer's API key is not set: put it in $${writer.apiKeyEnv}${writer.apiKeyFile ? ` or in ${writer.apiKeyFile}` : ""} ` +
        "(a keyless local server takes any placeholder value)"
    );
  return key;
}

/** What a cassette was recorded with, read next to it. */
export async function readRecordedFirstRun(
  cassetteDir: string,
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<RecordedFirstRun> {
  const file = join(cassetteDir, recordFileName);
  let content: string;
  try {
    content = await read(file);
  } catch {
    throw new UsageError(
      `${file} is missing: the cassette was not recorded by this harness (run it with --mode record first)`
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new UsageError(`${file} is not JSON`);
  }
  const parsed = RecordedFirstRunSchema.safeParse(json);
  if (!parsed.success)
    throw new UsageError(`${file} is not a first-run record: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

/** Keeps the record beside the cassette (only a passing recording does). */
export async function writeRecordedFirstRun(
  cassetteDir: string,
  record: RecordedFirstRun
): Promise<string> {
  const file = join(cassetteDir, recordFileName);
  await mkdir(cassetteDir, { recursive: true });
  await writeFile(file, `${JSON.stringify(RecordedFirstRunSchema.parse(record), null, 2)}\n`);
  return file;
}

/**
 * A replay makes the requests of the recording: its sources, its content language, the ranker it
 * installed, its topic release policy and its link runtime must be the ones the cassette holds.
 * Throws a usage error naming the first difference.
 */
export function checkRecordMatches(
  record: RecordedFirstRun,
  config: Pick<FirstRunConfig, "sources" | "synthetic" | "topicRelease">,
  plan: FirstRunModelPlan
): void {
  if (record.synthetic !== config.synthetic)
    throw new UsageError(
      record.synthetic
        ? "The cassette is the self-test's, not the live record: replay it with --synthetic"
        : "The cassette is the live record: replay it without --synthetic"
    );
  for (const which of ["first", "second"] as const)
    if (record.sources[which] !== config.sources[which])
      throw new UsageError(
        `The cassette was recorded with the ${which} source ${record.sources[which]}, not ${config.sources[which]}: ` +
          `replay it with --${which}-source ${record.sources[which]}`
      );
  if (record.models.ranker.catalogId !== plan.ranker)
    throw new UsageError(
      `The cassette was recorded with the ranker ${record.models.ranker.catalogId}, but this machine installs ${plan.ranker}: ` +
        "record again on this machine, or replay on the machine that recorded it"
    );
  if (record.models.embedding.catalogId !== plan.embedding)
    throw new UsageError(
      `The cassette was recorded with the embedder ${record.models.embedding.catalogId}, not ${plan.embedding}`
    );
  const release = releaseMismatch(record, config.topicRelease);
  if (release) throw new UsageError(release);
}
