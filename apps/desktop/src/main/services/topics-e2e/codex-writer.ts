// The Codex writer of the end-to-end harnesses (`topics:e2e` and `firstrun:e2e`): the Hybrid route,
// whose writer is a ChatGPT/Codex sign-in. Both harnesses record with it the same way, so what they
// share lives here: the route's schema and flags, the credential file and its expiry check, and the
// sign-in the scratch profile is given. A leaf module (it imports no harness), so both configurations
// re-export from it without an import cycle; `UsageError` is here so both command lines catch one class.
//
// The credential of a Codex sign-in belongs to the Electron app (safeStorage) and is never copied out
// of it by a harness. A recording is given an OAuth credential in a file the person put outside the
// repository; the harness reads it, keeps it in memory and in the scratch profile's own store, and
// drops its refresh token: it never refreshes, so it cannot rotate the real one and sign the app out.
// The access token must outlive the run. Neither the token nor the file's content reaches a report,
// a cassette, a log line or an error message.
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

import type { AiCapability } from "@app/domain";
import { z } from "zod";

import { ipcChannels } from "../../../shared/ipc.js";
import type { AiProviderConfig } from "../../../shared/ipc.js";
import type { AiService } from "../ai-service.js";
import type { OpenAiCodexCredential } from "../openai-codex-oauth.js";

export class UsageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** What a model added for generation gets. */
export const generationCapabilities: readonly AiCapability[] = [
  "text-generation",
  "structured-output",
  "summarization",
  "knowledge-graph-generation",
  "atomic-note-generation",
  "requires-network",
  "requires-api-key"
];

/** The Codex capabilities Settings gives a generation model (no API key: the sign-in is OAuth). */
export const codexCapabilities = generationCapabilities.filter(
  (capability) => capability !== "requires-api-key"
);

/** The model of the owner's Codex subscription (spec 8.2). */
export const defaultCodexModel = "gpt-5.6-luna";
/** A Codex access token must outlive the run by this much: the harness never refreshes it. */
export const codexMinimumRemainingMinutes = 45;

export const CodexWriterSchema = z
  .object({
    kind: z.literal("codex"),
    modelId: z.string().trim().min(1),
    /** A Codex-wire server other than ChatGPT's (a loopback fake in a test); the default otherwise. */
    baseUrl: z.string().url().optional(),
    /** A JSON file with the OAuth credential (`access`, `expires`, `accountId`); read, never copied. */
    credentialFile: z.string().min(1)
  })
  .strict();
export type CodexWriter = z.infer<typeof CodexWriterSchema>;

/** Whether `path` lies inside the checkout's ignored `.cache` (the folder itself excluded). */
export function insideCache(root: string, path: string): boolean {
  return within(resolve(root, ".cache"), path, false);
}

/**
 * Whether `path` is `base` itself (when `orSelf`) or lies below it. On macOS the file system ignores
 * case, so the comparison does too (`/Repo` and `/repo` are one folder).
 */
