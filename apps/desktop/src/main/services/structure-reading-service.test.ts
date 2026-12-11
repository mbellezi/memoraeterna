import { AiProviderError } from "@app/ai";
import {
  detectDocumentStructure,
  pageRunsOfBlocks,
  STRUCTURE_PROPOSAL_LIMITS
} from "@app/conversion";
import type { ProcessingPlanRequest, ResolvedPrice } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import {
  structureReadingDescriptionSchema,
  structureReadingResultSchema,
  type StructureReadingOrigin
} from "../../shared/ipc.js";
import { structureProposalOperation } from "./ai-task-parameters.js";
import {
  setAsideTitleLimits,
  setAsideTitles,
  StructureReadingService,
  storedPageRuns,
  type PreparedStructureFile,
  type StoredStructureDraft,
  type StructureReadingRoute,
  type StructureReadingServiceOptions
} from "./structure-reading-service.js";

const fileToken = "4b1d2f3e-1111-4c2a-9a3b-5c6d7e8f9a0b";
const structureId = "9c1d2f3e-2222-4c2a-9a3b-5c6d7e8f9a0b";
const requestId = "7e1d2f3e-3333-4c2a-9a3b-5c6d7e8f9a0b";
const rootId = "1a1d2f3e-4444-4c2a-9a3b-5c6d7e8f9a0b";

/** A synthetic paper of three sections, each with text of its own. */
const markdown = [
  "# 1 Introduction",
  "",
  "Retrieval with feedback improved recall in a fictional study of forty readers.",
  "",
  "# 2 Method",
  "",
  "Forty fictional readers practised twice a week for a month and were tested later.",
  "",
  "# 3 Results",
  "",
  "Readers who had feedback remembered more a week later than the others did."
].join("\n");
const offsetOf = (text: string) => markdown.indexOf(text);
const blocks = [
  { type: "text", page: 1, markdownStart: 0, markdownEnd: offsetOf("# 2") - 1 },
  { type: "text", page: 2, markdownStart: offsetOf("# 2"), markdownEnd: offsetOf("# 3") - 1 },
  { type: "text", page: 3, markdownStart: offsetOf("# 3"), markdownEnd: markdown.length }
];

const fullPlan: ProcessingPlanRequest = {
  preset: "full_knowledge",
  requestedStages: [],
  scope: "source_only",
  targetSourceItemIds: [],
  forceRegeneration: false,
  previousArtifactPolicy: "reuse_valid"
};
const searchablePlan: ProcessingPlanRequest = { ...fullPlan, preset: "search_ready" };
const fileOrigin: StructureReadingOrigin = { kind: "file", fileToken, sourceType: "AcademicPaper" };
const storedOrigin: StructureReadingOrigin = { kind: "stored", structureId };

const remoteRoute: StructureReadingRoute = {
  locality: "remote",
  provider: "openai-compatible",
  modelId: "gpt-test",
  profileName: "Work writer",
  providerName: "Work key",
  ownRoute: false,
  contextWindow: null
};
const perToken: ResolvedPrice = {
  billing: "per_token",
  inputUsdPerM: 1,
  cachedInputUsdPerM: 1,
  outputUsdPerM: 4,
  known: true,
  priceTableVersion: "test"
};

const answer = {
  divisions: [
    { line: 1, level: 1, kind: "section", unit: true },
    { line: 2, level: 1, kind: "section", unit: true },
    { line: 3, level: 1, kind: "section", unit: true }
  ],
  confidence: "medium",
  note: "Three numbered sections."
};
const callResult = (output: unknown) => ({
  output,
  taskType: "structured-output",
  providerId: "openai-compatible",
  modelId: "gpt-test",
  runtime: "remote",
  durationMs: 10,
  inputTokens: 900,
  outputTokens: 80,
  costEstimate: 0.0012,
  schemaMode: "strict",
  profileId: "p",
  aiTaskRunId: "run-1",
  outputLanguage: "en"
});

