import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertIdPrefix,
  fidelityOf,
  pickParameters,
  prepareExportFolder,
  readmeLine,
  requestFileSchema,
  requestId,
  seededShuffle,
  uuidsIn,
  writeRequestFiles
} from "./request.ts";
import { sampleRequest } from "./fixtures/sample-request.ts";

describe("request files", () => {
  let directory = "";
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "clone-replay-request-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("calls a replay faithful only when the helper's input tokens equal the soak row's", () => {
    expect(fidelityOf(1020, 1020)).toBe("faithful");
    expect(fidelityOf(1019, 1020)).toBe("indicative");
    expect(fidelityOf(undefined, 1020)).toBe("indicative");
    expect(fidelityOf(1020, null)).toBe("indicative");
    expect(fidelityOf(null, null)).toBe("indicative");
  });

  it("keeps only the generation parameters of an audit row", () => {
    expect(
      pickParameters({
        temperature: 0.7,
        topP: 0.8,
        topK: 20,
        presencePenalty: 1.5,
        maxTokens: 4096,
        requestOptions: { grammar: { steps: 12 } },
        items: 3
      })
    ).toEqual({ temperature: 0.7, topP: 0.8, topK: 20, presencePenalty: 1.5, maxTokens: 4096 });
    expect(pickParameters(null)).toEqual({});
    expect(pickParameters([1, 2])).toEqual({});
  });

  it("finds the uuids of a job payload and refuses a malformed id prefix", () => {
    const a = "67ed0aea-0000-4000-8000-000000000001";
    const b = "d966cac0-0000-4000-8000-000000000002";
    expect(uuidsIn({ sourceItemId: a, nested: [{ documentId: b }, "x"], other: 3 })).toEqual([
      a,
      b
    ]);
    expect(assertIdPrefix("c232cb5f")).toBe("c232cb5f");
    expect(() => assertIdPrefix("C232'; drop")).toThrow(/Not an id prefix/u);
  });

  it("draws the same seeded order every time and a different one for another seed", () => {
    const items = Array.from({ length: 30 }, (_, index) => `s${index}`);
    expect(seededShuffle(items, 20261115)).toEqual(seededShuffle(items, 20261115));
    expect(seededShuffle(items, 20261115)).not.toEqual(seededShuffle(items, 20261116));
    expect([...seededShuffle(items, 7)].sort()).toEqual([...items].sort());
  });

  it("makes file stems from free parts", () => {
    expect(requestId("lt-source", "67ED0AEA", "source_chunks", "b0")).toBe(
      "lt-source-67ed0aea-source_chunks-b0"
    );
    expect(requestId("judge", "a/b c")).toBe("judge-a-b-c");
  });

  it("refuses to write over a frozen export unless asked", async () => {
    const folder = join(directory, "frozen");
    await prepareExportFolder(folder, false);
    await writeFile(join(folder, "a.json"), "{}\n");
    await expect(prepareExportFolder(folder, false)).rejects.toThrow(/frozen once written/u);
    // --replace moves the old export whole to the Trash: no stale request file stays beside the new.
    const trash = join(directory, "trash");
    const moved = await prepareExportFolder(folder, true, trash);
    expect(moved).toMatch(/[/\\]trash[/\\]frozen-replaced-\d{8}T\d{9}Z$/u);
    expect(await readdir(folder)).toEqual([]);
    expect(await readdir(moved!)).toEqual(["a.json"]);
    await expect(prepareExportFolder(folder, true, trash)).resolves.toBeNull();
  });

  it("writes valid request files and refuses a duplicate id", async () => {
    const folder = join(directory, "write");
    await prepareExportFolder(folder, false);
    await writeRequestFiles(folder, [sampleRequest(), sampleRequest({ id: "sample-2" })]);
    expect((await readdir(folder)).sort()).toEqual(["sample-1.json", "sample-2.json"]);
    const read = requestFileSchema.parse(
      JSON.parse(await readFile(join(folder, "sample-1.json"), "utf8"))
    );
    expect(read.soak?.inputTokens).toBe(1020);
    await expect(
      writeRequestFiles(join(directory, "dup"), [sampleRequest(), sampleRequest()])
    ).rejects.toThrow(/Duplicate request id/u);
  });

  it("lists an export in one README line", () => {
    expect(
      readmeLine({
        kind: "graph",
        writtenAt: "2026-11-16T13:00:00.000Z",
        clone: "/clone",
        copy: "/copy",
        requests: 31,
        inputHashMatches: 29,
        excluded: { graph_job_row_missing: 0 },
        facts: ["Builder: head."]
      })
    ).toBe(
      "- `graph/` (2026-11-16T13:00:00.000Z): 31 file(s), 29 with the soak's exact input; " +
        "excluded: graph_job_row_missing 0. Builder: head."
    );
  });
});
