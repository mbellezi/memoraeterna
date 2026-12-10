import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { DoclingClient } from "./docling-client.js";
import { resolveFormulaTokens, undecodedFormulaMarkdown } from "./formula-ocr.js";
import { sha256 } from "./markdown-normalizer.js";
import { extractFileMetadata } from "./metadata-extraction.js";
import { detectPdfStructure, readPdfPageCount } from "./structure-detection.js";
import { cropLinkIds, type MarkdownConversionResult } from "./types.js";

/**
 * Runs the real extraction code over the public PLOS ONE golden source (Murre and Dros, 2015),
 * downloaded by `scripts/golden/fetch.ts` into the git-ignored `.cache/golden/sources`. Its math
 * font minus signs come out of Docling as U+0000, which used to abort the import in PostgreSQL.
 * Both blocks skip when the PDF (or, for Docling, the bundled runtime) is not on this machine.
 * The Docling block takes about a minute, so it also needs MEMORA_REAL_DOCLING=1. The OCR block
 * renders a Portuguese page as an image and reads it back through the same runtime.
 */
const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const plosPdf = join(repositoryRoot, ".cache/golden/sources/plos-one-murre-dros-2015.pdf");
const doclingRoot = join(
  repositoryRoot,
  "vendor/sidecars/docling",
  `${process.platform}-${process.arch}`
);
const doclingPython = join(doclingRoot, "bin/python3.13");
const doclingScript = join(repositoryRoot, "packages/conversion/sidecar/docling_sidecar.py");
const hasNul = (value: unknown) => JSON.stringify(value).includes("\\u0000");

describe.skipIf(!existsSync(plosPdf))("PLOS ONE reference PDF without Docling", () => {
  it("reads metadata, page count and structure without U+0000", async () => {
    const draft = await extractFileMetadata({
      sourceType: "AcademicPaper",
      sourcePath: plosPdf,
      fileName: "plos-one-murre-dros-2015.pdf",
      mimeType: "application/pdf"
    });
    expect(draft.values.title).toBe("Replication and Analysis of Ebbinghaus’ Forgetting Curve");
    expect(hasNul(draft)).toBe(false);

    await expect(readPdfPageCount(plosPdf)).resolves.toBe(23);
    const structure = await detectPdfStructure(
      emptyConversion("## Abstract\n\nText.\n"),
      "paper",
      undefined,
      plosPdf
    );
    expect(hasNul(structure)).toBe(false);
  });
});

const doclingAvailable =
  process.env.MEMORA_REAL_DOCLING === "1" &&
  existsSync(plosPdf) &&
  existsSync(doclingPython) &&
  existsSync(doclingScript);

describe.skipIf(!doclingAvailable)("PLOS ONE reference PDF through the bundled Docling", () => {
  let workDir: string | undefined;
  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("converts to storable text and a storable detected structure", async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-plos-docling-"));
    await mkdir(join(workDir, "home"));
    await mkdir(join(workDir, "tmp"));
    const conversion = await new DoclingClient({
      executablePath: doclingPython,
      sidecarScriptPath: doclingScript,
      timeoutMs: 5 * 60_000,
      conversionOptions: { maxPages: 500 },
      env: offlineDoclingEnv(workDir)
    }).convert(plosPdf);

    expect(conversion.markdown).toContain("Ebbinghaus");
    expect(conversion.contentHash).toBe(sha256(conversion.markdown));
    expect(hasNul(conversion)).toBe(false);

    const draft = await extractFileMetadata({
      sourceType: "AcademicPaper",
      sourcePath: plosPdf,
      fileName: "plos-one-murre-dros-2015.pdf",
      mimeType: "application/pdf",
      conversion
    });
    expect(hasNul(draft)).toBe(false);
    const structure = await detectPdfStructure(conversion, "paper", undefined, plosPdf);
    expect(structure.divisions.length).toBeGreaterThan(0);
    expect(hasNul(structure)).toBe(false);
  }, 600_000);
});

const serifFont = "/System/Library/Fonts/Supplemental/Times New Roman.ttf";
const ocrAvailable =
  process.env.MEMORA_REAL_DOCLING === "1" &&
  existsSync(doclingPython) &&
  existsSync(doclingScript) &&
  existsSync(serifFont);

