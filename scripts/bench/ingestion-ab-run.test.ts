import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWindowPrompt } from "../golden/graph-window-fixtures.ts";
import { ArmRunnerError, abFolder, armFolderName } from "./ingestion-ab-arm-runner.ts";
import { armFactsFixture, type ArmShape } from "./ingestion-ab-fixtures.ts";
import { PanelInputError } from "./ingestion-ab-panel.ts";
import { armSpecs, type ArmName } from "./ingestion-ab-registration.ts";
import {
  buildArmReport,
  gitCommitHasLanes,
  gitCommitHasLevers,
  initRun,
  loadEvidence,
  parseRound,
  readPanelRounds,
  renderArmMarkdown,
  retryFlags,
  roundId,
  writeArmReport,
  writeFinalReport,
  writePanelRound,
  writePanelVerdict
} from "./ingestion-ab-run.ts";
import { ArmInputError } from "./ingestion-ab-validity.ts";

// A real file tree per test: 2.9 s for the file alone (0.34 s the longest test); the default five
// seconds failed two of them under load 100.
vi.setConfig({ testTimeout: 30_000 });

// The three pipeline tests below build 30-source fixtures many times: slow under a loaded machine, never wrong.
const slow = 60_000;

const commit = "9207f945".padEnd(40, "1");
const helper = "20153469".padEnd(64, "b");
const run = "ab-pipeline";
let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-ab-run-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const lever = (extra: Filing = {}): Filing => ({
  graph: (chunks) => Math.ceil(chunks / 3),
  summaryCalls: 1,
  ...extra
});

const entityJson = (key: string) => ({
  key,
  type: "Concept",
  identityDescription: "A concept.",
  canonicalName: key,
  aliases: [],
  confidence: 0.9,
  evidenceChunkIds: ["c1"]
});

/** A cassette whose first extraction answers match the arm's succeeded first calls; some kept only by salvage. */
async function writeCassette(
  directory: string,
  firstAnswers: number,
  salvageKept: number,
  windowed = false
) {
  await mkdir(join(directory, "entries", "00"), { recursive: true });
  await writeFile(
    join(directory, "cassette.json"),
    JSON.stringify({
      format: "memora-ai-cassette",
      version: 1,
      createdAt: "2026-11-23T20:00:00.000Z"
    })
  );
  for (let index = 0; index < firstAnswers; index += 1) {
    const key = index.toString(16).padStart(64, "0");
    const salvaged = index < salvageKept;
    const output = salvaged
      ? {
          entities: [entityJson("e1")],
          relations: [
            {
              subjectEntityKey: "e1",
              predicate: "relates_to",
              displayLabel: "Relates to",
              definition: "A relation.",
              objectEntityKey: "ghost",
              confidence: 0.8,
              evidenceChunkIds: ["c1"]
            }
          ]
        }
      : { entities: [entityJson("e1")], relations: [] };
    await writeFile(
      join(directory, "entries", "00", `${key}.json`),
      JSON.stringify({
        format: "memora-ai-cassette-entry",
        version: 1,
        key,
        taskType: "knowledge-graph-generation",
        request: {
          input: windowed
            ? renderWindowPrompt(["c1"], ` #${index}`)
            : `Extract knowledge graph elements only from the source excerpts below.\n` +
              `The only allowed evidence aliases in this batch are: ["c1"]. Never output any other alias. #${index}`
        },
        responses: [{ output: JSON.stringify(output) }]
      })
    );
  }
}

interface Filing extends ArmShape {
  attempt?: 1 | 2;
  salvageKept?: number;
  cap?: number;
  capDoubled?: boolean;
}

/** Files an arm the way the runner and the export leave it under the run folder. */
async function fileArm(arm: ArmName, filing: Filing = {}) {
  const attempt = filing.attempt ?? 1;
  const folderName = armFolderName(arm, attempt);
  const folder = join(abFolder(root, run), folderName);
  const cap = filing.cap ?? armSpecs[arm].maxLiveTokens;
  const facts = armFactsFixture(arm, filing, {
    attempt,
    cap,
    ...(filing.capDoubled ? { capDoubled: true } : {})
  });
  await mkdir(folder, { recursive: true });
  const cassette = `.cache/f6/ab/${run}/${folderName}/cassette`;
  await writeFile(
    join(folder, "arm.json"),
    JSON.stringify({
      format: "memora-ab-arm",
      version: 1,
      run,
      arm,
      attempt,
      capDoubled: filing.capDoubled ?? false,
      commit,
      root,
      profile: join(root, ".cache", "f6", "scratch", "ab", run, folderName),
      env: { MEMORA_AI_CASSETTE: "record" },
      cap,
      graphWindow: armSpecs[arm].graphWindow,
      cassette,
      ca1: arm === "A1" ? null : `.cache/f6/ab/${run}/A1/cassette`,
      helperSha256: helper,
      attestations: { rankerValidated: true, credentialSynced: true },
      cumulativeBefore: 0,
      cumulativeStopTokens: 3_500_000,
      startedAt: "2026-11-23T23:00:00.000Z",
      finishedAt: "2026-11-24T00:00:00.000Z",
      exitCode: 0,
      summary: "golden-summary.json"
    })
  );
  await writeFile(join(folder, "golden-summary.json"), JSON.stringify(facts.summary));
  await writeFile(join(folder, "export.json"), JSON.stringify(facts.export));
  if (facts.log) await writeFile(join(folder, "app.log"), facts.log);
  const first = facts.export.calls.filter(
    (call) =>
      call.operation === "graph_source_chunks" && !call.isRepair && call.status === "succeeded"
  ).length;
  await writeCassette(
    join(root, cassette),
    first,
    filing.salvageKept ?? 0,
    armSpecs[arm].graphWindow !== "off"
  );
  return folder;
}

