// The journeys' record of what the app printed (REKEY). `launchMemora` pipes the Electron process's
// stdout and stderr to `<evidence>/<profile name>/app.log`, so a start that fails leaves its reason
// beside the screenshots (the product logs its database status and errors to the console). The product
// already redacts a database error (`redactError` of `database-service.ts`); this file is a second,
// independent pass over every line before it is written, so a credential that slips into a log line
// (a connection string, `PGPASSWORD=`, a JSON `password` or `encryptedPassword` field) never lands in
// the evidence folder. A record run (`record.ts`) signs the writer in with a real ChatGPT / Codex
// credential, so the OAuth shapes are hidden too (a JWT, a `Bearer` header, the `access`, `refresh` and
// `accountId` fields and their wire names), and the sink takes the credential's own values to hide
// wherever they appear.
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Readable } from "node:stream";

/** Literal values shorter than this are not hidden by value (they would hide ordinary words). */
const minimumLiteralLength = 8;

/** Field names whose value is a credential: the database's, then the OAuth credential's and its wire names. */
const secretFields = [
  "encryptedPassword",
  "password",
  "connectionString",
  "access",
  "refresh",
  "access_token",
  "refresh_token",
  "id_token",
  "accountId",
  "account_id",
  "chatgpt-account-id",
  "authorization"
];
const secretField = new RegExp(
  `(["']?\\b(?:${secretFields.join("|")})["']?\\s*[:=]\\s*)(?:"[^"]*"|'[^']*'|[^\\s,}]+)`,
  "giu"
);

/**
 * One line of app output with every credential shape replaced by `[redacted]`, and each of
 * `literals` (a credential's own values) wherever it appears.
 */
export function redactSecrets(text: string, literals: readonly string[] = []): string {
  let redacted = text;
  for (const literal of literals)
    if (literal.length >= minimumLiteralLength)
      redacted = redacted.split(literal).join("[redacted]");
  return redacted
    .replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s]+@/giu, "$1[redacted]@")
    .replace(/(PGPASSWORD=)\S+/gu, "$1[redacted]")
    .replace(/\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/gu, "[redacted]")
    .replace(/(\bBearer\s+)[^\s"',;)]+/giu, "$1[redacted]")
    .replace(secretField, "$1[redacted]");
}

export interface AppLogSink {
  /** Takes a chunk of output; complete lines are redacted and written, a partial line is held. */
  write(chunk: Buffer | string): void;
  /** Writes the held partial line and closes the file. */
  end(): Promise<void>;
}

/** An append-only log at `path` (its folder is made), redacting line by line (`literals` too). */
export async function createAppLogSink(
  path: string,
  literals: readonly string[] = []
): Promise<AppLogSink> {
  await mkdir(dirname(path), { recursive: true });
  const stream: WriteStream = createWriteStream(path, { flags: "a", mode: 0o600 });
  stream.on("error", () => undefined);
  let held = "";
  return {
    write(chunk) {
      const lines = (held + chunk.toString()).split("\n");
      held = lines.pop() ?? "";
      for (const line of lines) stream.write(`${redactSecrets(line, literals)}\n`);
    },
    end() {
      if (held !== "") stream.write(`${redactSecrets(held, literals)}\n`);
      held = "";
      return new Promise((done) => stream.end(done));
    }
  };
}

/**
 * Sends a process's stdout and stderr to `sink`. Call it right after the launch resolves: a stream
 * has no memory, so what the process printed before that is not in the log.
 */
export function pipeToLog(
  streams: { stdout: Readable | null; stderr: Readable | null },
  sink: AppLogSink
): void {
  for (const stream of [streams.stdout, streams.stderr])
    stream?.on("data", (chunk: Buffer | string) => sink.write(chunk));
}
