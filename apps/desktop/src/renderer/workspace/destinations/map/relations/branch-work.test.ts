import { describe, expect, it } from "vitest";

import { tableMeasure } from "../../../../components/viz/font-metrics";
import { newWorkCounter } from "../../../../components/viz/label-board";
import { branchConfig } from "./branch-config";
import { planNotesFit } from "./branch-fit";
import { clusterMarks, layoutBranchLabels, namesOf, type BranchLabelMark } from "./branch-labels";

/**
 * The work the notes view's labels cost, counted, not timed (the performance track of rounds 5 and
 * 6): 400 notes in 12 topics. The numbers come from a counter the test passes in (`WorkCounter`);
 * production counts nothing. A budget holds them, so a change that builds a board for each try, or
 * weighs more boxes for a name than the stated bound, shows here on any machine.
 */
const roomy = { width: 892, height: 532 };
const dense = { width: 540, height: 395 };

/** 400 notes in 12 topics: each topic a blob round a ring, deterministic. */
function marks400(
  size: { width: number; height: number },
  ring: { x: number; y: number }
): { marks: BranchLabelMark[]; titles: Map<string, string> } {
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

/** The labels of one drawing, with the names placed once (the canvas keeps them while a hover comes and goes). */
function work(size: { width: number; height: number }, ring: { x: number; y: number }) {
  const { marks, titles } = marks400(size, ring);
  expect(marks).toHaveLength(400);
  const clusters = clusterMarks(marks, size, (group) => titles.get(group) ?? "");
  expect(clusters).toHaveLength(12);
  const counter = newWorkCounter();
  const names = namesOf(
    { ...size, locale: "en", measure: tableMeasure, work: counter },
    marks,
    clusters
  );
  // A hover and a second hover: the notes are laid out again, the names are the same fixed ones.
  const hover = (focus: string) =>
    layoutBranchLabels({
      ...size,
      locale: "en",
      measure: tableMeasure,
      marks: marks.map((mark) => (mark.id === focus ? { ...mark, focus: true } : mark)),
      clusters,
      names,
      work: counter
    });
  hover("topic-0:1");
  const afterOne = { ...counter };
  hover("topic-5:3");
  return { counter, afterOne, named: names.length };
}

describe("the notes view's labels cost a bounded amount of work (performance)", () => {
  // Each name weighs at most `nameCandidates` boxes (the stated bound), the grid fallback of an enclosed
  // central cluster aside; the notes go on one board, once for each layout, with the 400 dots once.
  const bound = branchConfig.nameCandidates * 12;

  it("places 400 notes in 12 topics, spread out: one board for the notes, names within the bound", () => {
    const spent = work(roomy, { x: 300, y: 170 });
    expect(spent.named).toBe(12);
    expect(spent.counter.candidates).toBeLessThanOrEqual(bound);
    // Two layouts (two hovers): one board and 400 dots each, no board for a try that failed.
    expect(spent.counter.boards).toBe(2);
    expect(spent.counter.marks).toBe(800);
    expect(spent.counter.places).toBeLessThanOrEqual(2 * 140);
  });

  it("holds the same bounds in a dense frame too small for its names, and a hover re-plans no name", () => {
    const spent = work(dense, { x: 120, y: 80 });
    expect(spent.named).toBe(12);
    expect(spent.counter.candidates).toBeLessThanOrEqual(bound + 12 * 400);
    // The hover costs the notes' board only: the name search counted nothing after the first layout.
    const second = {
      candidates: spent.counter.candidates - spent.afterOne.candidates,
      boards: spent.counter.boards - spent.afterOne.boards
    };
    expect(second.candidates).toBe(0);
    expect(second.boards).toBe(1);
  });

  it("fits a dense frame's dots with a bounded number of reserves", () => {
    const { marks, titles } = marks400(dense, { x: 120, y: 80 });
    const counter = newWorkCounter();
    const fit = planNotesFit({
      points: marks.map((mark) => ({
        id: mark.id,
        x: mark.x,
        y: mark.y,
        r: mark.r,
        group: mark.group ?? null
      })),
      frame: dense,
      base: { left: 48, right: 56, top: 56, bottom: 48 },
      textOf: (group) => titles.get(group) ?? "",
      locale: "en",
      measure: tableMeasure,
      zones: [],
      work: counter
    });
    expect(fit.scale).toBeGreaterThan(0);
    // At most nine reserves, each placing the 12 names: the whole fit is a fixed multiple of the bound.
    expect(counter.candidates).toBeLessThanOrEqual(9 * (bound + 12 * 400));
  });
});
