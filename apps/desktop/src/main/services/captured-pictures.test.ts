import { describe, expect, it } from "vitest";

import { createCapturedPictures } from "./captured-pictures.js";

function png(width: number, height: number, size = 33): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const limits = {
  maxImages: 2,
  maxBytesPerImage: 100,
  maxTotalBytes: 150,
  heldTtlMs: 1_000,
  heldMaxBytes: 200
};
const page = "https://intranet.example.org/wiki/Brakes";
const requestId = "5d0f4b8e-8f1e-4d8a-9a43-0d6c7e0b2a11";

describe("a captured page's pictures, held until the page arrives", () => {
  it("gives the page every address of each picture, once", () => {
    const pictures = createCapturedPictures(limits);
    const chart = png(800, 600);
    expect(
      pictures.hold({
        requestId,
        pageUrl: page,
        url: "https://intranet.example.org/media/chart.png",
        aliases: ["https://intranet.example.org/media/chart@2x.png"],
        bytes: chart
      })
    ).toEqual({ held: true });
    const taken = pictures.take(requestId, page);
    expect(taken.get("https://intranet.example.org/media/chart.png")).toBe(chart);
    expect(taken.get("https://intranet.example.org/media/chart@2x.png")).toBe(chart);
    expect(pictures.take(requestId, page).size).toBe(0);
    expect(pictures.heldBytes()).toBe(0);
  });

  it("holds only pictures, within the capture's and the app's bounds", () => {
    const pictures = createCapturedPictures(limits);
    const hold = (url: string, bytes: Uint8Array, id = requestId, pageUrl = page) =>
      pictures.hold({ requestId: id, pageUrl, url, aliases: [], bytes });
    expect(hold("https://x.test/a.html", new TextEncoder().encode("<html></html>"))).toEqual({
      held: false,
      reason: "not_a_picture"
    });
    expect(hold("https://x.test/big.png", png(10, 10, 101))).toEqual({
      held: false,
      reason: "too_large"
    });
    expect(hold("https://x.test/1.png", png(10, 10, 80))).toEqual({ held: true });
    // Past the capture's bytes (80 + 80 > 150), then past its count.
    expect(hold("https://x.test/2.png", png(10, 10, 80))).toEqual({
      held: false,
      reason: "too_large"
    });
    expect(hold("https://x.test/2.png", png(10, 10, 40))).toEqual({ held: true });
    expect(hold("https://x.test/3.png", png(10, 10, 30))).toEqual({
      held: false,
      reason: "too_many"
    });
    // Another page under the same id is not this capture's.
    expect(hold("https://x.test/4.png", png(10, 10, 30), requestId, "https://other.test/")).toEqual(
      { held: false, reason: "too_many" }
    );
    // All captures together: 120 held, 100 more would pass 200.
    const other = "0b8f7c3e-2a52-4b8e-9d1c-6f1e2a3b4c5d";
    expect(hold("https://x.test/5.png", png(10, 10, 100), other)).toEqual({
      held: false,
      reason: "full"
    });
    // A page captured at another address takes nothing.
    expect(pictures.take(requestId, "https://other.test/").size).toBe(0);
  });

  it("lets pictures go when their page never came", () => {
    let now = 0;
    const pictures = createCapturedPictures(limits, () => now);
    pictures.hold({
      requestId,
      pageUrl: page,
      url: `${page}/a.png`,
      aliases: [],
      bytes: png(9, 9)
    });
    expect(pictures.heldBytes()).toBe(33);
    now = 1_000;
    expect(pictures.take(requestId, page).size).toBe(0);
    expect(pictures.heldBytes()).toBe(0);
  });
});
