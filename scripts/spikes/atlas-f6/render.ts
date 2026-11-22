// The Atlas at level 1 (gate, bar 4): cells on their lands, outlines, the coast, new-note cells,
// and every name placed through the LabelBoard with the committed font table, written as one SVG
// per theme. The placement is theme-independent, so both themes carry the same labels.
import {
  LabelBoard,
  boxesOverlap,
  textForms,
  round1,
  segmentLengthInBox
} from "../../../apps/desktop/src/renderer/components/viz/label-board.js";
import type {
  Box as LabelBox,
  LabelAnchor,
  PlacedLabel,
  Segment,
  TextSpec
} from "../../../apps/desktop/src/renderer/components/viz/label-board.js";
import {
  baselineOf,
  measureMargin,
  shownText,
  tableMeasure,
  vizFontFamilies
} from "../../../apps/desktop/src/renderer/components/viz/font-metrics.js";
import type { VizFont } from "../../../apps/desktop/src/renderer/components/viz/font-metrics.js";

import { de2000, lands, simulate, visions } from "./colour.js";
import type { Theme } from "./colour.js";
import { SQ3, cellCentre, directions, fitCells, gosperCells, transform } from "./curve.js";
import type { Box, Fit } from "./curve.js";
import type { Edition } from "./layout.js";
import type { Structure } from "./tree.js";

export const frame = { width: 1440, height: 900 };
export const sheet: Box = { x0: 104, y0: 120, x1: 984, y1: 884 };
export const mapBox: Box = { x0: 128, y0: 212, x1: 960, y1: 864 };

const areaFont = (size: number): VizFont => ({
  family: "reading",
  size,
  weight: 550,
  caps: true,
  tracking: 0.12
});
const topicFont: VizFont = { family: "ui", size: 12, weight: 400 };
const kickerFont: VizFont = { family: "ui", size: 12, weight: 550, caps: true, tracking: 0.06 };
const headlineFont: VizFont = { family: "reading", size: 20, weight: 550 };

const fmt = new Intl.NumberFormat("pt-BR");
const r1 = round1;
const esc = (s: string) =>
  s.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");

export interface RenderInput {
  name: string;
  structure: Structure;
  titles: ReadonlyMap<string, string | null>;
  edition: Edition;
  /** The stored orientation (edition 0's); null chooses the best fit (and reports it). */
  orientation: number | null;
  newNotes: ReadonlySet<string>;
  /** Draw free cells hatched (the retry's reserved cells). */
  hatched: boolean;
  /** Diagnostics only (never the gated run): how many deepest cells are tried as anchors (default
   * 160, the design generator's rule; 0 = every cell) and whether new-note cells block labels
   * (default true, design §5.4). */
  anchorLimit?: number;
  newCellsBlock?: boolean;
}

interface Cell {
  i: number;
  q: number;
  r: number;
  x: number;
  y: number;
  note: string | null;
  topic: string;
  area: string | null;
}

export interface AreaLabelRecord {
  areaId: string;
  title: string;
  notes: number;
  placement: "inside" | "callout" | "none";
  size: number | null;
  lines: string[];
  cut: boolean;
}

export interface LabelCheck {
  areas: number;
  named: number;
  unnamed: string[];
  topicCandidates: number;
  topicsNamed: number;
  labelOverlaps: number;
  labelOverNewCell: number;
  labelOverLeader: number;
  cutInsideWord: number;
  cutForms: number;
}

export interface RenderOutput {
  fit: Fit;
  svg: Record<Theme, string>;
  areaLabels: AreaLabelRecord[];
  check: LabelCheck;
  landOf: Record<string, number>;
  adjacencyPairs: number;
  crossLevelPairs: number;
  headline: string;
  kicker: string;
  /** The level-1 drawing data the frame bench draws (cells by fill index, outlines, labels). */
  bench: BenchScene;
}

export interface BenchScene {
  pitch: number;
  cells: { x: number; y: number; fill: number; fresh: boolean }[];
  thin: number[];
  thick: number[];
  coast: number[];
  labels: { x: number; y: number; text: string; font: string; align: string }[];
}

function labelText(name: string | null): string {
  return name ?? "Tópico sem nome";
}

