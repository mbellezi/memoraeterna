import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createAppLogSink, pipeToLog, redactSecrets } from "./app-log.js";

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "journeys-applog-"));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

// Made-up values only.
const secret = "made-up-secret-9f8e7d6c";

describe("redactSecrets", () => {
  it.each([
    [
      `connect postgresql://memora_app:${secret}@127.0.0.1:5432/memora_app`,
      "postgresql://memora_app:[redacted]@"
    ],
    [`PGPASSWORD=${secret} psql`, "PGPASSWORD=[redacted] psql"],
    [`{"password": "${secret}", "user": "u"}`, `{"password": [redacted], "user": "u"}`],
    [`encryptedPassword: ${secret}`, "encryptedPassword: [redacted]"]
  ])("hides the credential in %#", (line, expected) => {
    const redacted = redactSecrets(line);
    expect(redacted).not.toContain(secret);
    expect(redacted).toContain(expected);
  });

  it("leaves an ordinary line alone", () => {
    const line = "Database status: migrating";
    expect(redactSecrets(line)).toBe(line);
  });
});

describe("the app log", () => {
  it("writes what both streams print, line by line, redacted, and holds a partial line until it ends", async () => {
    const path = join(folder, "evidence", "cmdk-latency", "app.log");
    const sink = await createAppLogSink(path);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    pipeToLog({ stdout, stderr }, sink);
    stdout.write("Database status: migrating\nDatabase sta");
    stdout.write("tus: failed (Postgres sidecar did not become ready)\n");
    stderr.write(`postgresql://u:${secret}@h:1/d\n`);
    stdout.write("no newline at the end");
    // The streams deliver on a later tick.
    await new Promise((done) => setImmediate(done));
    await sink.end();
    const text = await readFile(path, "utf8");
    expect(text).toContain("Database status: migrating\n");
    expect(text).toContain("Database status: failed (Postgres sidecar did not become ready)\n");
    expect(text).toContain("postgresql://u:[redacted]@h:1/d\n");
    expect(text.endsWith("no newline at the end\n")).toBe(true);
    expect(text).not.toContain(secret);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
});
