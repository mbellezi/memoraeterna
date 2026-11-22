import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LocalModelSeedError } from "@app/ai";

import { readSoakPlan } from "../../apps/desktop/src/main/services/dev/soak-plan.js";
import {
  defaultSecondSourceKey,
  firstRunModels
} from "../../apps/desktop/src/main/services/firstrun-e2e/config.js";
import {
  assertModelsSeeded,
  captureStep,
  cassetteMisses,
  fakeRemotePlan,
  formatByTask,
  firstRunModelIds,
  firstRunRankerEnv,
  firstRunRankerState,
  followSystemTheme,
  journeyEnvironment,
  journeysWriterConfigId,
  secondSourceKey,
  launchKnobs,
  launchMissFailure,
  missesWrittenSince,
  missFileTimes,
  prepareCassette,
  runCassetteDir,
  setTheme,
  stepFailures,
  unsettledNotes,
  unsettledSentence,
  waitForDatabase,
  type MemoraSession
} from "./app.js";
import {
  collectInPage,
  readDrawnTheme,
  settleInPage,
  settleStillInPage,
  stillQuietMs,
  type StillOutcome
} from "./contrast.js";
import { repositoryRoot } from "./profile.js";

describe("journeyEnvironment", () => {
  it("drops inherited MEMORA_ knobs and Electron overrides, keeps the rest and the sidecar root", () => {
    const env = journeyEnvironment(
      {
        PATH: "/bin",
        HOME: "/home/x",
        MEMORA_SOAK: "scripts/soak/plan.json",
        MEMORA_AI_CASSETTE_LOCAL_MISSES: "live",
        MEMORA_POSTGRES_SIDECAR_ROOT: "/vendor/sidecars",
        ELECTRON_RUN_AS_NODE: "1",
        ELECTRON_RENDERER_URL: "http://localhost:5173",
        UNSET: undefined
      },
      { MEMORA_USER_DATA_DIR: "/scratch/p", MEMORA_IPC_TRACE: "1" }
    );
    expect(env).toEqual({
      PATH: "/bin",
      HOME: "/home/x",
      MEMORA_POSTGRES_SIDECAR_ROOT: "/vendor/sidecars",
      MEMORA_USER_DATA_DIR: "/scratch/p",
      MEMORA_IPC_TRACE: "1"
    });
  });

  it("refuses the knobs a journey never sets, and takes the harness's own unchecked", () => {
    expect(() => journeyEnvironment({}, { MEMORA_AI_CASSETTE_LOCAL_MISSES: "live" })).toThrow();
    expect(
      journeyEnvironment(
        { PATH: "/bin" },
        { A: "journey" },
        { A: "harness", MEMORA_AI_CASSETTE_LOCAL_MISSES: "live" }
      )
    ).toEqual({ PATH: "/bin", A: "journey", MEMORA_AI_CASSETTE_LOCAL_MISSES: "live" });
    expect(() => journeyEnvironment({}, { MEMORA_ALLOW_DEFAULT_PROFILE_UPGRADE: "1" })).toThrow();
  });

  it("never hands the record knobs or the credential file's path to the app", () => {
    const env = journeyEnvironment(
      {
        PATH: "/bin",
        MEMORA_JOURNEYS_RECORD: "1",
        MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE: "/secure/codex.json",
        MEMORA_JOURNEYS_CASSETTE: "journeys-f5"
      },
      { MEMORA_AI_CASSETTE: "record" }
    );
    expect(env).toEqual({ PATH: "/bin", MEMORA_AI_CASSETTE: "record" });
  });
});