/** O1's report for a recorded golden-small run with no floor pair: 0.85 and a no-lever R30 of 27.4. */
const o1NoPair = {
  floor: { threshold: 0.85, preEstimate: null },
  toRecord: { floor: "0.85 (O1 found no pair)" },
  dryRun: {
    r30: 27.1,
    e2Reading: { value: 27.4 },
    named:
      "no-lever R30 of a recorded golden-small run (pin extraction; ref-summary.json, started 2026-11-16T06:54:41.531Z), not an arm"
  }
};
const hasLevers = async () => true;

async function init() {
  return initRun({
    root,
    run,
    commit,
    helperSha256: helper,
    o1: o1NoPair,
    commitHasLevers: hasLevers,
    commitHasLanes: hasLevers,
    now: () => new Date("2026-11-23T19:00:00.000Z")
  });
}

/** Judges that answer every page the same way, from the round's key. */
async function answerFiles(round: string, answerFor: (arm: string, item: string) => string) {
  const key = JSON.parse(
    await readFile(join(abFolder(root, run), "panel", round, "key.json"), "utf8")
  ) as { key: Array<{ page: number; item: string; arm: string }> };
  const files: string[] = [];
  for (const judge of ["j1", "j2", "j3"]) {
    const file = join(root, `${judge}.json`);
    await writeFile(
      file,
      JSON.stringify({
        judge,
        answers: Object.fromEntries(
          key.key.map((entry) => [String(entry.page), answerFor(entry.arm, entry.item)])
        )
      })
    );
    files.push(file);
  }
  return files;
}

