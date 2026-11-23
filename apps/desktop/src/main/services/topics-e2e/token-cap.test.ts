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

import { tokenCapLines } from "./assertions.js";
import { harnessTokenCap } from "./token-cap.js";

/**
 * The cap of a `topics:e2e` / `firstrun:e2e` recording (D54, TCAP2), as both `run.ts` wire it: `arm` on the pass's
 * cassette, `allows` as the record retry's `allow`, `reached` in the stop check (both run.ts files, the `tokenCap`
 * lines). The cassette is the real one; only the provider is a stand-in.
 */

let workspace: string;
let capFile: string;
let writes = 0;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "memora-harness-cap-"));
  capFile = join(workspace, "cap");
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

/** Writes the cap file as an operator's `mv` does: a temporary file renamed over it. */
async function writeCap(content: string) {
  writes += 1;
  const temporary = `${capFile}.tmp-${writes}`;
  await writeFile(temporary, content);
  await rename(temporary, capFile);
}

function cap(
  mode: "record" | "replay",
  maxTokens: number | null,
  maxTokensFile: string | null = null
) {
  const events: Array<[string, Record<string, unknown>]> = [];
  let tick = 0;
  const tokenCap = harnessTokenCap({
    mode,
    maxTokens,
    maxTokensFile,
    log: (event, data) => events.push([event, data]),
    now: () => new Date(Date.UTC(2026, 10, 24, 22, 0, tick++))
  });
  return { tokenCap, events, names: () => events.map(([event]) => event) };
}

/** What `limitLiveTokens` was given, without a cassette. */
function armed(tokenCap: ReturnType<typeof harnessTokenCap>) {
  const calls: unknown[] = [];
  tokenCap.arm({ limitLiveTokens: (max) => void calls.push(max) });
  return calls;
}

describe("a harness recording without a cap file", () => {
  it("arms the cassette, retries and stops exactly as the harnesses did before (run.ts, the old expressions)", () => {
    // Before TCAP2: `if (mode === "record" && config.maxTokens !== null) cassette.limitLiveTokens(config.maxTokens)`,
    // `allow: () => maxTokens === null || liveTokens < maxTokens`, and the stop check
    // `config.maxTokens !== null && stats.liveTokens >= config.maxTokens`.
    for (const maxTokens of [null, 1, 1000]) {
      for (const mode of ["record", "replay"] as const) {
        const { tokenCap, events } = cap(mode, maxTokens);
        expect(armed(tokenCap)).toEqual(mode === "record" && maxTokens !== null ? [maxTokens] : []);
        for (const liveTokens of [0, 1, 999, 1000, 1001, 5000]) {
          expect(tokenCap.allows(liveTokens)).toBe(maxTokens === null || liveTokens < maxTokens);
          expect(tokenCap.reached({ liveTokens, maxLiveTokens: maxTokens })).toBe(
            maxTokens !== null && liveTokens >= maxTokens
          );
        }
        expect(tokenCap.file).toBeNull();
        expect(tokenCap.record()).toBeNull();
        expect(events).toEqual([]);
      }
    }
  });

  it("adds nothing to the report", () => {
    expect(tokenCapLines(undefined)).toEqual([]);
    expect(tokenCapLines(null)).toEqual([]);
  });
});

