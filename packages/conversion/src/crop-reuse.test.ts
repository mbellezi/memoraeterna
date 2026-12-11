import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConversionRouter, type CropKeeper } from "./conversion-router.js";
import {
  hashCropFiles,
  matchPreviousCrops,
  previousCropsInText,
  withPreviousCropIds,
  type StoredCrop
} from "./crop-reuse.js";
import type { DoclingClient } from "./docling-client.js";
import type { FigureDescriber } from "./figure-notes.js";
import { sha256 } from "./markdown-normalizer.js";
import {
  cropLinkIds,
  type FormulaImages,
  type KeptCrop,
  type MarkdownConversionResult,
  type PreviousCrop
} from "./types.js";

// Reusing a source's crops in its reconversion (the owner's ruling of 12-11): a crop with the same
// bytes as one the source's text links keeps that crop's id and its description or formula read,
// and no AI call is made for it.

let workDir = "";
beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "memora-crop-reuse-"));
});
afterAll(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

const pictureId = "201cfac0-d524-4a29-bc2b-e49439dbe2f8";
const tableId = "98d1a548-fd1d-416e-b1d6-5f0a7d5c0699";
const formulaId = "ae97ab38-1861-44a9-8cf3-adf8bf5b1df8";
const titles = { description: "Figure description (AI-generated)", text: "Figure text" };

describe("previousCropsInText", () => {
  const stored = (kind: KeptCrop["kind"], assetId: string): StoredCrop => ({
    assetId,
    kind,
    sha256: "a".repeat(64),
    label: kind === "picture" ? "flow_chart" : null,
    caption: kind === "picture" ? "Figure 3: Flowchart." : ""
  });

  it("reads a picture's description, a formula's LaTeX, and nothing for a table", () => {
    const markdown = [
      "Figure 3: Flowchart.",
      `![](memora-asset:${pictureId})`,
      `> [!figure-description] ${titles.description}\n> A flowchart.\n>\n> Its second paragraph.`,
      "| a | b |\n|---|---|\n| 1 | 2 |",
      `![](memora-asset:${tableId} "original")`,
      "$$\\frac{a}{2}$$",
      `![](memora-asset:${formulaId} "original")`,
      "end"
    ].join("\n\n");
    const crops = previousCropsInText(markdown, [
      stored("picture", pictureId),
      stored("table", tableId),
      stored("formula", formulaId)
    ]);
    expect(crops.map((crop) => [crop.assetId, crop.note, crop.latex])).toEqual([
      [pictureId, { kind: "description", text: "A flowchart.\n\nIts second paragraph." }, null],
      [tableId, null, null],
      [formulaId, null, "\\frac{a}{2}"]
    ]);
  });

  it("reads a picture's read text as such, an undecoded formula as unread, and leaves out an unlinked crop", () => {
    const other = randomUUID();
    const markdown = [
      `![](memora-asset:${pictureId})`,
      `> [!figure-text] ${titles.text}\n> Integral Forms · Bn1 = Bn2`,
      "<!-- formula-not-decoded -->",
      `![](memora-asset:${formulaId} "original")`
    ].join("\n\n");
    const crops = previousCropsInText(markdown, [
      stored("picture", pictureId),
      stored("formula", formulaId),
      stored("picture", other)
    ]);
    expect(crops.map((crop) => [crop.assetId, crop.note, crop.latex])).toEqual([
      [pictureId, { kind: "text", text: "Integral Forms · Bn1 = Bn2" }, null],
      [formulaId, null, null]
    ]);
  });

  it("gives a picture with no note after it none", () => {
    const markdown = `![](memora-asset:${pictureId})\n\nA plain paragraph.`;
    expect(previousCropsInText(markdown, [stored("picture", pictureId)])[0]!.note).toBeNull();
  });
});

describe("matchPreviousCrops and hashCropFiles", () => {
  async function file(name: string, bytes: string, directory = join(workDir, "crops")) {
    await mkdir(directory, { recursive: true });
    const path = join(directory, name);
    await writeFile(path, bytes);
    return path;
  }
  const kept = (kind: KeptCrop["kind"], imagePath: string, caption = ""): KeptCrop => ({
    assetId: randomUUID(),
    kind,
    label: kind === "picture" ? "flow_chart" : null,
    caption,
    text: "",
    pageNumber: 1,
    imagePath,
    width: 10,
    height: 10
  });
  const previous = (kind: KeptCrop["kind"], bytes: string, caption = ""): PreviousCrop => ({
    assetId: randomUUID(),
    kind,
    sha256: sha256(bytes),
    label: kind === "picture" ? "flow_chart" : null,
    caption,
    note: kind === "picture" ? { kind: "description", text: "A flowchart." } : null,
    latex: kind === "formula" ? "a^2" : null
  });

  it("matches identical bytes, never one byte different, another kind or another caption", async () => {
    const same = kept("picture", await file("same.png", "picture-v1"), "Figure 3.");
    const changed = kept("picture", await file("changed.png", "picture-v2"), "Figure 4.");
    const formula = kept("formula", await file("formula.png", "formula-v1"));
    const recaptioned = kept("picture", await file("recaptioned.png", "picture-v3"), "New.");
    const before = [
      previous("picture", "picture-v1", "Figure 3."),
      previous("picture", "picture-v1", "Figure 4."),
      previous("picture", "formula-v1"),
      previous("formula", "formula-v1"),
      previous("picture", "picture-v3", "Old.")
    ];
    const crops = [same, changed, formula, recaptioned];
    const matches = matchPreviousCrops(
      crops,
      await hashCropFiles(crops, [join(workDir, "crops")]),
      before
    );
    expect([...matches].map(([id, crop]) => [id, crop.assetId])).toEqual([
      [same.assetId, before[0]!.assetId],
      [formula.assetId, before[3]!.assetId]
    ]);
  });

  it("lets one earlier crop answer for one new crop only", async () => {
    const first = kept("table", await file("t1.png", "table"));
    const second = kept("table", await file("t2.png", "table"));
    const earlier = previous("table", "table");
    const matches = matchPreviousCrops(
      [first, second],
      await hashCropFiles([first, second], [join(workDir, "crops")]),
      [earlier]
    );
    expect([...matches.keys()]).toEqual([first.assetId]);
  });

  it("reads no file outside the conversion's crop folders", async () => {
    const outside = kept("picture", await file("x.png", "picture-v1", join(workDir, "elsewhere")));
    expect((await hashCropFiles([outside], [join(workDir, "crops")])).size).toBe(0);
  });

  it("links the earlier ids in place of the new ones, with the hash again", () => {
    const fresh = randomUUID();
    const result = {
      markdown: `a\n\n![](memora-asset:${fresh})\n\n![](memora-asset:${tableId} "original")`,
      contentHash: "0".repeat(64)
    } as MarkdownConversionResult;
    const rewritten = withPreviousCropIds(result, new Map([[fresh, pictureId]]));
    expect(cropLinkIds(rewritten.markdown)).toEqual([pictureId, tableId]);
    expect(rewritten.markdown.length).toBe(result.markdown.length);
    expect(rewritten.contentHash).toBe(sha256(rewritten.markdown));
  });
});

describe("a reconversion through the router", () => {
  /** The picture's bytes the next conversion renders; the table and the formula never change. */
  let pictureBytes = "picture-v1";

  /** Like the sidecar: every conversion names its crops afresh and writes them where it is asked. */
  const docling = {
    convert: async (
      _path: string,
      _profile: string,
      _signal?: AbortSignal,
      _progress?: unknown,
      extra: Record<string, unknown> = {}
    ): Promise<MarkdownConversionResult> => {
      const elements = extra.elementImages as { directory: string };
      const formulas = extra.formulaImages as { directory: string; keep?: boolean };
      const ids = { picture: randomUUID(), table: randomUUID(), formula: randomUUID() };
      const picturePath = join(elements.directory, "picture-00000.png");
      const tablePath = join(elements.directory, "table-00001.png");
      const formulaPath = join(formulas.directory, "formula-00000.png");
      await writeFile(picturePath, pictureBytes);
      await writeFile(tablePath, "table-bytes");
      await writeFile(formulaPath, "formula-bytes");
      const markdown = [
        "Figure 3: Flowchart.",
        `![](memora-asset:${ids.picture})`,
        "| a | b |\n|---|---|\n| 1 | 2 |",
        `![](memora-asset:${ids.table} "original")`,
        "$$MEMORA-FORMULA-00000$$",
        `![](memora-asset:${ids.formula} "original")`,
        "end"
      ].join("\n\n");
      return {
        status: "converted",
        markdown,
        contentHash: sha256(markdown),
        blocks: [],
        assets: [],
        engine: "docling",
        engineVersion: "test",
        profile: "standard",
        options: {},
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
              imagePath: formulaPath,
              width: 40,
              height: 12,
              ...(formulas.keep ? { assetId: ids.formula } : {})
            }
          ],
          skipped: 0
        },
        elementImages: {
          images: [
            {
              index: 0,
              assetId: ids.picture,
              kind: "picture",
              label: "flow_chart",
              caption: "Figure 3: Flowchart.",
              text: "Integral Forms",
              pageNumber: 1,
              imagePath: picturePath,
              width: 40,
              height: 30
            },
            {
              index: 1,
              assetId: ids.table,
              kind: "table",
              label: null,
              caption: "",
              pageNumber: 1,
              imagePath: tablePath,
              width: 40,
              height: 30
            }
          ],
          skipped: 0,
          ignored: 0
        }
      };
    }
  } as unknown as DoclingClient;

  /** The AI calls one conversion made, and the crops it stored. */
  interface Run {
    described: number;
    read: number;
    stored: KeptCrop[];
    hashes: Map<string, string>;
    result: MarkdownConversionResult;
  }

  async function convert(options: {
    previousCrops?: PreviousCrop[];
    writer?: boolean;
    reads?: boolean;
  }): Promise<Run> {
    const run = { described: 0, read: 0, stored: [] as KeptCrop[], hashes: new Map() };
    const folder = join(workDir, `conversion-${randomUUID()}`);
    const cropKeeper: CropKeeper = {
      begin: async () => {
        const directory = join(folder, "crops");
        await mkdir(directory, { recursive: true });
        return {
          directory,
          maxElements: 500,
          maxFormulas: 300,
          minSidePoints: 40,
          imagesScale: 2,
          skipClasses: [],
          keep: async (crops) => {
            // What the crop store records of each file: its SHA-256.
            const hashes = await hashCropFiles(crops, [folder]);
            for (const [id, hash] of hashes) run.hashes.set(id, hash);
            run.stored.push(...crops);
          },
          cleanup: async () => undefined
        };
      }
    };
    const figureDescriber: FigureDescriber = {
      begin: async () => ({
        titles,
        describe:
          options.writer === false
            ? null
            : async () => {
                run.described += 1;
                return { kind: "description", text: `A flowchart, take ${run.described}.` };
              },
        writer:
          options.writer === false
            ? null
            : {
                provider: "openai-codex",
                modelId: "gpt-5.6-luna",
                operation: "figure_description"
              },
        limit: 40,
        concurrency: 2,
        maxDescriptionChars: 600,
        maxTextChars: 200
      })
    };
    const router = new ConversionRouter({
      doclingClient: docling,
      materializeForDocling: async () => ({ path: "/tmp/in.pdf", cleanup: async () => {} }),
      cropKeeper,
      figureDescriber,
      ...(options.reads === false
        ? {}
        : {
            formulaReader: {
              begin: async () => {
                const directory = join(folder, "formulas");
                await mkdir(directory, { recursive: true });
                return { directory, limit: 300, cleanup: async () => undefined };
              },
              read: async (crops: FormulaImages) => {
                run.read += crops.images.length;
                return new Map(
                  crops.images.map((image) => [image.token, `x^{${run.read}}`] as const)
                );
              }
            }
          })
    });
    const result = await router.convert({
      data: new Uint8Array(),
      fileName: "paper.pdf",
      ...(options.previousCrops ? { previousCrops: options.previousCrops } : {})
    });
    return { ...run, result };
  }

  /** The crops a source keeps after a conversion is saved: its rows, as the text links them. */
  function previousOf(first: Run, markdown = first.result.markdown): PreviousCrop[] {
    return previousCropsInText(
      markdown,
      first.stored.map((crop) => ({
        assetId: crop.assetId,
        kind: crop.kind,
        sha256: first.hashes.get(crop.assetId)!,
        label: crop.label,
        caption: crop.caption
      }))
    );
  }

  it("asks a first conversion for every picture and formula, as before", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({});
    expect([first.described, first.read]).toEqual([1, 1]);
    expect(first.stored.map((crop) => crop.kind)).toEqual(["picture", "table", "formula"]);
    expect(first.result.metadata.crops).not.toHaveProperty("reused");
  });

  it("gives an unchanged file the same text with no AI call and no new crop", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({});
    const again = await convert({ previousCrops: previousOf(first) });
    expect([again.described, again.read]).toEqual([0, 0]);
    expect(again.stored).toEqual([]);
    expect(again.result.markdown).toBe(first.result.markdown);
    expect(again.result.contentHash).toBe(first.result.contentHash);
    expect(again.result.metadata.crops).toMatchObject({ reused: 3, described: 1 });
    expect(again.result.metadata.formulaOcr).toEqual({ found: 1, read: 1 });
  });

  it("asks again only for the picture whose bytes changed", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({});
    pictureBytes = "picture-v2";
    const again = await convert({ previousCrops: previousOf(first) });
    expect([again.described, again.read]).toEqual([1, 0]);
    expect(again.stored.map((crop) => crop.kind)).toEqual(["picture"]);
    const [picture, table, formula] = cropLinkIds(again.result.markdown);
    const before = cropLinkIds(first.result.markdown);
    expect(picture).not.toBe(before[0]);
    expect([table, formula]).toEqual(before.slice(1));
    expect(again.result.markdown).toContain(`$$x^{1}$$`);
  });

  it("describes a picture whose earlier note was its read text, under a new id", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({ writer: false });
    expect(first.result.markdown).toContain("> [!figure-text]");
    const again = await convert({ previousCrops: previousOf(first) });
    expect([again.described, again.read]).toEqual([1, 0]);
    expect(again.stored.map((crop) => [crop.kind, crop.note?.kind])).toEqual([
      ["picture", "description"]
    ]);
    expect(again.result.markdown).toContain("> [!figure-description]");
  });

  it("keeps a read text's picture under its id when no writer describes now either", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({ writer: false });
    const again = await convert({ writer: false, previousCrops: previousOf(first) });
    expect([again.described, again.read]).toEqual([0, 0]);
    expect(again.stored).toEqual([]);
    expect(again.result.markdown).toBe(first.result.markdown);
  });

  it("reads a formula the earlier text left undecoded", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({ reads: false });
    expect(first.result.markdown).toContain("<!-- formula-not-decoded -->");
    const again = await convert({ previousCrops: previousOf(first) });
    expect([again.described, again.read]).toEqual([0, 1]);
    expect(again.result.markdown).toContain("$$x^{1}$$");
  });

  it("asks again when the earlier text lost a picture's description", async () => {
    pictureBytes = "picture-v1";
    const first = await convert({});
    const edited = first.result.markdown.replace(
      /\n\n> \[!figure-description\][^\n]*\n> [^\n]*/u,
      ""
    );
    expect(edited).not.toContain("[!figure-");
    const again = await convert({ previousCrops: previousOf(first, edited) });
    expect([again.described, again.read]).toEqual([1, 0]);
  });
});
