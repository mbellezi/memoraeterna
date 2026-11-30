import { describe, expect, it } from "vitest";

import {
  atlasLibrary,
  chosenNoteId,
  chosenTopicId,
  neighbourhoodOf,
  pageOf
} from "./__fixtures__/atlas-screen-fixtures";
import { buildIndex } from "./atlas-model";
import {
  noteRelationRows,
  stanceCounts,
  topicNeighbours,
  topicPath,
  topicStanceCounts
} from "./atlas-selection";

const atlas = atlasLibrary();
const index = buildIndex(atlas);

describe("a chosen note's relations", () => {
  const noteId = chosenNoteId(atlas);
  const rows = noteRelationRows(neighbourhoodOf(atlas, noteId), index);

  it("are the note's own, each with the other note, its kind and how it reads from here", () => {
    expect(rows.length).toBe(10);
    expect(rows.every((row) => row.noteId !== noteId && row.onMap)).toBe(true);
    expect(rows[0]).toMatchObject({ type: "supports", stance: "supports", arrow: "none" });
    // The fixture alternates the stored direction; read from the chosen note it is in or out.
    expect(new Set(rows.map((row) => row.arrow))).toEqual(new Set(["none", "in", "out"]));
    expect(rows[9]!.suggested).toBe(true);
  });

  it("count by kind in the legend's order", () => {
    const counts = stanceCounts(rows);
    expect(counts.map((item) => item.stance)).toEqual([
      "supports",
      "contradicts",
      "extends",
      "depends_on",
      "example_of",
      "related"
    ]);
    expect(counts.reduce((sum, item) => sum + item.count, 0)).toBe(10);
  });

  it("say when the other note has no place on the map", () => {
    const answer = neighbourhoodOf(atlas, noteId);
    const gone = "00000000-0000-4000-8000-0000000fffff";
    const other = answer.edges[0]!.lo === noteId ? answer.edges[0]!.hi : answer.edges[0]!.lo;
    const moved = JSON.parse(JSON.stringify(answer).replaceAll(other, gone)) as typeof answer;
    expect(noteRelationRows(moved, index).find((row) => row.noteId === gone)?.onMap).toBe(false);
  });
});

describe("a chosen topic's neighbours", () => {
  const topicId = chosenTopicId(atlas);
  const page = pageOf(atlas, topicId);

  it("are the connected topics that are on the map, strongest first", () => {
    const neighbours = topicNeighbours(page, index);
    expect(neighbours.length).toBe(5);
    expect(neighbours.map((item) => item.count)).toEqual([31, 25, 19, 13, 7]);
  });

  it("fold the stored kinds into the six of the legend", () => {
    const counts = Object.fromEntries(
      topicStanceCounts(page).map((item) => [item.stance, item.count])
    );
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(82);
    expect(counts.supports).toBe(26);
  });

  it("have a path from their area down", () => {
    const topic = index.byId.get(topicId)!;
    const path = topicPath(index, topic);
    expect(path.at(-1)!.id).toBe(topicId);
    expect(path[0]!.depth).toBe(1);
    expect(path.map((item) => item.depth)).toEqual(path.map((_, at) => at + 1));
  });
});
