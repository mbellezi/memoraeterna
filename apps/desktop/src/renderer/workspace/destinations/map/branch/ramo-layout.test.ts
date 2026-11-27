import { describe, expect, it, vi } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { generatedBranch, ramoModelOf } from "./__fixtures__/ramo-seeded-fixtures";
import { ramoFrame40, toRamoReads } from "./__fixtures__/ramo-fixtures";
import {
  arcMarksInView,
  arcPoint,
  countGap,
  gutterOf,
  layoutArcs,
  layoutRamo,
  ramoBandStrip,
  ramoCountClear,
  ramoFade,
  ramoFonts,
  ramoGeometry,
  ramoRingBox,
  ramoThumbClear,
  ramoView,
  scrollToRow,
  wideFits,
  type ArcEnd,
  type RamoLayout,
  type RamoLine
} from "./ramo-layout";
import { columnHead, type RamoModel } from "./ramo-model";

// Layout loops over 60 to 120 generated branches at two widths: 3.1 s for the file alone (0.75 s the
// longest test); the default five seconds failed three of them under load 100.
vi.setConfig({ testTimeout: 30_000 });

const pt = createTranslator("pt-BR");
const en = createTranslator("en");

/** The figure's width in the window widths the card names (1440, 1200, 960) and a narrow one. */
const figureWidths = { 1440: 893, 1200: 653, 960: 530, narrow: 420 } as const;

const lay = (model: RamoModel, width: number, t: Translator = pt): RamoLayout =>
  layoutRamo({ model, width, t, measure: tableMeasure, head: (depth) => columnHead(t, depth) });

const frameReads = toRamoReads(ramoFrame40("pt-BR"), "pt-BR");
const frameModel = ramoModelOf(frameReads, pt);
const wide = lay(frameModel, figureWidths[1440]);

type Box = { x1: number; y1: number; x2: number; y2: number; what: string };
const lineBox = (line: RamoLine, what: string): Box => {
  const x1 = line.anchor === "start" ? line.x : line.x - line.width;
  return { x1, y1: line.top, x2: x1 + line.width, y2: line.top + line.lh, what };
};
/** Every text and mark box of a layout. */
function boxes(layout: RamoLayout): Box[] {
  const out: Box[] = [];
  for (const entry of layout.rows) {
    entry.lines.forEach((line, index) => out.push(lineBox(line, `${entry.key} line ${index}`)));
    if (entry.tag) out.push(lineBox(entry.tag, `${entry.key} tag`));
    if (entry.phrase) {
      out.push(lineBox(entry.phrase.line, `${entry.key} phrase`));
      entry.phrase.lead.forEach((line, index) =>
        out.push(lineBox(line, `${entry.key} phrase lead ${index}`))
      );
      if (entry.phrase.suggested)
        out.push(lineBox(entry.phrase.suggested, `${entry.key} sugerida`));
      if (entry.phrase.glyph)
        out.push({
          x1: entry.phrase.glyph.x,
          y1: entry.phrase.glyph.y,
          x2: entry.phrase.glyph.x + 12,
          y2: entry.phrase.glyph.y + 12,
          what: `${entry.key} glyph`
        });
    }
    if (entry.chevron)
      out.push({
        x1: entry.chevron.x,
        y1: entry.chevron.cy - 8,
        x2: entry.chevron.x + 16,
        y2: entry.chevron.cy + 8,
        what: `${entry.key} chevron`
      });
  }
  return out;
}
const overlaps = (a: Box, b: Box) =>
  a.x1 < b.x2 - 0.5 && b.x1 < a.x2 - 0.5 && a.y1 < b.y2 - 0.5 && b.y1 < a.y2 - 0.5;

/** Segment intersection, proper (shared end points do not count). */
function crosses(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number }
): boolean {
  const o = (p: typeof a, q: typeof a, r: typeof a) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return d1 * d2 < -1e-6 && d3 * d4 < -1e-6;
}
const samples = (layout: RamoLayout, index: number, n = 48) =>
  Array.from({ length: n + 1 }, (_, s) => arcPoint(layout.arcs[index]!, layout.arcX, s / n));

