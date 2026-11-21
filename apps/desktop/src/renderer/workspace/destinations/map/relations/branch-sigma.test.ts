import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import {
  branchEdgeDisplay,
  branchGroupSize,
  groupDotSize,
  nodeEmphasis,
  relationColour,
  branchNodeDisplay,
  branchZoom,
  branchCarryKey,
  buildBranchSigmaGraph,
  carryBranchLayout,
  groupNodeKey,
  landscapeTurn,
  midpointOf,
  placeGroupDiscs,
  placeGroupNodes,
  relationOf,
  showsGroups,
  superNodeRatio,
  stanceGlyphPaths,
  spreadCentres,
  branchGroupSpread,
  superEdgeThickness,
  turnPositions
} from "./branch-sigma";

const palette = fallbackGraphPalette;
const model = buildBranchModel(sampleBranch(), {
  scope: { kind: "topic", id: branchTopics.fermentation },
  colourDepth: 1,
  t: createTranslator("en")
});

describe("the Grafo's Sigma graph", () => {
  it("colours each note by its topic group's token and each line at rest in the boundary token, a suggestion dashed", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    // Lática is colour index 1: --graph-topic-2.
    expect(graph.getNodeAttribute(branchNotes.acid.id, "color")).toBe(palette.topic[1]);
    expect(graph.getNodeAttribute(branchNotes.kombucha.id, "color")).toBe(palette.topic[0]);
    const supports = model.edges.find((edge) => edge.stance === "supports")!;
    // The kind's hue is not on the line until it is emphasised (F6 D8).
    expect(graph.getEdgeAttribute(supports.id, "color")).toBe(palette.edge);
    expect(graph.getEdgeAttribute(supports.id, "type")).toBe("line");
    const suggested = model.edges.find((edge) => edge.suggested)!;
    expect(graph.getEdgeAttribute(suggested.id, "type")).toBe("dashed");
    // Every relation has a hit area that stands for it.
    expect(relationOf(graph, `hit:${suggested.id}`)).toBe(suggested.id);
    // Positions are deterministic and finite.
    const again = buildBranchSigmaGraph(model, palette);
    graph.forEachNode((key, attributes) => {
      expect(Number.isFinite(attributes.x) && Number.isFinite(attributes.y)).toBe(true);
      expect(again.getNodeAttribute(key, "x")).toBe(attributes.x);
    });
  });

  it("shows notes up close and one disc per topic group zoomed out, sized by its notes", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const group = groupNodeKey(branchTopics.lactic);
    expect(graph.getNodeAttribute(group, "label")).toBe("Fermentação lática");
    expect(graph.getNodeAttribute(group, "size")).toBe(
      groupDotSize(model.groups.find((entry) => entry.id === branchTopics.lactic)!.notes)
    );
    expect(groupDotSize(0)).toBe(branchGroupSize.min);
    expect(groupDotSize(1_000_000)).toBe(branchGroupSize.max);
    expect(groupDotSize(40)).toBeGreaterThan(groupDotSize(4));
    expect(branchNodeDisplay(graph, group, null, false, palette).hidden).toBe(true);
    expect(branchNodeDisplay(graph, group, null, true, palette).hidden).toBe(false);
    expect(branchNodeDisplay(graph, branchNotes.acid.id, null, true, palette).hidden).toBe(true);
    const superEdge = graph.edges().find((key) => graph.getEdgeAttribute(key, "kind") === "super")!;
    expect(branchEdgeDisplay(graph, superEdge, null, true, palette).hidden).toBe(false);
    expect(branchEdgeDisplay(graph, superEdge, null, false, palette).hidden).toBe(true);
    const wide = {
      ...model,
      nodes: Array.from({ length: branchZoom.small }, () => model.nodes[0]!)
    };
    expect(showsGroups(wide, branchZoom.superNodes)).toBe(true);
    expect(showsGroups(wide, 1)).toBe(false);
    expect(showsGroups({ ...model, groups: model.groups.slice(0, 1) }, 10)).toBe(false);
  });

  it("takes the groups' view only where it says more than the notes: not for a small branch, sooner for a crowded one", () => {
    const notes = (count: number) => ({
      ...model,
      nodes: Array.from({ length: count }, () => model.nodes[0]!)
    });
    // The fixture's eight notes fit on screen: no pills, however far out the camera is.
    expect(superNodeRatio(model)).toBeNull();
    expect(showsGroups(model, 8)).toBe(false);
    expect(superNodeRatio(notes(branchZoom.small))).toBe(branchZoom.superNodes);
    expect(superNodeRatio(notes(branchZoom.crowded))).toBe(branchZoom.superNodes);
    expect(superNodeRatio(notes(branchZoom.crowded + 1))).toBe(branchZoom.superNodesCrowded);
    expect(superNodeRatio({ ...notes(400), groups: model.groups.slice(0, 1) })).toBeNull();
  });

  it("puts a pill at the centre of its group's notes and thickens a line with its connections", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    graph.setNodeAttribute(branchNotes.kombucha.id, "x", 10);
    graph.setNodeAttribute(branchNotes.yeast.id, "x", 30);
    graph.setNodeAttribute(branchNotes.kombucha.id, "y", 0);
    graph.setNodeAttribute(branchNotes.yeast.id, "y", 4);
    placeGroupNodes(graph);
    expect(graph.getNodeAttribute(groupNodeKey(branchTopics.alcoholic), "x")).toBe(20);
    expect(graph.getNodeAttribute(groupNodeKey(branchTopics.alcoholic), "y")).toBe(2);
    expect(superEdgeThickness(1, 1)).toBe(branchZoom.superEdgeMin);
    expect(superEdgeThickness(40, 40)).toBeCloseTo(branchZoom.superEdgeMax, 5);
    expect(superEdgeThickness(5, 40)).toBeGreaterThan(superEdgeThickness(2, 40));
  });

  it("steps what a chosen note does not touch down an ink rank, with no hue, and gives its relations their kind's hue", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const target = { type: "node" as const, key: branchNotes.acid.id };
    const chosen = branchNodeDisplay(graph, branchNotes.acid.id, target, false, palette);
    expect(chosen.emphasised).toBe(true);
    expect(chosen.color).toBe(palette.topic[1]);
    const far = branchNodeDisplay(graph, branchNotes.yeast.id, target, false, palette);
    // A receding dot is the boundary ink: no topic hue, and no alpha form of any colour.
    expect(far.color).toBe(palette.edge);
    expect(palette.topic).not.toContain(far.color);
    const touching = model.edges.find(
      (edge) => edge.a === branchNotes.acid.id || edge.b === branchNotes.acid.id
    )!;
    const touched = branchEdgeDisplay(graph, touching.id, target, false, palette);
    expect(touched.color).toBe(palette.stance[touching.stance]);
    expect(touched.glyphColor).toBe(palette.stance[touching.stance]);
    const apart = model.edges.find(
      (edge) => edge.a !== branchNotes.acid.id && edge.b !== branchNotes.acid.id
    )!;
    const receding = branchEdgeDisplay(graph, apart.id, target, false, palette);
    expect(receding.color).toBe(palette.edge);
    expect(receding.glyphColor).toBe(palette.quiet);
    // The same note with nothing emphasised: every line at rest, every glyph in its kind's hue.
    expect(branchEdgeDisplay(graph, touching.id, null, false, palette).color).toBe(palette.edge);
    expect(branchEdgeDisplay(graph, touching.id, null, false, palette).glyphColor).toBe(
      palette.stance[touching.stance]
    );
    expect(nodeEmphasis(graph, branchNotes.acid.id, target)).toBe("focus");
    expect(nodeEmphasis(graph, branchNotes.yeast.id, target)).toBe("receding");
    expect(nodeEmphasis(graph, branchNotes.yeast.id, null)).toBe("none");
  });

  it("keeps the two hue systems apart: no line or glyph takes a topic value, no dot a stance value, nothing a translucent form", () => {
    // Every state the reducers can be asked for: nothing emphasised, each note, each relation, and
    // each topic group zoomed out; the colours they hand Sigma are read back.
    const graph = buildBranchSigmaGraph(model, palette);
    const topics = new Set(palette.topic);
    // "Related" is a neutral ink (the same grey as `--text-tertiary`): it is no hue, so a receding
    // dot may share its value; the five kinds with a hue may not be on any dot.
    const ink = new Set([
      palette.quiet,
      palette.labelMuted,
      palette.label,
      palette.edge,
      palette.canvas
    ]);
    const stances = new Set(Object.values(palette.stance).filter((color) => !ink.has(color)));
    const targets = [
      null,
      ...model.nodes.map((node) => ({ type: "node" as const, key: node.id })),
      ...model.edges.map((edge) => ({ type: "edge" as const, key: edge.id })),
      ...model.groups.map((group) => ({ type: "node" as const, key: groupNodeKey(group.id) }))
    ];
    const hex = /^#[0-9a-f]{6}$/u;
    let seen = 0;
    for (const zoomedOut of [false, true])
      for (const target of targets) {
        graph.forEachNode((key) => {
          const color = branchNodeDisplay(graph, key, target, zoomedOut, palette).color;
          if (color === undefined) return;
          seen += 1;
          expect(color, `node ${key}`).toMatch(hex);
          expect(stances.has(color), `node ${key} takes a stance value`).toBe(false);
        });
        graph.forEachEdge((key) => {
          const display = branchEdgeDisplay(graph, key, target, zoomedOut, palette);
          for (const color of [display.color, display.glyphColor]) {
            if (color === undefined) continue;
            seen += 1;
            expect(color, `edge ${key}`).toMatch(hex);
            expect(topics.has(color), `edge ${key} takes a topic value`).toBe(false);
          }
        });
      }
    expect(seen).toBeGreaterThan(500);
    // The colours the graph is built with obey the same split.
    graph.forEachNode((key, attributes) => {
      expect(stances.has(attributes.color), key).toBe(false);
    });
    graph.forEachEdge((key, attributes) => {
      expect(topics.has(attributes.color), key).toBe(false);
      expect(attributes.color, key).toMatch(hex);
    });
    // A kind's hue is the stance token, whatever the suggestion state.
    expect(relationColour("supports", palette)).toBe(palette.stance.supports);
  });

  it("answers the pointer with a hit line under every visible mark and in the canvas colour, never translucent", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const edge = model.edges[0]!;
    const hit = `hit:${edge.id}`;
    expect(graph.getEdgeAttribute(hit, "color")).toBe(palette.canvas);
    const display = branchEdgeDisplay(graph, hit, null, false, palette);
    expect(display.hidden).toBe(false);
    expect(display.zIndex).toBeLessThan(0);
    for (const target of [null, { type: "edge" as const, key: edge.id }]) {
      const visible = branchEdgeDisplay(graph, edge.id, target, false, palette);
      expect(visible.zIndex!).toBeGreaterThanOrEqual(0);
    }
  });

  it("carries a stance glyph only where the line is long enough on screen, at its midpoint", () => {
    expect(midpointOf({ x: 0, y: 0, size: 4 }, { x: 100, y: 0, size: 4 })).toEqual({ x: 50, y: 0 });
    expect(midpointOf({ x: 0, y: 0, size: 4 }, { x: 30, y: 0, size: 4 })).toBeNull();
    for (const path of Object.values(stanceGlyphPaths)) expect(path).toMatch(/^M[0-9 .a-zA-Z-]+$/u);
  });

  it("turns an upright branch to run across a wide canvas, continuously while it settles", () => {
    const upright = [0, -100, 2, -50, -1, 0, 1, 50, 0, 100];
    const turn = landscapeTurn(upright, true, null);
    const turned = turnPositions(upright, turn);
    const xs = [0, 2, 4, 6, 8].map((index) => turned[index]!);
    const ys = [1, 3, 5, 7, 9].map((index) => turned[index]!);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(190);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(10);
    // A tall canvas keeps the branch upright.
    const tall = turnPositions(upright, landscapeTurn(upright, false, null));
    expect(Math.abs(tall[9]! - tall[1]!)).toBeGreaterThan(190);
    // The next frame never flips the drawing half a turn.
    expect(landscapeTurn(upright, true, turn + Math.PI * 0.4)).toBeCloseTo(turn, 9);
    expect(landscapeTurn(upright, true, turn + Math.PI * 0.6)).toBeCloseTo(turn + Math.PI, 9);
    expect(landscapeTurn([1, 1], true, 0.3)).toBe(0.3);
  });
});