describe("initRun", () => {
  it("writes the build commit, the helper, the floor threshold and the dry run once, before the first arm", async () => {
    const record = await init();
    expect(record).toMatchObject({
      commit,
      helperSha256: helper,
      floorThreshold: 0.85,
      noLeverDryRun: 27.4,
      cumulativeStopTokens: 3_500_000
    });
    expect(JSON.parse(await readFile(join(abFolder(root, run), "run.json"), "utf8"))).toEqual(
      record
    );
    await expect(init()).rejects.toThrow(/already has a run\.json/);
  });

  it("takes the floor threshold and the dry run from O1's report, checked against the registered formula", async () => {
    const o1 = {
      floor: { threshold: 0.7933, preEstimate: 0.8433, pair: { earlier: "r1", later: "r2" } },
      toRecord: { floor: "floor pre-estimate: 0.8433 between r1 and r2" },
      dryRun: o1NoPair.dryRun
    };
    const record = await initRun({
      root,
      run,
      commit,
      helperSha256: helper,
      o1,
      commitHasLevers: hasLevers,
      commitHasLanes: hasLevers
    });
    expect(record).toMatchObject({
      floorThreshold: 0.7933,
      noLeverDryRun: 27.4,
      noLeverSource: expect.stringContaining("ref-summary.json")
    });
    expect(record.floorSource).toContain("0.8433");
  });

  it("refuses a typed threshold, a threshold that is not the formula's, and a dry run that is not O1's", async () => {
    const give = (extra: object) =>
      initRun({
        root,
        run: "z",
        commit,
        helperSha256: helper,
        commitHasLevers: hasLevers,
        commitHasLanes: hasLevers,
        ...extra
      });
    // No O1: only the registered 0.85, and no dry run.
    await expect(give({ floorThreshold: 0.5 })).rejects.toThrow(
      /other than the registered 0\.85 needs --o1-report/
    );
    const bare = await give({ run: "bare" });
    expect(bare).toMatchObject({ floorThreshold: 0.85, noLeverDryRun: null, noLeverSource: null });
    expect(bare.floorSource).toContain("no O1 report was given");
    // With O1: the threshold is the formula's for its pre-estimate, with its pair.
    const wrong = {
      ...o1NoPair,
      floor: { threshold: 0.5, preEstimate: 0.84, pair: { earlier: "a", later: "b" } }
    };
    await expect(give({ o1: wrong })).rejects.toThrow(/not the registered formula's 0\.7900/);
    const unpaired = { ...o1NoPair, floor: { threshold: 0.79, preEstimate: 0.84 } };
    await expect(give({ o1: unpaired })).rejects.toThrow(/names no recorded pair/);
    await expect(give({ o1: o1NoPair, floorThreshold: 0.7 })).rejects.toThrow(
      /is not O1's 0\.85: the threshold is O1's, never typed/
    );
    await expect(
      initRun({ root, run: "x", commit: "abc", helperSha256: helper, floorThreshold: 0.85 })
    ).rejects.toThrow(/40-character build commit/);
    await expect(
      initRun({
        root,
        run: "y",
        commit,
        helperSha256: "short",
        floorThreshold: 0.85,
        commitHasLevers: hasLevers,
        commitHasLanes: hasLevers
      })
    ).rejects.toThrow();
  });

  it("refuses a build commit whose tree lacks T183's levers: every lever arm would run as a control", async () => {
    await expect(
      initRun({ root, run: "w", commit, helperSha256: helper, commitHasLevers: async () => false })
    ).rejects.toThrow(
      /does not hold apps\/desktop\/src\/main\/config\/ingestion-levers\.ts naming MEMORA_GRAPH_WINDOW/
    );
  });

  it("refuses a build commit whose tree lacks the golden record's lanes: a run never starts before that patch", async () => {
    await expect(
      initRun({
        root,
        run: "v",
        commit,
        helperSha256: helper,
        commitHasLevers: hasLevers,
        commitHasLanes: async () => false
      })
    ).rejects.toThrow(
      /does not hold goldenRecordLanes in apps\/desktop\/src\/main\/services\/topics-e2e\/record-retry\.ts/
    );
  });

  it("reads the real repository: the merged build holds the levers file and the lanes, an older commit does not", async () => {
    const worktree = new URL("../..", import.meta.url).pathname;
    expect(await gitCommitHasLevers(worktree, "HEAD")).toBe(true);
    expect(await gitCommitHasLanes(worktree, "HEAD")).toBe(true);
    // The base of refactoring before T183 and before the lanes patch has neither.
    expect(await gitCommitHasLevers(worktree, "237691b0")).toBe(false);
    // The levers file names the knob on the trunk before T211 too, but its root does not apply it through
    // `ingestionSetupForApp` (T211): a build whose app ignored the knob would run every arm as a control.
    expect(await gitCommitHasLevers(worktree, "c265dc14")).toBe(false);
    expect(await gitCommitHasLanes(worktree, "237691b0")).toBe(false);
  });
});

describe("the pipeline on synthetic arms: filed arms, panel pages, judges, report", () => {
  it(
    "reaches green: A1, A2 and B1 valid, the panel judged, E2 met",
    { timeout: slow },
    async () => {
      await init();
      await fileArm("A1");
      await fileArm("A2");
      await fileArm("B1", lever());

      // Before the panel: the report asks for it and decides nothing.
      const pending = await writeFinalReport(root, run);
      expect(pending.markdown.split("\n")[0]).toBe("PENDING: judge B1:A2");
      expect(pending.report.decision.status).toBe("pending");

      // The blind pages: one per item and arm, in files that name no arm; the key is apart.
      const pages = await writePanelRound(root, run, parseRound("B1:A2"));
      expect(pages).toMatchObject({ pages: 60, skipped: 0, unpaired: 0, seed: commit });
      const folder = join(abFolder(root, run), "panel", "B1-A2");
      expect((await readdir(join(folder, "pages"))).length).toBe(60);
      const page = await readFile(join(folder, "pages", "001.txt"), "utf8");
      expect(page).toMatch(/^You are one of three independent judges\./);
      // The invented texts name their arm; with them out, the page holds the frozen prompt and nothing else.
      expect(page.replace(/(A1|A2|B1) summary of \S+/g, "")).not.toMatch(
        /\b(B1|A2|ab-pipeline|panel)\b/
      );
      expect(existsSync(join(folder, "key.json"))).toBe(true);
      await expect(writePanelRound(root, run, parseRound("B1:A2"))).rejects.toThrow(
        /never drawn again/
      );

      // Three judges that call every candidate the same as the reference: m = 0, a pass.
      const files = await answerFiles("B1-A2", () => "same");
      const round = await writePanelVerdict(root, run, parseRound("B1:A2"), files);
      expect(round.items).toHaveLength(30);
      expect(await readPanelRounds(root, run)).toHaveLength(1);

      const final = await writeFinalReport(root, run);
      expect(final.markdown.split("\n").slice(0, 2)).toEqual([
        "VERDICT: green",
        expect.stringMatching(/^E2: E2 met: R30 \d+\.\d+ at B1/)
      ]);
      expect(final.report.decision).toMatchObject({
        status: "final",
        verdict: "green",
        e3: "holds"
      });
      expect(final.report.arms.map((arm) => arm.arm)).toEqual(["A1", "A2", "B1"]);
      expect(final.markdown).toContain("### B1 against A2: pass");
      expect(final.markdown).toContain("| A1 | 1 | yes |");
      expect(JSON.parse(await readFile(join(abFolder(root, run), "report.json"), "utf8")).run).toBe(
        run
      );
    }
  );

  it(
    "turns red when the judges find B1's summaries worse than A2's, and asks for L2a",
    { timeout: slow },
    async () => {
      await init();
      await fileArm("A1");
      await fileArm("A2");
      await fileArm("B1", lever());
      await writePanelRound(root, run, parseRound("B1:A2"));
      const files = await answerFiles("B1-A2", (arm) => (arm === "B1" ? "worse" : "same"));
      await writePanelVerdict(root, run, parseRound("B1:A2"), files);
      const final = await writeFinalReport(root, run);
      expect(final.markdown.split("\n")[0]).toBe("PENDING: run L2a");
      expect(final.report.decision.comparisons[0]).toMatchObject({ outcome: "fail" });
      expect(final.markdown).toContain("the summary panel failed");
    }
  );

  it(
    "counts a repair and salvage share from the cassette against the arm's call rows",
    { timeout: slow },
    async () => {
      await init();
      await fileArm("A1");
      await fileArm("A2");
      // B1's cassette has 30 of its 75 first answers kept only by salvage: 40 per cent, far above A1's 0.
      await fileArm("B1", lever({ salvageKept: 30 }));
      await writePanelRound(root, run, parseRound("B1:A2"));
      await writePanelVerdict(
        root,
        run,
        parseRound("B1:A2"),
        await answerFiles("B1-A2", () => "same")
      );
      const final = await writeFinalReport(root, run);
      const comparison = final.report.decision.comparisons[0]!;
      expect(comparison.salvage).toMatchObject({ holds: false });
      expect(comparison.salvage.lever).toBeCloseTo(30 / 77);
      expect(comparison.e3.reasons.join(" ")).toMatch(/repair and salvage share/);
    }
  );
});

describe("an arm report", () => {
  it("writes validity.json, report.json and report.md for one arm, with the live calls table", async () => {
    await init();
    await fileArm("A1");
    const { report, folder } = await writeArmReport(root, run, "A1", 1);
    expect(report).toMatchObject({
      arm: "A1",
      attempt: 1,
      commit,
      helperSha256: helper,
      cap: 1_200_000
    });
    expect(report.validity.valid).toBe(true);
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8")).valid).toBe(true);
    const markdown = await readFile(join(folder, "report.md"), "utf8");
    expect(markdown).toContain("# A1: valid");
    expect(markdown).toContain(`helper sha256 ${helper}`);
    expect(markdown).toContain("| graph_source_chunks | 197 |");
    expect(markdown).toContain("X7N");
    // D53 R4/R5: the retries, the routes, the window proof and the failed rows by lane are printed.
    expect(markdown).toContain("Record retries: none recorded");
    expect(markdown).toContain("Failed rows by task and lane: none");
    expect(markdown).toMatch(/Rows on a local lane, not in R30 \(D53 R6\): embedding \d+/);
    expect(markdown).toContain("Live embeddings that are not the note layer's");
  });

  it("says the coverage is read from the receipts, and names an export a later tool read again", async () => {
    await init();
    await fileArm("A1");
    const folder = join(abFolder(root, run), "A1");
    const first = await writeArmReport(root, run, "A1", 1);
    const plain = renderArmMarkdown(first.report);
    expect(plain).toContain("coverage read from the receipts' coverage blocks");
    expect(plain).not.toContain("coverage operations");
    expect(plain).not.toContain("Export read again");
    expect(first.report).not.toHaveProperty("exportReread");
    const exported = JSON.parse(await readFile(join(folder, "export.json"), "utf8"));
    await writeFile(
      join(folder, "export.json"),
      JSON.stringify({
        ...exported,
        tool: { commit: "b".repeat(40), dirty: false },
        replaces: { file: "export.1.json", exportedAt: "2026-11-21T06:17:00.000Z", tool: null }
      })
    );
    const { report } = await writeArmReport(root, run, "A1", 1);
    expect(report.exportReread).toMatchObject({
      replaced: { file: "export.1.json", tool: null },
      tool: { commit: "b".repeat(40), dirty: false }
    });
    expect(renderArmMarkdown(report)).toContain(
      `Export read again (--export --replace): the export of 2026-11-21T06:17:00.000Z, kept as export.1.json, was read by an earlier tool that recorded no commit; the run's build commit is ${commit}; this one was read at ${exported.exportedAt} by tool commit ${"b".repeat(40)}`
    );
  });

  it("lists the raises of the cap and keeps a raised arm valid (F6 D54)", async () => {
    await init();
    await fileArm("A1");
    const folder = join(abFolder(root, run), "A1");
    const patch = async (name: string, change: (value: Record<string, unknown>) => object) =>
      writeFile(
        join(folder, name),
        JSON.stringify(change(JSON.parse(await readFile(join(folder, name), "utf8"))))
      );
    const raises = [
      { at: "2026-11-23T23:30:00.000Z", from: 1_200_000, to: 1_500_000 },
      { at: "2026-11-23T23:40:00.000Z", from: 1_500_000, to: 2_000_000 }
    ];
    const fileRaises = (filed: typeof raises) =>
      writeFile(
        join(folder, "cap-raises.json"),
        JSON.stringify({ format: "memora-ab-cap-raises", version: 1, raises: filed })
      );
    await fileRaises(raises);
    await patch("golden-summary.json", (summary) => ({
      ...summary,
      cassette: { ...(summary.cassette as object), maxLiveTokens: 2_000_000 },
      tokenCap: {
        file: join(folder, "cap"),
        start: 1_200_000,
        final: 2_000_000,
        capRaises: raises.map((raise) => ({ ...raise, liveTokens: 1_000_000 }))
      }
    }));
    const { report } = await writeArmReport(root, run, "A1", 1);
    expect(report.validity.valid).toBe(true);
    expect(report.cap).toBe(1_200_000);
    // The report lists the raises the APP recorded; the filed ones agree, so nothing is flagged.
    expect(report.capRaises).toEqual(raises.map((raise) => ({ ...raise, liveTokens: 1_000_000 })));
    expect(report.capRaisesFiled).toEqual(raises);
    expect(report).not.toHaveProperty("capRaisesDiffer");
    const markdown = renderArmMarkdown(report);
    expect(markdown).toContain(
      "Cap raised while the arm ran, as the app recorded it (D54, not a token_limit): 1200000 -> 1500000 at 2026-11-23T23:30:00.000Z (1000000 live tokens spent); 1500000 -> 2000000 at 2026-11-23T23:40:00.000Z (1000000 live tokens spent)."
    );
    expect(markdown).not.toContain("differ");

    // A raise filed after the app's last check: the app never read it, and the report says the lists differ.
    await fileRaises([
      ...raises,
      { at: "2026-11-23T23:59:00.000Z", from: 2_000_000, to: 2_600_000 }
    ]);
    const late = (await writeArmReport(root, run, "A1", 1)).report;
    expect(late.validity.valid).toBe(true);
    expect(late.capRaises?.map((raise) => raise.to)).toEqual([1_500_000, 2_000_000]);
    expect(late.capRaisesDiffer).toBe(
      "the app recorded raises to 1500000, 2000000, cap-raises.json files raises to 1500000, 2000000, 2600000"
    );
    expect(renderArmMarkdown(late)).toContain(
      "WARNING: the raises filed by --raise-cap differ from the app's: the app recorded raises to 1500000, 2000000, cap-raises.json files raises to 1500000, 2000000, 2600000"
    );
  });

  it("flags raises filed for an arm whose app kept no cap record (a build before TCAP)", async () => {
    await init();
    await fileArm("A1");
    await writeFile(
      join(abFolder(root, run), "A1", "cap-raises.json"),
      JSON.stringify({
        format: "memora-ab-cap-raises",
        version: 1,
        raises: [{ at: "x", from: 1_200_000, to: 1_500_000 }]
      })
    );
    const { report } = await writeArmReport(root, run, "A1", 1);
    expect(report).not.toHaveProperty("capRaises");
    expect(report.capRaisesDiffer).toBe(
      "the app recorded raises to none (its summary has no cap record), cap-raises.json files raises to 1500000"
    );
  });

  it("prints no raise line and no raise field for an arm that ran under its cap", async () => {
    await init();
    await fileArm("A1");
    const { report } = await writeArmReport(root, run, "A1", 1);
    expect(report).not.toHaveProperty("capRaises");
    expect(report).not.toHaveProperty("capRaisesFiled");
    expect(report).not.toHaveProperty("capRaisesDiffer");
    expect(renderArmMarkdown(report)).not.toContain("Cap raised");
  });

  it("prints the record's retries and flags a lever that retried more graph calls than its control", async () => {
    await init();
    const retries = (graph: number) => ({
      calls: graph,
      retries: graph,
      recovered: graph,
      exhausted: 0,
      byTask: { "knowledge-graph-generation": graph }
    });
    await fileArm("A1");
    await fileArm("A2", { recordRetries: retries(1) } as Filing);
    await fileArm("B1", { ...lever(), recordRetries: retries(4) } as Filing);
    const { report } = await writeArmReport(root, run, "B1", 1);
    expect(renderArmMarkdown(report)).toContain(
      "Record retries: 4 calls failed transiently, 4 retries, 4 recovered, 0 exhausted (by task: knowledge-graph-generation 4)"
    );
    const final = await writeFinalReport(root, run);
    expect(final.markdown).toContain("Record retries (calls/recovered/exhausted)");
    expect(final.markdown).toContain("| 4/4/0 |");
    expect(final.markdown).toContain("B1 retried 4 graph calls against A2's 1");
    expect(final.markdown).toContain("Flags (information, no gate):");
    expect(final.report.flags).toEqual([
      expect.stringContaining("B1 retried 4 graph calls against A2's 1")
    ]);
    // A void attempt is not read: the flag follows the valid attempt only.
    expect(
      retryFlags(
        final.report.arms.map((item) =>
          item.arm === "B1" ? { ...item, validity: { ...item.validity, valid: false } } : item
        )
      )
    ).toEqual([]);
    // A lever that retried no more than its control raises no flag.
    expect(
      retryFlags(
        final.report.arms.map((item) => ({
          ...item,
          recordRetries: item.arm === "B1" ? retries(1) : item.recordRetries
        }))
      )
    ).toEqual([]);
  });

  it("names a void arm and why, and files the classification the rerun rule reads", async () => {
    await init();
    await fileArm("A1");
    await fileArm("B1", {
      ...lever(),
      extraCalls: [
        { id: "x", status: "failed", error: "AI provider request failed (429)." }
      ] as never
    });
    const { report, folder } = await writeArmReport(root, run, "B1", 1);
    expect(report.validity.valid).toBe(false);
    expect(renderArmMarkdown(report)).toContain("# B1: VOID");
    expect(renderArmMarkdown(report)).toContain("provider incident: http_429");
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8")).valid).toBe(false);
    // A report on the run asks for the rerun and nothing else.
    const final = await writeFinalReport(root, run);
    expect(final.markdown.split("\n")[0]).toMatch(/^PENDING: (rerun B1|run A2)/);
    expect(buildArmReport((await loadEvidence(root, run)).slots.B1![0]!).arm).toBe("B1");
  });

  it("refuses an arm that is not filed", async () => {
    await init();
    await expect(writeArmReport(root, run, "A2", 1)).rejects.toThrow(/not filed/);
  });
});

describe("evidence the tools cannot trust is refused", () => {
  it("a missing export, a missing cassette and a missing golden summary name what to run", async () => {
    await init();
    const folder = await fileArm("A1");
    await rm(join(folder, "export.json"));
    await expect(loadEvidence(root, run)).rejects.toThrow(
      /A1's export \(run --export\) is missing/
    );
    await writeFile(join(folder, "export.json"), JSON.stringify(armFactsFixture("A1").export));
    await rm(join(folder, "golden-summary.json"));
    await expect(loadEvidence(root, run)).rejects.toThrow(/golden summary/);
    await writeFile(
      join(folder, "golden-summary.json"),
      JSON.stringify(armFactsFixture("A1").summary)
    );
    await rm(join(folder, "cassette"), { recursive: true });
    await expect(loadEvidence(root, run)).rejects.toThrow(/cassette is missing/);
  });

  it("a stripped arm filed while A1 has no valid attempt, and a run with no run.json", async () => {
    await expect(loadEvidence(root, run)).rejects.toThrow(/no run\.json/);
    await init();
    await fileArm("A1", {
      extraCalls: [
        { id: "x", status: "failed", error: "AI provider stream stalled for 20000 ms." }
      ] as never
    });
    await fileArm("A2");
    await expect(loadEvidence(root, run)).rejects.toThrow(ArmInputError);
  });

  it("a cassette that is not of the arm's run", async () => {
    await init();
    await fileArm("A1");
    const folder = await fileArm("A2");
    await rm(join(folder, "cassette"), { recursive: true });
    await writeCassette(join(folder, "cassette"), 3, 0);
    // An input guard that refuses the arm files it void (it runs again once), never valid and never a crash.
    const { report } = await writeArmReport(root, run, "A2", 1);
    expect(report.validity.valid).toBe(false);
    expect(report.validity.reasons).toEqual([
      expect.objectContaining({
        kind: "refused_input",
        detail: expect.stringMatching(/not of the same run/)
      })
    ]);
    expect(report.r30).toBeNull();
  });
});

/** An attempt whose app left no golden summary, as the runner or --arm-finish files it. */
async function fileNoSummary(arm: ArmName, attempt: 1 | 2 = 1) {
  const folder = await fileArm(arm, { attempt });
  const armPath = join(folder, "arm.json");
  const record = JSON.parse(await readFile(armPath, "utf8"));
  await writeFile(
    armPath,
    JSON.stringify({ ...record, summary: null, exitCode: null, stoppedBy: "wall-clock" })
  );
  await rm(join(folder, "golden-summary.json"));
  await rm(join(folder, "export.json"));
  return folder;
}

interface Json {
  cassette?: Record<string, unknown>;
  tree?: unknown[];
  [key: string]: unknown;
}
/** Rewrites one JSON file of a filed arm. */
async function patchFiled(folder: string, file: string, patch: (value: Json) => unknown) {
  const path = join(folder, file);
  await writeFile(path, JSON.stringify(patch(JSON.parse(await readFile(path, "utf8")))));
}

describe("the paid Decisions route is a hard stop of the whole A/B (round 3, item 1, D53 R8)", () => {
  it("an export row on the Decisions route files paid-route.json (names and counts only), exit 6, and no validity", async () => {
    await init();
    await fileArm("A1");
    await fileArm("A2", {
      extraCalls: [
        { id: "p1", provider: "openai-decisions", lane: "remote:openai-decisions" },
        { id: "p2", provider: "openai-decisions", lane: "remote:openai-decisions" }
      ] as never
    });
    const error = await writeArmReport(root, run, "A2", 1).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArmRunnerError);
    expect((error as ArmRunnerError).exitCode).toBe(6);
    expect((error as ArmRunnerError).message).toMatch(/HARD STOP of the whole A\/B \(D53 R8\)/);
    const filed = JSON.parse(await readFile(join(abFolder(root, run), "paid-route.json"), "utf8"));
    expect(filed).toMatchObject({
      format: "memora-ab-paid-route",
      arm: "A2",
      attempt: 1,
      rows: 2,
      tokens: 0
    });
    expect(JSON.stringify(filed)).not.toMatch(/key|sk-|secret/iu);
    expect(existsSync(join(abFolder(root, run), "A2", "validity.json"))).toBe(false);
  });

  it("a summary that counts Decisions tokens is the same stop, with the tokens in the file", async () => {
    await init();
    await fileArm("A1");
    const folder = await fileArm("A2");
    await patchFiled(folder, "golden-summary.json", (summary) => ({
      ...summary,
      cassette: { ...summary.cassette, liveDecisionsTokens: 12_345 }
    }));
    await expect(writeArmReport(root, run, "A2", 1)).rejects.toMatchObject({ exitCode: 6 });
    expect(
      JSON.parse(await readFile(join(abFolder(root, run), "paid-route.json"), "utf8")).tokens
    ).toBe(12_345);
  });
});

