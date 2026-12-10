import type { AiInputImage } from "./contracts.js";

/**
 * How many input tokens an image costs a remote model, planned before the call (the context-window
 * check, the RemoteBudget reservation and the DEV harness cap). Text is planned at a byte a token;
 * an image is planned from its pixel size, read from its PNG or JPEG header.
 *
 * - OpenAI through ChatGPT/Codex sign-in (`openai-codex`), measured 2026-12-10 on gpt-5.6-luna through the
 *   Codex Responses backend with 48 display-formula crops (397x42 to 722x119 px) and the 252x84 test
 *   fixture: input tokens were 50.7 + 1.197 per 32x32-pixel patch, within 0.4 token for every
 *   image (`docs/spikes/ocr-models-2026-12.md`). The plan takes 1.25 a patch plus 16 for the
 *   image's own markers.
 * - Gemini, from Google's published rule (not measured here): 258 tokens for an image up to
 *   384 px on both sides, else 258 for each 768x768 tile.
 * - Any other provider (an OpenAI-compatible server, whose model may price images either way) takes
 *   the larger of the two, so the plan never under-counts.
 *
 * An image whose size cannot be read is planned as a 2048x2048 one under the same rule.
 */
export const imageTokenPlan = {
  patchPixels: 32,
  tokensPerPatch: 1.25,
  tokensPerImage: 16,
  geminiTilePixels: 768,
  geminiSmallPixels: 384,
  geminiTokensPerTile: 258,
  unknownSidePixels: 2_048
} as const;

export type ImageTokenFamily = "openai" | "gemini" | "unknown";

/** The family a provider's images are priced by. */
export function imageTokenFamily(provider: string): ImageTokenFamily {
  if (provider === "openai-codex") return "openai";
  if (provider === "google") return "gemini";
  return "unknown";
}

/** Width and height from a PNG (IHDR) or JPEG (first SOFn) header, or null. */
export function imagePixelSize(image: AiInputImage): { width: number; height: number } | null {
  // The header is in the first bytes; a JPEG's frame marker may follow large metadata segments.
  const bytes = Buffer.from(image.base64.slice(0, 96 * 1024), "base64");
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes.toString("latin1", 1, 4) === "PNG" &&
    bytes.toString("latin1", 12, 16) === "IHDR"
  ) {
    return positive(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      const length = bytes.readUInt16BE(offset + 2);
      const frame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (frame) return positive(bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5));
      offset += 2 + length;
    }
  }
  return null;
}

function positive(width: number, height: number) {
  return width > 0 && height > 0 ? { width, height } : null;
}

function openAiTokens(width: number, height: number): number {
  const { patchPixels, tokensPerPatch, tokensPerImage } = imageTokenPlan;
  const patches = Math.ceil(width / patchPixels) * Math.ceil(height / patchPixels);
  return Math.ceil(patches * tokensPerPatch) + tokensPerImage;
}

function geminiTokens(width: number, height: number): number {
  const { geminiSmallPixels, geminiTilePixels, geminiTokensPerTile } = imageTokenPlan;
  if (width <= geminiSmallPixels && height <= geminiSmallPixels) return geminiTokensPerTile;
  return (
    Math.ceil(width / geminiTilePixels) * Math.ceil(height / geminiTilePixels) * geminiTokensPerTile
  );
}

/** The planned input tokens of one image for a provider. */
export function estimateImageInputTokens(image: AiInputImage, provider: string): number {
  const size = imagePixelSize(image) ?? {
    width: imageTokenPlan.unknownSidePixels,
    height: imageTokenPlan.unknownSidePixels
  };
  const family = imageTokenFamily(provider);
  if (family === "openai") return openAiTokens(size.width, size.height);
  if (family === "gemini") return geminiTokens(size.width, size.height);
  return Math.max(openAiTokens(size.width, size.height), geminiTokens(size.width, size.height));
}

/** The planned input tokens of a request's images. */
export function estimateImagesInputTokens(
  images: readonly AiInputImage[] | undefined,
  provider: string
): number {
  return (images ?? []).reduce((sum, image) => sum + estimateImageInputTokens(image, provider), 0);
}
