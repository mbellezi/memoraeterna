import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import {
  arrowHead,
  arrowHeadShape,
  branchEdgeDisplay,
  branchNodeDisplay,
  branchCarryKey,
  buildBranchSigmaGraph,
  carryBranchLayout,
  fitReserve,
  landscapeTurn,
  midpointOf,
  nodeEmphasis,
  relationColour,
  relationOf,
  shapeToFrame,
  stanceGlyphPaths,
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
    // Lática is colour index 2 (the fallback rule: the scope 0, its second child (0 + 1 + 1) % 6): --graph-topic-3.
    expect(graph.getNodeAttribute(branchNotes.acid.id, "color")).toBe(palette.topicInk[2]);
    expect(graph.getNodeAttribute(branchNotes.kombucha.id, "color")).toBe(palette.topicInk[1]);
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

  it("thickens a line between topics with its connections, on a log scale from 1.5 to 9", () => {
    expect(superEdgeThickness(1, 1)).toBe(1.5);
    expect(superEdgeThickness(40, 40)).toBeCloseTo(9, 5);
    expect(superEdgeThickness(5, 40)).toBeGreaterThan(superEdgeThickness(2, 40));
  });

  it("steps what a chosen note does not touch down an ink rank, with no hue, and gives its relations their kind's hue", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const target = { type: "node" as const, key: branchNotes.acid.id };
    const chosen = branchNodeDisplay(graph, branchNotes.acid.id, target, false, palette);
    expect(chosen.emphasised).toBe(true);
    // While connections are emphasised no dot keeps a topic hue: the chosen note is in the primary ink.
    expect(chosen.color).toBe(palette.label);
    const far = branchNodeDisplay(graph, branchNotes.yeast.id, target, false, palette);
    // A receding dot is the boundary ink: no topic hue, and no alpha form of any colour.
    expect(far.color).toBe(palette.edge);
    expect(palette.topicInk).not.toContain(far.color);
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
    // The same note with nothing emphasised: every line and every glyph at rest in the neutral ink.
    expect(branchEdgeDisplay(graph, touching.id, null, false, palette).color).toBe(
      graph.getEdgeAttribute(touching.id, "between") ? palette.edgeBetween : palette.edge
    );
    expect(branchEdgeDisplay(graph, touching.id, null, false, palette).glyphColor).toBe(
      palette.quiet
    );
    expect(nodeEmphasis(graph, branchNotes.acid.id, target)).toBe("focus");
    expect(nodeEmphasis(graph, branchNotes.yeast.id, target)).toBe("receding");
    expect(nodeEmphasis(graph, branchNotes.yeast.id, null)).toBe("none");
  });

  it("keeps the two hue systems apart: no line or glyph takes a topic value, no dot a stance value, nothing a translucent form", () => {
    // Every state the reducers can be asked for: nothing emphasised, each note, each relation, and
    // each kind, the suggestions and each topic; the colours they hand Sigma are read back.
    const graph = buildBranchSigmaGraph(model, palette);
    const topics = new Set(palette.topicInk);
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
      ...model.stances.map((stance) => ({ type: "kind" as const, key: stance })),
      { type: "suggested" as const, key: "suggested" },
      ...model.groups.map((group) => ({ type: "topic" as const, key: group.id }))
    ];
    const hex = /^#[0-9a-f]{6}$/u;
    let seen = 0;
    for (const hidden of [false])
      for (const target of targets) {
        graph.forEachNode((key) => {
          const color = branchNodeDisplay(graph, key, target, hidden, palette).color;
          if (color === undefined) return;
          seen += 1;
          expect(color, `node ${key}`).toMatch(hex);
          expect(stances.has(color), `node ${key} takes a stance value`).toBe(false);
        });
        graph.forEachEdge((key) => {
          const display = branchEdgeDisplay(graph, key, target, hidden, palette);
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
    // Drawn by the pick-only program (T233 round 5): a band painted in the canvas colour read as a
    // heavy dark stroke across a topic's tinted hull. The visible line keeps its own program.
    expect(graph.getEdgeAttribute(hit, "type")).toBe("hit");
    expect(graph.getEdgeAttribute(edge.id, "type")).not.toBe("hit");
    for (const key of graph.edges())
      expect(graph.getEdgeAttribute(key, "type") === "hit", key).toBe(key.startsWith("hit:"));
    const display = branchEdgeDisplay(graph, hit, null, false, palette);
    expect(display.type ?? "hit").toBe("hit");
    expect(display.hidden).toBe(false);
    expect(display.zIndex).toBeLessThan(0);
    for (const target of [null, { type: "edge" as const, key: edge.id }]) {
      const visible = branchEdgeDisplay(graph, edge.id, target, false, palette);
      expect(visible.zIndex!).toBeGreaterThanOrEqual(0);
    }
  });

  it("paints a hit area in the canvas colour of the frame, not of the theme it was built in", () => {
    // Built in one theme, drawn after a switch to the other (T233 V2: a graph built in dark showed its
    // hit areas as near-black bands across the light canvas).
    const graph = buildBranchSigmaGraph(model, palette);
    const edge = model.edges[0]!;
    const other = { ...palette, canvas: "#fbfcfd" };
    expect(other.canvas).not.toBe(palette.canvas);
    const display = branchEdgeDisplay(graph, `hit:${edge.id}`, null, false, other);
    expect(display.color).toBe(other.canvas);
    // Every visible line takes its colour from the frame's palette too.
    for (const key of graph.edges()) {
      const shown = branchEdgeDisplay(graph, key, null, false, other);
      if (shown.hidden) continue;
      expect(shown.color).toBeDefined();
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
  const notes = (graph: ReturnType<typeof buildBranchSigmaGraph>) => graph.nodes();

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
      interacted: true,
      pins: new Map()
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

describe("what the readout's kinds and a topic emphasise (C1, A2)", () => {
  const graph = () => buildBranchSigmaGraph(model, palette);
  const lines = (g: ReturnType<typeof graph>) =>
    g.edges().filter((key) => g.getEdgeAttribute(key, "interactionTarget") === null);

  it("gives only the lines of the chosen kind their hue and their arrowhead, and lets the rest recede", () => {
    const g = graph();
    const target = { type: "kind" as const, key: "depends_on" };
    for (const key of lines(g)) {
      const display = branchEdgeDisplay(g, key, target, false, palette);
      if (g.getEdgeAttribute(key, "stance") === "depends_on") {
        expect(display.color).toBe(palette.stance.depends_on);
        expect(display.head).toBe(g.getEdgeAttribute(key, "directed"));
      } else {
        expect(display.color).toBe(palette.edge);
        expect(display.glyphColor).toBe(palette.quiet);
      }
    }
    // A dot is in the emphasis only when one of its lines is of the kind.
    for (const note of model.nodes) {
      const touches = g
        .edges(note.id)
        .some((key) => g.getEdgeAttribute(key, "stance") === "depends_on");
      expect(branchNodeDisplay(g, note.id, target, false, palette).color).toBe(
        touches ? palette.label : palette.edge
      );
    }
  });

  it("emphasises the dashed lines for the suggestions toggle, drawn dashed with their head when directed", () => {
    const g = graph();
    const target = { type: "suggested" as const, key: "suggested" };
    for (const key of lines(g)) {
      const display = branchEdgeDisplay(g, key, target, false, palette);
      const suggested = g.getEdgeAttribute(key, "suggested");
      expect(display.color).toBe(
        suggested ? palette.stance[g.getEdgeAttribute(key, "stance")!] : palette.edge
      );
      expect(display.type).toBe(suggested ? "dashed" : "line");
      expect(display.head).toBe(suggested && g.getEdgeAttribute(key, "directed"));
    }
  });

  it("emphasises a topic's notes alone: its dots keep their hue, no line takes a kind's", () => {
    const g = graph();
    const topic = model.groups[0]!;
    const target = { type: "topic" as const, key: topic.id };
    for (const note of model.nodes) {
      const display = branchNodeDisplay(g, note.id, target, false, palette);
      // A topic's notes view draws that topic's notes only (round 4): the rest are not on the canvas.
      if (note.groupId === topic.id)
        expect(display.color).toBe(palette.topicInk[note.colourIndex!]);
      else expect(display.hidden).toBe(true);
    }
    for (const key of lines(g)) {
      const display = branchEdgeDisplay(g, key, target, false, palette);
      const touches = g
        .extremities(key)
        .every((end) => g.getNodeAttribute(end, "group") === topic.id);
      // Only the lines among the topic's own notes are drawn (B4).
      if (touches) expect(display.color).toBe(palette.edge);
      else expect(display.hidden).toBe(true);
    }
    expect(nodeEmphasis(g, model.nodes.find((note) => note.groupId === topic.id)!.id, target)).toBe(
      "near"
    );
  });
});

describe("the arrowhead of a directed relation (B3)", () => {
  const g = buildBranchSigmaGraph(model, palette);
  const lines = g.edges().filter((key) => g.getEdgeAttribute(key, "interactionTarget") === null);

  it("stands at the object: the edge runs from the subject to the object, a symmetric one has none", () => {
    for (const edge of model.edges) {
      expect(g.getEdgeAttribute(edge.id, "directed")).toBe(edge.directed);
      if (edge.directed) {
        // Sigma ends an arrow at the target.
        expect(g.source(edge.id)).toBe(edge.from);
        expect(g.target(edge.id)).toBe(edge.to);
      }
    }
    expect(model.edges.some((edge) => !edge.directed)).toBe(true);
  });

  it("is drawn at rest only in a small branch, and on every emphasised line at any size", () => {
    const directed = lines.find((key) => g.getEdgeAttribute(key, "directed"))!;
    const suggested = g.getEdgeAttribute(directed, "suggested");
    const shape = suggested ? "dashed" : "line";
    const atRest = branchEdgeDisplay(g, directed, null, false, palette, true);
    expect(atRest.head).toBe(true);
    expect(atRest.type).toBe(shape);
    // The head rests in the neutral ink, never in a hue.
    expect(atRest.color).toBe(
      g.getEdgeAttribute(directed, "between") ? palette.edgeBetween : palette.edge
    );
    // A large branch: no head at rest …
    expect(branchEdgeDisplay(g, directed, null, false, palette, false).head).toBe(false);
    // … but the emphasised line wears it, in the kind's hue.
    const emphasised = branchEdgeDisplay(
      g,
      directed,
      { type: "edge", key: directed },
      false,
      palette,
      false
    );
    expect(emphasised.head).toBe(true);
    expect(emphasised.type).toBe(shape);
    expect(emphasised.color).toBe(palette.stance[g.getEdgeAttribute(directed, "stance")!]);
    // A line that reads both ways has none, emphasised or not.
    const plain = lines.find((key) => !g.getEdgeAttribute(key, "directed"))!;
    expect(
      branchEdgeDisplay(g, plain, { type: "edge", key: plain }, false, palette, true).head
    ).toBe(false);
  });

  it("makes the chosen connection the one coloured line, its glyph one step larger (B4)", () => {
    const chosen = lines[0]!;
    const target = { type: "edge" as const, key: chosen };
    for (const key of lines) {
      const display = branchEdgeDisplay(g, key, target, false, palette);
      if (key === chosen) {
        expect(display.color).toBe(relationColour(g.getEdgeAttribute(key, "stance")!, palette));
        expect(display.glyphScale).toBeGreaterThan(1);
      } else {
        expect(display.color).toBe(palette.edge);
        expect(display.glyphScale).toBe(1);
      }
    }
    const ends = g.extremities(chosen);
    for (const note of model.nodes)
      expect(nodeEmphasis(g, note.id, target) === "focus").toBe(ends.includes(note.id));
  });
});

describe("the arrowhead's geometry (B3)", () => {
  const near = { x: 0, y: 0, size: 5 };

  it("puts the tip on the edge of the object's dot, pointing along the line from the subject", () => {
    const head = arrowHead(near, { x: 100, y: 0, size: 6 }, 2)!;
    expect(head.tip.x).toBeCloseTo(100 - 6 - 1.5, 6);
    expect(head.tip.y).toBeCloseTo(0, 6);
    // The base stands back from the tip along the line, the two corners either side of it.
    expect(head.left.x).toBeCloseTo(head.right.x, 6);
    expect(head.left.x).toBeLessThan(head.tip.x);
    expect(head.left.y).toBeCloseTo(-head.right.y, 6);
    expect(Math.abs(head.left.y)).toBeGreaterThanOrEqual(3.5);
  });

  it("follows the line's direction whatever the angle, and keeps its length inside its bounds", () => {
    for (const angle of [0.3, 1.2, 2.5, 4, 5.5]) {
      const target = { x: Math.cos(angle) * 120, y: Math.sin(angle) * 120, size: 4 };
      for (const thickness of [1, 2.7, 3.6, 8]) {
        const head = arrowHead(near, target, thickness)!;
        const base = { x: (head.left.x + head.right.x) / 2, y: (head.left.y + head.right.y) / 2 };
        const length = Math.hypot(head.tip.x - base.x, head.tip.y - base.y);
        expect(length).toBeGreaterThanOrEqual(arrowHeadShape.minLength - 1e-6);
        expect(length).toBeLessThanOrEqual(arrowHeadShape.maxLength + 1e-6);
        // The tip is on the line, 5.5 px from the object's centre.
        expect(Math.hypot(head.tip.x - target.x, head.tip.y - target.y)).toBeCloseTo(5.5, 6);
        expect(Math.atan2(head.tip.y - base.y, head.tip.x - base.x)).toBeCloseTo(
          angle > Math.PI ? angle - 2 * Math.PI : angle,
          6
        );
      }
    }
  });

  it("draws none where the two dots leave no room for it", () => {
    expect(arrowHead(near, { x: 20, y: 0, size: 6 }, 2)).toBeNull();
    expect(arrowHead(near, { x: 60, y: 0, size: 6 }, 2)).not.toBeNull();
  });
});

describe("one colour system at a time (D6 amended, round 3)", () => {
  it("never puts a topic hue and a kind hue on the same canvas, in any emphasis state", () => {
    const graph = buildBranchSigmaGraph(model, palette);
    const topics = new Set(palette.topicInk);
    const ink = new Set([
      palette.quiet,
      palette.labelMuted,
      palette.label,
      palette.edge,
      palette.canvas
    ]);
    const hues = new Set(Object.values(palette.stance).filter((color) => !ink.has(color)));
    const targets = [
      null,
      ...model.nodes.map((node) => ({ type: "node" as const, key: node.id })),
      ...model.edges.map((edge) => ({ type: "edge" as const, key: edge.id })),
      ...model.stances.map((stance) => ({ type: "kind" as const, key: stance })),
      { type: "suggested" as const, key: "suggested" },
      ...model.groups.map((group) => ({ type: "topic" as const, key: group.id }))
    ];
    for (const target of targets) {
      const dots = new Set<string>();
      const lines = new Set<string>();
      graph.forEachNode((key) => {
        const color = branchNodeDisplay(graph, key, target, false, palette).color;
        if (color) dots.add(color);
      });
      graph.forEachEdge((key) => {
        const display = branchEdgeDisplay(graph, key, target, false, palette);
        for (const color of [display.color, display.glyphColor]) if (color) lines.add(color);
      });
      const topicOnCanvas = [...dots].some((color) => topics.has(color));
      const kindOnCanvas = [...lines].some((color) => hues.has(color));
      expect(topicOnCanvas && kindOnCanvas, JSON.stringify(target)).toBe(false);
      // At rest it is the topics' canvas; with connections emphasised, the kinds'.
      if (target === null) expect(topicOnCanvas && !kindOnCanvas).toBe(true);
      if (target && target.type !== "topic") expect(topicOnCanvas).toBe(false);
    }
  });
});

describe("the notes' layout takes the frame's shape (B1)", () => {
  const column = Float32Array.from([0, 0, 10, 0, 20, 200, 0, 200, 10, 100].flatMap((v) => [v]));

  it("stretches a narrow cluster along the long side of a wide frame, by at most the configured factor", () => {
    const tall = Float32Array.from([0, 0, 40, 0, 40, 200, 0, 200, 20, 100]);
    const shaped = shapeToFrame(tall, { width: 1000, height: 400 });
    const xs = [0, 2, 4, 6, 8].map((i) => shaped[i]!);
    const ys = [1, 3, 5, 7, 9].map((i) => shaped[i]!);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    expect(height).toBeCloseTo(200, 6);
    expect(width / height).toBeGreaterThan(40 / 200);
    expect(width / 40).toBeLessThanOrEqual(2.6 + 1e-9);
    // A layout already as wide as the frame is left as it is.
    const wide = Float32Array.from([0, 0, 300, 0, 300, 100, 0, 100]);
    expect(Array.from(shapeToFrame(wide, { width: 396, height: 196 }))).toEqual(Array.from(wide));
    expect(column.length).toBe(10);
  });

  it("keeps a single note and an empty layout as they are", () => {
    expect(Array.from(shapeToFrame([3, 4], { width: 900, height: 500 }))).toEqual([3, 4]);
    expect(shapeToFrame([], { width: 900, height: 500 })).toHaveLength(0);
  });
});

describe("the glyphs rest only in a small branch (round 4, item 7)", () => {
  const g = buildBranchSigmaGraph(model, palette);
  const line = g.edges().find((key) => g.getEdgeAttribute(key, "interactionTarget") === null)!;

  it("draws the stance glyph at rest only when the branch is small, and on every emphasised line at any size", () => {
    expect(branchEdgeDisplay(g, line, null, false, palette, false, true).glyph).toBe(true);
    expect(branchEdgeDisplay(g, line, null, false, palette, false, false).glyph).toBe(false);
    const target = { type: "edge" as const, key: line };
    expect(branchEdgeDisplay(g, line, target, false, palette, false, false).glyph).toBe(true);
    const other = g
      .edges()
      .find((key) => key !== line && g.getEdgeAttribute(key, "interactionTarget") === null)!;
    expect(branchEdgeDisplay(g, other, target, false, palette, false, false).glyph).toBe(false);
  });
});

describe("a line between two topics rests one step quieter (R3)", () => {
  const g = buildBranchSigmaGraph(model, palette);
  const lines = g.edges().filter((key) => g.getEdgeAttribute(key, "interactionTarget") === null);

  it("takes the quieter token at rest only between topics, and the existing rule on any emphasis", () => {
    const groupOf = (note: string) => g.getNodeAttribute(note, "group");
    let between = 0;
    for (const key of lines) {
      const [a, b] = g.extremities(key);
      const across = groupOf(a) !== null && groupOf(b) !== null && groupOf(a) !== groupOf(b);
      if (across) between += 1;
      expect(branchEdgeDisplay(g, key, null, false, palette).color, key).toBe(
        across ? palette.edgeBetween : palette.edge
      );
      // With anything emphasised a receding line is the ordinary rest token again.
      const target = { type: "kind" as const, key: "depends_on" };
      const display = branchEdgeDisplay(g, key, target, false, palette);
      if (g.getEdgeAttribute(key, "stance") !== "depends_on")
        expect(display.color).toBe(palette.edge);
    }
    expect(between).toBeGreaterThan(0);
    expect(between).toBeLessThan(lines.length);
    expect(palette.edgeBetween).not.toBe(palette.edge);
  });
});

describe("the fit reserves what the margin does not clear of the controls (R6)", () => {
  const strip = { right: 48, top: 48 };

  it("keeps the control column and the switch clear with a 96 px margin: 8 px more on each", () => {
    expect(fitReserve(96, true, strip, 8)).toEqual({ right: 8, top: 8 });
  });

  it("reserves nothing where the margin already clears them, and no top strip with one view", () => {
    expect(fitReserve(160, true, strip, 8)).toEqual({ right: 0, top: 0 });
    expect(fitReserve(96, false, strip, 8)).toEqual({ right: 8, top: 0 });
  });
});

describe("the connections between topics are bundled at rest (round 6, G1)", () => {
  const g = buildBranchSigmaGraph(model, palette);
  const relations = g
    .edges()
    .filter((key) => g.getEdgeAttribute(key, "interactionTarget") === null);
  const between = relations.filter((key) => g.getEdgeAttribute(key, "between"));
  const within = relations.filter((key) => !g.getEdgeAttribute(key, "between"));
  const hidden = (key: string, target: Parameters<typeof branchEdgeDisplay>[2]) =>
    branchEdgeDisplay(g, key, target, false, palette, false, true, null, true).hidden;

  it("draws no single line between two topics at rest, and every line inside a topic", () => {
    expect(between.length).toBeGreaterThan(0);
    expect(within.length).toBeGreaterThan(0);
    for (const key of between) expect(hidden(key, null), key).toBe(true);
    for (const key of within) expect(hidden(key, null), key).toBe(false);
    // Their hit areas go with them: nothing is pointed at that is not drawn.
    for (const key of between)
      expect(
        branchEdgeDisplay(g, `hit:${key}`, null, false, palette, false, true, null, true).hidden
      ).toBe(true);
  });

  it("shows a note's own connections in full, and the others' stay bundled", () => {
    const [first] = between;
    const [one] = g.extremities(first!);
    const target = { type: "node" as const, key: one! };
    for (const key of between)
      expect(hidden(key, target), key).toBe(!g.extremities(key).includes(one!));
  });

  it("shows a pressed kind's individual lines, and the suggestions'", () => {
    for (const key of between) {
      expect(
        hidden(key, { type: "kind", key: g.getEdgeAttribute(key, "stance") ?? "related" }),
        key
      ).toBe(false);
      expect(hidden(key, { type: "suggested", key: "suggested" }), key).toBe(
        !g.getEdgeAttribute(key, "suggested")
      );
    }
  });

  it("draws everything as before when nothing is bundled", () => {
    for (const key of between)
      expect(branchEdgeDisplay(g, key, null, false, palette).hidden).toBe(false);
  });
});

describe("one topic's notes view is a scope, not an emphasis (V8b)", () => {
  const g = buildBranchSigmaGraph(model, palette);
  const scope = branchTopics.lactic;
  const lines = g.edges().filter((key) => g.getEdgeAttribute(key, "interactionTarget") === null);
  const targets = [
    null,
    { type: "node" as const, key: branchNotes.acid.id },
    { type: "kind" as const, key: "supports" },
    { type: "suggested" as const, key: "suggested" },
    { type: "topic" as const, key: scope }
  ];

  it("hides the other topics' notes and lines under every target, a hover and a toggle included", () => {
    for (const target of targets) {
      g.forEachNode((key) => {
        const inside = g.getNodeAttribute(key, "group") === scope;
        expect(branchNodeDisplay(g, key, target, false, palette, scope).hidden, key).toBe(!inside);
      });
      for (const key of lines) {
        const inside = g
          .extremities(key)
          .every((end) => g.getNodeAttribute(end, "group") === scope);
        expect(
          branchEdgeDisplay(g, key, target, false, palette, false, true, scope).hidden,
          key
        ).toBe(!inside);
      }
    }
  });

  it("draws everything again once the scope is gone", () => {
    g.forEachNode((key) =>
      expect(branchNodeDisplay(g, key, null, false, palette, null).hidden).toBe(false)
    );
  });
});
