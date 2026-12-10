import { describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) =>
    host.startsWith("intranet.")
      ? [{ address: "10.0.0.7", family: 4 }]
      : [{ address: "93.184.216.34", family: 4 }]
  )
}));

import { readPublicImage, sniffImage } from "./web-image-fetch.js";

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const be32 = (value: number) => [
  value >>> 24,
  (value >> 16) & 255,
  (value >> 8) & 255,
  value & 255
];
const le16 = (value: number) => [value & 255, value >> 8];
const le24 = (value: number) => [value & 255, (value >> 8) & 255, value >> 16];

function pngBytes(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0x89,
    ...ascii("PNG"),
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    ...ascii("IHDR"),
    ...be32(width),
    ...be32(height),
    8,
    6,
    0,
    0,
    0,
    0,
    0,
    0,
    0
  ]);
}

function jpegBytes(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    // APP0 (JFIF), 16 bytes long, skipped.
    0xff,
    0xe0,
    0x00,
    0x10,
    ...ascii("JFIF"),
    0,
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    // SOF0: length, precision, height, width.
    0xff,
    0xc0,
    0x00,
    0x11,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1
  ]);
}

const riff = (chunk: string, body: number[]) =>
  Uint8Array.from([
    ...ascii("RIFF"),
    0,
    0,
    0,
    0,
    ...ascii("WEBP"),
    ...ascii(chunk),
    0,
    0,
    0,
    0,
    ...body,
    ...new Array(8).fill(0)
  ]);

describe("a web picture's format and size, read from its bytes", () => {
  it("reads PNG, JPEG, GIF and the three WebP kinds", () => {
    expect(sniffImage(pngBytes(800, 600))).toEqual({
      mimeType: "image/png",
      extension: ".png",
      width: 800,
      height: 600
    });
    expect(sniffImage(jpegBytes(1200, 675))).toMatchObject({
      mimeType: "image/jpeg",
      extension: ".jpg",
      width: 1200,
      height: 675
    });
    expect(
      sniffImage(Uint8Array.from([...ascii("GIF89a"), ...le16(320), ...le16(200), 0, 0]))
    ).toMatchObject({ mimeType: "image/gif", width: 320, height: 200 });
    // Lossy: a frame tag, the start code, then 14-bit width and height.
    expect(
      sniffImage(riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(480)]))
    ).toMatchObject({ mimeType: "image/webp", width: 640, height: 480 });
    // Lossless: the signature, then width-1 and height-1 in 14 bits each.
    const w = 400 - 1;
    const h = 300 - 1;
    expect(
      sniffImage(
        riff("VP8L", [
          0x2f,
          w & 0xff,
          ((w >> 8) & 0x3f) | ((h & 0x03) << 6),
          (h >> 2) & 0xff,
          (h >> 10) & 0x0f
        ])
      )
    ).toMatchObject({ width: 400, height: 300 });
    // Extended: flags, then width-1 and height-1 in 24 bits each.
    expect(sniffImage(riff("VP8X", [0, 0, 0, 0, ...le24(1919), ...le24(1079)]))).toMatchObject({
      width: 1920,
      height: 1080
    });
  });

  it("refuses anything else, whatever a server would call it", () => {
    for (const bytes of [
      Uint8Array.from(ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
      Uint8Array.from(ascii("<html>not a picture</html>")),
      Uint8Array.from([0x89, ...ascii("PNG")]),
      Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
    ])
      expect(sniffImage(bytes)).toBeNull();
  });
});

describe("a web picture fetched like the page", () => {
  const limits = { timeoutMs: 5_000, maxBytes: 1024, referer: "https://example.org/" };

  it("sends no cookie, follows no redirect by itself and names the page's origin", async () => {
    const fetch = vi.fn(
      async () => new Response(new Uint8Array(pngBytes(800, 600)), { status: 200 })
    );
    const read = await readPublicImage("https://cdn.example.org/a.png", fetch, limits);
    expect(read.image).toMatchObject({ mimeType: "image/png", width: 800 });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(init).toMatchObject({ credentials: "omit", redirect: "manual", method: "GET" });
    expect((init.headers as Record<string, string>).Referer).toBe("https://example.org/");
  });

  it("refuses a private address, a redirect into one, a non-picture and a picture too large", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith("/moved.png")
        ? new Response(null, {
            status: 302,
            headers: { location: "https://intranet.example.org/a.png" }
          })
        : url.endsWith("/page.html")
          ? new Response("<html></html>", { status: 200, headers: { "content-type": "image/png" } })
          : new Response(new Uint8Array(4096), { status: 200 })
    );
    await expect(
      readPublicImage("https://intranet.example.org/a.png", fetch, limits)
    ).rejects.toThrow("errors.ingestion.urlUnsafe");
    await expect(
      readPublicImage("https://cdn.example.org/moved.png", fetch, limits)
    ).rejects.toThrow("errors.ingestion.urlUnsafe");
    await expect(
      readPublicImage("https://cdn.example.org/page.html", fetch, limits)
    ).rejects.toThrow("errors.ingestion.urlUnsupportedContent");
    await expect(readPublicImage("https://cdn.example.org/big.png", fetch, limits)).rejects.toThrow(
      "errors.ingestion.urlTooLarge"
    );
    await expect(readPublicImage("http://cdn.example.org/a.png", fetch, limits)).rejects.toThrow(
      "errors.ingestion.urlInvalid"
    );
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain(
      "https://intranet.example.org/a.png"
    );
  });
});