describe("a Grafo built again for the same branch", () => {
  const notes = (graph: ReturnType<typeof buildBranchSigmaGraph>) =>
    graph.filterNodes((_key, attributes) => attributes.kind === "note");

  it("seeds the layout from the fresh positions when nothing is carried", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const ids = notes(graph);
    const seeds = carryBranchLayout(graph, ids, null);
    expect(seeds.map((seed) => [seed.id, seed.x, seed.y])).toEqual(
      ids.map((id) => [id, graph.getNodeAttribute(id, "x"), graph.getNodeAttribute(id, "y")])
    );
    expect(seeds.find((seed) => seed.id === branchNotes.kefir.id)?.group).toBe(branchTopics.lactic);
  });

  it("puts each kept note where it was drawn and seeds the layout where it had settled", () => {
    // A live re-read that changed the answer, or a new language, builds the canvas again: the notes
    // stay put (turned as they were drawn), and only a new note starts from its group's seed.
    const graph = buildBranchSigmaGraph(model, palette);
    const ids = notes(graph);
    const [kept, fresh] = [ids[0]!, ids[1]!];
    const freshSeed = {
      x: graph.getNodeAttribute(fresh, "x"),
      y: graph.getNodeAttribute(fresh, "y")
    };
    const turn = Math.PI / 2;
    const seeds = carryBranchLayout(graph, ids, {
      key: branchCarryKey(model),
      settled: new Map([[kept, { x: 10, y: 0 }]]),
      turn,
      radius: 300,
      camera: { x: 0.4, y: 0.6, ratio: 0.3, angle: 0 },
      interacted: true
    });
    expect(seeds.find((seed) => seed.id === kept)).toMatchObject({ x: 10, y: 0 });
    expect(seeds.find((seed) => seed.id === fresh)).toMatchObject(freshSeed);
    // Turned by a quarter: (10, 0) is drawn at (0, 10).
    expect(graph.getNodeAttribute(kept, "x")).toBeCloseTo(0, 4);
    expect(graph.getNodeAttribute(kept, "y")).toBeCloseTo(10, 4);
    const [fx, fy] = turnPositions([freshSeed.x, freshSeed.y], turn);
    expect(graph.getNodeAttribute(fresh, "x")).toBeCloseTo(fx!, 3);
    expect(graph.getNodeAttribute(fresh, "y")).toBeCloseTo(fy!, 3);
  });

  it("is keyed by the branch, not by the depth or the language", () => {
    expect(branchCarryKey(model)).toBe(`topic:${branchTopics.fermentation}`);
    const deeper = buildBranchModel(sampleBranch(), {
      scope: { kind: "topic", id: branchTopics.fermentation },
      colourDepth: 2,
      t: createTranslator("pt-BR")
    });
    expect(branchCarryKey(deeper)).toBe(branchCarryKey(model));
  });

  it("lets what recedes stay readable: the quiet ink and the resting line keep their bars on the canvas in both themes", () => {
    const luminance = (hex: string) => {
      const channels = [16, 8, 0].map((shift) => {
        const value = ((Number.parseInt(hex.slice(1), 16) >> shift) & 255) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
    };
    const ratio = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (high! + 0.05) / (low! + 0.05);
    };
    // Light is the fallback palette; dark is tokens.css's own block (a test keeps the fallbacks equal).
    const themes = [
      { canvas: palette.canvas, quiet: palette.quiet, edge: palette.edge },
      { canvas: "#10151d", quiet: "#9daabd", edge: "#7a899f" }
    ];
    for (const { canvas, quiet, edge } of themes) {
      // A receding dot and label: text size, 4.5:1. A line at rest is a boundary: 3:1.
      expect(ratio(quiet, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(edge, canvas)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the discs of the groups' view", () => {
  const apart = (points: Map<string, { x: number; y: number }>) => {
    const list = [...points.values()];
    let least = Number.POSITIVE_INFINITY;
    for (let i = 0; i < list.length; i += 1)
      for (let j = i + 1; j < list.length; j += 1)
        least = Math.min(least, Math.hypot(list[i]!.x - list[j]!.x, list[i]!.y - list[j]!.y));
    return least;
  };

  it("keeps centres that are apart where they are, and separates those that coincide or crowd", () => {
    const far = [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 100, y: 0 }
    ];
    expect(spreadCentres(far, 40)).toEqual(
      new Map([
        ["a", { x: 0, y: 0 }],
        ["b", { x: 100, y: 0 }]
      ])
    );
    const crowd = Array.from({ length: 8 }, (_, index) => ({ id: `g${index}`, x: 5, y: 5 }));
    const spread = spreadCentres(crowd, 50);
    expect(apart(spread)).toBeGreaterThanOrEqual(50 - 1e-3);
    // The mean holds: the discs spread around where their notes were.
    const mean = (axis: "x" | "y") => [...spread.values()].reduce((sum, p) => sum + p[axis], 0) / 8;
    expect(mean("x")).toBeCloseTo(5, 3);
    expect(mean("y")).toBeCloseTo(5, 3);
  });

  it("holds for any crowd: every pair a distance apart, the same answer twice, whatever the order", () => {
    let seed = 5;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let round = 0; round < 120; round += 1) {
      const count = 2 + Math.floor(next() * 11);
      const centres = Array.from({ length: count }, (_, index) => ({
        id: `g${String(index).padStart(2, "0")}`,
        x: next() * 30,
        y: next() * 30
      }));
      const distance = 20 + next() * 40;
      const first = spreadCentres(centres, distance);
      expect(apart(first), `round ${round}`).toBeGreaterThanOrEqual(distance - 1e-3);
      expect(JSON.stringify([...spreadCentres([...centres].reverse(), distance)])).toBe(
        JSON.stringify([...first])
      );
    }
  });

  it("puts the discs of a graph's groups apart by the layout's share, the notes where they were", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const notes = graph.filterNodes((_key, attributes) => attributes.kind === "note");
    for (const id of notes) graph.mergeNodeAttributes(id, { x: 1, y: 1 });
    const before = new Map(notes.map((id) => [id, graph.getNodeAttribute(id, "x")]));
    placeGroupNodes(graph);
    const centroid = [...graph.nodes()]
      .filter((key) => graph.getNodeAttribute(key, "kind") === "group")
      .map((key) => graph.getNodeAttribute(key, "x"));
    expect(new Set(centroid).size).toBe(1);
    placeGroupDiscs(graph, 200);
    const discs = new Map(
      graph
        .nodes()
        .filter((key) => graph.getNodeAttribute(key, "kind") === "group")
        .map((key) => [
          key,
          { x: graph.getNodeAttribute(key, "x"), y: graph.getNodeAttribute(key, "y") }
        ])
    );
    expect(apart(discs)).toBeGreaterThanOrEqual(200 * branchGroupSpread - 1e-3);
    for (const id of notes) expect(graph.getNodeAttribute(id, "x")).toBe(before.get(id));
  });
});