describe("configuration refusals are named hard stops, not voids (round 3, item 2)", () => {
  it("a replay, a missing lanes line or a cap that is not the registered one file no validity and no rerun is offered", async () => {
    await init();
    await fileArm("A1");
    for (const [label, patch, reason] of [
      [
        "replay",
        (s: Json) => ({ ...s, cassette: { ...s.cassette, mode: "replay" } }),
        /not a record/
      ],
      ["lanes", (s: Json) => ({ ...s, lanes: undefined }), /lanes none stated/],
      [
        "cap",
        (s: Json) => ({ ...s, cassette: { ...s.cassette, maxLiveTokens: 1 } }),
        /ran under a cap of 1/
      ]
    ] as const) {
      const folder = join(abFolder(root, run), "A2");
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      const filed = await fileArm("A2");
      await patchFiled(filed, "golden-summary.json", patch);
      await expect(writeArmReport(root, run, "A2", 1), label).rejects.toThrow(reason);
      expect(existsSync(join(filed, "validity.json")), label).toBe(false);
      // The way back is stated and marked: the next --arm plans the same attempt again (round 4, item 2).
      await expect(writeArmReport(root, run, "A2", 1), label).rejects.toThrow(
        /the next --arm plans A2 attempt 1 again.*A2\.refused-<n>.*never deleted/
      );
      const marker = JSON.parse(await readFile(join(filed, "config-refused.json"), "utf8"));
      expect(marker, label).toMatchObject({ arm: "A2", attempt: 1, tokens: 600_000 });
      expect(marker.reason, label).toMatch(reason);
    }
  });
});