export function renderLevel1(
  input: RenderInput,
  tokens: Record<Theme, Map<string, string>>
): RenderOutput {
  const { edition, structure, titles } = input;
  const count = edition.cellNote.length;
  const curve = gosperCells(count);
  const fit = fitCells(curve, mapBox, input.orientation ?? undefined);
  const pitch = fit.pitch;
  const R = pitch / SQ3;
  const cells: Cell[] = [];
  const at = new Map<string, Cell>();
  for (let i = 0; i < count; i += 1) {
    const [q, r] = transform(curve[i * 2]!, curve[i * 2 + 1]!, fit.orientation);
    const [x, y] = cellCentre(q, r, fit);
    const topic = edition.blocks[edition.blockOfCell[i]!]!.topicId;
    const cell: Cell = {
      i,
      q,
      r,
      x,
      y,
      note: edition.cellNote[i] ?? null,
      topic,
      area: structure.area.get(topic) ?? edition.blockArea.get(topic) ?? null
    };
    cells.push(cell);
    at.set(`${q},${r}`, cell);
  }
  const nb = (c: Cell, k: number) =>
    at.get(`${c.q + directions[k]![0]},${c.r + directions[k]![1]}`) ?? null;
  const cellAt = (x: number, y: number): Cell | null => {
    const r = (y - fit.oy) / ((pitch * SQ3) / 2);
    const q = (x - fit.ox) / pitch - r / 2;
    const z = -q - r;
    let rq = Math.round(q);
    let rr = Math.round(r);
    const rz = Math.round(z);
    const dq = Math.abs(rq - q);
    const dr = Math.abs(rr - r);
    const dz = Math.abs(rz - z);
    if (dq > dr && dq > dz) rq = -rr - rz;
    else if (dr > dz) rr = -rq - rz;
    return at.get(`${rq},${rr}`) ?? null;
  };

  // ---- areas, in tree order (root notes, if any, are "no area").
  const areaIds = structure.children.get(structure.rootId) ?? [];
  const areaCells = new Map<string, Cell[]>();
  for (const c of cells) {
    if (c.area === null) continue;
    const list = areaCells.get(c.area);
    if (list) list.push(c);
    else areaCells.set(c.area, [c]);
  }
  const areas = areaIds.filter((id) => (areaCells.get(id) ?? []).some((c) => c.note !== null));
  const areaIndex = new Map(areas.map((id, i) => [id, i] as const));
  const notesOfArea = (id: string) =>
    (areaCells.get(id) ?? []).filter((c) => c.note !== null).length;

  // ---- lands: maximum cut of the adjacency graph (ties: fewer notes prominent), then hues.
  const adjacent = areas.map(() => new Set<number>());
  for (const c of cells) {
    if (c.area === null || !areaIndex.has(c.area)) continue;
    for (let k = 0; k < 6; k += 1) {
      const n = nb(c, k);
      if (n && n.area !== null && n.area !== c.area && areaIndex.has(n.area))
        adjacent[areaIndex.get(c.area)!]!.add(areaIndex.get(n.area)!);
    }
  }
  const edges: [number, number][] = [];
  adjacent.forEach((set, i) => {
    for (const j of [...set].sort((a, b) => a - b)) if (j > i) edges.push([i, j]);
  });
  const nA = areas.length;
  const notes = areas.map(notesOfArea);
  let bestCut = { mask: 0, cut: -1, prominent: Infinity };
  for (let mask = 0; mask < 1 << nA; mask += 1) {
    const lv = (i: number) => (mask >> i) & 1;
    const cut = edges.filter(([i, j]) => lv(i) !== lv(j)).length;
    const prominent = notes.reduce((sum, n, i) => sum + (lv(i) ? n : 0), 0);
    if (cut > bestCut.cut || (cut === bestCut.cut && prominent < bestCut.prominent))
      bestCut = { mask, cut, prominent };
  }
  const level = areas.map((_, i) => (bestCut.mask >> i) & 1);
  const deltaE = [0, 1, 2, 3, 4, 5].map((x) =>
    [0, 1, 2, 3, 4, 5].map((y) =>
      x === y
        ? 0
        : Math.min(
            ...(["dark", "light"] as const).flatMap((th) =>
              visions.map((v) => de2000(simulate(lands[th][x]!, v), simulate(lands[th][y]!, v)))
            )
          )
    )
  );
  const current = new Array<number>(nA).fill(0);
  let bestHue: { score: number[]; land: number[] } | null = null;
  const better = (p: number[], q: number[]) => {
    for (let i = 0; i < p.length; i += 1) if (Math.abs(p[i]! - q[i]!) > 1e-9) return p[i]! > q[i]!;
    return false;
  };
  const search = (i: number) => {
    if (i === nA) {
      let minSame = 99;
      let minAll = 99;
      for (const [x, y] of edges) {
        if (current[x] === current[y]) return;
        const d = deltaE[current[x]!]![current[y]!]!;
        if (level[x] === level[y]) minSame = Math.min(minSame, d);
        minAll = Math.min(minAll, d);
      }
      const share = [0, 1, 2, 3, 4, 5].map((t) =>
        notes.reduce((sum, n, a) => sum + (current[a] === t ? n : 0), 0)
      );
      const score = [
        Math.min(minSame, 9.8),
        Math.min(minAll, 9.8),
        -Math.max(...share),
        new Set(current).size
      ];
      if (!bestHue || better(score, bestHue.score)) bestHue = { score, land: [...current] };
      return;
    }
    for (const t of level[i] ? [0, 1, 2] : [3, 4, 5]) {
      current[i] = t;
      search(i + 1);
    }
  };
  search(0);
  const land: number[] = bestHue ? (bestHue as { land: number[] }).land : areas.map(() => 3);
  const landOfCell = (c: Cell) =>
    c.area !== null && areaIndex.has(c.area) ? land[areaIndex.get(c.area)!]! : -1;

  // ---- outlines: chain the boundary edges of a cell set.
  const vtx = (c: Cell, deg: number): [number, number] => [
    c.x + R * Math.cos((deg * Math.PI) / 180),
    c.y + R * Math.sin((deg * Math.PI) / 180)
  ];
  const vk = ([x, y]: [number, number]) => `${Math.round(x * 100)}:${Math.round(y * 100)}`;
  const outlineRings = (set: ReadonlySet<Cell>): [number, number][][] => {
    const next = new Map<string, { a: [number, number]; b: [number, number] }>();
    const ordered = [...set].sort((a, b) => a.i - b.i);
    for (const c of ordered)
      for (let k = 0; k < 6; k += 1) {
        const n = nb(c, k);
        if (n && set.has(n)) continue;
        const a = vtx(c, 60 * k - 30);
        const b = vtx(c, 60 * k + 30);
        next.set(vk(a), { a, b });
      }
    const rings: [number, number][][] = [];
    const seen = new Set<string>();
    for (const [k0, e0] of next) {
      if (seen.has(k0)) continue;
      const ring: [number, number][] = [e0.a];
      let e: { a: [number, number]; b: [number, number] } | undefined = e0;
      let kk = k0;
      while (e && !seen.has(kk)) {
        seen.add(kk);
        ring.push(e.b);
        kk = vk(e.b);
        e = next.get(kk);
      }
      rings.push(ring);
    }
    return rings;
  };
  const ringsPath = (rings: [number, number][][]) =>
    rings.map((ring) => `M${ring.map(([x, y]) => `${r1(x)} ${r1(y)}`).join("L")}Z`).join("");
  const hexPath = (cx: number, cy: number, radius: number) =>
    [0, 1, 2, 3, 4, 5]
      .map((j) => {
        const a = ((60 * j - 30) * Math.PI) / 180;
        return `${j ? "L" : "M"}${r1(cx + radius * Math.cos(a))} ${r1(cy + radius * Math.sin(a))}`;
      })
      .join("") + "Z";

  const coastRings = outlineRings(new Set(cells));
  const coast = ringsPath(coastRings);
  const areaPaths = areas.map((id) => ringsPath(outlineRings(new Set(areaCells.get(id) ?? []))));
  const noAreaCells = cells.filter((c) => c.area === null || !areaIndex.has(c.area));
  const noAreaPath = noAreaCells.length > 0 ? ringsPath(outlineRings(new Set(noAreaCells))) : "";
  let thin = "";
  let thick = "";
  const thinSegments: number[] = [];
  const thickSegments: number[] = [];
  for (const c of cells)
    for (let k = 0; k < 3; k += 1) {
      const n = nb(c, k);
      if (!n || n.topic === c.topic) continue;
      const a = vtx(c, 60 * k - 30);
      const b = vtx(c, 60 * k + 30);
      const segment = `M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}`;
      if (n.area === c.area) {
        thin += segment;
        thinSegments.push(r1(a[0]), r1(a[1]), r1(b[0]), r1(b[1]));
      } else {
        thick += segment;
        thickSegments.push(r1(a[0]), r1(a[1]), r1(b[0]), r1(b[1]));
      }
    }

  // ---- the board.
  const board = new LabelBoard({
    width: frame.width,
    height: frame.height,
    measure: tableMeasure,
    locale: "pt-BR"
  });
  const freshCells = cells.filter((c) => c.note !== null && input.newNotes.has(c.note));
  const freshBoxes: LabelBox[] = freshCells.map((c) => ({
    x0: c.x - R + 1,
    y0: c.y - R + 1,
    x1: c.x + R - 1,
    y1: c.y + R - 1
  }));
  if (input.newCellsBlock ?? true) freshBoxes.forEach((box, k) => board.addMark(`new:${k}`, box));

  // Kicker and headline (fixed labels).
  const total = cells.filter((c) => c.note !== null).length;
  const kicker = `Atlas · prévia · ${fmt.format(total)} notas em ${areas.length} áreas · cada célula é uma nota`;
  const freshByArea = areas.map((id) => freshCells.filter((c) => c.area === id).length);
  const topArea = freshByArea.reduce((best, n, i) => (n > freshByArea[best]! ? i : best), 0);
  const headline =
    freshCells.length > 0 && areas.length > 0
      ? `${labelText(titles.get(areas[topArea]!) ?? null)} foi a área que mais cresceu: ${fmt.format(freshByArea[topArea]!)} das ${fmt.format(freshCells.length)} notas novas`
      : `${fmt.format(total)} notas em ${areas.length} áreas`;
  const headerLabels: PlacedLabel[] = [];
  const fixed = (id: string, spec: TextSpec, y: number) => {
    const placed = board.place({
      id,
      required: true,
      text: spec,
      anchors: [{ x: 128, y, align: "start", vertical: "top" }]
    });
    if (placed) headerLabels.push(placed);
    return placed;
  };
  const k = fixed(
    "kicker",
    { text: kicker, font: kickerFont, lineHeight: 16, maxLines: 1, maxWidth: 832, noCut: true },
    144
  );
  fixed(
    "headline",
    { text: headline, font: headlineFont, lineHeight: 27, maxLines: 2, maxWidth: 832, noCut: true },
    (k?.box.y1 ?? 160) + 4
  );

  // Geometry helpers for placement (gen-atlas.mjs's rules).
  const depthOrder = (region: readonly Cell[]): Cell[] => {
    const set = new Set(region);
    const depth = new Map<Cell, number>();
    let front: Cell[] = [];
    for (const c of region)
      if (
        [0, 1, 2, 3, 4, 5].some((k2) => {
          const n = nb(c, k2);
          return !n || !set.has(n);
        })
      ) {
        depth.set(c, 1);
        front.push(c);
      }
    while (front.length > 0) {
      const next: Cell[] = [];
      for (const c of front)
        for (let k2 = 0; k2 < 6; k2 += 1) {
          const n = nb(c, k2);
          if (n && set.has(n) && !depth.has(n)) {
            depth.set(n, depth.get(c)! + 1);
            next.push(n);
          }
        }
      front = next;
    }
    const mx = region.reduce((a, c) => a + c.x, 0) / region.length;
    const my = region.reduce((a, c) => a + c.y, 0) / region.length;
    return [...region].sort(
      (a, b) =>
        depth.get(b)! - depth.get(a)! ||
        Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my) ||
        a.i - b.i
    );
  };
  const allIn = (box: LabelBox, test: (c: Cell | null) => boolean, pad = 2) => {
    for (let x = box.x0 - pad; x <= box.x1 + pad + 0.01; x += 3)
      for (let y = box.y0 - pad / 2; y <= box.y1 + pad / 2 + 0.01; y += 3)
        if (!test(cellAt(Math.min(x, box.x1 + pad), Math.min(y, box.y1 + pad / 2)))) return false;
    return true;
  };
  const shareOf = (box: LabelBox, own: (c: Cell | null) => boolean) => {
    let n = 0;
    let hit = 0;
    for (let x = box.x0; x <= box.x1 + 0.01; x += 3)
      for (let y = box.y0; y <= box.y1 + 0.01; y += 3) {
        n += 1;
        if (own(cellAt(x, y))) hit += 1;
      }
    return hit / Math.max(1, n);
  };
  const variants = (font: (size: number) => VizFont, sizes: readonly number[]) =>
    sizes.flatMap((size) => [1, 2].map((lines) => ({ size, lines, font: font(size) })));
  // The width that makes a name wrap into its two most balanced lines (the design generator's
  // split2): the narrowest split the board's own wrapper accepts on two whole lines. One line: the
  // map box's width.
  const roomFor = (text: string, font: VizFont, lines: number): number => {
    const words = text.split(" ");
    if (lines === 1 || words.length < 2) return 832;
    const widths = words
      .slice(1)
      .map((_, j) =>
        Math.max(
          tableMeasure(words.slice(0, j + 1).join(" "), font),
          tableMeasure(words.slice(j + 1).join(" "), font)
        )
      )
      .sort((a, b) => a - b);
    for (const w of widths) {
      const room = w * measureMargin + 0.5;
      const form = textForms(
        { text, font, lineHeight: 16, maxLines: 2, maxWidth: room, noCut: true },
        room,
        tableMeasure,
        "pt-BR"
      )[0];
      if (form && form.lines.length === 2 && !form.cut) return room;
    }
    return 832;
  };

  // ---- area names inside their land, largest first; then callouts in the sea.
  const areaLabels: AreaLabelRecord[] = [];
  const placedArea = new Map<
    string,
    { placed: PlacedLabel; size: number; how: "inside" | "callout" }
  >();
  const order = [...areas].sort((a, b) => notesOfArea(b) - notesOfArea(a) || (a < b ? -1 : 1));
  for (const id of order) {
    const region = (areaCells.get(id) ?? []).slice();
    const anchors: LabelAnchor[] = depthOrder(region)
      .slice(0, (input.anchorLimit ?? 160) || undefined)
      .map((c) => ({ x: c.x, y: c.y, align: "middle", vertical: "middle", name: `c${c.i}` }));
    for (const v of variants(areaFont, [17, 13, 12])) {
      const placed = board.place({
        id: `area:${id}:${v.size}:${v.lines}`,
        owner: `area:${id}`,
        text: {
          text: labelText(titles.get(id) ?? null),
          font: v.font,
          lineHeight: Math.round(v.size * 1.3),
          maxLines: v.lines,
          maxWidth: roomFor(labelText(titles.get(id) ?? null), v.font, v.lines),
          noCut: true
        },
        anchors,
        within: mapBox,
        boxAllows: (box) => allIn(box, (c) => c !== null && c.area === id)
      });
      if (placed && placed.text.lines.length === v.lines) {
        placedArea.set(id, { placed, size: v.size, how: "inside" });
        break;
      }
      if (placed) board.unplace(placed.id);
    }
  }
  for (const id of order) {
    if (placedArea.has(id)) continue;
    const region = areaCells.get(id) ?? [];
    const coastCells = region.filter((c) => [0, 1, 2, 3, 4, 5].some((k2) => !nb(c, k2)));
    const tries: {
      anchor: LabelAnchor;
      v: { size: number; lines: number; font: VizFont };
      c: Cell;
      score: number;
      order: number;
    }[] = [];
    let n = 0;
    for (const v of variants(areaFont, [13, 12])) {
      for (const c of coastCells) {
        let vx = 0;
        let vy = 0;
        for (let k2 = 0; k2 < 6; k2 += 1)
          if (!nb(c, k2)) {
            const [dq, dr] = directions[k2]!;
            const [tx, ty] = [pitch * (dq + dr / 2), (pitch * dr * SQ3) / 2];
            const len = Math.hypot(tx, ty);
            vx += tx / len;
            vy += ty / len;
          }
        const L = Math.hypot(vx, vy);
        if (L < 0.5) continue;
        vx /= L;
        vy /= L;
        for (const off of [22, 34, 48]) {
          const px = c.x + vx * (R + off);
          const py = c.y + vy * (R + off);
          let anchor: LabelAnchor;
          if (Math.abs(vx) >= 0.45)
            anchor = { x: px, y: py, align: vx > 0 ? "start" : "end", vertical: "middle" };
          else anchor = { x: px, y: py, align: "middle", vertical: vy > 0 ? "top" : "bottom" };
          // Score (round 4): leader length, +6 per extra line, +10 per point below 13 px, +400 below.
          const lead = R + off;
          const score = lead + (v.lines - 1) * 6 + (13 - v.size) * 10 + (vy > 0.5 ? 400 : 0);
          tries.push({ anchor, v, c, score, order: n });
          n += 1;
        }
      }
    }
    tries.sort((a, b) => a.score - b.score || a.order - b.order);
    for (const t of tries) {
      const placed = board.place({
        id: `area:${id}:callout:${t.order}`,
        owner: `area:${id}`,
        text: {
          text: labelText(titles.get(id) ?? null),
          font: t.v.font,
          lineHeight: Math.round(t.v.size * 1.3),
          maxLines: t.v.lines,
          maxWidth: roomFor(labelText(titles.get(id) ?? null), t.v.font, t.v.lines),
          noCut: true
        },
        anchors: [t.anchor],
        within: mapBox,
        boxAllows: (box) => allIn(box, (c) => c === null, 4),
        leader: (box) => ({
          x1: t.c.x,
          y1: t.c.y,
          x2: Math.max(box.x0, Math.min(t.c.x, box.x1)),
          y2: Math.max(box.y0, Math.min(t.c.y, box.y1))
        }),
        leaderAllows: (s) => {
          const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
          for (let u = 0; u <= 1.0001; u += 2 / Math.max(len, 1)) {
            const q = cellAt(s.x1 + (s.x2 - s.x1) * u, s.y1 + (s.y2 - s.y1) * u);
            if (q && q !== t.c) return false;
          }
          return true;
        },
        leaderMayCross: true
      });
      if (placed && placed.text.lines.length === t.v.lines) {
        placedArea.set(id, { placed, size: t.v.size, how: "callout" });
        break;
      }
      if (placed) board.unplace(placed.id);
    }
  }
  for (const id of areas) {
    const p = placedArea.get(id);
    areaLabels.push({
      areaId: id,
      title: labelText(titles.get(id) ?? null),
      notes: notesOfArea(id),
      placement: p ? p.how : "none",
      size: p ? p.size : null,
      lines: p ? p.placed.text.lines.map((l) => l.runs.map((run) => run.text).join("")) : [],
      cut: p ? p.placed.text.cut : false
    });
  }

  // ---- topic names: topics of 40 notes or more, inside their area, ≥ 60 % over their own cells.
  const topicCells = new Map<string, Cell[]>();
  for (const c of cells) {
    if (c.note === null) continue;
    const list = topicCells.get(c.topic);
    if (list) list.push(c);
    else topicCells.set(c.topic, [c]);
  }
  const bigTopics = [...topicCells.entries()]
    .filter(([id, list]) => list.length >= 40 && structure.depth.get(id)! >= 1)
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  const placedTopics: PlacedLabel[] = [];
  for (const [id, list] of bigTopics) {
    const areaId = structure.area.get(id) ?? null;
    const region = (areaCells.get(areaId ?? "") ?? []).filter((c) => c.topic === id);
    const anchors: LabelAnchor[] = depthOrder(region.length > 0 ? region : list)
      .slice(0, (input.anchorLimit ?? 160) || undefined)
      .map((c) => ({ x: c.x, y: c.y, align: "middle", vertical: "middle", name: `c${c.i}` }));
    for (const lines of [1, 2]) {
      const placed = board.place({
        id: `topic:${id}:${lines}`,
        owner: `topic:${id}`,
        text: {
          text: labelText(titles.get(id) ?? null),
          font: topicFont,
          lineHeight: 16,
          maxLines: lines,
          maxWidth: roomFor(labelText(titles.get(id) ?? null), topicFont, lines),
          noCut: true
        },
        anchors,
        within: mapBox,
        boxAllows: (box) =>
          allIn(box, (c) => c !== null && c.area === areaId) &&
          shareOf(box, (c) => c !== null && c.topic === id) >= 0.6
      });
      if (placed && placed.text.lines.length === lines) {
        placedTopics.push(placed);
        break;
      }
      if (placed) board.unplace(placed.id);
    }
  }

  // ---- independent label check (bar 4 b).
  const allLabels: PlacedLabel[] = [
    ...headerLabels,
    ...[...placedArea.values()].map((p) => p.placed),
    ...placedTopics
  ];
  const leaders: Segment[] = allLabels.flatMap((l) => (l.leader ? [l.leader] : []));
  let labelOverlaps = 0;
  for (let a = 0; a < allLabels.length; a += 1)
    for (let b = a + 1; b < allLabels.length; b += 1)
      if (boxesOverlap(allLabels[a]!.box, allLabels[b]!.box)) labelOverlaps += 1;
  let labelOverNewCell = 0;
  for (const l of allLabels)
    for (const box of freshBoxes) if (boxesOverlap(l.box, box)) labelOverNewCell += 1;
  let labelOverLeader = 0;
  for (const l of allLabels)
    for (const s of leaders)
      if (l.leader !== s && segmentLengthInBox(s, l.box, 0) > 0) labelOverLeader += 1;
  const cutForms = allLabels.filter((l) => l.text.cut).length;
  const cutInsideWord = allLabels.filter((l) => l.text.broken === true).length;
  const check: LabelCheck = {
    areas: areas.length,
    named: placedArea.size,
    unnamed: areas
      .filter((id) => !placedArea.has(id))
      .map((id) => labelText(titles.get(id) ?? null)),
    topicCandidates: bigTopics.length,
    topicsNamed: placedTopics.length,
    labelOverlaps,
    labelOverNewCell,
    labelOverLeader,
    cutInsideWord,
    cutForms
  };

  // ---- SVG per theme.
  const svg = {} as Record<Theme, string>;
  for (const theme of ["dark", "light"] as const) {
    const t = tokens[theme];
    const tok = (name: string) => {
      const v = t.get(name);
      if (!v) throw new Error(`token ${name} missing`);
      return v;
    };
    const raised = tok("--surface-raised");
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${frame.width} ${frame.height}" role="img" aria-label="${esc(kicker)}">`;
    out += `<rect width="${frame.width}" height="${frame.height}" fill="${tok("--surface-canvas")}"/>`;
    out += `<rect x="${sheet.x0}" y="${sheet.y0}" width="${sheet.x1 - sheet.x0}" height="${sheet.y1 - sheet.y0}" rx="8" fill="${raised}" stroke="${tok("--border-subtle")}"/>`;
    out += `<defs><pattern id="cellgap" width="${r1(pitch)}" height="${r1(pitch * SQ3)}" x="${r1(fit.ox)}" y="${r1(fit.oy)}" patternUnits="userSpaceOnUse">`;
    for (const [cx, cy] of [
      [0, 0],
      [pitch, 0],
      [0, pitch * SQ3],
      [pitch, pitch * SQ3],
      [pitch / 2, (pitch * SQ3) / 2]
    ] as const)
      out += `<path d="${hexPath(cx, cy, R)}" fill="none" stroke="${raised}" stroke-width="1"/>`;
    out += `</pattern><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="${tok("--border-strong")}" stroke-width="1.2"/></pattern></defs>`;
    const coastStroke = (w: number, colour: string) =>
      `<path d="${coast}" fill="none" stroke="${colour}" stroke-width="${w}" stroke-linejoin="round"/>`;
    out +=
      coastStroke(33, tok("--border-subtle")) +
      coastStroke(31, raised) +
      coastStroke(21, tok("--thread")) +
      coastStroke(19, raised) +
      coastStroke(10, tok("--surface-soft"));
    areas.forEach((_, i) => {
      out += `<path d="${areaPaths[i]}" fill="${lands[theme][land[i]!]}" fill-rule="evenodd"/>`;
    });
    if (noAreaPath)
      out += `<path d="${noAreaPath}" fill="${tok("--surface-soft")}" fill-rule="evenodd"/>`;
    out += `<path d="${coast}" fill="url(#cellgap)"/>`;
    if (input.hatched)
      for (const c of cells)
        if (c.note === null) out += `<path d="${hexPath(c.x, c.y, R - 0.5)}" fill="url(#hatch)"/>`;
    out += `<path d="${thin}" fill="none" stroke="${tok("--border-strong")}" stroke-width="1" stroke-linecap="round"/>`;
    out += `<path d="${thick}" fill="none" stroke="${tok("--text-secondary")}" stroke-width="1.5" stroke-linecap="round"/>`;
    out += coastStroke(2, tok("--text-secondary"));
    for (const c of freshCells)
      out += `<path d="${hexPath(c.x, c.y, R - 1)}" fill="${tok("--viz-seq-4")}"/>`;
    const drawLabel = (l: PlacedLabel, colour: string, halo: string | null) => {
      for (const s of l.leader ? [l.leader] : [])
        out += `<line x1="${r1(s.x1)}" y1="${r1(s.y1)}" x2="${r1(s.x2)}" y2="${r1(s.y2)}" stroke="${tok("--text-secondary")}" stroke-width="1"/>`;
      l.text.lines.forEach((line, j) => {
        const font = line.runs[0]?.font;
        if (!font) return;
        const top = l.top + j * l.text.lineHeight;
        const y = baselineOf(top, l.text.lineHeight, font);
        const text = line.runs.map((run) => shownText(run.text, run.font)).join("");
        const anchor = l.align === "start" ? "start" : l.align === "end" ? "end" : "middle";
        const haloStyle = halo
          ? ` paint-order="stroke" stroke="${halo}" stroke-width="${font.caps ? 5 : 4}" stroke-linejoin="round"`
          : "";
        out +=
          `<text x="${r1(l.textX)}" y="${r1(y)}" text-anchor="${anchor}" fill="${colour}"${haloStyle}` +
          ` font-family='${vizFontFamilies[font.family]}' font-size="${font.size}" font-weight="${font.weight}"` +
          `${font.tracking ? ` letter-spacing="${font.tracking}em"` : ""}` +
          ` style="font-kerning:${font.family === "ui" && font.size <= 14 ? "none" : "normal"}">${esc(text)}</text>`;
      });
    };
    for (const l of headerLabels)
      drawLabel(l, l.id === "kicker" ? tok("--text-secondary") : tok("--text-primary"), null);
    for (const [id, p] of placedArea) {
      const halo = p.how === "inside" ? lands[theme][land[areaIndex.get(id)!]!]! : raised;
      drawLabel(p.placed, tok("--text-primary"), halo);
    }
    for (const l of placedTopics) {
      const topicId = l.owner.slice("topic:".length);
      const areaId = structure.area.get(topicId) ?? null;
      const halo =
        areaId !== null && areaIndex.has(areaId)
          ? lands[theme][land[areaIndex.get(areaId)!]!]!
          : raised;
      drawLabel(l, tok("--text-primary"), halo);
    }
    out += `</svg>`;
    svg[theme] = out;
  }

  const bench: BenchScene = {
    pitch,
    cells: cells.map((c) => ({
      x: r1(c.x),
      y: r1(c.y),
      fill: landOfCell(c),
      fresh: c.note !== null && input.newNotes.has(c.note)
    })),
    thin: thinSegments,
    thick: thickSegments,
    coast: coastRings.flatMap((ring) => [Number.NaN, ...ring.flatMap(([x, y]) => [r1(x), r1(y)])]),
    labels: allLabels.flatMap((l) =>
      l.text.lines.map((line, j) => {
        const font = line.runs[0]!.font;
        return {
          x: r1(l.textX),
          y: r1(baselineOf(l.top + j * l.text.lineHeight, l.text.lineHeight, font)),
          text: line.runs.map((run) => shownText(run.text, run.font)).join(""),
          font: `${font.weight} ${font.size}px ${vizFontFamilies[font.family]}`,
          align: l.align === "start" ? "left" : l.align === "end" ? "right" : "center"
        };
      })
    )
  };

  const landOf: Record<string, number> = {};
  areas.forEach((id, i) => (landOf[id] = land[i]! + 1));
  return {
    fit,
    svg,
    areaLabels,
    check,
    landOf,
    adjacencyPairs: edges.length,
    crossLevelPairs: edges.filter(([i, j]) => level[i] !== level[j]).length,
    headline,
    kicker,
    bench
  };
}