/** The properties every Ramo layout keeps; returns the defects found (empty: none). */
function defects(layout: RamoLayout, model: RamoModel): string[] {
  const found: string[] = [];
  const all = boxes(layout);
  // No overlaps.
  for (let i = 0; i < all.length; i += 1)
    for (let j = i + 1; j < all.length; j += 1)
      if (overlaps(all[i]!, all[j]!)) found.push(`overlap ${all[i]!.what} × ${all[j]!.what}`);
  // Nothing out of the frame.
  for (const box of all)
    if (
      box.x1 < -0.5 ||
      box.x2 > layout.width + 0.5 ||
      box.y1 < -0.5 ||
      box.y2 > layout.height + 0.5
    )
      found.push(`out of frame ${box.what}`);
  layout.arcs.forEach((arc, index) => {
    for (const point of samples(layout, index))
      if (point.x > layout.width - 0.5 || point.y < 0 || point.y > layout.height)
        found.push(`arc out of frame ${arc.key}`);
    if (arc.count && (arc.count.x - 2 < 0 || arc.count.x - 2 + arc.count.w > layout.width + 0.5))
      found.push(`count out of frame ${arc.key}`);
  });
  // No unlabelled mark: every row says something, every arc ends on a row with a phrase.
  for (const entry of layout.rows) {
    const text = entry.lines.map((line) => line.runs.map((run) => run.text).join("")).join("");
    if (text.trim() === "") found.push(`unlabelled row ${entry.key}`);
    for (const line of [...entry.lines, entry.tag, entry.phrase?.line, entry.phrase?.suggested])
      for (const run of line?.runs ?? [])
        if (run.font.size < 12) found.push(`text under 12 px ${entry.key}`);
  }
  for (const arc of layout.arcs)
    for (const key of arc.rows)
      if (!layout.byKey.get(key)?.phrase) found.push(`arc to a row without a phrase ${key}`);
  // Order preserved: rows in reading order, each below the previous.
  const keys = layout.rows.map((entry) => entry.key);
  if (keys.join("|") !== model.flat.map((row) => row.key).join("|")) found.push("order changed");
  // Reading order: each row is below the previous one, or on its line (a first child, top-aligned
  // on its parent's line) and to its right.
  for (let i = 1; i < layout.rows.length; i += 1) {
    const a = layout.rows[i - 1]!;
    const b = layout.rows[i]!;
    const sameLine = Math.abs(b.anchor - a.anchor) <= 2 && b.x > a.x;
    if (!sameLine && b.y < a.y + 4 - 0.01) found.push(`row ${keys[i]} not after ${keys[i - 1]}`);
  }
  // The anchor (the selected note, or the closed topic of its way): drawn, with its tag; the
  // selected note itself whole.
  if (model.selectedKey) {
    const own = layout.byKey.get(model.selectedKey);
    if (!own) found.push("selected not drawn");
    else if (own.row.kind === "note" && own.cut) found.push("selected cut");
    else if (!own.tag) found.push("selected without its tag");
  }
  // No named row without a line, no line without a named row; every member ticked.
  const onArcs = new Set(layout.arcs.flatMap((arc) => arc.rows));
  for (const entry of layout.rows)
    if (entry.phrase && !onArcs.has(entry.key)) found.push(`phrase without an arc ${entry.key}`);
  for (const arc of layout.arcs) {
    if (arc.ticks.length !== arc.rows.length - 1) found.push(`ticks missing ${arc.key}`);
    for (const key of arc.rows.slice(0, -1)) {
      const y = layout.byKey.get(key)?.phrase?.y;
      if (y === undefined || !arc.ticks.some((tick) => Math.abs(tick - y) < 0.06))
        found.push(`member without a tick ${key}`);
    }
  }
  // A port never lies beyond its target (the line runs from the anchor towards its rows).
  const anchorY = layout.ports?.y ?? 0;
  for (const arc of layout.arcs)
    if ((arc.to - anchorY) * (arc.to - arc.port) < 0) found.push(`port beyond target ${arc.key}`);
  // Arcs never cross (each trunk as its three straight runs: sparse samples of two close trunks
  // would cut their corners and cross falsely); bulges on one side at least 5 px apart.
  const runs = (index: number) => {
    const arc = layout.arcs[index]!;
    const lane = layout.arcX + arc.bulge;
    return [
      { x: layout.arcX, y: arc.port },
      { x: lane, y: arc.port },
      { x: lane, y: arc.to },
      { x: layout.arcX, y: arc.to }
    ];
  };
  for (let i = 0; i < layout.arcs.length; i += 1)
    for (let j = i + 1; j < layout.arcs.length; j += 1) {
      const a = runs(i);
      const b = runs(j);
      let crossing = false;
      for (let p = 1; p < a.length && !crossing; p += 1)
        for (let q = 1; q < b.length && !crossing; q += 1)
          crossing = crosses(a[p - 1]!, a[p]!, b[q - 1]!, b[q]!);
      if (crossing) found.push(`arcs cross ${layout.arcs[i]!.key} × ${layout.arcs[j]!.key}`);
    }
  const sy = layout.ports?.y ?? 0;
  for (const side of [-1, 1]) {
    const bulges = layout.arcs
      .filter((arc) => Math.sign(arc.to - sy || 1) === side)
      .map((arc) => arc.bulge)
      .sort((a, b) => a - b);
    for (let i = 1; i < bulges.length; i += 1)
      if (bulges[i]! - bulges[i - 1]! < 5)
        found.push(`bulges ${bulges[i - 1]} and ${bulges[i]} under 5 px apart`);
  }
  // Counts apart.
  const counts = layout.arcs.flatMap((arc) => (arc.count ? [arc.count] : []));
  for (let i = 0; i < counts.length; i += 1)
    for (let j = i + 1; j < counts.length; j += 1) {
      const a = counts[i]!;
      const b = counts[j]!;
      if (a.x < b.x + b.w && b.x < a.x + a.w && Math.abs(a.y - b.y) < countGap - 0.01)
        found.push(`counts touch ${a.text} ${b.text}`);
    }
  return found;
}

