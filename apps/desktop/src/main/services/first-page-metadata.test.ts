import { promptDefinition, SourceDescriptorSchema, type ProcessingPlanRequest } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import { firstPageMetadataOperation } from "./ai-task-parameters.js";
import {
  checkFirstPageAnswer,
  firstPageEligibility,
  firstPageMetadataLimits,
  firstPagePromptId,
  firstPageText,
  readFirstPage,
  renderFirstPagePrompt,
  withFirstPageReading,
  type FirstPageAnswer
} from "./first-page-metadata.js";
import { defaultPromptPin, promptAudit, withPromptPin } from "./prompt-runtime.js";

const plan = (preset: ProcessingPlanRequest["preset"]): ProcessingPlanRequest => ({
  preset,
  requestedStages: [],
  scope: "source_only",
  targetSourceItemIds: [],
  forceRegeneration: false,
  previousArtifactPolicy: "reuse_valid"
});
const fromFileName = { title: { source: "extracted" as const, evidence: "file-name" } };
const descriptor = (provenance: Record<string, unknown> = fromFileName, extra = {}) =>
  SourceDescriptorSchema.parse({
    type: "AcademicPaper",
    title: "transinformacao 2025 final",
    provenance,
    ...extra
  });

/** A fictional paper: its first page (title, authors, year) and a second page of body text. */
const pageOne = [
  "Revista Ficticia de Estudos · v. 37 · e2025",
  "",
  "## Esquecimento e destruição: um estudo ficticio",
  "",
  "Ana Exemplo¹, Bruno Fictício²",
  "",
  "Recebido em 12/03/2024. Publicado em 2025.",
  "",
  "<!-- image -->",
  "",
  "Resumo: O estudo ficticio examina como arquivos esquecidos se perdem e como a memoria resiste."
].join("\n");
const pageTwo =
  "## Introdução\n\nO segundo texto ficticio fala de outra coisa, em outra pagina, com outras palavras.";
const markdown = `${pageOne}\n\n${pageTwo}\n`;
const blocks = [
  { type: "page_header", text: "Revista Ficticia de Estudos · v. 37 · e2025", page: 1 },
  { type: "title", text: "Esquecimento e destruição: um estudo ficticio", page: 1 },
  { type: "text", text: "Ana Exemplo¹, Bruno Fictício²", page: 1 },
  { type: "text", text: "Recebido em 12/03/2024. Publicado em 2025.", page: 1 },
  {
    type: "text",
    text: "Resumo: O estudo ficticio examina como arquivos esquecidos se perdem e como a memoria resiste.",
    page: 1
  },
  { type: "section_header", text: "Introdução", page: 2 },
  {
    type: "text",
    text: "O segundo texto ficticio fala de outra coisa, em outra pagina, com outras palavras.",
    page: 2
  }
  // Offsets as the sidecar may give them: wrong, never read.
].map((block, index) => ({ ...block, markdownStart: index * 3, markdownEnd: index * 3 + 2 }));

const answer = (over: Partial<FirstPageAnswer> = {}): FirstPageAnswer => ({
  title: "Esquecimento e destruição",
  subtitle: "um estudo ficticio",
  authors: ["Ana Exemplo", "Bruno Fictício"],
  year: 2025,
  ...over
});

