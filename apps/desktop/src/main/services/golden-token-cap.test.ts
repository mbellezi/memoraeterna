import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AiCassette,
  type AiModelAdapter,
  type AiModelDescriptor,
  type AiTaskRequest,
  type AiTaskResult
} from "@app/ai";

import {
  createLiveTokenCap,
  parseLiveTokenCap,
  reachedLiveTokenCap,
  readLiveTokenCapFile
} from "./golden-token-cap.js";

let workspace: string;
let capFile: string;
let writes = 0;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "memora-token-cap-"));
  capFile = join(workspace, "cap");
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

/** Writes the cap file the way the A/B tool does: a temporary file renamed over it. */
async function writeCap(content: string) {
  writes += 1;
  const temporary = `${capFile}.tmp-${writes}`;
  await writeFile(temporary, content);
  await rename(temporary, capFile);
}

function resolver(start: number | null, file: string | null = capFile) {
  const events: Array<[string, Record<string, unknown>]> = [];
  let tick = 0;
  const cap = createLiveTokenCap({
    start,
    filePath: file,
    log: (event, data) => events.push([event, data]),
    now: () => new Date(Date.UTC(2026, 10, 21, 3, 0, tick++))
  });
  return { cap, events, names: () => events.map(([event]) => event) };
}

describe("the live-token cap knob (MEMORA_GOLDEN_MAX_TOKENS_FILE)", () => {
  const options = { isPackaged: false, workspaceRoot: "/repo" };

  it("is off when unset and resolves the file against the repository", () => {
    expect(readLiveTokenCapFile({ MEMORA_GOLDEN_MAX_TOKENS: "10" }, options)).toBeNull();
    expect(
      readLiveTokenCapFile(
        { MEMORA_GOLDEN_MAX_TOKENS: "10", MEMORA_GOLDEN_MAX_TOKENS_FILE: " .cache/ab/A1/cap " },
        options
      )
    ).toBe("/repo/.cache/ab/A1/cap");
  });

  it("the reader throws when asked for a packaged build, and without a start cap to raise", () => {
    expect(() =>
      readLiveTokenCapFile(
        { MEMORA_GOLDEN_MAX_TOKENS: "10", MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" },
        { ...options, isPackaged: true }
      )
    ).toThrow("refused in packaged builds");
    expect(() => readLiveTokenCapFile({ MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" }, options)).toThrow(
      "only applies with MEMORA_GOLDEN_MAX_TOKENS"
    );
  });

  it("reads one positive safe integer, surrounding whitespace allowed", () => {
    expect(parseLiveTokenCap(" 1500000\n")).toBe(1_500_000);
    for (const text of ["", "0", "-5", "12.5", "1e6", "+7", "abc", "10 20", "9007199254740993"])
      expect(parseLiveTokenCap(text), text).toBeNull();
  });
});

describe("the live-token cap resolver (F6 D54)", () => {
  it("without a cap file is the start cap: no read, no event, no summary record", () => {
    const { cap, events } = resolver(1000, null);
    expect(cap.current(5000)).toBe(1000);
    expect(cap.limit()).toBe(1000);
    expect(cap.record()).toBeNull();
    expect(cap.raises()).toEqual([]);
    expect(events).toEqual([]);
  });

  it("ignores the file when there is no start cap (a replay has no cap)", () => {
    const { cap } = resolver(null);
    expect(cap.filePath).toBeNull();
    expect(cap.current(0)).toBeNull();
    expect(cap.limit()).toBeNull();
  });

  it("keeps the start cap while the file is missing and raises it when the file appears mid-run", async () => {
    const { cap, events } = resolver(1000);
    expect(cap.current(100)).toBe(1000);
    expect(events).toEqual([]);
    await writeCap("2500\n");
    expect(cap.current(400)).toBe(2500);
    expect(events).toEqual([["token_limit_raised", { from: 1000, to: 2500, liveTokens: 400 }]]);
    expect(cap.record()).toEqual({
      file: capFile,
      start: 1000,
      final: 2500,
      capRaises: [{ at: "2026-11-21T03:00:00.000Z", from: 1000, to: 2500, liveTokens: 400 }]
    });
    // The same content read again is not another raise; a deleted file keeps the raised cap.
    expect(cap.current(450)).toBe(2500);
    await rm(capFile);
    expect(cap.current(460)).toBe(2500);
    expect(cap.raises()).toHaveLength(1);
  });

  it("lists two raises in order, and the limit it arms the cassette with reads the file", async () => {
    const { cap, names } = resolver(1000);
    const limit = cap.limit();
    expect(typeof limit).toBe("function");
    await writeCap("2000");
    expect(typeof limit === "function" && limit(10)).toBe(2000);
    await writeCap(" 3000 ");
    expect(cap.current(20)).toBe(3000);
    expect(cap.raises().map(({ from, to, liveTokens }) => ({ from, to, liveTokens }))).toEqual([
      { from: 1000, to: 2000, liveTokens: 10 },
      { from: 2000, to: 3000, liveTokens: 20 }
    ]);
    expect(cap.record()).toMatchObject({ start: 1000, final: 3000 });
    expect(names()).toEqual(["token_limit_raised", "token_limit_raised"]);
  });

  it("ignores a lower value and logs it once per distinct content", async () => {
    const { cap, events } = resolver(1000);
    await writeCap("500");
    expect(cap.current(10)).toBe(1000);
    await writeCap("500\n");
    expect(cap.current(11)).toBe(1000);
    await writeCap("500");
    expect(cap.current(12)).toBe(1000);
    expect(events).toEqual([
      ["token_limit_file_ignored", { reason: "lower", content: "500", cap: 1000, file: capFile }]
    ]);
    await writeCap("900");
    cap.current(13);
    expect(events).toHaveLength(2);
    // An equal value is no raise and no complaint.
    await writeCap("1000");
    cap.current(14);
    expect(events).toHaveLength(2);
    expect(cap.raises()).toEqual([]);
  });

  it("ignores a malformed or unreadable file, logs it once, and never throws", async () => {
    const { cap, events } = resolver(1000);
    for (const content of ["abc", "1e6", "abc", "0", "x".repeat(100)]) {
      await writeCap(content);
      expect(cap.current(1)).toBe(1000);
    }
    expect(events.map(([, data]) => data.reason)).toEqual([
      "malformed",
      "malformed",
      "malformed",
      "malformed"
    ]);
    // Only the size is logged, never what the file holds.
    expect(events[0]![1]).toEqual({ reason: "malformed", size: 3, cap: 1000, file: capFile });
    expect(events.every(([, data]) => !("content" in data))).toBe(true);
    // A folder where the file should be is not a cap either.
    await rm(capFile);
    const { cap: folderCap, events: folderEvents } = resolver(1000, workspace);
    expect(folderCap.current(1)).toBe(1000);
    expect(folderEvents.map(([event]) => event)).toEqual(["token_limit_file_ignored"]);
    // A good value after the bad ones still raises.
    await writeCap("4000");
    expect(cap.current(2)).toBe(4000);
  });

  it("never logs what a malformed file holds, only its size", async () => {
    const { cap, events } = resolver(1000);
    // An invented 51-character string standing in for anything pasted into the file by mistake.
    const pasted = "token=zzQ4-invented-not-a-secret-but-shaped-like-on";
    expect(pasted).toHaveLength(51);
    await writeCap(pasted);
    expect(cap.current(1)).toBe(1000);
    expect(events).toEqual([
      ["token_limit_file_ignored", { reason: "malformed", size: 51, cap: 1000, file: capFile }]
    ]);
    expect(JSON.stringify(events)).not.toContain("zzQ4");
  });

  it("logs token_limit_near once at 80 % and once at 90 %, and re-arms both after a raise", async () => {
    const { cap, events } = resolver(1000);
    cap.current(700);
    expect(events).toEqual([]);
    cap.current(800);
    cap.current(850);
    cap.current(900);
    cap.current(990);
    expect(events).toEqual([
      ["token_limit_near", { percent: 80, cap: 1000, liveTokens: 800 }],
      ["token_limit_near", { percent: 90, cap: 1000, liveTokens: 900 }]
    ]);
    await writeCap("2000");
    cap.current(1000);
    expect(events.slice(2)).toEqual([
      ["token_limit_raised", { from: 1000, to: 2000, liveTokens: 1000 }]
    ]);
    cap.current(1850);
    expect(events.slice(3)).toEqual([
      ["token_limit_near", { percent: 80, cap: 2000, liveTokens: 1850 }],
      ["token_limit_near", { percent: 90, cap: 2000, liveTokens: 1850 }]
    ]);
    cap.current(1900);
    expect(events).toHaveLength(5);
  });

  it("decides a stop check with the cap in force, or the cassette's cap without a resolver", async () => {
    const { cap } = resolver(1000);
    expect(reachedLiveTokenCap({ liveTokens: 1000, maxLiveTokens: 1000 }, cap)).toBe(true);
    await writeCap("2000");
    expect(reachedLiveTokenCap({ liveTokens: 1000, maxLiveTokens: 1000 }, cap)).toBe(false);
    expect(reachedLiveTokenCap({ liveTokens: 1000, maxLiveTokens: 1000 }, undefined)).toBe(true);
    expect(reachedLiveTokenCap({ liveTokens: 1000, maxLiveTokens: null }, undefined)).toBe(false);
    // A refusal at the cassette is a stop taken: it stays one after the raise.
    expect(
      reachedLiveTokenCap({ liveTokens: 1000, maxLiveTokens: 2000, tokenLimitRefusals: 1 }, cap)
    ).toBe(true);
  });
});

describe("the cassette's own guard follows the resolver", () => {
  const descriptor: AiModelDescriptor = {
    providerId: "openai-codex",
    modelId: "gpt-test",
    runtime: "remote",
    capabilities: ["knowledge-graph-generation"],
    parameterCapabilities: {},
    limits: {},
    requirements: { network: true }
  };
  class Remote implements AiModelAdapter {
    public calls = 0;
    public describe() {
      return descriptor;
    }
    public canHandle() {
      return true;
    }
    public async run(request: AiTaskRequest): Promise<AiTaskResult> {
      this.calls += 1;
      return {
        taskType: request.taskType,
        output: { entities: [request.input] },
        providerId: descriptor.providerId,
        modelId: descriptor.modelId,
        runtime: "remote",
        durationMs: 5,
        inputTokens: 10,
        outputTokens: 4
      };
    }
  }
  const request = (input: string): AiTaskRequest => ({
    taskType: "knowledge-graph-generation",
    input,
    modelId: "gpt-test",
    requiredCapabilities: ["knowledge-graph-generation"],
    parameters: {},
    metadata: {}
  });

  it("refuses the call past the start cap and makes it once the file raised the cap", async () => {
    const cassette = new AiCassette({ mode: "record", directory: join(workspace, "cassette") });
    const { cap, names } = resolver(20);
    cassette.limitLiveTokens(cap.limit());
    const remote = new Remote();
    const adapter = cassette.wrap(remote);
    await adapter.run(request("a"));
    await adapter.run(request("b"));
    expect(cassette.stats()).toMatchObject({ liveTokens: 28, maxLiveTokens: 20 });
    await expect(adapter.run(request("c"))).rejects.toMatchObject({ code: "token_limit" });
    expect(remote.calls).toBe(2);
    await writeCap("100");
    await adapter.run(request("c"));
    expect(remote.calls).toBe(3);
    expect(cassette.stats()).toMatchObject({ liveTokens: 42, maxLiveTokens: 100 });
    expect(names()).toContain("token_limit_raised");
    expect(cap.raises()[0]).toMatchObject({ from: 20, to: 100, liveTokens: 28 });
  });
});