describe("Ramo's layout properties over generated branches", () => {
  const seeds = Array.from({ length: 80 }, (_, index) => index + 1);
  const tally = {
    layouts: 0,
    rows: 0,
    arcs: 0,
    merged: 0,
    compact: 0,
    hoisted: 0,
    anchorTopic: 0,
    heavy: 0,
    secondary: 0,
    ticks: 0
  };
  for (const [name, width] of Object.entries(figureWidths))
    it(`keeps every rule at ${name} (${width} px) on 80 seeded branches`, () => {
      for (const seed of seeds) {
        const branch = generatedBranch(seed);
        const model = ramoModelOf(branch.reads, pt, branch.useDefaultOpen ? null : undefined);
        const layout = lay(model, width);
        expect(defects(layout, model), `seed ${seed} at ${width}`).toEqual([]);
        tally.layouts += 1;
        tally.rows += layout.rows.length;
        tally.arcs += layout.arcs.length;
        tally.merged += layout.arcs.filter((arc) => arc.count).length;
        if (layout.mode === "compact") tally.compact += 1;
        if (model.drawnRootId !== model.rootId) tally.hoisted += 1;
        if (model.selectedKey && layout.byKey.get(model.selectedKey)?.row.kind === "topic")
          tally.anchorTopic += 1;
        if (branch.traits.heavy) tally.heavy += 1;
        if (branch.traits.secondary > 0) tally.secondary += 1;
        tally.ticks += layout.arcs.reduce((sum, arc) => sum + arc.ticks.length, 0);
      }
    });
  it("covered wide and compact layouts, merged arcs and hoists", () => {
    expect(tally.layouts).toBe(320);
    expect(tally.compact).toBeGreaterThan(40);
    expect(tally.layouts - tally.compact).toBeGreaterThan(40);
    expect(tally.merged).toBeGreaterThan(10);
    expect(tally.hoisted).toBeGreaterThan(20);
    // Round 2's widened generator: closed ways (a topic anchors), heavy branches, secondary
    // placements and merged trunks ticking into their members.
    expect(tally.anchorTopic).toBeGreaterThan(10);
    expect(tally.heavy).toBeGreaterThan(30);
    expect(tally.secondary).toBeGreaterThan(40);
    expect(tally.ticks).toBeGreaterThan(100);
  });

  it("is a pure function: the same input lays out the same picture", () => {
    for (const seed of [3, 17, 42]) {
      const branch = generatedBranch(seed);
      const once = lay(ramoModelOf(branch.reads, pt), 893);
      const twice = lay(ramoModelOf(generatedBranch(seed).reads, pt), 893);
      expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    }
  });
});

