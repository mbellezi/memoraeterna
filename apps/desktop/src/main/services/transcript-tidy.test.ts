import { describe, expect, it, vi } from "vitest";

import {
  TranscriptTidyService,
  rebuildPassage,
  transcriptPassages,
  transcriptTidyLimits
} from "./transcript-tidy.js";

const sourceItemId = "00000000-0000-4000-8000-000000000001";
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

describe("a video transcript tidied by the writing model (F7, the owner's request of 11-29)", () => {
  it("takes the answer's punctuation, case and paragraphs", () => {
    expect(
      rebuildPassage(
        "ontem eu fui a são paulo com a maria\nela gostou muito da cidade",
        "Ontem eu fui a São Paulo com a Maria.\n\nEla gostou muito da cidade!"
      )
    ).toBe("Ontem eu fui a São Paulo com a Maria.\n\nEla gostou muito da cidade!");
  });

  it("never changes a word: a replaced, added or dropped word is the spoken one again", () => {
    const passage = "a gente vai pra casa depois do jogo";
    const rebuilt = rebuildPassage(
      passage,
      // "pra" became "para", "nós" was added and "depois" dropped: 6 of 8 words kept is too few.
      "A gente vai para casa, nós, do jogo."
    );
    expect(rebuilt).toBeNull();
    const kept = rebuildPassage(
      "a gente vai pra casa depois do jogo de futebol hoje à noite",
      "A gente vai para casa depois do jogo de futebol, hoje à noite."
    );
    expect(kept).toBe("A gente vai pra casa depois do jogo de futebol, hoje à noite.");
    expect(words(kept!)).toEqual(
      words("a gente vai pra casa depois do jogo de futebol hoje à noite")
    );
  });

  it("drops what the answer wrote around the passage and the Markdown it put between words", () => {
    expect(
      rebuildPassage(
        "isso é tudo por hoje obrigado",
        "Aqui está o trecho:\n\n**Isso é tudo por hoje.** Obrigado!"
      )
    ).toBe("Isso é tudo por hoje. Obrigado!");
  });

  it("keeps numbers and hyphenated words as they are written", () => {
    expect(
      rebuildPassage("custa 3,5 reais o guarda-chuva", "Custa 3,5 reais o guarda-chuva.")
    ).toBe("Custa 3,5 reais o guarda-chuva.");
  });

  it("cuts the transcript into passages of whole paragraphs, a long one between sentences", () => {
    const paragraph = (n: number) => `palavra${n} `.repeat(40).trim();
    const passages = transcriptPassages(
      [paragraph(1), paragraph(2), paragraph(3)].join("\n\n"),
      700
    );
    expect(passages.every((passage) => passage.length <= 700)).toBe(true);
    expect(passages.join(" ").split(/\s+/u)).toEqual(
      [paragraph(1), paragraph(2), paragraph(3)].join(" ").split(/\s+/u)
    );
    const long = transcriptPassages(`${"uma frase curta. ".repeat(60)}`.trim(), 200);
    expect(long.every((passage) => passage.length <= 200 && passage.endsWith("."))).toBe(true);
  });

  it("asks a passage per call on the writing class, and keeps a passage whose answer failed", async () => {
    const runDefaultTask = vi.fn(async (_task: string, input: string) => {
      const passage = input.slice(input.indexOf("PASSAGE:\n") + "PASSAGE:\n".length);
      if (passage.startsWith("segundo")) throw new Error("boom");
      return { output: `${passage[0]!.toUpperCase()}${passage.slice(1)}.` } as never;
    });
    const service = new TranscriptTidyService({ ai: { runDefaultTask } });
    const result = await service.tidy({
      sourceItemId,
      text: `primeiro trecho falado ${"a".repeat(3_960)}\n\nsegundo trecho falado`,
      language: "pt-BR"
    });
    expect(result).toEqual({
      text: `Primeiro trecho falado ${"a".repeat(3_960)}.\n\nsegundo trecho falado`,
      passages: 2,
      kept: 1
    });
    expect(runDefaultTask).toHaveBeenCalledTimes(2);
    const [task, prompt, context] = runDefaultTask.mock.calls[0]! as unknown as [
      string,
      string,
      Record<string, unknown>
    ];
    expect(task).toBe("text-generation");
    expect(prompt).toContain("Brazilian Portuguese");
    expect(context).toMatchObject({
      operation: "transcript_tidy",
      workloadClass: "write-fast",
      priority: "P0",
      budgetClass: "interactive",
      sourceItemIds: [sourceItemId]
    });
  });

  it("says when no writing model is ready, when every passage failed, and when the text is too long", async () => {
    const none = new TranscriptTidyService({ ai: { runDefaultTask: vi.fn(async () => null) } });
    await expect(none.tidy({ sourceItemId, text: "oi", language: "pt" })).rejects.toThrow(
      "errors.ai.noCompatibleModel"
    );
    const failing = new TranscriptTidyService({
      ai: { runDefaultTask: vi.fn(async () => ({ output: "outra coisa inteira" }) as never) }
    });
    await expect(
      failing.tidy({ sourceItemId, text: "oi tudo bem com você", language: "pt" })
    ).rejects.toThrow("sourcePage.transcript.failed");
    await expect(
      none.tidy({
        sourceItemId,
        text: "a".repeat(transcriptTidyLimits.textMaxChars + 1),
        language: "pt"
      })
    ).rejects.toThrow("sourcePage.transcript.tooLong");
  });

  it("says the writing model refused access, and stops asking once it did", async () => {
    const refused = Object.assign(new Error("AI provider request failed (401)."), {
      status: 401,
      transient: false
    });
    const runDefaultTask = vi.fn(async () => {
      throw refused;
    });
    const service = new TranscriptTidyService({ ai: { runDefaultTask } });
    await expect(
      service.tidy({
        sourceItemId,
        text: Array.from({ length: 12 }, () => "b".repeat(3_000)).join("\n\n"),
        language: "pt"
      })
    ).rejects.toThrow("sourcePage.transcript.unauthorized");
    // The calls already running end; none starts after the refusal.
    expect(runDefaultTask.mock.calls.length).toBeLessThanOrEqual(transcriptTidyLimits.concurrency);
  });
});
