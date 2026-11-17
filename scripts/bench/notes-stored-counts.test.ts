import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  readNoteRequests,
  storedCountsByRequest,
  storedNoteCountsSql
} from "./notes-stored-counts.ts";

describe("the soak's stored note counts for the note replay (SOAK24B repair R7)", () => {
  const requests = [
    { id: "soak-job-a", callInputs: { sourceItemId: "s1" } },
    { id: "random-b", callInputs: { sourceItemId: "s2" } },
    { id: "random-c", callInputs: { sourceItemId: "s3" } },
    { id: "no-source", callInputs: {} },
    { id: "no-inputs" }
  ];

  it("maps each request to the notes created from its source, 0 where none were stored", () => {
    expect(
      storedCountsByRequest(requests, [
        { id: "s1", notes: 7 },
        { id: "s2", notes: 3 },
        { id: "other", notes: 9 }
      ])
    ).toEqual({ "soak-job-a": 7, "random-b": 3, "random-c": 0 });
  });

  it("counts the notes by their source item, whatever their status", () => {
    expect(storedNoteCountsSql).toContain("created_from_source_item_id = any($1::uuid[])");
    expect(storedNoteCountsSql).not.toContain("status");
  });

  it("reads the request files of a folder and skips its index", async () => {
    const folder = await mkdtemp(join(tmpdir(), "notes-stored-counts-"));
    await writeFile(join(folder, "index.json"), JSON.stringify({ kind: "notes" }));
    await writeFile(join(folder, "random-x.json"), JSON.stringify(requests[1]));
    await writeFile(join(folder, "readme.md"), "not a request");
    expect((await readNoteRequests(folder)).map((request) => request.id)).toEqual(["random-b"]);
  });
});