describe("the accepted 40-topic frame at 1440", () => {
  it("keeps every rule", () => {
    expect(defects(wide, frameModel)).toEqual([]);
    expect(defects(lay(frameModel, figureWidths[960]), frameModel)).toEqual([]);
    expect(
      defects(
        lay(ramoModelOf(toRamoReads(ramoFrame40("en"), "en"), en), 530, en),
        frameModel
      ).filter((d) => d !== "order changed")
    ).toEqual([]);
  });

  it("lays out the frame's columns: 152 px pitch, the first ~140 px, notes after the third", () => {
    expect(wide.mode).toBe("wide");
    expect(wideFits(893, 3)).toBe(true);
    expect(wideFits(530, 3)).toBe(false);
    const [c1, c2, c3] = wide.columns;
    // The first column takes what the gutter (lanes, then 14 px + a stroke's half clear of the
    // thumb, then the merged rails' counts) leaves, up to 30 (round 4b; one rail per kind, 3b).
    expect(c2! - c1!).toBeGreaterThanOrEqual(ramoGeometry.pitch);
    expect(c2! - c1!).toBeLessThanOrEqual(ramoGeometry.pitch + ramoGeometry.firstExtra);
    expect(c3! - c2!).toBe(ramoGeometry.pitch);
    expect(wide.notesX - c3!).toBe(ramoGeometry.pitch);
    // The gutter holds the lanes (never squeezed): at least the 58 px minimum.
    expect(893 - wide.arcX).toBeGreaterThanOrEqual(ramoGeometry.arcRight);
    expect(wide.heads.map((head) => head.text)).toEqual([
      "Tópicos",
      "Subtópicos",
      "3º nível",
      "Notas",
      "Conexões e sugestões"
    ]);
  });

  it("stacks rows top-aligned: 20 px topic rows, 4 px apart; 8 before an open sibling; 12 after a subtree", () => {
    const row = (title: string) => wide.rows.find((entry) => entry.row.title === title)!;
    const a = row("Ajustes exponenciais e de potência");
    const b = row("Replicações de Ebbinghaus");
    expect(a.h).toBe(20);
    expect(b.y - (a.y + a.h)).toBe(4);
    // An open parent's first line is its first child's: the rows read straight across.
    const modelos = row("Modelos da curva do esquecimento");
    const medida = row("Medida de savings");
    expect(modelos.anchor).toBe(medida.anchor);
    // After the open "Medida de savings" subtree, 12 px before its next sibling.
    expect(a.y - medida.bottom).toBe(12);
    const procedures = row("Procedimentos experimentais de memória");
    const previous = wide.rows[wide.rows.indexOf(procedures) - 1]!;
    expect(procedures.y).toBeGreaterThanOrEqual(previous.y + previous.h + 8);
  });

  it("draws the accent path from the heads' rule to the selected note, continuous", () => {
    const path = wide.segments.filter((segment) => segment.path);
    expect(path.length).toBeGreaterThan(4);
    // Starts at the top (from the root above, in the crumb).
    expect(Math.min(...path.flatMap((s) => [s.y1, s.y2]))).toBe(0);
    // Every path segment touches another one at an end (one line, no gaps).
    const ends = path.flatMap((s) => [`${s.x1},${s.y1}`, `${s.x2},${s.y2}`]);
    for (const segment of path)
      expect(
        ends.filter(
          (end) => end === `${segment.x1},${segment.y1}` || end === `${segment.x2},${segment.y2}`
        ).length
      ).toBeGreaterThanOrEqual(3);
    // It ends at the selected note.
    const selected = wide.byKey.get(frameModel.selectedKey!)!;
    expect(path.some((s) => Math.abs(s.y2 - selected.anchor) < 0.06 && s.x2 >= selected.x)).toBe(
      true
    );
    // Elbows are horizontal or vertical.
    for (const segment of wide.segments)
      expect(segment.x1 === segment.x2 || segment.y1 === segment.y2).toBe(true);
  });

  it('puts "sugerida" on the line above its phrase, right-aligned with it', () => {
    const suggested = wide.rows.find((entry) => entry.phrase?.suggested)!;
    expect(suggested.row.title).toBe("Savings superestima a retenção em listas curtas");
    const { line, suggested: above } = suggested.phrase!;
    expect(above!.top + above!.lh).toBeLessThanOrEqual(line.top);
    expect(above!.x).toBe(line.x);
    expect(above!.anchor).toBe("end");
    expect(suggested.phrase!.dashed).toBe(true);
  });

  it("draws one rail per side and kind from ports 4 px apart, nearest target outermost on each side", () => {
    // Eight ends, six side-and-kind groups: parallel rails of one kind are one (T233 round 3b).
    expect(wide.arcs).toHaveLength(6);
    const sides = wide.arcs.map(
      (arc) => `${arc.to > wide.ports!.y ? "below" : "above"}:${arc.kind}`
    );
    expect(new Set(sides).size).toBe(sides.length);
    const ports = wide.arcs.map((arc) => arc.port).sort((a, b) => a - b);
    for (let i = 1; i < ports.length; i += 1) expect(ports[i]! - ports[i - 1]!).toBeCloseTo(4, 5);
    const sy = wide.ports!.y;
    const below = wide.arcs.filter((arc) => arc.to > sy).sort((a, b) => a.to - b.to);
    // The nearest below takes the lowest port… of those below, the outermost (largest y).
    expect(below[0]!.port).toBe(Math.max(...below.map((arc) => arc.port)));
    // "×N" only on a merged trunk (two rows or more); a lane of one row says its number in its
    // row's phrase (round 4b).
    for (const arc of wide.arcs) expect(arc.count === null).toBe(arc.rows.length === 1);
  });

  it("writes no chart text under 12 px", () => {
    for (const font of Object.values(ramoFonts)) expect(font.size).toBeGreaterThanOrEqual(12);
  });
});

