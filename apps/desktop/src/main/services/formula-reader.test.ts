import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createFormulaReader, type FormulaOcrPort } from "./formula-reader.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(port: FormulaOcrPort, concurrency = 2) {
  const root = await mkdtemp(join(tmpdir(), "formula-reader-"));
  roots.push(root);
  const reader = createFormulaReader({
    port,
    conversionDirectory: root,
    maxFormulas: 9,
    concurrency
  });
  return { root, reader };
}

async function crops(directory: string, count: number) {
  const images = [];
  for (let index = 0; index < count; index += 1) {
    const imagePath = join(directory, `formula-0000${index}.png`);
    await writeFile(imagePath, Buffer.from(`png-${index}`));
    images.push({
      index,
      token: `MEMORA-FORMULA-0000${index}`,
      originalText: "",
      pageNumber: 1,
      imagePath,
      width: 10,
      height: 10
    });
  }
  return { images, skipped: 0 };
}

describe("the import's formula reader", () => {
  it("asks for no crops when the OCR route has no model", async () => {
    const { reader } = await setup({
      ready: async () => false,
      read: async () => ({ kind: "unavailable" })
    });
    expect(await reader.begin({ data: new Uint8Array() })).toBeNull();
  });

  it("reads every crop, normalizes the answers and removes its folder", async () => {
    const sent: string[] = [];
    const { root, reader } = await setup({
      ready: async () => true,
      read: async (image) => {
        sent.push(Buffer.from(image.base64, "base64").toString());
        return { kind: "answer", text: image.base64.length > 0 ? "```latex\nx^2\n```" : "" };
      }
    });
    const begun = (await reader.begin({ data: new Uint8Array() }))!;
    expect(begun.limit).toBe(9);
    const stages: string[] = [];
    const readings = await reader.read(await crops(begun.directory, 3), undefined, (event) =>
      stages.push(event.stage)
    );
    expect([...readings.values()]).toEqual(["x^2", "x^2", "x^2"]);
    expect(sent.sort()).toEqual(["png-0", "png-1", "png-2"]);
    expect(new Set(stages)).toEqual(new Set(["reading_formulas"]));
    await begun.cleanup();
    expect(await readdir(root)).toEqual([]);
  });

  it("stops at an unavailable route and leaves the rest undecoded", async () => {
    let calls = 0;
    const { reader } = await setup(
      {
        ready: async () => true,
        read: async () => {
          calls += 1;
          return calls === 1 ? { kind: "answer", text: "a=b" } : { kind: "unavailable" };
        }
      },
      1
    );
    const begun = (await reader.begin({ data: new Uint8Array() }))!;
    const readings = await reader.read(await crops(begun.directory, 4), undefined, undefined);
    expect(calls).toBe(2);
    expect([...readings.values()]).toEqual(["a=b", null, null, null]);
    await begun.cleanup();
  });

  it("leaves a failed crop undecoded and never reads a path outside its folder", async () => {
    const { root, reader } = await setup({
      ready: async () => true,
      read: async (image) => {
        if (Buffer.from(image.base64, "base64").toString() === "png-0") throw new Error("invalid");
        return { kind: "answer", text: "y" };
      }
    });
    const begun = (await reader.begin({ data: new Uint8Array() }))!;
    const given = await crops(begun.directory, 2);
    const outside = join(root, "outside.png");
    await writeFile(outside, "secret");
    given.images.push({
      ...given.images[1]!,
      index: 2,
      token: "MEMORA-FORMULA-00002",
      imagePath: outside
    });
    const readings = await reader.read(given, undefined, undefined);
    expect(Object.fromEntries(readings)).toEqual({
      "MEMORA-FORMULA-00000": null,
      "MEMORA-FORMULA-00001": "y",
      "MEMORA-FORMULA-00002": null
    });
    await begun.cleanup();
  });

  it("stops when the import is canceled", async () => {
    const controller = new AbortController();
    const { reader } = await setup(
      {
        ready: async () => true,
        read: async () => {
          controller.abort();
          return { kind: "answer", text: "z" };
        }
      },
      1
    );
    const begun = (await reader.begin({ data: new Uint8Array() }))!;
    await expect(
      reader.read(await crops(begun.directory, 3), controller.signal, undefined)
    ).rejects.toThrow(/canceled/iu);
    await begun.cleanup();
  });
});