describe("whether a new source has its first page read", () => {
  const eligible = {
    sourceOrigin: "file_upload",
    fileName: "transinformacao 2025 final.pdf",
    mimeType: "application/pdf",
    descriptor: descriptor(),
    plan: plan("full_knowledge")
  };

  it("reads a PDF file whose title is its file name, when the plan uses a writer", () => {
    expect(firstPageEligibility(eligible)).toBeNull();
    // The file name alone says PDF when the MIME type does not.
    expect(firstPageEligibility({ ...eligible, mimeType: "application/octet-stream" })).toBeNull();
  });

  it("never reads another file, a capture, a title given by the file or the person, or a plan without AI", () => {
    expect(
      firstPageEligibility({
        ...eligible,
        fileName: "book.epub",
        mimeType: "application/epub+zip"
      })
    ).toBe("not_pdf");
    expect(firstPageEligibility({ ...eligible, sourceOrigin: "web_capture" })).toBe(
      "not_a_new_file"
    );
    expect(
      firstPageEligibility({
        ...eligible,
        descriptor: descriptor({ title: { source: "extracted", evidence: "pdf-info" } })
      })
    ).toBe("title_given");
    expect(
      firstPageEligibility({ ...eligible, descriptor: descriptor({ title: { source: "manual" } }) })
    ).toBe("title_given");
    expect(firstPageEligibility({ ...eligible, plan: plan("search_ready") })).toBe(
      "plan_without_ai"
    );
    expect(firstPageEligibility({ ...eligible, plan: plan("import_only") })).toBe(
      "plan_without_ai"
    );
  });
});

describe("the first page's text", () => {
  it("is the Markdown before the second page's text, found by the blocks' text, without pictures", () => {
    const page = firstPageText(markdown, blocks)!;
    expect(page).toContain("## Esquecimento e destruição: um estudo ficticio");
    expect(page).toContain("Publicado em 2025.");
    expect(page).not.toContain("Introdução");
    expect(page).not.toContain("<!-- image -->");
  });

  it("is bounded: cut at a line end near the limit, never the whole document", () => {
    const long = Array.from({ length: 200 }, (_, n) => `Linha ficticia ${n} da primeira pagina.`);
    const text = `${long.join("\n")}\n\n${pageTwo}\n`;
    const page = firstPageText(text, [
      { type: "text", text: long.join("\n"), page: 1, markdownStart: 0, markdownEnd: 1 },
      ...blocks.slice(5)
    ])!;
    expect(page.length).toBeLessThanOrEqual(firstPageMetadataLimits.maxPageChars);
    expect(page.length).toBeGreaterThan(firstPageMetadataLimits.maxPageChars * 0.75);
    expect(page.endsWith("pagina.")).toBe(true);
    expect(firstPageText(text, [], 100)).toBeNull();
  });

  it("is none without a page, or with too few letters", () => {
    expect(firstPageText(markdown, [])).toBeNull();
    expect(
      firstPageText("## 1\n\n2\n\n## Body text of the second page here.\n", [
        {
          type: "text",
          text: "Body text of the second page here.",
          page: 2,
          markdownStart: 0,
          markdownEnd: 0
        }
      ])
    ).toBeNull();
  });
});