describe("arcs past eight merge per kind and side, with a count", () => {
  const kinds = ["supports", "extends", "related"] as const;
  const ends = Array.from({ length: 12 }, (_, index): ArcEnd => ({
    key: `row:${index}`,
    kind: kinds[index % 3]!,
    dashed: index === 4,
    y: index < 4 ? 40 + index * 30 : 300 + index * 40
  }));
  const arcs = layoutArcs(ends, 200, 835, "pt-BR");

  it("draws one arc per kind and side for 12 ends, the count on it", () => {
    expect(arcs.length).toBeLessThanOrEqual(6);
    expect(arcs.reduce((sum, arc) => sum + arc.rows.length, 0)).toBe(12);
    for (const arc of arcs)
      if (arc.rows.length > 1) expect(arc.count?.text).toBe(`×${arc.count!.connections}`);
      else expect(arc.count).toBeNull();
    // A merged trunk runs to its group's farthest row and ticks into every other one.
    for (const arc of arcs) {
      const ys = arc.rows.map((key) => ends.find((end) => end.key === key)!.y);
      const farthest = ys.reduce((best, y) =>
        Math.abs(y - 200) > Math.abs(best - 200) ? y : best
      );
      expect(arc.to).toBe(farthest);
      expect([...arc.ticks].sort((a, b) => a - b)).toEqual(
        ys.filter((y) => y !== farthest).sort((a, b) => a - b)
      );
    }
    // A merged arc is dashed only when every row is a suggestion.
    expect(arcs.some((arc) => arc.dashed)).toBe(false);
  });

  it("merges one kind's ends on one side into one rail under eight too (T233 round 3b)", () => {
    const eight = layoutArcs(ends.slice(0, 8), 200, 835);
    const groups = new Set(ends.slice(0, 8).map((end) => `${end.y < 200}:${end.kind}`));
    expect(eight).toHaveLength(groups.size);
    expect(eight.reduce((sum, arc) => sum + arc.rows.length, 0)).toBe(8);
  });

  it("writes a trunk as a rounded lane: out of its port, along its lane, back to its row", () => {
    const [one] = layoutArcs([{ key: "a", kind: "supports", dashed: false, y: 300 }], 100, 835);
    expect(one!.bulge).toBe(8);
    expect(one!.d).toBe("M835 100H839A4 4 0 0 1 843 104V296A4 4 0 0 1 839 300H835");
  });

  it("counts connections, not rows, on a merged trunk; the gutter widens for the counts", () => {
    const heavy = ends.map((end, index) => ({ ...end, weight: index + 1 }));
    const arcs = layoutArcs(heavy, 200, 835, "pt-BR");
    for (const arc of arcs)
      if (arc.count)
        expect(arc.count.connections).toBe(
          arc.rows.reduce((sum, key) => sum + heavy.find((end) => end.key === key)!.weight, 0)
        );
    // The lanes, the count's lead and box, its words 14 px clear of the edge (round 4 item 2).
    expect(gutterOf({ lanes: 6, merged: true, widest: 60 })).toBe(
      8 + 7 * 5 + 6 + 60 + ramoCountClear
    );
    expect(gutterOf({ lanes: 8, merged: false, widest: 0 })).toBe(8 + 7 * 7 + ramoThumbClear);
    expect(gutterOf({ lanes: 1, merged: false, widest: 0 })).toBe(ramoGeometry.arcRight);
  });

  it("(f) keeps every port between the anchor and its target with 14 groups and more", () => {
    const kinds = [
      "supports",
      "contradicts",
      "extends",
      "depends_on",
      "example_of",
      "related"
    ] as const;
    const many: ArcEnd[] = [];
    kinds.forEach((kind, j) => {
      many.push({ key: `a${j}`, kind, dashed: false, y: 500 - 24 - 40 * j });
      many.push({ key: `b${j}`, kind, dashed: false, y: 500 + 24 + 40 * j });
    });
    many.push({ key: "m-a", kind: "mixed", dashed: false, y: 200 });
    many.push({ key: "m-b", kind: "mixed", dashed: false, y: 800 });
    for (let j = 0; j < 4; j += 1)
      many.push({ key: `x${j}`, kind: "supports", dashed: false, y: 100 - j });
    const arcs = layoutArcs(many, 500, 835);
    for (const arc of arcs) expect((arc.to - 500) * (arc.to - arc.port)).toBeGreaterThanOrEqual(0);
    expect(arcs.reduce((sum, arc) => sum + arc.rows.length, 0)).toBe(many.length);
  });
});

describe("the view at a scroll position", () => {
  const height = 549;

  it("clips arcs at the viewport and counts the ends beyond each edge", () => {
    const top = ramoView(wide, 0, height, frameModel.selectedKey);
    expect(top.fadeTop).toBe(false);
    expect(top.fadeBottom).toBe(wide.height > height);
    expect(top.selected).toBe("in");
    expect(top.above).toBe(0);
    // The bands count connections: what is in view, above and below adds up to the branch's.
    const weight = (key: string) => wide.byKey.get(key)!.row.target!.members.length;
    const inView = [...top.where.entries()]
      .filter(([, where]) => where === "in")
      .reduce((sum, [key]) => sum + weight(key), 0);
    expect(top.above + top.below + inView).toBe(
      frameModel.counts.listed + frameModel.counts.collapsed
    );
    const end = ramoView(wide, wide.height - height, height, frameModel.selectedKey);
    expect(end.fadeBottom).toBe(false);
    expect(end.selected).toBe("above");
    expect(end.above).toBeGreaterThan(0);
  });

  it("sticks an open parent whose label scrolled away while its children are in view", () => {
    const medida = wide.rows.find((entry) => entry.row.title === "Medida de savings")!;
    const view = ramoView(wide, medida.y + 30, height, frameModel.selectedKey);
    expect(view.stuck.map((each) => each.key)).toContain(medida.key);
    expect(view.stuckHeight).toBeGreaterThan(0);
    expect(view.fadeTop).toBe(true);
  });

  it("scrolls a row to a third of the viewport, within the content", () => {
    const last = wide.rows.at(-1)!;
    expect(scrollToRow(wide, last.key, height)).toBe(Math.max(0, wide.height - height));
    expect(scrollToRow(wide, wide.rows[0]!.key, height)).toBe(0);
    expect(ramoFade).toBe(24);
  });
});