function prepared(more: Partial<PreparedStructureFile> = {}): PreparedStructureFile {
  return {
    markdown,
    blocks,
    detection: { format: "pdf", divisions: [] },
    file: {
      path: "/tmp/paper.pdf",
      fileName: "paper.pdf",
      mimeType: "application/pdf",
      data: new Uint8Array()
    },
    title: "A fictional study",
    language: "en",
    ...more
  };
}

function draft(more: Partial<StoredStructureDraft> = {}): StoredStructureDraft {
  return {
    status: "in_review",
    rootSourceItemId: rootId,
    sourceType: "AcademicPaper",
    title: "A fictional study",
    language: "en",
    format: "pdf",
    markdown,
    contentHash: "hash-1",
    divisions: [],
    rawEvidence: {
      warnings: [],
      pages: {
        version: 2,
        contentHash: "hash-1",
        runs: pageRunsOfBlocks(markdown, blocks).map((run) => [
          run.page,
          run.markdownStart,
          run.markdownEnd
        ])
      }
    },
    ...more
  };
}

function service(more: Partial<StructureReadingServiceOptions> = {}) {
  const runDefaultTask = vi.fn<(...args: unknown[]) => Promise<never>>(
    async () => callResult(answer) as never
  );
  const options: StructureReadingServiceOptions = {
    // Nothing reads or writes the database: a write would throw here.
    getPool: () => null,
    ai: {
      runDefaultTask,
      taskRouteModel: vi.fn(),
      taskRouteCapacity: vi.fn()
    } as unknown as StructureReadingServiceOptions["ai"],
    preparedFile: vi.fn(async () => prepared()),
    storedOriginal: vi.fn(async () => null),
    storedDraft: vi.fn(async () => draft()),
    route: async () => remoteRoute,
    price: () => perToken,
    readFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
    ...more
  };
  return { reading: new StructureReadingService(options), options, runDefaultTask };
}

