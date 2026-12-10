import { describe, expect, it } from "vitest";

import { ocrFormulaFixture } from "./fixtures/ocr-formula.js";
import {
  estimateImageInputTokens,
  estimateImagesInputTokens,
  imagePixelSize,
  imageTokenFamily
} from "./image-tokens.js";

/** A PNG header (signature and IHDR) of the given size; enough for the size reader. */
function png(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return { mediaType: "image/png" as const, base64: bytes.toString("base64") };
}

/** A JPEG with an APP0 segment and then its SOF0 frame header. */
function jpeg(width: number, height: number) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.alloc(14)]);
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
  return { mediaType: "image/jpeg" as const, base64: bytes.toString("base64") };
}

/**
 * Input tokens gpt-5.6-luna reported on 2026-12-10 for the formula prompt (about 51 text tokens) with
 * one crop each, by crop size: a sample of the 48 measured.
 */
const measured = [
  { width: 714, height: 119, inputTokens: 161 },
  { width: 455, height: 42, inputTokens: 87 },
  { width: 547, height: 80, inputTokens: 115 },
  { width: 669, height: 74, inputTokens: 126 },
  { width: 397, height: 45, inputTokens: 82 },
  { width: 692, height: 45, inputTokens: 103 },
  { width: 581, height: 93, inputTokens: 119 },
  { width: 252, height: 84, inputTokens: 79 }
];
const promptTokens = 51;

describe("planned image tokens", () => {
  it("reads the size of a PNG and a JPEG, and of the OCR fixture", () => {
    expect(imagePixelSize(png(714, 119))).toEqual({ width: 714, height: 119 });
    expect(imagePixelSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imagePixelSize(ocrFormulaFixture)).toEqual({ width: 252, height: 84 });
    expect(imagePixelSize({ mediaType: "image/png", base64: "bm90IGFuIGltYWdl" })).toBeNull();
  });

  it("plans a Codex image at or above what Luna reported, and within a few tokens of it", () => {
    for (const sample of measured) {
      const planned = estimateImageInputTokens(png(sample.width, sample.height), "openai-codex");
      const reported = sample.inputTokens - promptTokens;
      expect(planned).toBeGreaterThanOrEqual(reported);
      expect(planned - reported).toBeLessThanOrEqual(30);
    }
  });

  it("plans Gemini by its tiles and an unknown provider by the larger rule", () => {
    expect(imageTokenFamily("google")).toBe("gemini");
    expect(imageTokenFamily("openai-compatible")).toBe("unknown");
    expect(estimateImageInputTokens(png(300, 100), "google")).toBe(258);
    expect(estimateImageInputTokens(png(714, 119), "google")).toBe(258);
    expect(estimateImageInputTokens(png(1600, 900), "google")).toBe(258 * 6);
    const unknown = estimateImageInputTokens(png(714, 119), "openai-compatible");
    expect(unknown).toBe(
      Math.max(
        estimateImageInputTokens(png(714, 119), "openai-codex"),
        estimateImageInputTokens(png(714, 119), "google")
      )
    );
  });

  it("plans an unreadable image as a large one and sums a request's images", () => {
    const unreadable = { mediaType: "image/png" as const, base64: "bm90IGFuIGltYWdl" };
    expect(estimateImageInputTokens(unreadable, "openai-codex")).toBe(
      estimateImageInputTokens(png(2048, 2048), "openai-codex")
    );
    expect(estimateImagesInputTokens(undefined, "openai-codex")).toBe(0);
    expect(estimateImagesInputTokens([png(64, 64), png(64, 64)], "openai-codex")).toBe(
      2 * estimateImageInputTokens(png(64, 64), "openai-codex")
    );
  });
});