describe("the compact width (960)", () => {
  it("folds the topic columns into one outline column beside a notes column", () => {
    const compact = lay(frameModel, figureWidths[960]);
    expect(compact.mode).toBe("compact");
    expect(compact.columns).toHaveLength(1);
    expect(compact.heads.map((head) => head.text)).toEqual([
      "Tópicos",
      "Notas",
      "Conexões e sugestões"
    ]);
    // Compact phrases: the short subject.
    const depends = compact.rows.find((entry) =>
      entry.row.title.startsWith("Ebbinghaus reaprendeu")
    )!;
    expect(depends.phrase!.line.runs.map((run) => run.text).join("")).toBe("esta depende desta");
  });

  it("draws the English frame (en at 960)", () => {
    const reads = toRamoReads(ramoFrame40("en"), "en");
    const model = ramoModelOf(reads, en);
    const compact = lay(model, figureWidths[960], en);
    expect(defects(compact, model)).toEqual([]);
    const depends = compact.rows.find((entry) =>
      entry.row.title.startsWith("Ebbinghaus relearned")
    )!;
    expect(depends.phrase!.line.runs.map((run) => run.text).join("")).toBe(
      "this one depends on it"
    );
  });
});

describe("the strips, plates and counts over the rows (round 3 items 4-6)", () => {
  const viewportH = 420;
  const cases = () =>
    [
      [frameModel, wide],
      [frameModel, lay(frameModel, figureWidths[960])],
      ...[5, 17, 42, 61, 88, 120].flatMap((seed) => {
        const branch = generatedBranch(seed);
        const each = ramoModelOf(branch.reads, pt);
        return [
          [each, lay(each, figureWidths[1440])],
          [each, lay(each, figureWidths[960])]
        ] as const;
      })
    ] as const;
  const scrolls = (layout: RamoLayout) => {
    const max = Math.max(0, layout.height - viewportH);
    return Array.from({ length: 9 }, (_, step) => (max * step) / 8);
  };

  it("draws no strip and no band at scroll 0: the first row starts 8 px under the heads", () => {
    for (const [model, layout] of cases()) {
      const view = ramoView(layout, 0, viewportH, model.selectedKey);
      expect(view.strip.top).toBe(false);
      expect(view.fadeTop).toBe(false);
      expect(view.readable.top).toBe(0);
      expect(Math.min(...layout.rows.map((entry) => entry.y))).toBe(ramoGeometry.top);
    }
  });

  it("shows a strip only when something on its side is out of view, and adds up", () => {
    for (const [model, layout] of cases()) {
      const inBranch = model.counts.listed + model.counts.unlisted + model.counts.collapsed;
      for (const scrollTop of scrolls(layout)) {
        const view = ramoView(layout, scrollTop, viewportH, model.selectedKey);
        expect(view.strip.top).toBe(view.fadeTop && (view.above > 0 || view.selected === "above"));
        expect(view.strip.bottom).toBe(
          view.fadeBottom && (view.below > 0 || view.selected === "below")
        );
        // In view + above + below = the connections that end in the branch.
        if (model.selectedKey && layout.byKey.has(model.selectedKey)) {
          let visible = 0;
          for (const [key, place] of view.where)
            if (place === "in") visible += layout.byKey.get(key)!.row.target!.members.length;
          expect(visible + view.above + view.below).toBe(inBranch);
        }
        // An end under a strip is never "in" view.
        for (const entry of layout.rows) {
          if (!entry.phrase) continue;
          const y = entry.phrase.y - scrollTop;
          if (view.strip.top && y < ramoBandStrip) expect(view.where.get(entry.key)).toBe("above");
          if (view.strip.bottom && y > viewportH - ramoBandStrip)
            expect(view.where.get(entry.key)).toBe("below");
        }
      }
    }
  });

  it("sticks every open ancestor whose label scrolled away, each plate in its own column", () => {
    let stuckSeen = 0;
    for (const [model, layout] of cases()) {
      const notes = layout.rows.filter((entry) => entry.row.kind === "note");
      for (const scrollTop of scrolls(layout)) {
        const view = ramoView(layout, scrollTop, viewportH, model.selectedKey);
        stuckSeen += view.stuck.length;
        const at = scrollTop + (view.strip.top ? ramoBandStrip : 0);
        const stuck = new Set(view.stuck.map((plate) => plate.key));
        if (layout.mode === "wide")
          for (const entry of layout.rows) {
            if (!entry.plate) continue;
            if (entry.y < at - 0.5 && entry.bottom > at + 8)
              expect(stuck.has(entry.key)).toBe(true);
          }
        for (const plate of view.stuck) {
          const entry = layout.byKey.get(plate.key)!;
          // Never past its subtree, never over a note's words.
          expect(plate.top + scrollTop + plate.height).toBeLessThanOrEqual(entry.bottom + 0.5);
          expect(plate.x1).toBeLessThanOrEqual(layout.notesX - 10);
          for (const note of notes)
            for (const line of note.lines) expect(line.x).toBeGreaterThanOrEqual(plate.x1);
          // At 960 a subtopic's words that run past a plate are covered with it: no half rows.
          if (layout.mode !== "compact") continue;
          const y0 = plate.top + scrollTop;
          const y1 = y0 + plate.height;
          for (const other of layout.rows) {
            if (other === entry || other.row.kind !== "topic") continue;
            for (const line of other.lines) {
              const right = line.x + line.width;
              if (line.anchor !== "start" || line.x >= plate.x1 || right <= plate.x1) continue;
              if (line.top >= y1 || line.top + line.lh <= y0) continue;
              expect(
                view.covers.some(
                  (cover) =>
                    cover.x0 <= plate.x1 + 0.5 &&
                    cover.x1 >= right &&
                    cover.top <= Math.max(line.top, y0) - scrollTop + 0.5
                ),
                `${other.key} under ${plate.key}`
              ).toBe(true);
            }
          }
        }
      }
    }
    expect(stuckSeen).toBeGreaterThan(0);
  });

  it("keeps the lanes 14 px + their half-width and the counts' words 14 px from the figure's edge", () => {
    let pinned = 0;
    for (const [model, layout] of cases()) {
      for (const arc of layout.arcs) {
        // A mixed lane is two rails, a 4 px stroke (half 2); every other lane 1.75 (round 4 item 2).
        const half = arc.kind === "mixed" ? 2 : 0.875;
        expect(layout.arcX + arc.bulge + half).toBeLessThanOrEqual(layout.width - 14);
        if (arc.count)
          expect(arc.count.x - 2 + arc.count.w).toBeLessThanOrEqual(layout.width - ramoCountClear);
      }
      for (const scrollTop of scrolls(layout)) {
        const view = ramoView(layout, scrollTop, viewportH, model.selectedKey);
        const ys = [...view.counts.values()].sort((a, b) => a - b);
        pinned += ys.length;
        for (const y of ys) {
          expect(y).toBeGreaterThanOrEqual(view.readable.top + 8);
          expect(y).toBeLessThanOrEqual(view.readable.bottom - 8);
        }
        for (let k = 1; k < ys.length; k += 1)
          expect(ys[k]! - ys[k - 1]!).toBeGreaterThanOrEqual(countGap - 0.1);
      }
    }
    expect(pinned).toBeGreaterThan(0);
  });
});