describe.skipIf(!ocrAvailable)("Portuguese page image through the bundled Docling OCR", () => {
  let workDir: string | undefined;
  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("keeps the accents of every line", async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-ocr-pt-"));
    await mkdir(join(workDir, "home"));
    await mkdir(join(workDir, "tmp"));
    const lines = [
      "A memória de longo prazo depende da consolidação sináptica.",
      "Não há evidência de que a repetição espaçada prejudique a retenção;",
      "pelo contrário, os resultados indicam ganhos de até 35% em três semanas.",
      "(São Paulo, Lisboa e Açores), com média de idade de 42,7 anos.",
      "CONCLUSÕES E LIMITAÇÕES DO ESTUDO"
    ];
    const imagePath = join(workDir, "pagina.png");
    execFileSync(
      doclingPython,
      [
        "-I",
        "-c",
        [
          "import json, os",
          "from PIL import Image, ImageDraw, ImageFont",
          "lines = json.loads(os.environ['MEMORA_LINES'])",
          "image = Image.new('RGB', (1654, 520), 'white')",
          "font = ImageFont.truetype(os.environ['MEMORA_FONT'], 30)",
          "draw = ImageDraw.Draw(image)",
          "[draw.text((90, 60 + 51 * i), line, fill='black', font=font) for i, line in enumerate(lines)]",
          "image.save(os.environ['MEMORA_IMAGE'])"
        ].join("\n")
      ],
      {
        env: {
          PYTHONNOUSERSITE: "1",
          MEMORA_LINES: JSON.stringify(lines),
          MEMORA_FONT: serifFont,
          MEMORA_IMAGE: imagePath
        }
      }
    );

    const conversion = await new DoclingClient({
      executablePath: doclingPython,
      sidecarScriptPath: doclingScript,
      timeoutMs: 5 * 60_000,
      env: offlineDoclingEnv(workDir)
    }).convert(imagePath);

    const text = conversion.markdown.normalize("NFC").replace(/\s+/g, " ");
    for (const line of lines) expect(text).toContain(line);
    expect(conversion.metadata.ocrEngine).toBe("rapidocr-3.9.1/onnxruntime/PP-OCRv6");
  }, 600_000);
});

/**
 * A page of display formulas from the OCR bench (`docs/spikes/ocr-models-2026-12.md`, a CC BY RBEF
 * article page in the git-ignored `.cache/ocr-bench/corpus`). Asked for formula crops, Docling saves
 * one image per formula and marks its text; with no reading, the marks resolve back to exactly what
 * the conversion without crops returns.
 */
const formulaPdf = join(repositoryRoot, ".cache/ocr-bench/corpus/pt-formulas.pdf");
const formulaAvailable =
  process.env.MEMORA_REAL_DOCLING === "1" &&
  existsSync(doclingPython) &&
  existsSync(doclingScript) &&
  existsSync(formulaPdf);

describe.skipIf(!formulaAvailable)("display formula crops through the bundled Docling", () => {
  let workDir: string | undefined;
  afterAll(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("saves one crop per formula and resolves unread ones to the plain conversion", async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-formulas-"));
    await mkdir(join(workDir, "home"));
    await mkdir(join(workDir, "tmp"));
    await mkdir(join(workDir, "crops"));
    const client = new DoclingClient({
      executablePath: doclingPython,
      sidecarScriptPath: doclingScript,
      timeoutMs: 5 * 60_000,
      env: offlineDoclingEnv(workDir)
    });
    const plain = await client.convert(formulaPdf);
    const cropped = await client.convert(formulaPdf, "standard", undefined, undefined, {
      formulaImages: { directory: join(workDir, "crops"), limit: 200 }
    });

    const images = cropped.formulaImages!.images;
    expect(images.length).toBeGreaterThan(5);
    expect(cropped.formulaImages!.skipped).toBe(0);
    expect(plain.markdown.split(undecodedFormulaMarkdown).length - 1).toBe(images.length);
    for (const image of images) {
      expect(existsSync(image.imagePath)).toBe(true);
      expect(image.imagePath.startsWith(join(workDir, "crops"))).toBe(true);
      expect(cropped.markdown).toContain(image.token);
    }
    const unread = resolveFormulaTokens(cropped, new Map());
    expect(unread.markdown).toBe(plain.markdown);
    expect(unread.contentHash).toBe(plain.contentHash);
    // The same blocks with the same text; an unread formula's block spans its undecoded comment.
    expect(unread.blocks.map((block) => [block.id, block.type, block.text])).toEqual(
      plain.blocks.map((block) => [block.id, block.type, block.text])
    );
    for (const block of unread.blocks) {
      const span = unread.markdown.slice(block.markdownStart, block.markdownEnd);
      if (block.type === "formula") expect(span).toBe(undecodedFormulaMarkdown);
    }

    const read = resolveFormulaTokens(cropped, new Map([[images[0]!.token, "x^2"]]));
    expect(read.markdown).toContain("$$x^2$$");
    expect(read.markdown.split(undecodedFormulaMarkdown).length - 1).toBe(images.length - 1);
  }, 600_000);
});