function within(base: string, path: string, orSelf: boolean): boolean {
  const fold = (value: string) => (process.platform === "darwin" ? value.toLowerCase() : value);
  const inside = relative(fold(base), fold(path));
  if (inside === "") return orSelf;
  return inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/**
 * Why a credential path is refused at this place, or null: `judged` (the real path, once read) is
 * inside the checkout and outside its `.cache`. The message names the path as it was given.
 */
function repositoryRefusal(judged: string, root: string, given = judged): string | null {
  return within(root, judged, true) && !insideCache(root, judged)
    ? `The credential file ${given} is inside the repository ${root}: it must be outside the repository (or inside its ignored .cache)`
    : null;
}

/**
 * The credential file of the flags, checked without reading it: an absolute path, never in the
 * working tree (the ignored `.cache` excepted). `readCodexCredential` judges its real path again.
 */
export function codexCredentialPath(file: string, root: string): string {
  if (!isAbsolute(file))
    throw new UsageError(`--codex-credential-file must be an absolute path, not ${file}`);
  const path = resolve(file);
  const refusal = repositoryRefusal(path, resolve(root));
  if (refusal) throw new UsageError(refusal);
  return path;
}

/** The Codex writer of `--writer-provider openai-codex`, from its flags. */
export function codexWriterFromFlags(
  flags: {
    credentialFile?: string | undefined;
    modelId?: string | undefined;
    baseUrl?: string | undefined;
  },
  root: string
): CodexWriter {
  if (!flags.credentialFile)
    throw new UsageError(
      "A Codex recording needs --codex-credential-file <file> (the OAuth credential, kept outside the repository)"
    );
  return CodexWriterSchema.parse({
    kind: "codex",
    modelId: flags.modelId ?? defaultCodexModel,
    ...(flags.baseUrl ? { baseUrl: flags.baseUrl } : {}),
    credentialFile: codexCredentialPath(flags.credentialFile, root)
  });
}

/** The refresh token the scratch profile holds: it refreshes nothing. */
export const harnessRefreshToken = "refresh-unavailable-in-the-first-run-harness";

/** A credential for a run that never calls the real provider (the replay, the self-test). */
export function placeholderCodexCredential(now: number): OpenAiCodexCredential {
  return {
    access: "placeholder-access-token",
    refresh: harnessRefreshToken,
    expires: now + 30 * 24 * 3_600_000,
    accountId: "placeholder-account"
  };
}

/**
 * The credential of a recording, from the file's content. Needs `access`, `expires` (milliseconds
 * since the epoch) and `accountId`; the refresh token, if any, is dropped. Refused when the access
 * token expires before the run could end. The error never carries a token.
 */
export function parseCodexCredentialFile(
  content: string,
  file: string,
  now: number,
  minimumRemainingMs = codexMinimumRemainingMinutes * 60_000
): OpenAiCodexCredential {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new UsageError(`${file} is not JSON`);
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
    throw new UsageError(
      `${file} is not a Codex credential: it needs "access", "expires" (milliseconds) and "accountId"`
    );
  const remaining = value.expires - now;
  if (remaining < minimumRemainingMs)
    throw new UsageError(
      `The access token in ${file} ${remaining <= 0 ? "has expired" : `expires in ${Math.floor(remaining / 60_000)} minutes`}; ` +
        `a recording needs at least ${Math.round(minimumRemainingMs / 60_000)}. The harness never refreshes it ` +
        "(a refresh would rotate the real refresh token): sign in again and write a new file"
    );
  return {
    access: value.access,
    refresh: harnessRefreshToken,
    expires: value.expires,
    accountId: value.accountId,
    ...(typeof value.planType === "string" ? { planType: value.planType } : {})
  };
}

/** The credential file of a recording, read. */
export async function readCodexCredential(
  writer: Pick<CodexWriter, "credentialFile">,
  now: number,
  options: {
    /** The checkout the file must lie outside of (its `.cache` excepted), judged on real paths. */
    root: string;
    /** How long the access token must still live; `codexMinimumRemainingMinutes` by default. */
    minimumRemainingMs?: number;
    /** The owner the file must have; this process's user by default (null skips the check). */
    uid?: number | null;
  }
): Promise<OpenAiCodexCredential> {
  const path = writer.credentialFile;
  // As the journeys harness reads its credential (`e2e/support/record.ts`): every error names the
  // path and the failed condition, never the content.
  if (!isAbsolute(path))
    throw new UsageError(`The credential file ${path} is not an absolute path`);
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new UsageError(`The credential file ${path} does not exist or cannot be reached`);
  }
  let root: string;
  try {
    root = await realpath(options.root);
  } catch {
    root = resolve(options.root);
  }
  const refusal = repositoryRefusal(real, root, path);
  if (refusal) throw new UsageError(refusal);
  const info = await stat(real);
  if (!info.isFile()) throw new UsageError(`The credential file ${path} is not a regular file`);
  const uid = options.uid === undefined ? (process.getuid?.() ?? null) : options.uid;
  if (uid !== null && info.uid !== uid)
    throw new UsageError(`The credential file ${path} is not owned by this user`);
  if ((info.mode & 0o077) !== 0)
    throw new UsageError(
      `The credential file ${path} is readable or writable by others: chmod 600 it`
    );
  let content: string;
  try {
    content = await readFile(real, "utf8");
  } catch {
    throw new UsageError(`The credential file ${path} could not be read`);
  }
  return parseCodexCredentialFile(content, path, now, options.minimumRemainingMs);
}