describe("mixed rows and suggested members (round 3 items 2-3)", () => {
  it("says a mixed row's kinds before its total and draws its lane neutral", () => {
    let mixed = 0;
    let partial = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const branch = generatedBranch(seed);
      const model = ramoModelOf(branch.reads, pt);
      for (const width of [figureWidths[1440], figureWidths[960]]) {
        const layout = lay(model, width);
        for (const entry of layout.rows) {
          const phrase = entry.phrase;
          if (!phrase || phrase.kind !== "mixed") continue;
          mixed += 1;
          const counts = phrase.mix!.items.map((item) => Number(item.text));
          expect([...counts].sort((a, b) => b - a)).toEqual(counts);
          expect(counts.reduce((sum, n) => sum + n, 0)).toBe(entry.row.target!.members.length);
          // On the total's line the kinds end 8 px before it; on their own line, above it.
          const last = phrase.mix!.items.at(-1)!;
          const end = last.tx + tableMeasure(last.text, ramoFonts.phrase);
          const lineStart = phrase.line.x - phrase.line.width;
          if (phrase.mix!.top === phrase.line.top) expect(end).toBeLessThanOrEqual(lineStart - 7.9);
          else expect(phrase.mix!.top).toBeLessThan(phrase.line.top);
        }
        for (const arc of layout.arcs) {
          if (arc.ticksDashed.some(Boolean) || arc.endDashed) partial += 1;
          expect(arc.ticksDashed).toHaveLength(arc.ticks.length);
          if (arc.dashed) expect(arc.ticksDashed.some(Boolean) || arc.endDashed).toBe(false);
        }
      }
    }
    expect(mixed).toBeGreaterThan(0);
    expect(partial).toBeGreaterThan(0);
  });
});

