import { describe, expect, it } from "vitest";

import { topicHueIndices } from "../../apps/desktop/src/renderer/components/graph/topic-hue";
import { topicHueOf } from "../../packages/db/src/repositories/topicHueRepository";
import { fixtureHues } from "./fake-api";

// One rule in three places (T233 round 4): `topics.hues` (its SQL is checked against `topicHueOf` on
// a real database by the repository's sidecar test), the renderer's fallback before the store
// answers, and the fixture screens' fake. All three on one tree: two areas, the first with seven
// sub-topics, its first sub-topic with six of its own, the second area with one.
interface Row {
  id: string;
  parentId: string | null;
  depth: number;
}
const root: Row = { id: "root", parentId: null, depth: 0 };
const pad = (n: number) => String(n).padStart(2, "0");
const rows: Row[] = [root];
const add = (parentId: string, count: number, prefix: string, depth: number) => {
  const made: Row[] = [];
  for (let i = 0; i < count; i += 1) made.push({ id: `${prefix}${pad(i)}`, parentId, depth });
  rows.push(...made);
  return made;
};
const [areaA, areaB] = add("root", 2, "a", 1);
const subA = add(areaA!.id, 7, `${areaA!.id}-s`, 2);
add(subA[0]!.id, 6, `${subA[0]!.id}-g`, 3);
add(areaB!.id, 1, `${areaB!.id}-s`, 2);

/** The reference: the rule over each topic's rank by creation (the rows' order). */
function reference(): Map<string, number> {
  const ranks = new Map<string | null, number>();
  const hues = new Map<string, number>();
  for (const row of rows) {
    if (row.depth === 0) continue;
    const rank = ranks.get(row.parentId) ?? 0;
    ranks.set(row.parentId, rank + 1);
    hues.set(row.id, topicHueOf(row.depth === 1 ? null : hues.get(row.parentId!)!, rank));
  }
  return hues;
}

describe("topic hues: the database's rule, the renderer's fallback and the fixture fake agree", () => {
  it("on one tree of depth 3", () => {
    const expected = reference();
    // The fallback ranks by title; the titles here follow creation, so the ranks are the same.
    const fallback = topicHueIndices(
      rows.map((row) => ({ ...row, title: row.id })),
      6,
      new Map()
    );
    fallback.delete("root");
    expect(fallback).toEqual(expected);
    const fake = new Map(
      fixtureHues({ "topics.shape": { nodes: rows } }).map((row) => [row.topicId, row.hue] as const)
    );
    expect(fake).toEqual(expected);
  });

  it("never gives a child its parent's hue, and a parent with five children shows six hues", () => {
    const hues = reference();
    for (const row of rows)
      if (row.depth >= 2) expect(hues.get(row.id)).not.toBe(hues.get(row.parentId!));
    expect(
      new Set([areaA!.id, ...subA.slice(0, 5).map((row) => row.id)].map((id) => hues.get(id))).size
    ).toBe(6);
  });

  it("follows a parent the store holds for a child it does not hold yet", () => {
    const fallback = topicHueIndices(
      rows.map((row) => ({ ...row, title: row.id })),
      6,
      new Map([[areaB!.id, 4]])
    );
    expect(fallback.get(areaB!.id)).toBe(4);
    expect(fallback.get(`${areaB!.id}-s00`)).toBe(5);
  });
});
