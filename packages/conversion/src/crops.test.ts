import { describe, expect, it } from "vitest";

import { ConversionRouter, type CropKeeper } from "./conversion-router.js";
import type { DoclingClient } from "./docling-client.js";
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