describe("plates and the rows under them (round 4 item 1)", () => {
  const viewportH = 420;
  /** Every view of every generated branch at both widths, nine scroll positions each. */
  function* views() {
    for (let seed = 1; seed <= 60; seed += 1) {
      const model = ramoModelOf(generatedBranch(seed).reads, pt);
      for (const width of [figureWidths[1440], figureWidths[960]]) {
        const layout = lay(model, width);
        const max = Math.max(0, layout.height - viewportH);
        for (let step = 0; step <= 8; step += 1) {
          const scrollTop = (max * step) / 8;
          yield {
            model,
            layout,
            scrollTop,
            view: ramoView(layout, scrollTop, viewportH, model.selectedKey)
          };
        }
      }
    }
  }
  const left = (line: RamoLine) => (line.anchor === "start" ? line.x : line.x - line.width);
  const hides = (
    box: { x0: number; x1: number; top: number; height: number },
    line: RamoLine,
    scrollTop: number
  ) => {
    const top = line.top - scrollTop;
    return (
      left(line) >= box.x0 - 0.5 &&
      left(line) + line.width <= box.x1 + 0.5 &&
      top >= box.top - 0.5 &&
      top + line.lh <= box.top + box.height + 0.5
    );
  };

  it("never counts in view a row whose every line lies under a plate or a cover", () => {
    let taken = 0;
    for (const { layout, scrollTop, view } of views()) {
      const boxes = [...view.stuck, ...view.covers];
      for (const entry of layout.rows) {
        if (!entry.phrase || view.where.get(entry.key) !== "in") continue;
        const lines = entry.lines;
        if (lines.length === 0) continue;
        expect(
          lines.every((line) => boxes.some((box) => hides(box, line, scrollTop))),
          `${entry.key} at ${scrollTop}`
        ).toBe(false);
      }
      taken += view.covers.length;
    }
    expect(taken).toBeGreaterThan(0);
  });

  it("draws a tick and an end only to a row counted in view; a count only on a merged trunk", () => {
    let hidden = 0;
    for (const { layout, view } of views()) {
      for (const arc of layout.arcs) {
        expect(arc.count !== null, arc.key).toBe(arc.rows.length > 1);
        const marks = arcMarksInView(arc, view.where);
        arc.rows.forEach((key, index) => {
          const drawn = index === arc.rows.length - 1 ? marks.end : marks.ticks[index]!;
          expect(drawn, key).toBe(view.where.get(key) === "in");
          if (!drawn) hidden += 1;
        });
      }
    }
    expect(hidden).toBeGreaterThan(0);
  });

  it("never ends the stack inside a row's label: a label is clear of the plates or wholly under", () => {
    for (const { layout, scrollTop, view } of views()) {
      const owners = new Set(view.stuck.map((plate) => plate.key));
      for (const entry of layout.rows) {
        if (owners.has(entry.key)) continue;
        for (const plate of view.stuck)
          for (const line of entry.lines) {
            const top = line.top - scrollTop;
            const across = left(line) < plate.x1 && left(line) + line.width > plate.x0;
            const cut =
              top < plate.top + plate.height - 0.5 &&
              top + line.lh > plate.top + plate.height + 0.5;
            if (across && cut)
              expect(view.where.get(entry.key) ?? "above", entry.key).toBe("above");
          }
      }
    }
  });
});

describe("the focus ring (round 4 item 7)", () => {
  it("hugs the focused control and keeps 4 px of sheet from the selected row's fill", () => {
    let links = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const model = ramoModelOf(generatedBranch(seed).reads, pt);
      for (const width of [figureWidths[1440], figureWidths[960]]) {
        const layout = lay(model, width);
        const band = model.selectedKey ? layout.byKey.get(model.selectedKey)?.band : undefined;
        for (const entry of layout.rows) {
          const box = ramoRingBox(layout, entry, model.selectedKey);
          if (entry.band) {
            expect(box).toEqual(entry.band);
            continue;
          }
          // The ring's outer edge is 4 px outside its box.
          const outer = { y0: box.y - 4, y1: box.y + box.h + 4 };
          if (band && entry.key !== model.selectedKey) {
            const apart = Math.max(band.y - outer.y1, outer.y0 - (band.y + band.h));
            const across = box.x < band.x + band.w && box.x + box.w > band.x;
            if (across) expect(apart, entry.key).toBeGreaterThanOrEqual(4 - 0.01);
          }
          if (entry.row.kind === "more") {
            links += 1;
            const line = entry.lines[0]!;
            const left = line.anchor === "start" ? line.x : line.x - line.width;
            expect(box.x).toBeCloseTo(left - 3, 5);
            expect(box.w).toBeCloseTo(line.width + 6, 5);
          }
        }
      }
    }
    expect(links).toBeGreaterThan(0);
  });
});
