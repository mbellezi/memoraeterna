// The journeys' record of what the app printed (REKEY). `launchMemora` pipes the Electron process's
// stdout and stderr to `<evidence>/<profile name>/app.log`, so a start that fails leaves its reason
// beside the screenshots (the product logs its database status and errors to the console). The product
// already redacts a database error (`redactError` of `database-service.ts`); this file is a second,
// independent pass over every line before it is written, so a credential that slips into a log line
// (a connection string, `PGPASSWORD=`, a JSON `password` or `encryptedPassword` field) never lands in
// the evidence folder. A record run (`record.ts`) signs the writer in with a real ChatGPT / Codex
// credential, so the OAuth shapes are hidden too (a JWT, a `Bearer` header, the `access`, `refresh` and
// `accountId` fields and their wire names, `sk-` API keys and the `api_key` / `apiKey` fields), and
// the sink takes the credential's own values to hide wherever they appear. The nightly runs keep each
// launch's app.log (F6 T191), so a line is never cut before it is redacted: stdout and stderr each
// have their own line splitter (and their own UTF-8 decoder), so a chunk of one stream cannot split a
// line of the other.
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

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
  "authorization",
  "api_key",
  "apiKey"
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
    .replace(/\bsk-[\w-]{16,}/gu, "[redacted]")
    .replace(secretField, "$1[redacted]");
}

/** The two streams of a process; each has its own line splitter. */
export type AppLogSource = "stdout" | "stderr";

export interface AppLogSink {
  /**
   * Takes a chunk of one stream's output (stdout by default); complete lines are redacted and
   * written, a partial line is held with that stream's own, never mixed with the other's.
   */
  write(chunk: Buffer | string, source?: AppLogSource): void;
  /** Writes each stream's held partial line and closes the file. */
  end(): Promise<void>;
}

/** One stream's line splitter: a UTF-8 decoder (a character cut between chunks stays whole) and the partial line. */
interface LineSplitter {
  decoder: StringDecoder;
  held: string;
}

/** An append-only log at `path` (its folder is made), redacting line by line (`literals` too). */
export async function createAppLogSink(
  path: string,
  literals: readonly string[] = []
): Promise<AppLogSink> {
  await mkdir(dirname(path), { recursive: true });
  const stream: WriteStream = createWriteStream(path, { flags: "a", mode: 0o600 });
  stream.on("error", () => undefined);
  const splitters: Record<AppLogSource, LineSplitter> = {
    stdout: { decoder: new StringDecoder("utf8"), held: "" },
    stderr: { decoder: new StringDecoder("utf8"), held: "" }
  };
  return {
    write(chunk, source = "stdout") {
      const splitter = splitters[source];
      const text = typeof chunk === "string" ? chunk : splitter.decoder.write(chunk);
      const lines = (splitter.held + text).split("\n");
      splitter.held = lines.pop() ?? "";
      for (const line of lines) stream.write(`${redactSecrets(line, literals)}\n`);
    },
    end() {
      for (const splitter of Object.values(splitters)) {
        const rest = splitter.held + splitter.decoder.end();
        if (rest !== "") stream.write(`${redactSecrets(rest, literals)}\n`);
        splitter.held = "";
      }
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
  streams.stdout?.on("data", (chunk: Buffer | string) => sink.write(chunk, "stdout"));
  streams.stderr?.on("data", (chunk: Buffer | string) => sink.write(chunk, "stderr"));
}
