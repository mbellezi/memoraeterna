import { describe, expect, it } from "vitest";

import { chipTopics, chipVerdict, unnamedCrumb, type Located, type Ref } from "./path-chip.js";

const ref = (kind: string, id: string, title: string): Ref => ({ kind, id, title });
const note = ref("note", "n1", "Lactic acid");
const root = ref("topic", "t0", "");
const located = (...path: Ref[]): Located => ({ object: note, primaryPath: [...path, note] });
// The app's words for a crumb not named yet, as the panel's chip writes them.
const unnamed = unnamedCrumb("pt-BR");

describe("unnamedCrumb", () => {
  it("is the panel's own words for a place still being chosen", () => {
    expect(unnamedCrumb("pt-BR")).toBe("Lugar em definição");
    expect(unnamedCrumb("en")).not.toBe("");
  });
});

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
    const verdict = chipVerdict("Life sciences › Fermentation", placed, unnamed);
    expect(verdict).toMatchObject({ agree: true });
    expect(verdict.agree && verdict.topics.map((topic) => topic.id)).toEqual(["t1", "t2"]);
  });

  it("never lets an empty chip agree with a note held only by the root", () => {
    expect(chipVerdict("", located(root), unnamed)).toEqual({
      agree: false,
      reason: 'the located note has no topic path (chip "")'
    });
  });

  it("asks a topic not named yet to read as the app words it, never as nothing", () => {
    const underUnnamed = located(root, ref("topic", "t1", ""));
    // What J1 passed on in run 20261118T020109Z-a1: an empty chip against an empty title.
    expect(chipVerdict("", underUnnamed, unnamed)).toEqual({
      agree: false,
      reason: 'a crumb has no words (chip "")'
    });
    expect(chipVerdict(unnamed, underUnnamed, unnamed)).toMatchObject({ agree: true });
    const deeper = located(root, ref("topic", "t1", ""), ref("topic", "t2", "Fermentation"));
    expect(chipVerdict(`${unnamed} › Fermentation`, deeper, unnamed)).toMatchObject({
      agree: true
    });
    expect(chipVerdict(" › Fermentation", deeper, unnamed)).toMatchObject({ agree: false });
  });

  it("names a missing chip, a missing note and a different path", () => {
    expect(chipVerdict(null, placed, unnamed)).toMatchObject({
      agree: false,
      reason: "the row shows no path chip"
    });
    expect(chipVerdict("Life sciences", null, unnamed)).toMatchObject({
      agree: false,
      reason: "objects.locate found no note for the row"
    });
    expect(chipVerdict("Life sciences", placed, unnamed)).toEqual({
      agree: false,
      reason: 'the chip reads "Life sciences", objects.locate gives "Life sciences › Fermentation"'
    });
  });
});