describe("a property of the base is a named void the verdict reads as inconclusive (round 3, item 3)", () => {
  it("files refused_base, reads inconclusive naming it, and offers no rerun", async () => {
    await init();
    const folder = await fileArm("A1");
    // A tree that is not golden-small's: one source item fewer (R30InputError, not an ArmInputError).
    await patchFiled(folder, "export.json", (exported) => ({
      ...exported,
      tree: (exported.tree ?? []).slice(0, -1)
    }));
    const { report } = await writeArmReport(root, run, "A1", 1);
    expect(report.validity.valid).toBe(false);
    expect(report.validity.reasons).toEqual([
      expect.objectContaining({
        kind: "refused_base",
        detail: expect.stringMatching(/not the registered subject/)
      })
    ]);
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8")).valid).toBe(false);
    const final = await writeFinalReport(root, run);
    expect(final.markdown.split("\n")[0]).toBe("VERDICT: inconclusive");
    expect(final.report.decision.log.join(" ")).toMatch(
      /A1 attempt 1 is void because the base is not the registered subject.*a rerun cannot fix it/
    );
  });
});

describe("a placeholder states the real spend (round 3, item 4)", () => {
  it("carries the summary's live tokens when the summary exists and a guard refused the record", async () => {
    await init();
    await fileArm("A1");
    const folder = await fileArm("A2");
    await patchFiled(folder, "golden-summary.json", (summary) => ({
      ...summary,
      status: "failed",
      error: "the golden run failed"
    }));
    const final = await writeFinalReport(root, run);
    const row = final.report.arms.find((item) => item.arm === "A2")!;
    expect(row.validity.reasons[0]).toMatchObject({ kind: "refused_input" });
    expect(row.liveTokens).toBe(600_000);
    expect(final.markdown).toMatch(
      /\| A2 \| 1 \| VOID: [^|]*\| n\/a \(n\/a\) \| n\/a \| n\/a \| 600000 \|/
    );
  });
});