describe("launchKnobs", () => {
  const base = {
    userDataDir: "/repo/.cache/f5/scratch/journeys/r/profiles/j1",
    repoRoot: "/repo",
    seedDir: "/repo/.cache/models",
    window: "background" as const
  };
  const always = {
    MEMORA_USER_DATA_DIR: base.userDataDir,
    MEMORA_WORKSPACE_ROOT: "/repo",
    MEMORA_IPC_TRACE: "1",
    MEMORA_WINDOW_BACKGROUND: "1",
    MEMORA_DEV_BACKGROUND: "1",
    MEMORA_LOCAL_MODEL_SEED_DIR: "/repo/.cache/models",
    NODE_ENV: "production"
  };
  const take = "/repo/.cache/f5/scratch/journeys/r/cassettes/journeys-f5";

  it("replays the run's copy of the cassette, a miss on a local model running live only in a fill pass", () => {
    expect(
      launchKnobs({ ...base, cassette: { mode: "replay", dir: take }, fakeRemote: null })
    ).toEqual({
      ...always,
      MEMORA_AI_CASSETTE: "replay",
      MEMORA_AI_CASSETTE_DIR: take,
      MEMORA_RELATIONS_DRAIN: "1",
      MEMORA_TOPIC_NAMING_DRAIN: "1"
    });
    expect(
      launchKnobs({
        ...base,
        cassette: { mode: "replay", dir: take },
        fakeRemote: null,
        localMissesLive: true
      })
    ).toEqual({
      ...always,
      MEMORA_AI_CASSETTE: "replay",
      MEMORA_AI_CASSETTE_DIR: take,
      MEMORA_RELATIONS_DRAIN: "1",
      MEMORA_TOPIC_NAMING_DRAIN: "1",
      MEMORA_AI_CASSETTE_LOCAL_MISSES: "live"
    });
    expect(
      launchKnobs({
        ...base,
        cassette: { mode: "record", dir: take },
        fakeRemote: null,
        localMissesLive: true
      })
    ).not.toHaveProperty("MEMORA_AI_CASSETTE_LOCAL_MISSES");
  });

  it("records on the run's copy in a record launch, with the catalog headers off as in a replay", () => {
    expect(
      launchKnobs({ ...base, cassette: { mode: "record", dir: take }, fakeRemote: null })
    ).toEqual({
      ...always,
      MEMORA_AI_CASSETTE: "record",
      MEMORA_AI_CASSETTE_DIR: take,
      MEMORA_RELATIONS_DRAIN: "1",
      MEMORA_TOPIC_NAMING_DRAIN: "1",
      MEMORA_CATALOG_HEADERS: "off"
    });
  });

  it("opens the window in the background unless the run asks for the front", () => {
    const front = launchKnobs({ ...base, window: "front", cassette: null, fakeRemote: null });
    expect(front).not.toHaveProperty("MEMORA_WINDOW_BACKGROUND");
    expect(front).toMatchObject({ MEMORA_DEV_BACKGROUND: "1" });
    expect(launchKnobs({ ...base, cassette: null, fakeRemote: null })).toMatchObject({
      MEMORA_WINDOW_BACKGROUND: "1"
    });
  });

  it("starts the fake remote on the run folder with no cassette", () => {
    expect(
      launchKnobs({
        ...base,
        cassette: null,
        fakeRemote: { plan: fakeRemotePlan, dataRoot: "/repo/.cache/f5/scratch/journeys/r" }
      })
    ).toEqual({
      ...always,
      MEMORA_FAKE_REMOTE: fakeRemotePlan,
      MEMORA_SOAK_PROFILE: "journeys",
      MEMORA_SOAK_DATA_ROOT: "/repo/.cache/f5/scratch/journeys/r"
    });
  });
});

describe("the run's copy of a cassette", () => {
  it("is <run>/cassettes/<name>, never a path", () => {
    const run = { scratchDir: "/repo/.cache/f5/scratch/journeys/r" };
    expect(runCassetteDir(run, "journeys-f5")).toBe(`${run.scratchDir}/cassettes/journeys-f5`);
    expect(() => runCassetteDir(run, "../journeys-f5")).toThrow(/Not a cassette name/);
  });
});

