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
import { readFile } from "node:fs/promises";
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
  const inside = relative(resolve(root, ".cache"), path);
  return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/** The credential file, resolved; a repository path other than the ignored cache is refused. */
export function codexCredentialPath(file: string, root: string): string {
  const path = resolve(file);
  // A credential never sits in the working tree.
  const inside = relative(root, path);
  const inRepository = inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
  if (inRepository && !insideCache(root, path))
    throw new UsageError(
      "--codex-credential-file must be outside the repository (or inside its ignored .cache)"
    );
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
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<OpenAiCodexCredential> {
  let content: string;
  try {
    content = await read(writer.credentialFile);
  } catch {
    throw new UsageError(`The credential file ${writer.credentialFile} could not be read`);
  }
  return parseCodexCredentialFile(content, writer.credentialFile, now);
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
