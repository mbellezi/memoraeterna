import { describe, expect, it } from "vitest";

import { boardWork, resetBoardWork } from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { clusterMarks, layoutBranchLabels, type BranchLabelMark } from "./branch-labels";

/**
 * The work the notes view's labels cost, counted, not timed (the performance track of round 5): 400
 * notes in 12 topics at the 1440 frame. The numbers are boards built, marks put on them, requests
 * placed and options weighed (`boardWork`); a budget holds them, so a change that builds a board for
 * each attempt shows here on any machine.
 */
const size = { width: 892, height: 532 };

/** 400 notes in 12 topics: each topic a blob round a ring, deterministic. */
function marks400(ring: { x: number; y: number } = { x: 300, y: 170 }): {
  marks: BranchLabelMark[];
  titles: Map<string, string>;
} {
  const marks: BranchLabelMark[] = [];
  const titles = new Map<string, string>();
  let state = 7;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  for (let topic = 0; topic < 12; topic += 1) {
    const id = `topic-${topic}`;
    titles.set(id, `TOPIC ${topic}`);
    const angle = (topic / 12) * Math.PI * 2;
    const cx = size.width / 2 + Math.cos(angle) * ring.x;
    const cy = size.height / 2 + Math.sin(angle) * ring.y;
    const count = topic < 4 ? 34 : 33;
    for (let note = 0; note < count; note += 1) {
      const around = random() * Math.PI * 2;
      const reach = Math.sqrt(random()) * 62;
      marks.push({
        id: `${id}:${note}`,
        text: `Note ${topic}-${note} about the subject`,
        x: cx + Math.cos(around) * reach,
        y: cy + Math.sin(around) * reach * 0.7,
        r: 3 + random() * 4,
        weight: Math.floor(random() * 6),
        group: id
      });
    }
  }
  return { marks, titles };
}

/** The labels of one drawing: the work counted, then the budget. */
function work(ring?: { x: number; y: number }) {
  const { marks, titles } = marks400(ring);
  expect(marks).toHaveLength(400);
  const clusters = clusterMarks(marks, size, (group) => titles.get(group) ?? "");
  expect(clusters).toHaveLength(12);
  resetBoardWork();
  const result = layoutBranchLabels({
    ...size,
    locale: "en",
    measure: tableMeasure,
    marks,
    clusters
  });
  return {
    ...boardWork,
    named: result.placed.filter((label) => label.id.startsWith("cluster:")).length
  };
}

describe("the notes view's labels cost a bounded amount of work (performance)", () => {
  // The budget: two boards (the names', the notes'), each with the 400 dots once, no board built for a
  // try that failed; requests and options in proportion to the 12 names and the notes asked.
  const budget = { boards: 2, marks: 800, places: 140, options: 700 };

  it("places 400 notes in 12 topics, spread out, within the budget", () => {
    const spent = work();
    expect(spent.named).toBe(12);
    expect(spent.boards).toBeLessThanOrEqual(budget.boards);
    expect(spent.marks).toBeLessThanOrEqual(budget.marks);
    expect(spent.places).toBeLessThanOrEqual(budget.places);
    expect(spent.options).toBeLessThanOrEqual(budget.options);
  });

  it("holds the same budget with the topics packed close, where the names must try cell after cell", () => {
    const spent = work({ x: 150, y: 90 });
    expect(spent.boards).toBeLessThanOrEqual(budget.boards);
    expect(spent.marks).toBeLessThanOrEqual(budget.marks);
    // More tries, bounded by the tiers and outer dots of each name, never a board for each.
    expect(spent.places).toBeLessThanOrEqual(budget.places * 8);
  });
});