/**
 * Source figures (F7): two pages of the OCR bench corpus, one with a flowchart and a drawing, one with
 * a table and a formula. Asked for kept crops, Docling saves one PNG per picture, table and formula
 * and links each from the markdown by its asset id; with the links taken back out (a picture's link
 * was its `<!-- image -->` mark) and no formula read, the text is exactly the plain conversion's.
 */
const figurePdfs = ["en-diagram.pdf", "en-tables.pdf"].map((name) =>
  join(repositoryRoot, ".cache/ocr-bench/corpus", name)
);
const figuresAvailable =
  process.env.MEMORA_REAL_DOCLING === "1" &&
  existsSync(doclingPython) &&
  existsSync(doclingScript) &&
  figurePdfs.every((path) => existsSync(path));

describe.skipIf(!figuresAvailable)(
  "picture, table and formula crops through the bundled Docling",
  () => {
    let workDir: string | undefined;
    afterAll(async () => {
      if (workDir) await rm(workDir, { recursive: true, force: true });
    });

    it("links every kept crop and changes no other text", async () => {
      workDir = await mkdtemp(join(tmpdir(), "memora-figures-"));
      await mkdir(join(workDir, "home"));
      await mkdir(join(workDir, "tmp"));
      const client = new DoclingClient({
        executablePath: doclingPython,
        sidecarScriptPath: doclingScript,
        timeoutMs: 5 * 60_000,
        env: offlineDoclingEnv(workDir)
      });
      const kinds: string[] = [];
      for (const [index, pdf] of figurePdfs.entries()) {
        const crops = join(workDir, `crops-${index}`);
        await mkdir(crops);
        const plain = await client.convert(pdf);
        const cropped = await client.convert(pdf, "standard", undefined, undefined, {
          formulaImages: { directory: crops, limit: 200, keep: true },
          elementImages: {
            directory: crops,
            limit: 100,
            minSidePoints: 40,
            skipClasses: ["logo", "icon"],
            imagesScale: 2
          }
        });
        const kept = [
          ...cropped.elementImages!.images.map((image) => ({
            ...image,
            original: image.kind === "table"
          })),
          ...cropped.formulaImages!.images.map((image) => ({
            ...image,
            kind: "formula",
            original: true
          }))
        ];
        expect(kept.length).toBeGreaterThan(0);
        for (const image of kept) {
          kinds.push(image.kind);
          expect(image.imagePath.startsWith(crops)).toBe(true);
          const bytes = await readFile(image.imagePath);
          expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
          const link = image.original
            ? `![](memora-asset:${image.assetId} "original")`
            : `![](memora-asset:${image.assetId})`;
          expect(cropped.markdown.split(link).length - 1).toBe(1);
        }
        expect(cropLinkIds(cropped.markdown)).toHaveLength(kept.length);
        const unlinked = resolveFormulaTokens(cropped, new Map()).markdown.replace(
          /!\[\]\(memora-asset:[0-9a-f-]{36}( "original")?\)/g,
          (_link, original: string | undefined) => (original ? "\uE000" : "<!-- image -->")
        );
        expect(unlinked.replace(/\n\n\uE000/g, "")).toBe(plain.markdown);
        // The flowchart's boxes, read inside the picture (its figure note's text); the caption is not.
        if (pdf.endsWith("en-diagram.pdf")) {
          const flowchart = cropped.elementImages!.images.find(
            (image) => image.label === "flow_chart"
          );
          expect(flowchart?.text?.split("\n")).toContain("Bn1 = Bn2");
          expect(flowchart?.text).not.toContain("Figure 3");
        }
      }
      expect(new Set(kinds)).toEqual(new Set(["picture", "table", "formula"]));
    }, 600_000);
  }
);

function offlineDoclingEnv(workDir: string): NodeJS.ProcessEnv {
  return {
    PATH: join(doclingRoot, "bin"),
    HOME: join(workDir, "home"),
    TMPDIR: join(workDir, "tmp"),
    LANG: "en_US.UTF-8",
    DOCLING_ARTIFACTS_PATH: join(doclingRoot, "artifacts"),
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    HTTP_PROXY: "http://127.0.0.1:9",
    HTTPS_PROXY: "http://127.0.0.1:9",
    ALL_PROXY: "http://127.0.0.1:9",
    NO_PROXY: ""
  };
}

function emptyConversion(markdown: string): MarkdownConversionResult {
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
    metadata: {}
  };
}
