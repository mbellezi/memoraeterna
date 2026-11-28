import { describe, expect, it } from "vitest";

import {
  ChangesDiffSchema,
  ObjectNeighborhoodSchema,
  ObjectResolvedSchema,
  RelationDetailResultSchema,
  objectNeighborhoodLimits
} from "@app/domain";
import { createTranslator } from "@app/i18n";

import {
  relationsBranchLimits,
  RelationsBranchResultSchema
} from "../../../apps/desktop/src/shared/ipc-relations-branch";
import {
  densityScopeId,
  toBranchResult
} from "../../../apps/desktop/src/renderer/workspace/destinations/map/relations/__fixtures__/density-fixtures";
import { graphTopicColourCount } from "../../../apps/desktop/src/renderer/components/graph/graph-tokens";
import { buildBranchModel } from "../../../apps/desktop/src/renderer/workspace/destinations/map/relations/branch-model";
import {
  branchHeadline,
  kindTotals,
  suggestedCount
} from "../../../apps/desktop/src/renderer/workspace/destinations/map/relations/branch-words";
import { toTopicDiff } from "../../../apps/desktop/src/renderer/components/viz/__fixtures__/diff-fixtures";
import { toObjectNeighborhood } from "../../../apps/desktop/src/renderer/components/viz/__fixtures__/neighbours-fixtures";
import { buildDensity, densityVariantNames } from "./density";
import { buildDiff, diffVariantNames } from "./diff";
import {
  relationCardIds,
  relationDetailAnswer,
  relationObjectOf
} from "../../../apps/desktop/src/renderer/workspace/relation-card-fixtures";
import { buildNeighbours, neighboursVariantNames } from "./neighbours";
import { buildRelation, relationVariantNames } from "./relation";
import { contract } from "./titles";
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

describe("the density variants through the relations.branch contract (F6 T214)", () => {
  it("lists the three branch sizes the registry holds", () => {
    expect(densityVariantNames).toEqual(["density-10", "density-100", "density-1000"]);
    expect(families.density).toEqual(densityVariantNames);
  });

  for (const variant of densityVariantNames)
    for (const language of languages)
      it(`${variant} (${language}) parses, within the read's limits, and keeps its numbers`, () => {
        const fixture = buildDensity(variant, language);
        const { result } = toBranchResult(fixture, language);
        const answer = RelationsBranchResultSchema.parse(result);
        expect(toBranchResult(buildDensity(variant, language), language).result).toEqual(answer);
        // The read's bounds: 400 notes, 2,000 relations; a larger branch says so, the data never does.
        expect(answer.nodes.length).toBe(Math.min(fixture.total, relationsBranchLimits.noteMax));
        expect(answer.edges.length).toBeLessThanOrEqual(relationsBranchLimits.relationMax);
        expect(answer.truncated).toBe(fixture.total > relationsBranchLimits.noteMax);
        // Every relation joins two drawn notes, once, the lower id first.
        const ids = new Set(answer.nodes.map((node) => node.id));
        for (const edge of answer.edges) {
          expect(ids.has(edge.a) && ids.has(edge.b)).toBe(true);
          expect(edge.a < edge.b).toBe(true);
        }
        expect(new Set(answer.edges.map((edge) => edge.id)).size).toBe(answer.edges.length);
        // The suggestions are the fixture's; every direction the contract names is drawn at 100+.
        expect(answer.edges.filter((edge) => edge.suggested).length).toBe(
          fixture.relations.filter(
            (relation) => ids.has(relation.from) && ids.has(relation.to) && relation.suggested
          ).length
        );
        if (fixture.total >= 100)
          expect(new Set(answer.edges.map((edge) => edge.direction))).toEqual(
            new Set(["lo_to_hi", "hi_to_lo", "symmetric", "unknown"])
          );
        // The scope topic leads; the fixture's topics hang from it, each with its colour.
        expect(answer.topics[0]!.id).toBe(densityScopeId);
        expect(answer.topics).toHaveLength(fixture.topics.length + 1);
        expect(answer.superEdges.every((edge) => edge.a < edge.b && edge.weight > 0)).toBe(true);
      });
});

