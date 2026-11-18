import { describe, expect, it } from "vitest";

import { chipTopics, chipVerdict, type Located, type Ref } from "./path-chip.js";

const ref = (kind: string, id: string, title: string): Ref => ({ kind, id, title });
const note = ref("note", "n1", "Lactic acid");
const root = ref("topic", "t0", "");
const located = (...path: Ref[]): Located => ({ object: note, primaryPath: [...path, note] });

describe("chipTopics", () => {
  it("keeps the topics under the untitled root, without the object", () => {
    const at = located(
      root,
      ref("topic", "t1", "Life sciences"),
      ref("topic", "t2", "Fermentation")
    );
    expect(chipTopics(at).map((topic) => topic.title)).toEqual(["Life sciences", "Fermentation"]);
    expect(chipTopics(located(root, ref("source", "s1", "Food microbiology")))).toEqual([]);
  });
});

describe("chipVerdict", () => {
  const placed = located(
    root,
    ref("topic", "t1", "Life sciences"),
    ref("topic", "t2", "Fermentation")
  );

  it("agrees when the chip reads the topics of the primary path", () => {
    const verdict = chipVerdict("Life sciences › Fermentation", placed);
    expect(verdict).toMatchObject({ agree: true });
    expect(verdict.agree && verdict.topics.map((topic) => topic.id)).toEqual(["t1", "t2"]);
  });

  it("never lets an empty chip agree with a note held only by the root", () => {
    expect(chipVerdict("", located(root))).toEqual({
      agree: false,
      reason: 'the located note has no topic path (chip "")'
    });
  });

  it("names a missing chip, a missing note and a different path", () => {
    expect(chipVerdict(null, placed)).toMatchObject({
      agree: false,
      reason: "the row shows no path chip"
    });
    expect(chipVerdict("Life sciences", null)).toMatchObject({
      agree: false,
      reason: "objects.locate found no note for the row"
    });
    expect(chipVerdict("Life sciences", placed)).toEqual({
      agree: false,
      reason: 'the chip reads "Life sciences", objects.locate gives "Life sciences › Fermentation"'
    });
  });
});