describe("prepareCassette", () => {
  const runIn = async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "memora-prepare-cassette-"));
    return { repoRoot, scratchDir: join(repoRoot, "scratch"), phase: "f6" };
  };

  it("refuses a replay of a cassette that was never recorded, naming the folder and how to record it", async () => {
    const run = await runIn();
    try {
      await expect(prepareCassette(run, "journeys-f6", false)).rejects.toThrow(
        `No cassette at ${join(run.repoRoot, ".cache", "topics", "cassettes", "journeys-f6")}: a replay needs a recorded one (record journeys-f6 first`
      );
    } finally {
      await rm(run.repoRoot, { recursive: true, force: true });
    }
  });

  it("starts a record run's take empty when its name has no source yet, and never writes the source", async () => {
    const run = await runIn();
    try {
      const take = await prepareCassette(run, "journeys-f6", true);
      expect(take).toBe(runCassetteDir(run, "journeys-f6"));
      expect(existsSync(take)).toBe(true);
      expect(existsSync(join(take, "cassette.json"))).toBe(false);
      expect(existsSync(join(run.repoRoot, ".cache"))).toBe(false);
      // A second launch of the same run finds the take it has.
      expect(await prepareCassette(run, "journeys-f6", true)).toBe(take);
    } finally {
      await rm(run.repoRoot, { recursive: true, force: true });
    }
  });
});