describe("the relation variants through the objects.relationDetail contract (F6 T218)", () => {
  it("lists the states the card has, as the registry holds them", () => {
    expect(relationVariantNames).toEqual(families.relation);
    expect(relationVariantNames).toHaveLength(7);
  });

  for (const variant of relationVariantNames)
    for (const language of languages)
      for (const empty of [false, true])
        it(`${variant} (${language}${empty ? ", empty" : ""}) parses and is the relation that was asked for`, () => {
          const fixture = buildRelation(variant, language);
          const ask = { relationIds: [relationCardIds.relation], noteId: relationCardIds.thisNote };
          const answer = RelationDetailResultSchema.parse(
            relationDetailAnswer(fixture, ask, empty)
          );
          expect(answer.relations).toHaveLength(1);
          expect(answer.missing).toEqual([]);
          const detail = answer.relations[0]!;
          // The pair is sorted by id, and a typer's guess is never a shown direction.
          expect(detail.lo < detail.hi).toBe(true);
          if (!detail.directionShown) expect(detail.direction).toBe("unknown");
          // Unknown confidence is a null probability, never a number made up for it.
          expect(detail.confidence === "unknown").toBe(detail.probability === null);
          expect(detail.explanation === null).toBe(empty || fixture.explanation === null);
          if (empty) expect([detail.passages.lo, detail.passages.hi]).toEqual([null, null]);
          // The same twice, and an id that is not the relation's is missing.
          expect(relationDetailAnswer(buildRelation(variant, language), ask, empty)).toEqual(
            relationDetailAnswer(fixture, ask, empty)
          );
          expect(
            relationDetailAnswer(fixture, { relationIds: [relationCardIds.otherNote] }, empty)
          ).toEqual({ relations: [], missing: [relationCardIds.otherNote] });
          // The note the link points at is a resolved note with its place.
          const note = ObjectResolvedSchema.parse(relationObjectOf(fixture));
          expect(note.kind).toBe("note");
          expect(note.path?.map((crumb) => crumb.title)).toEqual(fixture.otherPath);
        });

  it("covers each state the card has: one passage, no explanation, unknown confidence, no direction", () => {
    const by = (name: (typeof relationVariantNames)[number]) => buildRelation(name, "pt-BR");
    expect(by("relation-both")).toMatchObject({ directionShown: true });
    expect(by("relation-both").there && by("relation-both").here).toBeTruthy();
    expect(by("relation-one-passage").there).toBeNull();
    expect(by("relation-one-passage").here).not.toBeNull();
    expect(by("relation-no-explanation").explanation).toBeNull();
    expect(by("relation-unknown").probability).toBeNull();
    // An unknown confidence on a kind with no direction, and on a directed kind: no arrow is asserted.
    expect(by("relation-unknown")).toMatchObject({ type: "contradicts", state: "suggested" });
    expect(by("relation-unknown-directed")).toMatchObject({
      type: "depends_on",
      probability: null,
      directionShown: false
    });
    // The narrow panel shows the main state.
    expect({ ...by("relation-narrow"), variant: "" }).toEqual({
      ...by("relation-both"),
      variant: ""
    });
    expect(by("relation-no-direction")).toMatchObject({
      type: "example_of",
      directionShown: false
    });
  });
});

describe("the fixtures' pt-BR titles read as Portuguese (F6 T214 D3)", () => {
  it("contracts a preposition and an article the pools leave apart, and leaves a word that merely begins with one", () => {
    expect(contract("O efeito depende de o intervalo")).toBe("O efeito depende do intervalo");
    expect(contract("cresce em as primeiras semanas")).toBe("cresce nas primeiras semanas");
    expect(contract("A ideia de a gente")).toBe("A ideia da gente");
    expect(contract("A noção de ação e de aprender")).toBe("A noção de ação e de aprender");
  });

  for (const variant of densityVariantNames)
    for (const language of languages)
      it(`${variant} (${language}) holds no title that ends on a function word or a comma (round 4, item 8)`, () => {
        const ending = {
          "pt-BR":
            /(?:^|\s)(?:a|as|o|os|um|uma|de|do|da|dos|das|em|no|na|nos|nas|e|ou|que|com|para|por|ao|segundo|sob|entre)$/iu,
          en: /(?:^|\s)(?:a|an|the|of|in|on|at|to|and|or|with|for|by|from|than)$/iu
        }[language];
        for (const note of buildDensity(variant, language).notes) {
          expect(note.title, note.title).not.toMatch(ending);
          expect(note.title, note.title).not.toMatch(/[,;:]$/u);
        }
      });

  for (const variant of densityVariantNames)
    it(`${variant} (pt-BR) holds no "de o", "de a", "em o" or "em a" in a note's title`, () => {
      for (const note of buildDensity(variant, "pt-BR").notes)
        expect(note.title, note.title).not.toMatch(/(?<![\p{L}])(de|em) (o|a|os|as)(?![\p{L}])/iu);
    });
});

describe("the density variants through the Grafo's branch model: the sentence and the tiles agree (F6 T214 D1, D2, E1)", () => {
  const scope = { kind: "topic", id: densityScopeId } as const;

  for (const variant of densityVariantNames)
    for (const language of languages)
      for (const colourDepth of [1, 2])
        it(`${variant} (${language}, depth ${colourDepth}): the kind rows sum to the tiles, the headline says the same numbers`, () => {
          const t = createTranslator(language);
          const fixture = buildDensity(variant, language);
          const { result } = toBranchResult(fixture, language);
          const model = buildBranchModel(RelationsBranchResultSchema.parse(result), {
            scope,
            colourDepth,
            t
          });
          const rows = kindTotals(model);
          const decided = rows.reduce((sum, row) => sum + row.decided, 0);
          const suggested = rows.reduce((sum, row) => sum + row.suggested, 0);
          // Tiles: Notes, Connections (decided), Suggested. The rows sum to them, with no remainder.
          expect(suggested).toBe(suggestedCount(model));
          expect(decided + suggested).toBe(model.edges.length);
          const headline = branchHeadline(t, model).replace(/\u00a0/gu, " ");
          const grouped = (value: number) =>
            new Intl.NumberFormat(language).format(value).replace(/\u00a0/gu, " ");
          if (decided > 0) expect(headline).toContain(grouped(decided));
          if (suggested > 0) expect(headline).toContain(grouped(suggested));
          expect(headline).toContain(`${model.groups.length}`);
          // D2: a branch drawn in part says it in numbers; one drawn whole does not.
          expect(model.capped).toBe(fixture.total > relationsBranchLimits.noteMax);
          if (model.capped) {
            expect(model.totalNotes).toBe(fixture.total);
            expect(headline).toContain(grouped(model.nodes.length));
            expect(headline).toContain(grouped(fixture.total));
          } else expect(model.totalNotes).toBe(model.nodes.length);
          // E1 under the one-source hue rule (T233 round 4): the drawn topics are the scope topic's
          // children, and a child never takes its parent's hue, so siblings share a token only past
          // five (one less than the palette); the model says so exactly when two tokens are equal.
          const tokens = model.groups.map((group) => group.colourIndex);
          expect(new Set(tokens).size).toBe(Math.min(tokens.length, graphTopicColourCount - 1));
          expect(model.hueShared).toBe(new Set(tokens).size < tokens.length);
        });
});