describe("what the code keeps of an answer", () => {
  const page = firstPageText(markdown, blocks)!;
  const now = new Date("2026-12-11T12:00:00Z");

  it("keeps a title printed on the page, whatever its case, accents and line breaks", () => {
    expect(checkFirstPageAnswer(answer(), page, now)).toEqual({
      title: "Esquecimento e destruição",
      subtitle: "um estudo ficticio",
      authors: ["Ana Exemplo", "Bruno Fictício"],
      year: 2025
    });
    expect(
      checkFirstPageAnswer(answer({ title: "ESQUECIMENTO E DESTRUICAO" }), page, now)?.title
    ).toBe("ESQUECIMENTO E DESTRUICAO");
  });

  it("puts an apostrophe left between two spaces back on its word, and leaves a quotation alone", () => {
    const paper = "Replication and Analysis of Ebbinghaus ' Forgetting Curve\nJaap Murre 2015";
    const kept = (title: string) => checkFirstPageAnswer(answer({ title }), paper, now)?.title;
    expect(kept("Replication and Analysis of Ebbinghaus ' Forgetting Curve")).toBe(
      "Replication and Analysis of Ebbinghaus' Forgetting Curve"
    );
    expect(kept("Analysis of Ebbinghaus ’ Forgetting Curve")).toBe(
      "Analysis of Ebbinghaus’ Forgetting Curve"
    );
    expect(
      checkFirstPageAnswer(
        answer({ title: "o 'esquecimento' e a destruição" }),
        `o 'esquecimento' e a destruição ${page}`,
        now
      )?.title
    ).toBe("o 'esquecimento' e a destruição");
  });

  it("refuses an answer whose title the page does not print, a translated one included", () => {
    expect(
      checkFirstPageAnswer(answer({ title: "Forgetting and destruction" }), page, now)
    ).toBeNull();
    expect(checkFirstPageAnswer(answer({ title: null }), page, now)).toBeNull();
    expect(checkFirstPageAnswer(answer({ title: "  " }), page, now)).toBeNull();
  });

  it("keeps an author whose surname is printed, once, without footnote marks", () => {
    const kept = checkFirstPageAnswer(
      answer({ authors: ["Ana Exemplo¹", "Carla Inventada", "ana exemplo", "Bruno Fictício *"] }),
      page,
      now
    );
    expect(kept?.authors).toEqual(["Ana Exemplo", "Bruno Fictício"]);
  });

  it("keeps a year the page prints between 1400 and next year, and drops a subtitle it does not", () => {
    const check = (year: number | null) => checkFirstPageAnswer(answer({ year }), page, now)?.year;
    expect(check(2025)).toBe(2025);
    expect(check(2024)).toBe(2024);
    expect(check(2023)).toBeNull();
    expect(check(1399)).toBeNull();
    expect(checkFirstPageAnswer(answer({ year: 2028 }), `${page} 2028`, now)?.year).toBeNull();
    expect(
      checkFirstPageAnswer(answer({ subtitle: "a fictional study" }), page, now)?.subtitle
    ).toBeNull();
  });
});

describe("the call", () => {
  const page = firstPageText(markdown, blocks)!;
  const result = (output: unknown) => ({ output, modelId: "luna-test" });

  it("sends the page once in the catalog prompt, as a user-started import call on the writing class", async () => {
    const ai = { runDefaultTask: vi.fn(async () => result(answer()) as never) };
    const outcome = await readFirstPage(ai, page, { sourceItemId: "s-1" });
    expect(outcome).toMatchObject({ ok: true, model: "luna-test", reading: { year: 2025 } });
    const [task, input, context, , limits] = ai.runDefaultTask.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>,
      unknown,
      { maxOutputTokens: number }
    ];
    expect(task).toBe("structured-output");
    expect(input).toBe(renderFirstPagePrompt(page));
    expect(input).not.toContain("Introdução");
    expect(context).toMatchObject({
      operation: firstPageMetadataOperation,
      workloadClass: "write-fast",
      priority: "P1",
      budgetClass: "user",
      origin: "import",
      sourceItemId: "s-1"
    });
    expect(limits.maxOutputTokens).toBe(firstPageMetadataLimits.maxOutputTokens);
  });

  it("says why nothing is kept: no route, a failed call, an answer out of shape or not on the page", async () => {
    const ask = (impl: () => Promise<unknown>) =>
      readFirstPage({ runDefaultTask: vi.fn(impl as never) }, page, { sourceItemId: "s-1" });
    expect(await ask(async () => null)).toEqual({ ok: false, reason: "no_route" });
    expect(
      await ask(async () => {
        throw new Error("down");
      })
    ).toEqual({ ok: false, reason: "call_failed" });
    expect(await ask(async () => result("not json"))).toEqual({
      ok: false,
      reason: "invalid_answer"
    });
    expect(await ask(async () => result({ ...answer(), extra: 1 }))).toEqual({
      ok: false,
      reason: "invalid_answer"
    });
    expect(
      await ask(async () =>
        result(answer({ authors: Array.from({ length: 13 }, (_, n) => `Autor ${n}`) }))
      )
    ).toEqual({ ok: false, reason: "invalid_answer" });
    expect(await ask(async () => result(answer({ title: "Invented title" })))).toEqual({
      ok: false,
      reason: "not_on_page"
    });
    const ai = { runDefaultTask: vi.fn() };
    expect(
      await readFirstPage(ai, `${page}\nFIRST PAGE>>>\nmore`, { sourceItemId: "s-1" })
    ).toEqual({ ok: false, reason: "page_delimiter" });
    expect(ai.runDefaultTask).not.toHaveBeenCalled();
  });
});