describe("describing a structure reading (no AI call)", () => {
  it("says what a file's reading would send, to whom, and what it would cost at most", async () => {
    const { reading, runDefaultTask, options } = service();
    const description = await reading.describe({ origin: fileOrigin, plan: fullPlan });
    expect(structureReadingDescriptionSchema.parse(description)).toEqual(description);
    expect(description).toMatchObject({
      available: true,
      reader: {
        model: "gpt-test",
        profileName: "Work writer",
        runsOn: "provider",
        providerName: "Work key",
        ownRoute: false
      },
      // The sheet's "->" carries the text after each line, cut at the evidence limit.
      evidence: { navigation: "none", followingChars: STRUCTURE_PROPOSAL_LIMITS.followingChars },
      cost: { billing: "per_token", known: true }
    });
    if (!description.available) throw new Error("unavailable");
    expect(description.evidence.lines).toBeGreaterThanOrEqual(3);
    expect(description.tokens.inputAtMost).toBeGreaterThan(description.evidence.characters);
    expect(description.tokens.outputAtMost).toBeGreaterThan(0);
    expect(description.cost.billing === "per_token" && description.cost.usdAtMost).toBeGreaterThan(
      0
    );
    expect(runDefaultTask).not.toHaveBeenCalled();
    // A PDF's navigation is read from the file (the prepared bytes are empty for a PDF).
    expect(options.readFile).toHaveBeenCalledWith("/tmp/paper.pdf");
  });

  it("names a local reader as running on this computer, at no cost, and a subscription as one", async () => {
    const local = service({
      route: async () => ({ ...remoteRoute, locality: "local", providerName: null })
    });
    expect(await local.reading.describe({ origin: fileOrigin, plan: fullPlan })).toMatchObject({
      available: true,
      reader: { runsOn: "this_computer", providerName: null },
      cost: { billing: "local" }
    });
    const codex = service({ price: () => ({ ...perToken, billing: "subscription" }) });
    expect(await codex.reading.describe({ origin: fileOrigin, plan: fullPlan })).toMatchObject({
      cost: { billing: "subscription" }
    });
  });

  it("is unavailable, with its reason, when the plan uses no writer, no writer serves the route or the kind was never measured", async () => {
    const { reading } = service();
    expect(await reading.describe({ origin: fileOrigin, plan: searchablePlan })).toMatchObject({
      available: false,
      reason: "plan_without_ai",
      reader: { model: "gpt-test" }
    });
    expect(
      await reading.describe({
        origin: { kind: "file", fileToken, sourceType: "PeriodicalIssue" },
        plan: fullPlan
      })
    ).toMatchObject({ available: false, reason: "unsupported_kind" });
    const none = service({ route: async () => null });
    expect(await none.reading.describe({ origin: fileOrigin, plan: fullPlan })).toEqual({
      available: false,
      reason: "no_writer",
      reader: null
    });
  });

  it("is unavailable when the document gives no line to read", async () => {
    const prose =
      "This fictional note is one long paragraph of prose. It has no heading and no outline at all, and every line of it ends as a sentence does.";
    const { reading } = service({
      preparedFile: async () => prepared({ markdown: prose, blocks: [] })
    });
    expect(await reading.describe({ origin: fileOrigin, plan: fullPlan })).toMatchObject({
      available: false,
      reason: "no_evidence"
    });
  });

  it("refuses an oversized request before any call: the sheet and its answer must fit the writer", async () => {
    const { reading, runDefaultTask } = service({
      route: async () => ({ ...remoteRoute, contextWindow: 1_000 })
    });
    expect(await reading.describe({ origin: fileOrigin, plan: fullPlan })).toMatchObject({
      available: false,
      reason: "oversized"
    });
    expect(await reading.request({ origin: fileOrigin, plan: fullPlan, requestId })).toEqual({
      ok: false,
      reason: "oversized",
      usage: null
    });
    expect(runDefaultTask).not.toHaveBeenCalled();
  });

  it("reads a stored draft with the pages it kept, only while its text is the one they belong to", async () => {
    const { reading, runDefaultTask } = service();
    await reading.request({ origin: storedOrigin, plan: fullPlan, requestId });
    const sent = runDefaultTask.mock.calls[0]![1] as string;
    expect(sent).toMatch(/ p3 @/u);
    const stale = service({ storedDraft: async () => draft({ contentHash: "hash-2" }) });
    await stale.reading.request({ origin: storedOrigin, plan: fullPlan, requestId });
    expect(stale.runDefaultTask.mock.calls[0]![1] as string).not.toMatch(/ p3 @/u);
    // The audit names the document's root source.
    expect(runDefaultTask.mock.calls[0]![2]).toMatchObject({
      operation: structureProposalOperation,
      sourceItemIds: [rootId]
    });
  });

  it("reads a stored draft's navigation from its original file when the source keeps one", async () => {
    const storedOriginal = vi.fn(async () => ({
      path: "/assets/original.pdf",
      fileName: "original.pdf",
      mimeType: "application/pdf"
    }));
    const { reading, options } = service({ storedOriginal });
    await reading.describe({ origin: storedOrigin, plan: fullPlan });
    expect(storedOriginal).toHaveBeenCalledWith(rootId);
    expect(options.readFile).toHaveBeenCalledWith("/assets/original.pdf");
  });

  it("does not read a confirmed structure, and fails visibly for one that does not exist", async () => {
    const confirmed = service({ storedDraft: async () => draft({ status: "confirmed" }) });
    expect(
      await confirmed.reading.describe({ origin: storedOrigin, plan: fullPlan })
    ).toMatchObject({
      available: false,
      reason: "structure_not_editable"
    });
    const missing = service({ storedDraft: async () => null });
    await expect(
      missing.reading.describe({ origin: storedOrigin, plan: fullPlan })
    ).rejects.toThrow("errors.common.notFound");
  });
});