// --- what the harness prints ------------------------------------------------------------------

/** What replaces a credential's value in a printed line. */
export const redactedMark = "[redacted]";

/**
 * The values of a recording's credential that nothing the harness prints may show (the journeys
 * harness's `credentialLiterals`): the access token and the account. The refresh token never
 * leaves `parseCodexCredentialFile`.
 */
export function credentialLiterals(credential: OpenAiCodexCredential | null): string[] {
  return credential ? [credential.access, credential.accountId].filter((v) => v.length > 0) : [];
}

/** `text` with every literal replaced by `redactedMark`. */
export function redactText(text: string, literals: readonly string[]): string {
  let out = text;
  for (const literal of literals)
    if (literal.length > 0) out = out.split(literal).join(redactedMark);
  return out;
}

/**
 * A copy of `value` whose strings carry no literal: arrays, plain objects and errors are walked
 * (an error keeps its class name, its message and stack are redacted); anything else is kept.
 */
export function redactValue<T>(value: T, literals: readonly string[]): T {
  if (literals.length === 0) return value;
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return redactText(item, literals);
    if (Array.isArray(item)) return item.map(walk);
    if (item instanceof Error) {
      const copy = new Error(redactText(item.message, literals));
      copy.name = item.name;
      copy.stack = redactText(item.stack ?? "", literals);
      return copy;
    }
    if (item !== null && typeof item === "object") {
      const prototype = Object.getPrototypeOf(item) as unknown;
      if (prototype !== Object.prototype && prototype !== null) return item;
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    }
    return item;
  };
  return walk(value) as T;
}

/** An error rethrown with its message and stack redacted in place (its class is kept). */
export function redactError(error: unknown, literals: readonly string[]): unknown {
  if (!(error instanceof Error) || literals.length === 0) return error;
  error.message = redactText(error.message, literals);
  if (error.stack) error.stack = redactText(error.stack, literals);
  return error;
}

/**
 * The harness's quiet logger (no info; warnings and errors to the console), every argument
 * redacted. `literals` is read at each call, so a credential read later is covered.
 */
export function redactingLogger(literals: readonly string[]): {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
} {
  return {
    info: () => undefined,
    warn: (...args) => console.warn(...args.map((arg) => redactValue(arg, literals))),
    error: (...args) => console.error(...args.map((arg) => redactValue(arg, literals)))
  };
}

/**
 * The Codex sign-in of the scratch profile, as the Settings handlers leave it: the credential is put
 * where the browser sign-in leaves it (the AI service holds it until the provider is saved), then the
 * provider is saved, which stores it encrypted in the scratch profile and consumes it.
 */
export async function saveCodexProvider(input: {
  ipc: { invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> };
  service: AiService;
  writer: CodexWriter;
  credential: OpenAiCodexCredential;
}): Promise<AiProviderConfig> {
  // What `connectOpenAiCodex` leaves after the browser sign-in; `saveProvider` stores it.
  input.service["pendingOpenAiCodexCredential"] = input.credential;
  return input.ipc.invoke<AiProviderConfig>(ipcChannels.aiProvidersSave, {
    provider: "openai-codex",
    displayName: "ChatGPT / Codex",
    ...(input.writer.baseUrl ? { baseUrl: input.writer.baseUrl } : {}),
    modelId: input.writer.modelId,
    capabilities: codexCapabilities
  });
}