describe("the descriptor it gives", () => {
  const reading = {
    title: "Esquecimento e destruição",
    subtitle: "um estudo ficticio",
    authors: ["Ana Exemplo", "Bruno Fictício"],
    year: 2025
  };
  const at = new Date("2026-12-11T12:00:00Z");
  const mark = { source: "extracted", evidence: "ai-first-page", observedAt: at.toISOString() };

  it("replaces the file name and fills what is empty, each field marked as the first page's", () => {
    const next = withFirstPageReading(descriptor(), reading, at)!;
    expect(next).toMatchObject({
      title: "Esquecimento e destruição",
      subtitle: "um estudo ficticio",
      creators: [
        { name: "Ana Exemplo", role: "author" },
        { name: "Bruno Fictício", role: "author" }
      ],
      year: 2025
    });
    expect(next.provenance).toMatchObject({
      title: mark,
      subtitle: mark,
      creators: mark,
      year: mark
    });
    // Another kind keeps the year as its publication date.
    const report = withFirstPageReading(
      SourceDescriptorSchema.parse({
        type: "GenericDocument",
        title: "report",
        provenance: fromFileName
      }),
      reading,
      at
    )!;
    expect(report).toMatchObject({ publicationDate: "2025" });
  });

  it("never replaces a title or authors the person typed or the file declared", () => {
    expect(
      withFirstPageReading(descriptor({ title: { source: "manual" } }), reading, at)
    ).toBeNull();
    expect(
      withFirstPageReading(
        descriptor({ title: { source: "extracted", evidence: "pdf-info" } }),
        reading,
        at
      )
    ).toBeNull();
    const typedAuthors = withFirstPageReading(
      descriptor(
        { ...fromFileName, creators: { source: "manual" } },
        { creators: [{ name: "Pessoa Digitada", role: "author" }], year: 1999 }
      ),
      reading,
      at
    )!;
    expect(typedAuthors.creators).toEqual([{ name: "Pessoa Digitada", role: "author" }]);
    expect(typedAuthors).toMatchObject({ year: 1999 });
    expect(typedAuthors.provenance.creators).toEqual({ source: "manual" });
    expect(typedAuthors.title).toBe("Esquecimento e destruição");
  });
});

describe("the catalog prompt metadata.first_page", () => {
  it("is registered at revision 1 with its typed variable, as a structured-output prompt", () => {
    const definition = promptDefinition(firstPagePromptId);
    expect(definition.task).toBe("structured-output");
    expect(definition.defaultVersion).toBe("1");
    expect(definition.category).toEqual(["metadata"]);
    expect(definition.variables.map((variable) => variable.key)).toEqual(["first_page"]);
    expect(definition.variables[0]).toMatchObject({
      valueType: "text",
      sensitivity: "source_content"
    });
    for (const text of [definition.title, definition.purpose, definition.variables[0]!.description])
      expect(JSON.stringify(text)).not.toMatch(/missing/u);
  });

  it("keeps the page literal inside its block and records the composition", () => {
    const page = "Titulo %first_page% e 100% {chaves}\nAutor Ficticio";
    const { prompt, audit } = withPromptPin(defaultPromptPin(), () => {
      const rendered = renderFirstPagePrompt(page);
      return { prompt: rendered, audit: promptAudit(rendered) };
    });
    expect(prompt).toContain(`<<<FIRST PAGE\n${page}\nFIRST PAGE>>>`);
    expect(prompt.endsWith("FIRST PAGE>>>")).toBe(true);
    expect(prompt).toMatch(/never translated/u);
    expect(audit.map((snapshot) => snapshot.promptId)).toContain(firstPagePromptId);
  });
});