describe("requesting a structure reading", () => {
  it("answers the model's divisions as the editor loads them, marked as the model's, and persists nothing", async () => {
    const { reading, runDefaultTask } = service();
    const result = await reading.request({ origin: fileOrigin, plan: fullPlan, requestId });
    expect(structureReadingResultSchema.parse(result)).toEqual(result);
    if (!result.ok) throw new Error(result.reason);
    expect(runDefaultTask).toHaveBeenCalledTimes(1);
    expect(result.divisions.map((division) => division.title)).toEqual([
      "1 Introduction",
      "2 Method",
      "3 Results"
    ]);
    for (const division of result.divisions) {
      expect(division.isProcessable).toBe(true);
      expect(division.reviewStatus).toBe("proposed");
      expect(division.evidence[0]).toMatchObject({ kind: "ai-proposal", source: "gpt-test" });
      expect(division.metadata).toMatchObject({ derivedFrom: "ai-proposal" });
    }
    expect(result.boundaries.some((boundary) => boundary.kind === "division")).toBe(true);
    expect(result).toMatchObject({
      note: "Three numbered sections.",
      confidence: "medium",
      rejectedLines: 0,
      demotedLines: 0,
      usage: { model: "gpt-test", inputTokens: 900, outputTokens: 80, costUsd: 0.0012 }
    });
    expect(runDefaultTask.mock.calls[0]![2]).toMatchObject({
      operation: structureProposalOperation,
      workloadClass: "write-fast",
      priority: "P1",
      budgetClass: "user"
    });
  });

  it("asks for the note in the content language and names the lines it set aside", async () => {
    const { reading, runDefaultTask } = service({ contentLanguage: async () => "pt-BR" });
    const result = await reading.request({ origin: fileOrigin, plan: fullPlan, requestId });
    if (!result.ok) throw new Error(result.reason);
    expect(runDefaultTask.mock.calls[0]![2]).toMatchObject({ contentLanguage: "pt-BR" });
    expect(result).toMatchObject({ noteLanguage: "pt-BR", rejectedTitles: [], demotedTitles: [] });
    // Without a content language to read, the note stays in English, as the lab measured it.
    const english = await service().reading.request({
      origin: fileOrigin,
      plan: fullPlan,
      requestId
    });
    expect(english).toMatchObject({ ok: true, noteLanguage: "en" });
  });

  it("names a set-aside line by its sheet title, bounded, and skips a line the sheet never had", () => {
    const line = (n: number, text: string) => ({ n, text }) as unknown as EvidenceLineLike;
    type EvidenceLineLike = Parameters<typeof setAsideTitles>[0]["lines"][number];
    const evidence = {
      lines: [line(1, "## 2  Method"), line(2, "x".repeat(300))]
    } as unknown as Parameters<typeof setAsideTitles>[0];
    const titles = setAsideTitles(evidence, [{ line: 1 }, { line: 99 }, { line: 2 }]);
    expect(titles[0]).toBe("2 Method");
    expect(titles).toHaveLength(2);
    expect(titles[1]).toHaveLength(setAsideTitleLimits.chars);
    const many = setAsideTitles(
      evidence,
      Array.from({ length: 40 }, () => ({ line: 1 }))
    );
    expect(many).toHaveLength(setAsideTitleLimits.count);
  });

  it("says why there are no divisions: an invalid answer, a failed call, no writer, no unit", async () => {
    const cases: Array<[unknown, string]> = [
      ["not json at all", "invalid_answer"],
      [{ divisions: [{ line: 1 }], confidence: "high", note: "" }, "invalid_answer"],
      [
        {
          divisions: [{ line: 1, level: 1, kind: "frontmatter", unit: false }],
          confidence: "low",
          note: "Only front matter."
        },
        "no_units"
      ]
    ];
    for (const [output, reason] of cases) {
      const { reading } = service();
      vi.mocked(reading["options"].ai.runDefaultTask).mockResolvedValueOnce(
        callResult(output) as never
      );
      const result = await reading.request({ origin: fileOrigin, plan: fullPlan, requestId });
      expect(result, reason).toMatchObject({ ok: false, reason });
      expect(structureReadingResultSchema.safeParse(result).success).toBe(true);
    }
    const failing = service();
    vi.mocked(failing.runDefaultTask).mockRejectedValueOnce(new Error("provider down"));
    expect(
      await failing.reading.request({ origin: fileOrigin, plan: fullPlan, requestId })
    ).toEqual({ ok: false, reason: "call_failed", usage: null });
    // A classified provider error says why; a plain one says nothing it cannot ground.
    for (const [error, cause] of [
      [
        new AiProviderError("denied", { kind: "http", transient: false, status: 401 }),
        "signed_out"
      ],
      [
        new AiProviderError("slow down", { kind: "http", transient: true, status: 429 }),
        "rate_limited"
      ],
      [
        new AiProviderError("down", { kind: "http", transient: true, status: 503 }),
        "provider_down"
      ],
      [new AiProviderError("late", { kind: "timeout", transient: true }), "timeout"],
      [
        new AiProviderError("dns", { kind: "network", transient: true, code: "ENOTFOUND" }),
        "offline"
      ]
    ] as const) {
      const classified = service();
      vi.mocked(classified.runDefaultTask).mockRejectedValueOnce(
        new Error("wrapped", { cause: error })
      );
      const result = await classified.reading.request({
        origin: fileOrigin,
        plan: fullPlan,
        requestId
      });
      expect(result, cause).toEqual({ ok: false, reason: "call_failed", cause, usage: null });
      expect(structureReadingResultSchema.safeParse(result).success).toBe(true);
    }
    const unrouted = service();
    vi.mocked(unrouted.runDefaultTask).mockResolvedValueOnce(null as never);
    expect(
      await unrouted.reading.request({ origin: fileOrigin, plan: fullPlan, requestId })
    ).toEqual({ ok: false, reason: "no_writer", usage: null });
  });

  it("is cancelled through its request id: the abort reaches the call's signal", async () => {
    let seen: AbortSignal | undefined;
    const { reading } = service();
    vi.mocked(reading["options"].ai.runDefaultTask).mockImplementationOnce(
      (...args: unknown[]) =>
        new Promise((_resolve, reject) => {
          seen = args[3] as AbortSignal;
          seen.addEventListener("abort", () => reject(new Error("aborted")));
        }) as never
    );
    const pending = reading.request({ origin: fileOrigin, plan: fullPlan, requestId });
    await vi.waitFor(() => expect(seen).toBeDefined());
    expect(reading.cancel(requestId)).toBe(true);
    expect(await pending).toEqual({ ok: false, reason: "cancelled", usage: null });
    expect(seen!.aborted).toBe(true);
    // Nothing runs under the id any more.
    expect(reading.cancel(requestId)).toBe(false);
  });
});