describe("a void attempt keeps its place in the slot (review round 2, items 1, 2 and 6)", () => {
  it(
    "an attempt with no summary and a valid rerun decide normally: the slot reads attempts 1 and 2",
    { timeout: slow },
    async () => {
      await init();
      await fileArm("A1");
      await fileNoSummary("A2", 1);
      await fileArm("A2", { attempt: 2 });
      await fileArm("B1", lever());
      const evidence = await loadEvidence(root, run);
      expect(evidence.slots.A2!.map((item) => item.attempt.facts.attempt)).toEqual([1, 2]);
      const pending = await writeFinalReport(root, run);
      expect(pending.markdown.split("\n")[0]).toBe("PENDING: judge B1:A2");
      expect(pending.markdown).toContain("no golden summary: the app ended by wall-clock");
      await writePanelRound(root, run, parseRound("B1:A2"));
      const files = await answerFiles("B1-A2", () => "same");
      await writePanelVerdict(root, run, parseRound("B1:A2"), files);
      const final = await writeFinalReport(root, run);
      expect(final.markdown.split("\n")[0]).toBe("VERDICT: green");
      // The void attempt has a row and no measures in the table.
      expect(final.markdown).toMatch(/\| A2 \| 1 \| VOID: no golden summary[^|]*\| n\/a \(n\/a\)/);
    }
  );

  it("two attempts with no summary read as a doubly void arm, never as an absent or pending one", async () => {
    await init();
    await fileArm("A1");
    await fileArm("A2");
    await fileNoSummary("B1", 1);
    await fileNoSummary("B1", 2);
    const evidence = await loadEvidence(root, run);
    expect(evidence.slots.B1).toHaveLength(2);
    const final = await writeFinalReport(root, run);
    expect(final.markdown.split("\n")[0]).not.toMatch(/(rerun|run) B1/);
    expect(final.report.arms.filter((arm) => arm.arm === "B1")).toHaveLength(2);
    expect(final.report.decision.log.join("\n")).toMatch(/B1.*void twice|void twice.*B1/i);
  });

  it("note or embedding rows with no monitoring row are refused by name, not voided and not read as live (N6)", async () => {
    await init();
    await fileArm("A1");
    await fileArm("A2", {
      extraCalls: [{ id: "u", taskType: "embedding", replayed: null }] as never
    });
    await expect(writeArmReport(root, run, "A2", 1)).rejects.toThrow(/no monitoring row/);
    expect(existsSync(join(abFolder(root, run), "A2", "validity.json"))).toBe(false);
  });

  it("a lever arm whose knob was silently off is filed void and runs again, with no measures", async () => {
    await init();
    await fileArm("A1");
    await fileArm("A2");
    await fileArm("B1", lever({ noWindowReceipts: true }));
    const { report, folder } = await writeArmReport(root, run, "B1", 1);
    expect(report.validity.valid).toBe(false);
    expect(report.validity.reasons).toEqual([
      expect.objectContaining({
        kind: "refused_input",
        detail: expect.stringMatching(/should have run windowed.*the build may not know the knob/)
      })
    ]);
    expect(report.r30).toBeNull();
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8")).valid).toBe(false);
    expect(await readFile(join(folder, "report.md"), "utf8")).toContain("No measures");
    // The verdict reads the same void instead of throwing: B1 is asked to run again.
    const final = await writeFinalReport(root, run);
    expect(final.markdown.split("\n")[0]).toBe("PENDING: rerun B1");
  });
});

