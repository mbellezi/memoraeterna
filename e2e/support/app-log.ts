// The journeys' record of what the app printed (REKEY). `launchMemora` pipes the Electron process's
// stdout and stderr to `<evidence>/<profile name>/app.log`, so a start that fails leaves its reason
// beside the screenshots (the product logs its database status and errors to the console). The product
// already redacts a database error (`redactError` of `database-service.ts`); this file is a second,
// independent pass over every line before it is written, so a credential that slips into a log line
// (a connection string, `PGPASSWORD=`, a JSON `password` or `encryptedPassword` field) never lands in
// the evidence folder.
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Readable } from "node:stream";

/** One line of app output with every credential shape replaced by `[redacted]`. */
export function redactSecrets(text: string): string {
  return text
    .replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s]+@/giu, "$1[redacted]@")
    .replace(/(PGPASSWORD=)\S+/gu, "$1[redacted]")
    .replace(
      /(["']?(?:encryptedPassword|password|connectionString)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}]+)/giu,
      "$1[redacted]"
    );
}

export interface AppLogSink {
  /** Takes a chunk of output; complete lines are redacted and written, a partial line is held. */
  write(chunk: Buffer | string): void;
  /** Writes the held partial line and closes the file. */
  end(): Promise<void>;
}

/** An append-only log at `path` (its folder is made), redacting line by line. */
export async function createAppLogSink(path: string): Promise<AppLogSink> {
  await mkdir(dirname(path), { recursive: true });
  const stream: WriteStream = createWriteStream(path, { flags: "a", mode: 0o600 });
  stream.on("error", () => undefined);
  let held = "";
  return {
    write(chunk) {
      const lines = (held + chunk.toString()).split("\n");
      held = lines.pop() ?? "";
      for (const line of lines) stream.write(`${redactSecrets(line)}\n`);
    },
    end() {
      if (held !== "") stream.write(`${redactSecrets(held)}\n`);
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
