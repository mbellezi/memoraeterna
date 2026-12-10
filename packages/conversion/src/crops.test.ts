import { describe, expect, it } from "vitest";

import { ConversionRouter, type CropKeeper } from "./conversion-router.js";
import type { DoclingClient } from "./docling-client.js";
import {
  cleanFigureText,
  figureNoteBlock,
  type FigureDescriber,
  type FigureDescription,
  type FigureToDescribe
} from "./figure-notes.js";
import { undecodedFormulaMarkdown } from "./formula-ocr.js";
import { sha256 } from "./markdown-normalizer.js";
import {
  cropLinkIds,
  withoutCropLinks,
  type KeptCrop,
  type MarkdownConversionResult
} from "./types.js";

const pictureId = "201cfac0-d524-4a29-bc2b-e49439dbe2f8";
const formulaId = "ae97ab38-1861-44a9-8cf3-adf8bf5b1df8";
const tableId = "98d1a548-fd1d-416e-b1d6-5f0a7d5c0699";

/** What the sidecar answers when crops are kept: the markdown already links each one. */
function sidecarResult(extra: Record<string, unknown>): MarkdownConversionResult {
  const markdown = [
    "Figure 3: Flowchart.",
    `![](memora-asset:${pictureId})`,
    "| a | b |\n|---|---|\n| 1 | 2 |",
    `![](memora-asset:${tableId} "original")`,
    "$$MEMORA-FORMULA-00000$$",
    `![](memora-asset:${formulaId} "original")`,
    "end"
  ].join("\n\n");
  const formulaRequest = extra.formulaImages as { keep?: boolean } | undefined;
  return {
    status: "converted",
    markdown,
    contentHash: sha256(markdown),
    blocks: [],
    assets: [],
    engine: "docling",
    engineVersion: "2.111.0",
    profile: "standard",
    options: { maxPages: 5, ...extra },
    warnings: [],
    quality: {},
    metadata: {},
    formulaImages: {
      images: [
        {
          index: 0,
          token: "MEMORA-FORMULA-00000",
          originalText: "a 2",
          pageNumber: 1,
          imagePath: "/private/conversion/crops-1/formula-00000.png",
          width: 40,
          height: 12,
          ...(formulaRequest?.keep ? { assetId: formulaId } : {})
        }
      ],
      skipped: 0
    },
    elementImages: {
      images: [
        {
          index: 0,
          assetId: pictureId,
          kind: "picture",
          label: "flow_chart",
          caption: "Figure 3: Flowchart.",
          text: "Integral Forms\nBn1 = Bn2\nIntegral Forms",
          pageNumber: 1,
          imagePath: "/private/conversion/crops-1/picture-00000.png",
          width: 438,
          height: 877
        },
        {
          index: 1,
          assetId: tableId,
          kind: "table",
          label: null,
          caption: "",
          pageNumber: 2,
          imagePath: "/private/conversion/crops-1/table-00001.png",
          width: 354,
          height: 526
        }
      ],
      skipped: 1,
      ignored: 2
    }
  };
}

function docling(seen: Record<string, unknown>[]) {
  return {
    convert: async (
      _path: string,
      _profile: string,
      _signal?: AbortSignal,
      _progress?: unknown,
      extra: Record<string, unknown> = {}
    ) => {
      seen.push(extra);
      return sidecarResult(extra);
    }
  } as unknown as DoclingClient;
}

const materializeForDocling = async () => ({ path: "/tmp/in.pdf", cleanup: async () => {} });

function keeper(events: string[], kept: KeptCrop[][], fail = false): CropKeeper {
  return {
    begin: async () => ({
      directory: "/private/conversion/crops-1",
      maxElements: 500,
      maxFormulas: 300,
      minSidePoints: 40,
      imagesScale: 2,
      skipClasses: ["logo", "icon"],
      keep: async (crops) => {
        events.push("keep");
        kept.push(crops);
        if (fail) throw new Error("disk full");
      },
      cleanup: async () => void events.push("cleanup")
    })
  };
}