describe("the panel's commands", () => {
  it("reads a round as candidate:control and refuses anything else", () => {
    expect(parseRound("B1:A2")).toEqual({ candidate: "B1", control: "A2" });
    expect(roundId("B2", "A3")).toBe("B2-A3");
    for (const bad of ["B1", "B1:A2:A3", "X1:A2", "B1:"])
      expect(() => parseRound(bad)).toThrow(PanelInputError);
  });

  it("refuses to judge an arm that has no valid attempt, and answers that do not cover the pages", async () => {
    await init();
    await fileArm("A1");
    await expect(writePanelRound(root, run, parseRound("B1:A2"))).rejects.toThrow(
      /B1 has no valid attempt/
    );
    await fileArm("A2");
    await fileArm("B1", lever());
    await writePanelRound(root, run, parseRound("B1:A2"));
    const file = join(root, "short.json");
    await writeFile(file, JSON.stringify({ judge: "j1", answers: { "1": "same" } }));
    await expect(
      writePanelVerdict(root, run, parseRound("B1:A2"), [file, file, file])
    ).rejects.toThrow(/same judge/);
    const files = await answerFiles("B1-A2", () => "same");
    await writeFile(files[0]!, JSON.stringify({ judge: "j1", answers: { "1": "same" } }));
    await expect(writePanelVerdict(root, run, parseRound("B1:A2"), files)).rejects.toThrow(
      /did not answer page/
    );
    await writeFile(files[1]!, JSON.stringify({ nope: true }));
    await expect(writePanelVerdict(root, run, parseRound("B1:A2"), files)).rejects.toThrow(
      /is not \{judge, answers\}/
    );
  });
});