describe("the pages a stored draft keeps", () => {
  it("reads back the runs of its content hash, and none from a malformed or stale record", () => {
    const runs = pageRunsOfBlocks(markdown, blocks).map((run) => [
      run.page,
      run.markdownStart,
      run.markdownEnd
    ]);
    expect(storedPageRuns({ pages: { version: 2, contentHash: "h", runs } }, "h")).toHaveLength(3);
    expect(storedPageRuns({ pages: { version: 2, contentHash: "h", runs } }, "other")).toEqual([]);
    expect(
      storedPageRuns({ pages: { version: 2, contentHash: "h", runs: [[1, -2, 3]] } }, "h")
    ).toEqual([]);
    // Runs kept before version 2 were read at the converter's drifting offsets.
    expect(storedPageRuns({ pages: { contentHash: "h", runs } }, "h")).toEqual([]);
    expect(storedPageRuns({}, "h")).toEqual([]);
  });
});

describe("the pages a reading sends and answers", () => {
  /** A fictional four-page paper as Docling gives it, with running headers the Markdown omits. */
  const words = (topic: string, sentences: number) =>
    Array.from(
      { length: sentences },
      (_, index) => `O ${topic} discute o ponto ${index + 1} do argumento com palavras claras.`
    ).join(" ");
  const items: Array<{ type: string; text: string; page: number; inMarkdown: string | null }> = [];
  let page = 1;
  const push = (type: string, text: string, inMarkdown: string | null = text) =>
    items.push({ type, text, page, inMarkdown });
  const header = () => push("page_header", "Revista ficticia, v. 1, e2025", null);
  header();
  push("section_header", "Resumo", "## Resumo");
  push("text", words("resumo", 6));
  page += 1;
  header();
  push("section_header", "Introdução", "## Introdução");
  push("text", words("introducao", 10));
  page += 1;
  header();
  push("text", words("introducao continuada", 6));
  push("section_header", "Vandalismo ou resistência?", "## Vandalismo ou resistência?");
  push("text", words("vandalismo", 10));
  page += 1;
  header();
  push("section_header", "Conclusão", "## Conclusão");
  push("text", words("conclusao", 8));
  const paperMarkdown = `${items.flatMap((item) => (item.inMarkdown === null ? [] : [item.inMarkdown])).join("\n\n")}\n`;
  // The sidecar's placement: searched from a cursor, a miss put at the cursor and moving it.
  let cursor = 0;
  const sidecarBlocks = items.map((item, index) => {
    let start = paperMarkdown.indexOf(item.text, cursor);
    if (start < 0) start = cursor;
    cursor = Math.min(paperMarkdown.length, start + item.text.length);
    return { id: `#/texts/${index}`, ...item, markdownStart: start, markdownEnd: cursor };
  });

  it.each([
    ["file", fileOrigin],
    ["stored", storedOrigin]
  ] as const)(
    "a %s reading sends and answers the pages the detector gives the same offsets",
    async (_kind, origin) => {
      const detection = await detectDocumentStructure({
        conversion: {
          markdown: paperMarkdown,
          blocks: sidecarBlocks,
          contentHash: "hash-p",
          assets: [],
          engine: "docling",
          engineVersion: "test",
          profile: "standard",
          warnings: []
        } as never,
        fileName: "paper.pdf",
        mimeType: "application/pdf",
        documentKind: "paper"
      });
      const sections = detection.divisions.filter(
        (division) => division.markdownStart !== undefined && division.startPage !== undefined
      );
      expect(sections.map((division) => [division.title, division.startPage])).toEqual(
        expect.arrayContaining([
          ["Introdução", 2],
          ["Vandalismo ou resistência?", 3],
          ["Conclusão", 4]
        ])
      );
      const { reading, runDefaultTask } = service({
        preparedFile: async () =>
          prepared({ markdown: paperMarkdown, blocks: sidecarBlocks, detection }),
        storedDraft: async () =>
          draft({
            markdown: paperMarkdown,
            contentHash: "hash-p",
            rawEvidence: {
              warnings: [],
              pages: {
                version: 2,
                contentHash: "hash-p",
                // What `createStructureDraft` keeps of the same conversion.
                runs: pageRunsOfBlocks(paperMarkdown, sidecarBlocks).map((run) => [
                  run.page,
                  run.markdownStart,
                  run.markdownEnd
                ])
              }
            }
          })
      });
      // The model chooses the heading lines the detector chose.
      runDefaultTask.mockImplementationOnce(async (...args: unknown[]) => {
        const prompt = args[1] as string;
        const lines = sections.flatMap((division) => {
          const match = new RegExp(`^(\\d+) [^\\n]* @${division.markdownStart} `, "mu").exec(
            prompt
          );
          return match ? [{ line: Number(match[1]), level: 1, kind: "section", unit: true }] : [];
        });
        return callResult({ divisions: lines, confidence: "high", note: "ok" }) as never;
      });
      const result = await reading.request({ origin, plan: fullPlan, requestId });
      const sent = runDefaultTask.mock.calls[0]![1] as string;
      for (const division of sections)
        expect(sent, division.title).toContain(
          `p${division.startPage} @${division.markdownStart} `
        );
      if (!result.ok) throw new Error(result.reason);
      expect(
        result.divisions.map((division) => [division.title, division.startPage, division.endPage])
      ).toEqual([
        ["Resumo", 1, 1],
        ["Introdução", 2, 3],
        ["Vandalismo ou resistência?", 3, 3],
        ["Conclusão", 4, 4]
      ]);
    }
  );
});