describe("ConversionRouter with a crop keeper", () => {
  it("asks for picture, table and formula crops and stores them before the folder goes", async () => {
    const seen: Record<string, unknown>[] = [];
    const events: string[] = [];
    const kept: KeptCrop[][] = [];
    const router = new ConversionRouter({
      doclingClient: docling(seen),
      materializeForDocling,
      cropKeeper: keeper(events, kept)
    });
    const converted = await router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
    expect(seen).toEqual([
      {
        // No OCR model: the formulas are still cropped, and kept.
        formulaImages: { directory: "/private/conversion/crops-1", limit: 300, keep: true },
        elementImages: {
          directory: "/private/conversion/crops-1",
          limit: 500,
          minSidePoints: 40,
          skipClasses: ["logo", "icon"],
          imagesScale: 2
        }
      }
    ]);
    expect(events).toEqual(["keep", "cleanup"]);
    expect(kept[0]!.map((crop) => [crop.assetId, crop.kind, crop.label])).toEqual([
      [pictureId, "picture", "flow_chart"],
      [tableId, "table", null],
      [formulaId, "formula", null]
    ]);
    // The unread formula is Docling's undecoded comment, followed by its crop.
    expect(converted.markdown).toContain(
      `${undecodedFormulaMarkdown}\n\n![](memora-asset:${formulaId} "original")`
    );
    expect(cropLinkIds(converted.markdown)).toEqual([pictureId, tableId, formulaId]);
    expect(converted.elementImages).toBeUndefined();
    expect(converted.formulaImages).toBeUndefined();
    expect(converted.options).toEqual({ maxPages: 5 });
    expect(converted.metadata.crops).toEqual({
      pictures: 1,
      tables: 1,
      formulas: 1,
      skipped: 1,
      ignored: 2
    });
    expect(converted.metadata.formulaOcr).toBeUndefined();
    expect(converted.contentHash).toBe(sha256(converted.markdown));
  });

  it("keeps the formula crops in the reader's folder when an OCR model reads them", async () => {
    const seen: Record<string, unknown>[] = [];
    const router = new ConversionRouter({
      doclingClient: docling(seen),
      materializeForDocling,
      cropKeeper: keeper([], []),
      formulaReader: {
        begin: async () => ({
          directory: "/private/conversion/formulas-1",
          limit: 7,
          cleanup: async () => {}
        }),
        read: async () => new Map([["MEMORA-FORMULA-00000", "a^2"]])
      }
    });
    const converted = await router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
    expect(seen[0]!.formulaImages).toEqual({
      directory: "/private/conversion/formulas-1",
      limit: 7,
      keep: true
    });
    expect(converted.markdown).toContain(`$$a^2$$\n\n![](memora-asset:${formulaId} "original")`);
    expect(converted.metadata.formulaOcr).toEqual({ found: 1, read: 1 });
  });

  it("fails the conversion when the crops cannot be stored, and still removes the folder", async () => {
    const events: string[] = [];
    const router = new ConversionRouter({
      doclingClient: docling([]),
      materializeForDocling,
      cropKeeper: keeper(events, [], true)
    });
    await expect(router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" })).rejects.toThrow(
      "disk full"
    );
    expect(events).toEqual(["keep", "cleanup"]);
  });

  it("asks for nothing when the keeper declines the input", async () => {
    const seen: Record<string, unknown>[] = [];
    const router = new ConversionRouter({
      doclingClient: docling(seen),
      materializeForDocling,
      cropKeeper: { begin: async () => null }
    });
    await router.convert({ data: new Uint8Array([1]), fileName: "a.docx" });
    expect(seen).toEqual([{}]);
  });
});

describe("cropLinkIds", () => {
  it("finds each kept crop once, in order, and nothing else", () => {
    const markdown = [
      `![](memora-asset:${pictureId})`,
      `![Caption](memora-asset:${tableId} "original")`,
      `![](memora-asset:${pictureId})`,
      "![](https://example.org/a.png)",
      "![](memora-asset:not-a-uuid)",
      `[text](memora-asset:${formulaId})`
    ].join("\n\n");
    expect(cropLinkIds(markdown)).toEqual([pictureId, tableId]);
  });
});

describe("withoutCropLinks", () => {
  it("leaves a text without links as it is and drops the links of one that has them", () => {
    expect(withoutCropLinks("Plain text.")).toBe("Plain text.");
    const markdown = [
      "Figure 3: Flowchart.",
      `![](memora-asset:${pictureId})`,
      "$$a^2$$",
      `![](memora-asset:${formulaId} "original")`,
      `See ![the map](memora-asset:${tableId}) here.`
    ].join("\n\n");
    expect(withoutCropLinks(markdown)).toBe("Figure 3: Flowchart.\n\n$$a^2$$\n\nSee the map here.");
  });
});

const titles = { description: "Figure description (AI-generated)", text: "Figure text" };

function describer(
  answer: FigureDescription | Error | null,
  seen: FigureToDescribe[] = []
): FigureDescriber {
  return {
    begin: async () => ({
      titles,
      describe:
        answer === null
          ? null
          : async (figure) => {
              seen.push(figure);
              if (answer instanceof Error) throw answer;
              return answer;
            },
      writer:
        answer === null
          ? null
          : { provider: "openai-codex", modelId: "gpt-5.6-luna", operation: "figure_description" },
      limit: 40,
      concurrency: 3,
      maxDescriptionChars: 120,
      maxTextChars: 200
    })
  };
}

