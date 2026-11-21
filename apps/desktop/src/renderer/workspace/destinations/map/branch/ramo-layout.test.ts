import { describe, expect, it } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { generatedBranch, ramoModelOf } from "./__fixtures__/ramo-seeded-fixtures";
import { ramoFrame40, toRamoReads } from "./__fixtures__/ramo-fixtures";
import {
  arcPoint,
  countGap,
  layoutArcs,
  layoutRamo,
  ramoFade,
  ramoFonts,
  ramoGeometry,
  ramoView,
  scrollToRow,
  wideFits,
  type ArcEnd,
  type RamoLayout,
  type RamoLine
} from "./ramo-layout";
import { columnHead, type RamoModel } from "./ramo-model";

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
  // The selected note: drawn, whole, with its tag.
  if (model.selectedKey) {
    const own = layout.byKey.get(model.selectedKey);
    if (!own) found.push("selected not drawn");
    else if (own.cut) found.push("selected cut");
    else if (!own.tag) found.push("selected without its tag");
  }
  // Arcs never cross; bulges on one side at least 5 px apart.
  for (let i = 0; i < layout.arcs.length; i += 1)
    for (let j = i + 1; j < layout.arcs.length; j += 1) {
      const a = samples(layout, i);
      const b = samples(layout, j);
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
  const tally = { layouts: 0, rows: 0, arcs: 0, merged: 0, compact: 0, hoisted: 0 };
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
      }
    });
  it("covered wide and compact layouts, merged arcs and hoists", () => {
    expect(tally.layouts).toBe(320);
    expect(tally.compact).toBeGreaterThan(40);
    expect(tally.layouts - tally.compact).toBeGreaterThan(40);
    expect(tally.merged).toBeGreaterThan(10);
    expect(tally.hoisted).toBeGreaterThan(20);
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
    expect(c2! - c1!).toBe(ramoGeometry.pitch + ramoGeometry.firstExtra);
    expect(c3! - c2!).toBe(ramoGeometry.pitch);
    expect(wide.notesX - c3!).toBe(ramoGeometry.pitch);
    expect(wide.arcX).toBe(893 - ramoGeometry.arcRight);
    expect(wide.heads.map((head) => head.text)).toEqual([
      "Tópicos",
      "Subtópicos",
      "3º nível",
      "Notas",
      "Conexões"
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

  it("draws 8 arcs from ports 4 px apart, nearest target outermost on each side", () => {
    expect(wide.arcs).toHaveLength(8);
    const ports = wide.arcs.map((arc) => arc.port).sort((a, b) => a - b);
    for (let i = 1; i < ports.length; i += 1) expect(ports[i]! - ports[i - 1]!).toBeCloseTo(4, 5);
    const sy = wide.ports!.y;
    const below = wide.arcs.filter((arc) => arc.to > sy).sort((a, b) => a.to - b.to);
    // The nearest below takes the lowest port… of those below, the outermost (largest y).
    expect(below[0]!.port).toBe(Math.max(...below.map((arc) => arc.port)));
    expect(wide.arcs.every((arc) => arc.count === null)).toBe(true);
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
      if (arc.rows.length > 1) expect(arc.count?.text).toBe(`×${arc.rows.length}`);
      else expect(arc.count).toBeNull();
    // Each merged arc ends at its group's nearest row.
    for (const arc of arcs) {
      const ys = arc.rows.map((key) => ends.find((end) => end.key === key)!.y);
      const nearest = ys.reduce((best, y) => (Math.abs(y - 200) < Math.abs(best - 200) ? y : best));
      expect(arc.to).toBe(nearest);
    }
    // A merged arc is dashed only when every row is a suggestion.
    expect(arcs.some((arc) => arc.dashed)).toBe(false);
  });

  it("keeps eight or fewer as they are", () => {
    const eight = layoutArcs(ends.slice(0, 8), 200, 835);
    expect(eight).toHaveLength(8);
    expect(eight.every((arc) => arc.rows.length === 1)).toBe(true);
  });

  it("writes the elbow of a single arc as one cubic from the gutter and back", () => {
    const [one] = layoutArcs([{ key: "a", kind: "supports", dashed: false, y: 300 }], 100, 835);
    expect(one!.d).toBe(`M835 100C${835 + one!.bulge} 100 ${835 + one!.bulge} 300 835 300`);
    expect(one!.bulge).toBe(34);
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
    expect(top.above + top.below + [...top.where.values()].filter((w) => w === "in").length).toBe(
      8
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
    expect(compact.heads.map((head) => head.text)).toEqual(["Tópicos", "Notas", "Conexões"]);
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