describe("a harness pass with --max-tokens-file", () => {
  it("is ignored by a replay, which has no cap (the config refuses the flag there; this is the second lock)", async () => {
    await writeCap("5000");
    const { tokenCap, events } = cap("replay", 1000, capFile);
    expect(armed(tokenCap)).toEqual([]);
    expect(tokenCap.file).toBeNull();
    expect(tokenCap.record()).toBeNull();
    expect(events).toEqual([]);
  });

  it("re-reads the file at every check: only a higher value raises the cap, each raise logged once", async () => {
    const { tokenCap, events, names } = cap("record", 1000, capFile);
    expect(tokenCap.file).toBe(capFile);
    // Missing file: the start cap holds.
    expect(tokenCap.allows(999)).toBe(true);
    expect(tokenCap.allows(1000)).toBe(false);
    expect(tokenCap.reached({ liveTokens: 1000, maxLiveTokens: 1000 })).toBe(true);
    // A lower value changes nothing and is logged once.
    await writeCap("800");
    expect(tokenCap.allows(999)).toBe(true);
    expect(tokenCap.allows(1000)).toBe(false);
    // Malformed: nothing changes, never thrown.
    await writeCap("lots");
    expect(tokenCap.allows(1000)).toBe(false);
    // A raise takes effect at the next check.
    await writeCap("3000\n");
    expect(tokenCap.allows(1000)).toBe(true);
    expect(tokenCap.reached({ liveTokens: 1000, maxLiveTokens: 3000 })).toBe(false);
    expect(tokenCap.reached({ liveTokens: 3000, maxLiveTokens: 3000 })).toBe(true);
    expect(names().filter((name) => name === "token_limit_raised")).toHaveLength(1);
    expect(events.find(([name]) => name === "token_limit_raised")?.[1]).toEqual({
      from: 1000,
      to: 3000,
      liveTokens: 1000
    });
    expect(
      events.filter(([name]) => name === "token_limit_file_ignored").map(([, data]) => data.reason)
    ).toEqual(["lower", "malformed"]);
    // The near events of the resolver, once each per cap in force.
    expect(names().filter((name) => name === "token_limit_near")).toEqual([
      "token_limit_near",
      "token_limit_near",
      "token_limit_near",
      "token_limit_near"
    ]);
    expect(tokenCap.record()).toEqual({
      file: capFile,
      start: 1000,
      final: 3000,
      capRaises: [{ at: expect.any(String), from: 1000, to: 3000, liveTokens: 1000 }]
    });
  });

  it("puts one line in the report naming the file, the caps and each raise", () => {
    expect(
      tokenCapLines({
        file: "/x/cap",
        start: 1000,
        final: 3000,
        capRaises: [{ at: "2026-11-24T22:00:00.000Z", from: 1000, to: 3000, liveTokens: 990 }]
      })
    ).toEqual([
      "- Live-token cap file /x/cap: start 1000, in force 3000; 1000 to 3000 at 990 live tokens (2026-11-24T22:00:00.000Z)."
    ]);
    expect(tokenCapLines({ file: "/x/cap", start: 5, final: 5, capRaises: [] })).toEqual([
      "- Live-token cap file /x/cap: start 5, in force 5; no raise."
    ]);
  });
});

describe("the pass's cassette armed by the harness cap", () => {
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

  it("without a file: the call past --max-tokens is refused and the stop check fires, as before", async () => {
    const cassette = new AiCassette({ mode: "record", directory: join(workspace, "cassette") });
    const { tokenCap } = cap("record", 20);
    tokenCap.arm(cassette);
    const remote = new Remote();
    const adapter = cassette.wrap(remote);
    await adapter.run(request("a"));
    await adapter.run(request("b"));
    await expect(adapter.run(request("c"))).rejects.toMatchObject({ code: "token_limit" });
    expect(remote.calls).toBe(2);
    expect(tokenCap.reached(cassette.stats())).toBe(true);
    expect(cassette.stats().maxLiveTokens).toBe(20);
  });

  it("with a file raised before the cap: the run goes on past the start cap, with no stop", async () => {
    const cassette = new AiCassette({ mode: "record", directory: join(workspace, "cassette") });
    const { tokenCap } = cap("record", 20, capFile);
    tokenCap.arm(cassette);
    const remote = new Remote();
    const adapter = cassette.wrap(remote);
    await adapter.run(request("a"));
    expect(tokenCap.reached(cassette.stats())).toBe(false);
    await writeCap("100");
    await adapter.run(request("b"));
    await adapter.run(request("c"));
    expect(remote.calls).toBe(3);
    const stats = cassette.stats();
    expect(stats).toMatchObject({ liveTokens: 42, maxLiveTokens: 100 });
    expect(tokenCap.reached(stats)).toBe(false);
    expect(tokenCap.allows(stats.liveTokens)).toBe(true);
    expect(tokenCap.record()?.capRaises).toEqual([
      { at: expect.any(String), from: 20, to: 100, liveTokens: 14 }
    ]);
  });

  it("a call the cassette refused at the cap is a stop already taken: a later raise does not undo it", async () => {
    const cassette = new AiCassette({ mode: "record", directory: join(workspace, "cassette") });
    const { tokenCap } = cap("record", 20, capFile);
    tokenCap.arm(cassette);
    const adapter = cassette.wrap(new Remote());
    await adapter.run(request("a"));
    await adapter.run(request("b"));
    await expect(adapter.run(request("c"))).rejects.toMatchObject({ code: "token_limit" });
    await writeCap("100");
    const stats = cassette.stats();
    expect(stats.maxLiveTokens).toBe(100);
    expect(tokenCap.reached(stats)).toBe(true);
  });
});
