import type { ImportConfig } from "@app/domain";

import { sniffImage } from "./web-image-fetch.js";

/** Why a captured picture was not held. */
export type HeldPictureRefusal = "not_a_picture" | "too_large" | "too_many" | "full";

interface HeldCapture {
  pageUrl: string;
  expiresAt: number;
  bytes: number;
  pictures: number;
  /** Every address of each picture (its `src`, the source the browser chose, its `srcset`). */
  byAddress: Map<string, Uint8Array>;
}

/**
 * A captured page's pictures (F7): the browser extension reads the pictures of the page's own site
 * with the browser's session and sends each before the page, under the page capture's request id.
 * They wait here, in memory only, until the page arrives (`take`) or their time runs out; the
 * desktop never sees the cookies that fetched them. Bounded per capture (the web image keeper's
 * picture and byte limits) and in all (`heldMaxBytes`); only bytes of a kept format are held.
 */
export function createCapturedPictures(
  webImages: Pick<
    ImportConfig["webImages"],
    "maxImages" | "maxBytesPerImage" | "maxTotalBytes" | "heldTtlMs" | "heldMaxBytes"
  >,
  now: () => number = Date.now
) {
  const held = new Map<string, HeldCapture>();

  const sweep = () => {
    const at = now();
    for (const [requestId, capture] of held) if (capture.expiresAt <= at) held.delete(requestId);
  };
  const heldBytes = () => [...held.values()].reduce((total, capture) => total + capture.bytes, 0);

  function hold(input: {
    requestId: string;
    pageUrl: string;
    url: string;
    aliases: readonly string[];
    bytes: Uint8Array;
  }): { held: true } | { held: false; reason: HeldPictureRefusal } {
    sweep();
    if (!sniffImage(input.bytes)) return { held: false, reason: "not_a_picture" };
    if (input.bytes.byteLength > webImages.maxBytesPerImage)
      return { held: false, reason: "too_large" };
    const capture = held.get(input.requestId) ?? {
      pageUrl: input.pageUrl,
      expiresAt: now() + webImages.heldTtlMs,
      bytes: 0,
      pictures: 0,
      byAddress: new Map<string, Uint8Array>()
    };
    // One capture is one page: a picture sent for another page under the same id is not its own.
    if (capture.pageUrl !== input.pageUrl) return { held: false, reason: "too_many" };
    if (capture.pictures >= webImages.maxImages) return { held: false, reason: "too_many" };
    if (capture.bytes + input.bytes.byteLength > webImages.maxTotalBytes)
      return { held: false, reason: "too_large" };
    if (heldBytes() + input.bytes.byteLength > webImages.heldMaxBytes)
      return { held: false, reason: "full" };
    for (const address of new Set([input.url, ...input.aliases]))
      capture.byAddress.set(address, input.bytes);
    capture.pictures += 1;
    capture.bytes += input.bytes.byteLength;
    held.set(input.requestId, capture);
    return { held: true };
  }

  /** The pictures held for a page capture, by address; they are released either way. */
  function take(requestId: string, pageUrl: string): Map<string, Uint8Array> {
    sweep();
    const capture = held.get(requestId);
    held.delete(requestId);
    return capture && capture.pageUrl === pageUrl ? capture.byAddress : new Map();
  }

  return { hold, take, heldBytes };
}

export type CapturedPictures = ReturnType<typeof createCapturedPictures>;
