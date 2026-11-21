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

  // A made-up JWT-shaped token: the shape of a ChatGPT / Codex access token, no real value.
  const fakeJwt = "eyJmYWtlIjoiaGVhZGVyIn0.eyJmYWtlIjoicGF5bG9hZCJ9.ZmFrZS1zaWduYXR1cmU";
  it.each([
    [`token ${fakeJwt} rejected`, "token [redacted] rejected"],
    [`Authorization: Bearer ${secret}`, "Authorization: [redacted]"],
    [`fetch failed (Bearer ${secret})`, "(Bearer [redacted])"],
    [`{"access":"${secret}","expires":1}`, `{"access":[redacted],"expires":1}`],
    [`{"refresh": "${secret}"}`, `{"refresh": [redacted]}`],
    [`refresh_token=${secret}&grant_type=refresh_token`, "refresh_token=[redacted]"],
    [`{"accountId":"${secret}"}`, `{"accountId":[redacted]}`],
    [`chatgpt-account-id: ${secret}`, "chatgpt-account-id: [redacted]"]
  ])("hides the OAuth credential shape in %#", (line, expected) => {
    const redacted = redactSecrets(line);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain(fakeJwt);
    expect(redacted).toContain(expected);
  });

  // Made-up strings that only have the shape of the credential: no real value is here.
  const fakeApiKey = "sk-proj-made0up0key0123456789abcdef";
  it.each([
    ["a Bearer header", `fetch failed (Bearer ${secret})`, "(Bearer [redacted])"],
    ["an sk- key", `OpenAI rejected ${fakeApiKey} (401)`, "OpenAI rejected [redacted] (401)"],
    [
      "an sk- key in a URL",
      `https://x.test/?k=${fakeApiKey}&n=1`,
      "https://x.test/?k=[redacted]&n=1"
    ],
    [
      "access_token",
      `{"access_token":"${secret}","expires_in":1}`,
      `{"access_token":[redacted],"expires_in":1}`
    ],
    ["refresh_token", `refresh_token: ${secret}`, "refresh_token: [redacted]"],
    ["id_token", `{"id_token": "${secret}"}`, `{"id_token": [redacted]}`],
    ["api_key", `api_key=${secret} retried`, "api_key=[redacted] retried"],
    ["apiKey", `{"apiKey":"${secret}"}`, `{"apiKey":[redacted]}`],
    ["authorization", `authorization: ${secret}`, "authorization: [redacted]"]
  ])("hides %s", (_pattern, line, expected) => {
    const redacted = redactSecrets(line);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain(fakeApiKey);
    expect(redacted).toContain(expected);
  });

  it("does not take an ordinary word that contains sk- for a key", () => {
    for (const line of [
      "risk-aware-scheduling-of-the-queue",
      "a task-list-with-long-hyphenated-name"
    ])
      expect(redactSecrets(line)).toBe(line);
  });

  it("hides each literal value it is given, wherever it appears, and ignores too short ones", () => {
    const account = "made-up-account-0a1b2c3d";
    const line = `request for ${account} failed; retry ${account}/abc`;
    expect(redactSecrets(line, [account, "short"])).toBe(
      "request for [redacted] failed; retry [redacted]/abc"
    );
    expect(redactSecrets("a short word", ["short"])).toBe("a short word");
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

  it("splits each stream's lines on its own, so an interleaved chunk cannot cut a line past the redaction", async () => {
    const path = join(folder, "evidence", "interleaved", "app.log");
    const sink = await createAppLogSink(path);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    pipeToLog({ stdout, stderr }, sink);
    // stdout's line is cut in the middle of a Bearer value; stderr's chunk lands between the halves.
    const half = Math.floor(secret.length / 2);
    stdout.write(`request failed with Bearer ${secret.slice(0, half)}`);
    await new Promise((done) => setImmediate(done));
    stderr.write("a whole line of stderr\n");
    await new Promise((done) => setImmediate(done));
    stdout.write(`${secret.slice(half)}\nnext stdout line\n`);
    await new Promise((done) => setImmediate(done));
    await sink.end();
    const text = await readFile(path, "utf8");
    expect(text).not.toContain(secret);
    expect(text).not.toContain(secret.slice(0, half));
    expect(text).not.toContain(secret.slice(half));
    expect(text.split("\n")).toEqual([
      "a whole line of stderr",
      "request failed with Bearer [redacted]",
      "next stdout line",
      ""
    ]);
  });

  it("keeps a multi-byte character whole when a chunk cuts it, and flushes each stream's last partial line", async () => {
    const path = join(folder, "evidence", "decoder", "app.log");
    const sink = await createAppLogSink(path);
    const bytes = Buffer.from("coração aberto", "utf8");
    // Cut inside the two bytes of the first "ç".
    const cut = bytes.indexOf(0xc3) + 1;
    sink.write(bytes.subarray(0, cut), "stdout");
    sink.write(Buffer.from("stderr partial", "utf8"), "stderr");
    sink.write(bytes.subarray(cut), "stdout");
    await sink.end();
    const text = await readFile(path, "utf8");
    expect(text).toContain("coração aberto\n");
    expect(text).toContain("stderr partial\n");
    expect(text).not.toContain("\uFFFD");
  });

  it("hides the literal values it was made with", async () => {
    const path = join(folder, "evidence", "literals", "app.log");
    const sink = await createAppLogSink(path, [secret]);
    sink.write(`AI call failed for ${secret}\n`);
    await sink.end();
    const text = await readFile(path, "utf8");
    expect(text).toBe("AI call failed for [redacted]\n");
  });
});
