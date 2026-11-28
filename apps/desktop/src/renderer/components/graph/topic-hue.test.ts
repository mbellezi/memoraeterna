import { describe, expect, it } from "vitest";
import { topicHueIndex, topicHueIndices, topicHueToken, type TopicHueInput } from "./topic-hue";

const sibling = (
  n: number,
  title: string | null,
  parentId: string | null = "p"
): TopicHueInput => ({
  id: `id-${String(n).padStart(2, "0")}`,
  parentId,
  title
});

describe("topicHueIndices", () => {
  it("ranks 1 to 13 siblings by title and wraps after six", () => {
    for (let size = 1; size <= 13; size += 1) {
      // Given in reverse so the order comes from the titles, not the input.
      const topics = Array.from({ length: size }, (_, i) =>
        sibling(i, `T${String(i).padStart(2, "0")}`)
      ).reverse();
      const hues = topicHueIndices(topics);
      for (let i = 0; i < size; i += 1)
        expect(hues.get(`id-${String(i).padStart(2, "0")}`)).toBe(i % 6);
    }
  });

  it("orders by code units (uppercase before lowercase, accents after) and an unnamed topic first", () => {
    const hues = topicHueIndices([
      sibling(1, "árvore"),
      sibling(2, "beta"),
      sibling(3, "Zeta"),
      sibling(4, null)
    ]);
    expect([hues.get("id-04"), hues.get("id-03"), hues.get("id-02"), hues.get("id-01")]).toEqual([
      0, 1, 2, 3
    ]);
  });

  it("breaks a tie on title by id", () => {
    const hues = topicHueIndices([sibling(9, "Mesmo"), sibling(3, "Mesmo")]);
    expect(hues.get("id-03")).toBe(0);
    expect(hues.get("id-09")).toBe(1);
  });

  it("ignores a retired sibling", () => {
    const topics = [sibling(1, "A"), { ...sibling(2, "B"), retired: true }, sibling(3, "C")];
    const hues = topicHueIndices(topics);
    expect(hues.get("id-03")).toBe(1);
    expect(hues.has("id-02")).toBe(false);
    expect(topicHueIndex(topics, "id-02")).toBeNull();
  });

  it("does not move when a topic outside the sibling group changes", () => {
    const base = [sibling(1, "A"), sibling(2, "B"), sibling(3, "Outro", "q")];
    const changed = [
      sibling(1, "A"),
      sibling(2, "B"),
      sibling(3, "000 primeiro", "q"),
      sibling(4, "AA", "q")
    ];
    expect(topicHueIndex(base, "id-02")).toBe(1);
    expect(topicHueIndex(changed, "id-02")).toBe(1);
  });

  it("ranks the roots among themselves and a child after its parent's hue (never the same)", () => {
    const hues = topicHueIndices([
      sibling(1, "B", null),
      sibling(2, "A", null),
      sibling(3, "X", "id-01")
    ]);
    expect(hues.get("id-02")).toBe(0);
    expect(hues.get("id-01")).toBe(1);
    // (parent's hue 1 + 1 + rank 0 % 5) % 6.
    expect(hues.get("id-03")).toBe(2);
    expect(topicHueToken([sibling(1, "B", null), sibling(2, "A", null)], "id-01")).toBe(
      "--graph-topic-2"
    );
  });
});
