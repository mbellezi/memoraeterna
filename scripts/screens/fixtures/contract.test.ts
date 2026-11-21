import { describe, expect, it } from "vitest";

import { ChangesDiffSchema, ObjectNeighborhoodSchema, objectNeighborhoodLimits } from "@app/domain";

import { toTopicDiff } from "../../../apps/desktop/src/renderer/components/viz/__fixtures__/diff-fixtures";
import { toObjectNeighborhood } from "../../../apps/desktop/src/renderer/components/viz/__fixtures__/neighbours-fixtures";
import { buildDiff, diffVariantNames } from "./diff";
import { buildNeighbours, neighboursVariantNames } from "./neighbours";
import { families } from "./variants";

// The harness's shared fixture library, run through the renderer's typed adapters and parsed with
// the domain contracts, so a contract change (a new required field, a tighter bound) breaks a test
// here instead of a capture. The renderer does not import from `scripts/`; scripts may import
// renderer code (no boundary rule forbids it: `build-bundle.ts` already does), so the adapters
// take structural copies of the harness's types and this test hands them the harness's values.
const languages = ["pt-BR", "en"] as const;

describe("the neighbours and panel variants through the objects.neighborhood contract", () => {
  it("lists every variant the registry holds", () => {
    expect(neighboursVariantNames).toEqual([...families.neighbours, ...families.panel]);
    expect(neighboursVariantNames.length).toBeGreaterThanOrEqual(6);
  });

  for (const variant of neighboursVariantNames)
    for (const language of languages)
      it(`${variant} (${language}) parses, with every note once and its place`, () => {
        const set = buildNeighbours(variant, language);
        const answer = ObjectNeighborhoodSchema.parse(toObjectNeighborhood(set));
        expect(answer.nodes).toHaveLength(set.neighbours.length + 1);
        expect(answer.nodes.length).toBeLessThanOrEqual(objectNeighborhoodLimits.nodes);
        expect(new Set(answer.nodes.map((node) => node.id)).size).toBe(answer.nodes.length);
        expect(answer.edges).toHaveLength(set.neighbours.length);
        // Every note of the library has a place: an area, and at most a topic and a subtopic.
        for (const node of answer.nodes) {
          expect(node.place?.pathIds.length).toBeGreaterThanOrEqual(1);
          expect(node.place?.pathIds.length).toBeLessThanOrEqual(3);
        }
        // The same twice.
        expect(toObjectNeighborhood(buildNeighbours(variant, language))).toEqual(answer);
        // Suggestions are suggestions; the harness's count is the contract's.
        expect(answer.edges.filter((edge) => edge.state === "suggested")).toHaveLength(
          set.neighbours.filter((item) => item.suggested).length
        );
        expect(answer.edges.filter((edge) => edge.state === "kept")).toHaveLength(
          set.neighbours.filter((item) => !item.suggested && item.keptOn !== null).length
        );
      });
});

describe("the diff variants through the changes.diff contract", () => {
  for (const variant of diffVariantNames)
    for (const language of languages)
      it(`${variant} (${language}) parses and holds the flow invariant on every topic`, () => {
        const fixture = buildDiff(variant, language);
        const diff = ChangesDiffSchema.parse(toTopicDiff(fixture));
        if (diff.kind !== "topic") throw new Error("not a topic diff");
        expect(toTopicDiff(buildDiff(variant, language))).toEqual(diff);
        expect(diff.flowsHidden).toBe(0);
        for (const node of diff.nodes) {
          const into = diff.flows.filter((flow) => flow.to === node.id);
          const out = diff.flows.filter((flow) => flow.from === node.id);
          const net =
            into.reduce((sum, flow) => sum + flow.items, 0) -
            out.reduce((sum, flow) => sum + flow.items, 0);
          expect(node.itemsAfter - node.itemsBefore, `${variant} ${node.titleAfter}`).toBe(net);
        }
        // The harness's own sums are the contract's: moved notes are the flows, the notes with a new
        // path the scope's count, the blocks and their notes the topics'.
        expect(diff.flows.reduce((sum, flow) => sum + flow.items, 0)).toBe(fixture.movedNotes);
        expect(diff.nodes[1]?.pathChanged).toBe(fixture.newPathNotes);
        expect(
          diff.nodes.filter((node) => node.existedBefore && node.parentBefore !== null).length - 1
        ).toBe(fixture.before.length);
        expect(
          diff.nodes.filter(
            (node) => node.titleBefore !== node.titleAfter && node.change === "renamed"
          ).length
        ).toBe(fixture.after.filter((block) => block.tag === "renamed").length);
        expect(diff.nodes.filter((node) => node.change === "added")).toHaveLength(
          fixture.after.filter((block) => block.tag === "new").length
        );
      });
});
