import { openPublicUrl, readBoundedBytes, type ExternalPageFetch } from "./source-url-preview.js";

/** The image formats a web page's picture is kept in; anything else (SVG, AVIF, ICO…) is not. */
export type WebImageFormat = {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  extension: ".png" | ".jpg" | ".webp" | ".gif";
};

export interface SniffedImage extends WebImageFormat {
  width: number;
  height: number;
}

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
const be16 = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
const le16 = (bytes: Uint8Array, at: number) => bytes[at]! | (bytes[at + 1]! << 8);
const be32 = (bytes: Uint8Array, at: number) =>
  ((bytes[at]! << 24) >>> 0) + (bytes[at + 1]! << 16) + (bytes[at + 2]! << 8) + bytes[at + 3]!;
const le24 = (bytes: Uint8Array, at: number) =>
  bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);

/** A JPEG's size from its first frame header (SOF0–SOF15, not DHT, JPG or DAC). */
function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers without a length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: be16(bytes, at + 5), width: be16(bytes, at + 7) };
    at += 2 + be16(bytes, at + 2);
  }
  return null;
}

/**
 * An image's format and size read from its own bytes (never from a header the server sent):
 * PNG, JPEG, WebP (lossy, lossless, extended) and GIF. Null for anything else or a truncated file.
 */
export function sniffImage(bytes: Uint8Array): SniffedImage | null {
  if (bytes.length >= 24 && ascii(bytes, 1, "PNG") && bytes[0] === 0x89 && ascii(bytes, 12, "IHDR"))
    return {
      mimeType: "image/png",
      extension: ".png",
      width: be32(bytes, 16),
      height: be32(bytes, 20)
    };
  if (bytes.length >= 10 && (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")))
    return {
      mimeType: "image/gif",
      extension: ".gif",
      width: le16(bytes, 6),
      height: le16(bytes, 8)
    };
  if (bytes.length >= 30 && ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) {
    const webp = { mimeType: "image/webp" as const, extension: ".webp" as const };
    if (ascii(bytes, 12, "VP8 "))
      return {
        ...webp,
        width: le16(bytes, 26) & 0x3fff,
        height: le16(bytes, 28) & 0x3fff
      };
    if (ascii(bytes, 12, "VP8L"))
      return {
        ...webp,
        width: 1 + (((bytes[22]! & 0x3f) << 8) | bytes[21]!),
        height: 1 + (((bytes[24]! & 0x0f) << 10) | (bytes[23]! << 2) | ((bytes[22]! & 0xc0) >> 6))
      };
    if (ascii(bytes, 12, "VP8X"))
      return { ...webp, width: 1 + le24(bytes, 24), height: 1 + le24(bytes, 27) };
    return null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return size ? { mimeType: "image/jpeg", extension: ".jpg", ...size } : null;
  }
  return null;
}

/**
 * One picture of a web page, fetched the way the page itself is read (public addresses only,
 * checked on every redirect; no cookies; bounded in time and size), with the page's origin as the
 * referrer a browser would send. Its format is read from its bytes; anything that is not a kept
 * format is refused (`errors.ingestion.urlUnsupportedContent`).
 */
export async function readPublicImage(
  url: string,
  fetchExternalPage: ExternalPageFetch,
  limits: { timeoutMs: number; maxBytes: number; referer?: string }
): Promise<{ bytes: Uint8Array; image: SniffedImage; url: string }> {
  const { response, url: finalUrl } = await openPublicUrl(url, fetchExternalPage, {
    // PNG and JPEG first: the writer reads those, so the picture can be described.
    accept: "image/png,image/jpeg,image/gif;q=0.9,image/*;q=0.5",
    timeoutMs: limits.timeoutMs,
    ...(limits.referer ? { referer: limits.referer } : {})
  });
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(
      response.status === 404 || response.status === 410
        ? "errors.ingestion.urlNotFound"
        : response.status === 401 || response.status === 403 || response.status === 429
          ? "errors.ingestion.urlAccessDenied"
          : "errors.ingestion.urlFetchFailed"
    );
  }
  const bytes = await readBoundedBytes(response, limits.maxBytes);
  const image = sniffImage(bytes);
  if (!image || image.width <= 0 || image.height <= 0)
    throw new Error("errors.ingestion.urlUnsupportedContent");
  return { bytes, image, url: finalUrl.toString() };
}