describe("figure notes (F7)", () => {
  async function convert(figures: FigureDescriber, kept: KeptCrop[][] = []) {
    const router = new ConversionRouter({
      doclingClient: docling([]),
      materializeForDocling,
      cropKeeper: keeper([], kept),
      figureDescriber: figures
    });
    return router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
  }

  it("follows a picture's link with its AI description, recorded with the writer that wrote it", async () => {
    const seen: FigureToDescribe[] = [];
    const kept: KeptCrop[][] = [];
    const converted = await convert(
      describer(
        { kind: "description", text: "A flowchart from the integral forms to Bn1 = Bn2." },
        seen
      ),
      kept
    );
    expect(seen).toEqual([
      {
        imagePath: "/private/conversion/crops-1/picture-00000.png",
        label: "flow_chart",
        caption: "Figure 3: Flowchart.",
        text: "Integral Forms\nBn1 = Bn2\nIntegral Forms"
      }
    ]);
    expect(converted.markdown).toContain(
      `![](memora-asset:${pictureId})\n\n> [!figure-description] Figure description (AI-generated)\n` +
        "> A flowchart from the integral forms to Bn1 = Bn2.\n\n| a | b |"
    );
    expect(kept[0]![0]!.note).toEqual({
      kind: "description",
      provider: "openai-codex",
      modelId: "gpt-5.6-luna",
      operation: "figure_description"
    });
    // Tables and formulas get no note.
    expect(kept[0]!.slice(1).every((crop) => crop.note === undefined)).toBe(true);
    expect(converted.metadata.crops).toMatchObject({ described: 1, readText: 0 });
    expect(cropLinkIds(converted.markdown)).toEqual([pictureId, tableId, formulaId]);
    expect(converted.contentHash).toBe(sha256(converted.markdown));
  });

  it("gives a picture the text read inside it when no route describes (Local)", async () => {
    const kept: KeptCrop[][] = [];
    const converted = await convert(describer(null), kept);
    expect(converted.markdown).toContain(
      `![](memora-asset:${pictureId})\n\n> [!figure-text] Figure text\n> Integral Forms · Bn1 = Bn2\n\n`
    );
    expect(kept[0]![0]!.note).toEqual({ kind: "text" });
    expect(converted.metadata.crops).toMatchObject({ described: 0, readText: 1 });
  });

  it("keeps the read text when a description fails, is refused for good, or comes back empty", async () => {
    for (const answer of [
      new Error("socket hang up"),
      { kind: "unavailable" } as const,
      { kind: "failed" } as const,
      { kind: "description", text: "  " } as const
    ]) {
      const converted = await convert(describer(answer));
      expect(converted.markdown).toContain(
        "> [!figure-text] Figure text\n> Integral Forms · Bn1 = Bn2"
      );
      expect(converted.markdown).not.toContain("[!figure-description]");
    }
  });

  it("never lets a description link a crop or open a comment, and cuts it at a word", async () => {
    const other = "0b6c2f1d-3e4a-4c8b-8d7e-6f5a4b3c2d1e";
    const converted = await convert(
      describer({
        kind: "description",
        text: `See ![](memora-asset:${other}) <!-- hidden --> and a very long tail ${"of words ".repeat(20)}past the limit`
      })
    );
    expect(cropLinkIds(converted.markdown)).toEqual([pictureId, tableId, formulaId]);
    expect(converted.markdown).not.toContain(other);
    const note = converted.markdown.split("[!figure-description]")[1]!.split("\n\n")[0]!;
    // The unread formula keeps Docling's comment; the note has none.
    expect(note).not.toContain("<!--");
    expect(note).toContain("> See hidden and a very long tail");
    expect(note.endsWith("…")).toBe(true);
  });

  it("writes no note without a describer, whatever the picture holds", async () => {
    const router = new ConversionRouter({
      doclingClient: docling([]),
      materializeForDocling,
      cropKeeper: keeper([], [])
    });
    const converted = await router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
    expect(converted.markdown).not.toContain("[!figure-");
  });

  it("ends the conversion on a cancel", async () => {
    const controller = new AbortController();
    const router = new ConversionRouter({
      doclingClient: docling([]),
      materializeForDocling,
      cropKeeper: keeper([], []),
      figureDescriber: {
        begin: async () => ({
          ...(await describer(null).begin({ data: new Uint8Array() })),
          describe: async () => {
            controller.abort();
            throw new DOMException("Conversion canceled.", "AbortError");
          }
        })
      }
    });
    await expect(
      router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" }, controller.signal)
    ).rejects.toThrow("Conversion canceled.");
  });
});

describe("figure note text", () => {
  it("keeps paragraphs as quoted paragraphs and drops what could break out of the block", () => {
    expect(figureNoteBlock({ kind: "description", text: "First.\n\nSecond." }, " A  title ")).toBe(
      "> [!figure-description] A title\n> First.\n>\n> Second."
    );
    expect(cleanFigureText("a\n b\n\n\n c <!-- x -->", 100)).toBe("a b\n\nc x");
  });
});