describe("cassetteMisses", () => {
  it("counts a run's misses per task type without reading their content further", async () => {
    const dir = await mkdtemp(join(tmpdir(), "journeys-cassette-"));
    try {
      expect(await cassetteMisses(dir)).toEqual({ total: 0, byTask: {} });
      await mkdir(join(dir, "misses"));
      await writeFile(join(dir, "misses", "a.json"), JSON.stringify({ taskType: "embedding" }));
      await writeFile(join(dir, "misses", "b.json"), JSON.stringify({ taskType: "embedding" }));
      await writeFile(join(dir, "misses", "c.json"), "not json");
      expect(await cassetteMisses(dir)).toEqual({
        total: 3,
        byTask: { embedding: 2, unknown: 1 }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the cassette misses of one launch", () => {
  it("are the miss files written since the launch: new ones and ones written again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "journeys-launch-misses-"));
    try {
      expect((await missFileTimes(dir)).size).toBe(0);
      await mkdir(join(dir, "misses"));
      const miss = (name: string, taskType: string) =>
        writeFile(join(dir, "misses", name), JSON.stringify({ taskType }));
      await miss("earlier.json", "embedding");
      await miss("again.json", "structured-output");
      await writeFile(join(dir, "misses", "notes.txt"), "not a miss");
      const before = await missFileTimes(dir);
      expect([...before.keys()].sort()).toEqual(["again.json", "earlier.json"]);
      // The same request missed again rewrites its file (the cassette names a miss by its key).
      const later = new Date(Date.now() + 5_000);
      await miss("again.json", "structured-output");
      await utimes(join(dir, "misses", "again.json"), later, later);
      await miss("new.json", "text-generation");
      const written = missesWrittenSince(before, await missFileTimes(dir));
      expect(written).toEqual(["again.json", "new.json"]);
      expect(await cassetteMisses(dir, written)).toEqual({
        total: 2,
        byTask: { "structured-output": 1, "text-generation": 1 }
      });
      expect(missesWrittenSince(before, before)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("fail the launch naming each task type, and none fails a clean launch", () => {
    expect(launchMissFailure("j4", { total: 0, byTask: {} })).toBeNull();
    expect(
      launchMissFailure("j4", { total: 3, byTask: { "text-generation": 1, embedding: 2 } })
    ).toBe(
      "The j4 launch missed 3 cassette calls (embedding 2, text-generation 1): the cassette " +
        "does not hold them; record them (the record run of support/record.ts)"
    );
    expect(formatByTask({})).toBe("");
  });
});

describe("the fake remote plan", () => {
  it("is a valid soak plan whose journeys profile injects no fault", () => {
    const { profile } = readSoakPlan(join(repositoryRoot, fakeRemotePlan), "journeys");
    for (const side of [profile.remote!.openAiCompatible, profile.remote!.codexWire]) {
      expect(Object.values(side.faults.rates).every((rate) => rate === 0)).toBe(true);
      expect(side.faults.windows).toEqual([]);
      expect(side.faults.forced).toEqual([]);
      expect(side.latency.fit).toBeNull();
    }
  });
});

describe("the first-run models a journey installs", () => {
  it("are the first-run harness's: the embedder and the ranker, MLX where MLX runs", () => {
    expect(firstRunModelIds({ platform: "darwin", arch: "arm64" })).toEqual({
      embedding: firstRunModels.embedding,
      ranker: firstRunModels.rankerMlx
    });
    expect(firstRunModelIds({ platform: "linux", arch: "x64" })).toEqual({
      embedding: firstRunModels.embedding,
      ranker: firstRunModels.rankerGguf
    });
  });

  it("are refused before any launch unless the seed folder holds every pinned file", async () => {
    // The app would download a file the seed lacks from the model host.
    const seed = await mkdtemp(join(tmpdir(), "journeys-seed-"));
    try {
      const { embedding, ranker } = firstRunModelIds();
      await expect(assertModelsSeeded(seed)).rejects.toThrow(
        new RegExp(`cannot install ${embedding}.*never downloads a model`, "u")
      );
      const checked: string[] = [];
      await assertModelsSeeded(seed, undefined, async (entry) => {
        checked.push(entry.id);
      });
      expect(checked).toEqual([embedding, ranker]);
      await expect(
        assertModelsSeeded(seed, undefined, async (entry) => {
          if (entry.id === ranker) throw new LocalModelSeedError("seed_incomplete", "missing");
        })
      ).rejects.toThrow(new RegExp(`cannot install ${ranker}`, "u"));
    } finally {
      await rm(seed, { recursive: true, force: true });
    }
  });
});

describe("the first-run ranker a journey waits for", () => {
  const { ranker } = firstRunModelIds();
  const listed = (status: string, capabilities: string[] = [], lastError: string | null = null) => [
    { catalogId: "other", status: "ready", capabilities: ["reranking"], lastError: null },
    { catalogId: ranker, status, capabilities, lastError }
  ];

  it("is installed at launch by the DEV knob, because the cassette turns the app's own install off", () => {
    expect(firstRunRankerEnv()).toEqual({ MEMORA_LOCAL_MODEL_INSTALL: ranker });
  });

  it("is ready only when installed and validated for reranking", () => {
    expect(firstRunRankerState([])).toBeNull();
    expect(firstRunRankerState(listed("installing"))).toBeNull();
    expect(firstRunRankerState(listed("ready", ["embedding"]))).toBeNull();
    expect(firstRunRankerState(listed("ready", ["reranking"]))).toBe("ready");
  });

  it("stops the wait with the install's error when it failed", () => {
    expect(() => firstRunRankerState(listed("failed", [], "bad checksum"))).toThrow(
      new RegExp(`${ranker} failed: bad checksum`, "u")
    );
  });
});

describe("waitForDatabase", () => {
  const pageWith = (status: { state: string; error?: string }) => ({
    waitForFunction: async () => undefined,
    evaluate: async () => status
  });

  it("returns once the database is ready", async () => {
    await expect(waitForDatabase(pageWith({ state: "ready" }) as never, 1_000)).resolves.toBe(
      undefined
    );
  });

  it("names the reason of a failed start (the product's redacted status.error), never a credential", async () => {
    const page = pageWith({
      state: "failed",
      error:
        "Error decrypting string. connect postgresql://memora_app:made-up-secret@127.0.0.1:5432/memora_app"
    });
    const error = await waitForDatabase(page as never, 1_000).catch((reason: Error) => reason);
    expect((error as Error).message).toMatch(
      /^The profile's database failed to start: Error decrypting/u
    );
    expect((error as Error).message).not.toContain("made-up-secret");
  });

  it("still fails with a plain message when the status carries no error", async () => {
    await expect(waitForDatabase(pageWith({ state: "failed" }) as never, 1_000)).rejects.toThrow(
      /^The profile's database failed to start$/u
    );
  });
});

// A page for `setTheme` and `captureStep`. `drawnAfter`: how many readings of the drawn theme pass
// before the page follows the scheme (the renderer moves its class in an effect after the media query
// flips); Infinity never follows. `still`: how the wait for still colours ends.
const setThemeFake = (options: { drawnAfter?: number; still?: StillOutcome } = {}) => {
  const calls: string[] = [];
  let scheme = "light";
  let readings = 0;
  const session = {
    electronApp: {
      evaluate: async (_run: unknown, theme: string) => calls.push(`native ${theme}`)
    },
    page: {
      emulateMedia: async (input: { colorScheme: string }) => {
        scheme = input.colorScheme;
        readings = 0;
        calls.push(`emulate ${input.colorScheme}`);
      },
      waitForFunction: async (_check: unknown, dark: boolean) => calls.push(`wait dark=${dark}`),
      screenshot: async () => calls.push("screenshot"),
      evaluate: async (run: unknown, input: unknown) => {
        if (run === readDrawnTheme) {
          readings += 1;
          const drawn = readings > (options.drawnAfter ?? 0) ? scheme : "dark";
          calls.push(`drawn ${drawn}`);
          return drawn;
        }
        if (run === settleStillInPage) {
          calls.push(`still ${JSON.stringify(input)}`);
          return options.still ?? { still: true, running: 0, waitedMs: 150 };
        }
        if (run === settleInPage) {
          calls.push(`settle ${String(input)}`);
          return 0;
        }
        if (run === collectInPage) return [];
        return undefined;
      }
    }
  };
  return { calls, session };
};

describe("setTheme", () => {
  const fakeSession = setThemeFake;
  const quiet = `still ${JSON.stringify({ quietMs: stillQuietMs, timeoutMs: 3_000 })}`;

  it("emulates the colour scheme on the page, because the native theme alone does not reach a window shown inactive", async () => {
    const { calls, session } = fakeSession();
    await setTheme(session as never, "dark");
    expect(calls).toEqual([
      "native dark",
      "emulate dark",
      "wait dark=true",
      "drawn dark",
      "settle 2000",
      quiet
    ]);
    calls.length = 0;
    await setTheme(session as never, "light");
    expect(calls.slice(0, 3)).toEqual(["native light", "emulate light", "wait dark=false"]);
  });

  it("waits for the page to be drawn in the theme, then for every finite animation, then for still colours", async () => {
    // The old switch settled as soon as the query flipped: the class (and the 120 ms transitions it
    // starts) moved later, so the screenshot caught a colour half way between the themes.
    const { calls, session } = fakeSession({ drawnAfter: 2 });
    const result = await setTheme(session as never, "light");
    expect(calls).toEqual([
      "native light",
      "emulate light",
      "wait dark=false",
      "drawn dark",
      "drawn dark",
      "drawn light",
      // Every finite transition or animation running then ends (a chevron, a switch thumb), as before.
      "settle 2000",
      quiet
    ]);
    expect(result).toEqual({ drawn: "light", still: true, running: 0, waitedMs: 150 });
  });

  it("stops waiting for a page that never follows the scheme and says where it is drawn", async () => {
    const { calls, session } = fakeSession({ drawnAfter: Infinity });
    const started = Date.now();
    const result = await setTheme(session as never, "light", { drawnWithinMs: 200 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result.drawn).toBe("dark");
    // The colours are still waited for: the capture of a mismatch is still a clean picture.
    expect(calls.at(-1)).toBe(quiet);
  });
});

describe("captureStep", () => {
  const sessionIn = async (session: { page: unknown; electronApp: unknown }) => {
    const evidenceDir = await mkdtemp(join(tmpdir(), "journeys-capture-"));
    return { ...session, run: { evidenceDir } } as unknown as MemoraSession;
  };

  it("takes each screenshot only after the page is drawn in its theme and its colours are still", async () => {
    const { calls, session } = setThemeFake();
    const memora = await sessionIn(session);
    try {
      const record = await captureStep(memora, "spec", 1, "home");
      const order = calls.filter((call) => /^(emulate|drawn|settle|still|screenshot)/u.test(call));
      // After each screenshot the scan settles again and reads the drawn theme (`drawnTheme`).
      expect(order).toEqual([
        "emulate light",
        "drawn light",
        "settle 2000",
        expect.stringMatching(/^still /u),
        "screenshot",
        "settle 2000",
        "drawn light",
        "emulate dark",
        "drawn dark",
        "settle 2000",
        expect.stringMatching(/^still /u),
        "screenshot",
        "settle 2000",
        "drawn dark"
      ]);
      expect(record.unsettled).toBeUndefined();
      expect(stepFailures(record)).toEqual([]);
    } finally {
      await rm(memora.run.evidenceDir, { recursive: true, force: true });
    }
  });

  it("names a step by its number, padded, or by the label of a step added after one", async () => {
    const { session } = setThemeFake();
    const memora = await sessionIn(session);
    try {
      const numbered = await captureStep(memora, "spec", 5, "first note", ["dark"]);
      expect(numbered.screenshots[0]).toMatch(/[/\\]spec[/\\]05-first-note-dark\.png$/u);
      const added = await captureStep(memora, "spec", "05b", "fold open", ["dark"]);
      expect(added.screenshots[0]).toMatch(/[/\\]spec[/\\]05b-fold-open-dark\.png$/u);
    } finally {
      await rm(memora.run.evidenceDir, { recursive: true, force: true });
    }
  });

  it("records a theme whose colours were still moving at the deadline, and still takes its screenshot", async () => {
    const { calls, session } = setThemeFake({
      still: { still: false, running: 2, waitedMs: 3_004.4 }
    });
    const memora = await sessionIn(session);
    try {
      const record = await captureStep(memora, "spec", 2, "map", ["dark"]);
      expect(calls.filter((call) => call === "screenshot")).toHaveLength(1);
      expect(record.unsettled).toEqual({
        dark: "colours still moving after 3004 ms (2 finite transitions or animations running)"
      });
      // The X12 verdict is the scan's, as before: a moving colour there is unverifiable, never a pass.
      expect(stepFailures(record)).toEqual([]);
    } finally {
      await rm(memora.run.evidenceDir, { recursive: true, force: true });
    }
  });
});

describe("the deadline sentences of a capture", () => {
  it("says the last colours were not painted yet when nothing ran at the deadline", () => {
    expect(unsettledSentence({ running: 0, waitedMs: 3_000.2 })).toBe(
      "the last colours were not painted yet after 3000 ms (a transition ended at the deadline and no frame was drawn since)"
    );
    expect(unsettledSentence({ running: 3, waitedMs: 2_999.6 })).toBe(
      "colours still moving after 3000 ms (3 finite transitions or animations running)"
    );
  });

  it("names each theme's sentence with its step, light first, and nothing for a still capture", () => {
    expect(unsettledNotes({ step: "home" })).toEqual([]);
    expect(unsettledNotes({ step: "home", unsettled: { dark: "d", light: "l" } })).toEqual([
      "home light: l",
      "home dark: d"
    ]);
  });
});

describe("followSystemTheme", () => {
  // `followsFrom`: the number of settings saves after which the page follows the scheme (the renderer
  // drops the changes announced before it loaded its settings); Infinity never follows.
  const fakeSession = (follows: boolean, followsFrom = 1) => {
    const calls: string[] = [];
    let scheme = "light";
    let saves = 0;
    const session = {
      electronApp: { evaluate: async () => undefined },
      page: {
        emulateMedia: async (options: { colorScheme: string }) => {
          scheme = options.colorScheme;
        },
        waitForFunction: async () => undefined,
        evaluate: async (run: unknown, input: unknown) => {
          if (run === readDrawnTheme) return follows && saves >= followsFrom ? scheme : "dark";
          if (run === settleStillInPage) return { still: true, running: 0, waitedMs: 0 };
          const call = input as { path?: string; args?: unknown[] };
          if (call?.path) {
            saves += 1;
            calls.push(`${call.path} ${JSON.stringify(call.args)}`);
          }
          return undefined;
        }
      }
    };
    return { calls, session };
  };

  it("asks again with a real change when the first one was announced before the renderer listened", async () => {
    const { calls, session } = fakeSession(true, 2);
    await followSystemTheme(session as never, 5_000, 150);
    expect(calls).toEqual([
      'settings.updateApp [{"themeMode":"system"}]',
      'settings.updateApp [{"themeMode":"light"}]',
      'settings.updateApp [{"themeMode":"system"}]'
    ]);
  });

  it("sets the app's theme to follow the system, explicitly, and proves both schemes reach the page", async () => {
    const { calls, session } = fakeSession(true);
    await followSystemTheme(session as never);
    expect(calls).toEqual(['settings.updateApp [{"themeMode":"system"}]']);
  });

  it("stops when the page stays dark after a light switch (the default would have decided it)", async () => {
    const { session } = fakeSession(false);
    await expect(followSystemTheme(session as never, 300)).rejects.toThrow(
      /did not follow the colour scheme to light: it is drawn dark/u
    );
  });
});

describe("stepFailures", () => {
  const scan = (drawnTheme: "light" | "dark" | undefined, failures: unknown[] = []) => ({
    checked: 3,
    failures,
    unverifiable: [],
    drawnTheme
  });

  it("fails a scan labelled light that was drawn dark, and passes scans drawn as asked", () => {
    expect(
      stepFailures({
        step: "home",
        contrast: { light: scan("light"), dark: scan("dark") }
      } as never)
    ).toEqual([]);
    const failures = stepFailures({
      step: "home",
      contrast: { light: scan("dark"), dark: scan("dark") }
    } as never);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/^home light: the page was drawn in dark, not light/u);
  });

  it("names every contrast finding with its step, theme and ratio", () => {
    const failures = stepFailures({
      step: "explore",
      contrast: {
        light: scan("light"),
        dark: scan("dark", [{ text: "Fontes", ratio: 1.2, required: 3 }])
      }
    } as never);
    expect(failures).toEqual(['explore dark: "Fontes" 1.2:1 < 3:1']);
  });
});

describe("journeysWriterConfigId", () => {
  it("reads BASE-J's Codex writer from base-j.json, and refuses a record that names none", async () => {
    const dir = await mkdtemp(join(tmpdir(), "journeys-writer-"));
    try {
      await writeFile(
        join(dir, "base-j.json"),
        JSON.stringify({ writer: { providerConfigId: "7f6c0f3e-1111-4222-8333-444455556666" } })
      );
      expect(await journeysWriterConfigId(dir)).toBe("7f6c0f3e-1111-4222-8333-444455556666");
      await writeFile(join(dir, "base-j.json"), JSON.stringify({ writer: {} }));
      await expect(journeysWriterConfigId(dir)).rejects.toThrow(/names no writer configuration/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the second source J0 checks", () => {
  it("is FR2's second source", () => {
    expect(secondSourceKey).toBe(defaultSecondSourceKey);
  });
});
