// Shared helpers for the F6 final mockups: real font advance widths (parsed from the app's bundled WOFF2 files),
// text measurement, wrapping, a collision registry, colour maths (WCAG ratio, CIEDE2000, Machado 2009 CVD) and the
// HTML shell. Runs once with `node gen-mocks.mjs`; reads only the two font files, writes only into this folder.
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const fontFiles = {
  inter: join(repo, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
  serif: join(repo, "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2"),
};

// ---------- WOFF2 reader (cmap, hmtx, hhea, head only) ----------
const TAGS = [
  "cmap",
  "head",
  "hhea",
  "hmtx",
  "maxp",
  "name",
  "OS/2",
  "post",
  "cvt ",
  "fpgm",
  "glyf",
  "loca",
  "prep",
  "CFF ",
  "VORG",
  "EBDT",
  "EBLC",
  "gasp",
  "hdmx",
  "kern",
  "LTSH",
  "PCLT",
  "VDMX",
  "vhea",
  "vmtx",
  "BASE",
  "GDEF",
  "GPOS",
  "GSUB",
  "EBSC",
  "JSTF",
  "MATH",
  "CBDT",
  "CBLC",
  "COLR",
  "CPAL",
  "SVG ",
  "sbix",
  "acnt",
  "avar",
  "bdat",
  "bloc",
  "bsln",
  "cvar",
  "fdsc",
  "feat",
  "fmtx",
  "fvar",
  "gvar",
  "hsty",
  "just",
  "lcar",
  "mort",
  "morx",
  "opbd",
  "prop",
  "trak",
  "Zapf",
  "Silf",
  "Glat",
  "Gloc",
  "Feat",
  "Sill",
];
function readFont(path) {
  const b = readFileSync(path);
  if (b.toString("latin1", 0, 4) !== "wOF2") throw new Error("not woff2 " + path);
  const numTables = b.readUInt16BE(12);
  const totalCompressed = b.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const x = b[p++];
      v = v * 128 + (x & 127);
      if (!(x & 128)) return v;
    }
    throw new Error("b128");
  };
  const dir = [];
  for (let i = 0; i < numTables; i++) {
    const flags = b[p++];
    const idx = flags & 63,
      ver = (flags >> 6) & 3;
    let tag;
    if (idx === 63) {
      tag = b.toString("latin1", p, p + 4);
      p += 4;
    } else tag = TAGS[idx];
    const orig = base128();
    let len = orig;
    const transformed = tag === "glyf" || tag === "loca" ? ver === 0 : ver !== 0;
    if (transformed) len = base128();
    dir.push({ tag, orig, len, transformed });
  }
  const data = brotliDecompressSync(b.subarray(p, p + totalCompressed));
  let off = 0;
  const t = {};
  for (const d of dir) {
    t[d.tag] = { buf: data.subarray(off, off + d.len), transformed: d.transformed };
    off += d.len;
  }
  const head = t.head.buf,
    hhea = t.hhea.buf;
  const upem = head.readUInt16BE(18);
  const ascender = hhea.readInt16BE(4),
    descender = hhea.readInt16BE(6);
  const nH = hhea.readUInt16BE(34);
  const hm = t.hmtx.buf;
  const adv = [];
  if (t.hmtx.transformed) {
    for (let i = 0; i < nH; i++) adv.push(hm.readUInt16BE(1 + 2 * i));
  } else {
    for (let i = 0; i < nH; i++) adv.push(hm.readUInt16BE(4 * i));
  }
  const cm = t.cmap.buf;
  const nSub = cm.readUInt16BE(2);
  const map = new Map();
  let best = null;
  for (let i = 0; i < nSub; i++) {
    const pid = cm.readUInt16BE(4 + 8 * i),
      eid = cm.readUInt16BE(6 + 8 * i),
      o = cm.readUInt32BE(8 + 8 * i);
    const fmt = cm.readUInt16BE(o);
    if (fmt === 12) best = { o, fmt };
    else if (fmt === 4 && (!best || best.fmt !== 12)) best = { o, fmt };
  }
  if (best.fmt === 4) {
    const o = best.o;
    const segX2 = cm.readUInt16BE(o + 6);
    const seg = segX2 / 2;
    const ends = o + 14,
      starts = ends + segX2 + 2,
      deltas = starts + segX2,
      ros = deltas + segX2;
    for (let s = 0; s < seg; s++) {
      const end = cm.readUInt16BE(ends + 2 * s),
        start = cm.readUInt16BE(starts + 2 * s);
      const delta = cm.readInt16BE(deltas + 2 * s),
        ro = cm.readUInt16BE(ros + 2 * s);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let g;
        if (ro === 0) g = (c + delta) & 0xffff;
        else {
          const gi = ros + 2 * s + ro + 2 * (c - start);
          g = cm.readUInt16BE(gi);
          if (g) g = (g + delta) & 0xffff;
        }
        if (g) map.set(c, g);
      }
    }
  } else {
    const o = best.o;
    const n = cm.readUInt32BE(o + 12);
    for (let i = 0; i < n; i++) {
      const s = cm.readUInt32BE(o + 16 + 12 * i),
        e = cm.readUInt32BE(o + 20 + 12 * i),
        g0 = cm.readUInt32BE(o + 24 + 12 * i);
      for (let c = s; c <= e; c++) map.set(c, g0 + (c - s));
    }
  }
  const advOf = (g) => adv[Math.min(g, adv.length - 1)];
  return { upem, ascender, descender, map, advOf };
}
const fonts = { inter: readFont(fontFiles.inter), serif: readFont(fontFiles.serif) };
export const fontData = {
  inter: readFileSync(fontFiles.inter).toString("base64"),
  serif: readFileSync(fontFiles.serif).toString("base64"),
};

// Weight factor: the variable fonts widen with weight (HVAR not read); conservative factors plus a 3 % margin.
const weightFactor = (w) => (w >= 600 ? 1.07 : w >= 550 ? 1.05 : w >= 500 ? 1.03 : 1.0);
const MARGIN = 1.03;
export function textWidth(str, size, { family = "inter", weight = 400, tracking = 0, caps = false } = {}) {
  const f = fonts[family];
  let units = 0;
  const s = caps ? str.toLocaleUpperCase("pt-BR") : str;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const g = f.map.get(cp) ?? f.map.get(cp === 0x00a0 ? 0x20 : cp === 0x2009 ? 0x20 : -1);
    if (g !== undefined) units += f.advOf(g);
    else units += f.upem * 0.85; // arrows and symbols fall back to the system font: assume wide
  }
  const n = [...s].length;
  return (units / f.upem) * size * weightFactor(weight) * MARGIN + tracking * size * n;
}
export function baseline(top, lineHeight, size, family = "inter") {
  const f = fonts[family];
  const asc = f.ascender / f.upem,
    desc = -f.descender / f.upem;
  return top + (lineHeight - (asc + desc) * size) / 2 + asc * size;
}

// Word wrap at word boundaries; a word longer than the width is never cut mid-word (it overflows and is reported).
export function wrap(str, width, size, opts = {}, maxLines = 99) {
  const words = str.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? cur + " " + w : w;
    if (textWidth(cand, size, opts) <= width || !cur) cur = cand;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return { lines, cut: false };
  // keep maxLines, end the last one at a word boundary with an ellipsis that fits
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  const rest = lines
    .slice(maxLines - 1)
    .join(" ")
    .split(" ");
  last = "";
  for (const w of rest) {
    const cand = last ? last + " " + w : w;
    if (textWidth(cand + "…", size, opts) <= width) last = cand;
    else break;
  }
  if (!last) last = rest[0];
  kept[maxLines - 1] = last.replace(/[,;:·]$/, "") + "…";
  return { lines: kept, cut: true };
}
export function fit1(str, width, size, opts = {}) {
  return wrap(str, width, size, opts, 1).lines[0];
}
// Balanced wrap (round 3): the same number of lines as the greedy wrap, at the narrowest width that keeps it, so the
// lines come out even and a one-word last line is avoided where another split fits. Returns {lines, cut, width}.
export function wrapBalanced(str, width, size, opts = {}, maxLines = 99) {
  const g = wrap(str, width, size, opts, maxLines);
  const maxW = (ls) => Math.max(...ls.map((l) => textWidth(l, size, opts)));
  if (g.cut || g.lines.length < 2) return { ...g, width: maxW(g.lines) };
  const n = g.lines.length;
  let lo = Math.max(...str.split(" ").map((w) => textWidth(w, size, opts))),
    hi = width;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    const t = wrap(str, mid, size, opts, 99);
    if (t.lines.length <= n) hi = mid;
    else lo = mid;
  }
  const b = wrap(str, hi + 0.01, size, opts, maxLines);
  return { ...b, width: maxW(b.lines) };
}
// Wrap with a narrower first line (a row whose first line shares its width with a word at the right).
export function wrapFirst(str, w1, w2, size, opts = {}, maxLines = 99) {
  const words = str.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? cur + " " + w : w;
    const lim = lines.length === 0 ? w1 : w2;
    if (textWidth(cand, size, opts) <= lim || !cur) cur = cand;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return { lines, cut: false };
  const kept = lines.slice(0, maxLines - 1);
  const rest = lines.slice(maxLines - 1).join(" ");
  const lim = maxLines === 1 ? w1 : w2;
  kept.push(wrap(rest, lim, size, opts, 1).lines[0]);
  return { lines: kept, cut: true };
}

// ---------- collision registry ----------
export class Board {
  constructor(name, w = 1440, h = 900) {
    this.name = name;
    this.w = w;
    this.h = h;
    this.boxes = [];
    this.segs = [];
    this.errors = [];
    this.stats = { labels: 0 };
  }
  // kind: "text" (label), "mark" (dot/glyph), "zone" (a filled area text may not cross), "free" (ignored)
  add(box, kind, id, group = null) {
    const b = { ...box, kind, id, group };
    if (box.x0 < -0.5 || box.y0 < -0.5 || box.x1 > this.w + 0.5 || box.y1 > this.h + 0.5)
      this.errors.push(`${this.name}: ${id} outside frame ${fmt(box)}`);
    for (const o of this.boxes) {
      if (kind === "free" || o.kind === "free") continue;
      if (kind !== "text" && o.kind !== "text") continue;
      if (group && o.group === group) continue;
      if (inter(b, o)) this.errors.push(`${this.name}: ${id} overlaps ${o.id} ${fmt(b)} / ${fmt(o)}`);
    }
    if (kind === "text") {
      this.stats.labels++;
      for (const s of this.segs)
        if (s.group !== group && segBox(s, b)) this.errors.push(`${this.name}: line ${s.id} crosses ${id}`);
    }
    this.boxes.push(b);
    return b;
  }
  line(x1, y1, x2, y2, id, group = null) {
    const s = { x1, y1, x2, y2, id, group };
    for (const o of this.boxes)
      if (o.kind === "text" && o.group !== group && segBox(s, o))
        this.errors.push(`${this.name}: line ${id} crosses ${o.id}`);
    this.segs.push(s);
  }
  within(box, cont, id) {
    if (box.x0 < cont.x0 - 0.5 || box.y0 < cont.y0 - 0.5 || box.x1 > cont.x1 + 0.5 || box.y1 > cont.y1 + 0.5)
      this.errors.push(`${this.name}: ${id} leaves its container ${fmt(box)} in ${fmt(cont)}`);
  }
}
const fmt = (b) => `[${b.x0.toFixed(1)},${b.y0.toFixed(1)} ${b.x1.toFixed(1)},${b.y1.toFixed(1)}]`;
export function inter(a, b, pad = 0) {
  return a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;
}
function segBox(s, b) {
  // Liang-Barsky clip of the segment against the box shrunk by 0.5 px
  const x0 = b.x0 + 0.5,
    x1 = b.x1 - 0.5,
    y0 = b.y0 + 0.5,
    y1 = b.y1 - 0.5;
  let t0 = 0,
    t1 = 1;
  const dx = s.x2 - s.x1,
    dy = s.y2 - s.y1;
  const p = [-dx, dx, -dy, dy],
    q = [s.x1 - x0, x1 - s.x1, s.y1 - y0, y1 - s.y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

// ---------- escaping and drawing helpers ----------
export const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const r1 = (v) => Math.round(v * 10) / 10;

// A text run placed by its line box. Registers the box. Returns svg.
export function svgText(
  board,
  {
    x,
    top,
    text,
    size = 13,
    lh = null,
    family = "inter",
    weight = 400,
    color = "--ink-1",
    anchor = "start",
    caps = false,
    tracking = 0,
    id = text,
    group = null,
    kind = "text",
    extraStyle = "",
    within = null,
  },
) {
  lh = lh ?? Math.round(size * 1.5 * 2) / 2;
  const w = textWidth(text, size, { family, weight, tracking, caps });
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  const box = { x0, y0: top, x1: x0 + w, y1: top + lh };
  if (kind) board.add(box, kind, id, group);
  if (within) board.within(box, within, id);
  const y = baseline(top, lh, size, family);
  const ff = family === "serif" ? "var(--font-read)" : "var(--font-ui)";
  const ls = tracking ? `letter-spacing:${tracking}em;` : "";
  const shown = caps ? text.toLocaleUpperCase("pt-BR") : text;
  return `<text x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}" style="font:${weight} ${size}px ${ff};${ls}fill:var(${color});${extraStyle}">${esc(shown)}</text>`;
}
// HTML absolutely positioned single line (chrome). Registers the box.
export function htmlText(
  board,
  {
    x,
    top,
    text,
    size = 13,
    lh = null,
    family = "inter",
    weight = 400,
    color = "--ink-1",
    anchor = "start",
    caps = false,
    tracking = 0,
    id = text,
    group = null,
    kind = "text",
    cls = "",
    html = null,
    within = null,
    width = null,
  },
) {
  lh = lh ?? Math.round(size * 1.5 * 2) / 2;
  const w = width ?? textWidth(text, size, { family, weight, tracking, caps });
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  const box = { x0, y0: top, x1: x0 + w, y1: top + lh };
  if (kind) board.add(box, kind, id, group);
  if (within) board.within(box, within, id);
  const ff = family === "serif" ? "var(--font-read)" : "var(--font-ui)";
  const ls = tracking ? `letter-spacing:${tracking}em;` : "";
  const shown = caps ? text.toLocaleUpperCase("pt-BR") : text;
  return `<div class="t ${cls}" style="left:${r1(x0)}px;top:${r1(top)}px;font:${weight} ${size}px/${lh}px ${ff};${ls}color:var(${color})">${html ?? esc(shown)}</div>`;
}

// ---------- colour maths ----------
export function hex2rgb(h) {
  h = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
export function lum(h) {
  const [r, g, b] = hex2rgb(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function ratio(a, b) {
  const la = lum(a),
    lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const M = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
export function simulate(h, kind) {
  if (kind === "normal") return h;
  const c = hex2rgb(h).map(lin);
  const m = M[kind];
  const o = m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2])));
  return (
    "#" +
    o
      .map((v) =>
        Math.round(delin(v) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function lab(h) {
  const [r, g, b] = hex2rgb(h).map(lin);
  let X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  let Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  let Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(X),
    fy = f(Y),
    fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export function de2000(h1, h2) {
  const [L1, a1, b1] = lab(h1),
    [L2, a2, b2] = lab(h2);
  const C1 = Math.hypot(a1, b1),
    C2 = Math.hypot(a2, b2),
    Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1,
    a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1),
    C2p = Math.hypot(a2p, b2);
  const h = (a, b) => {
    if (a === 0 && b === 0) return 0;
    let v = (Math.atan2(b, a) * 180) / Math.PI;
    return v < 0 ? v + 360 : v;
  };
  const h1p = h(a1p, b1),
    h2p = h(a2p, b2);
  const dL = L2 - L1,
    dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * Math.PI) / 360);
  const Lb = (L1 + L2) / 2,
    Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hb += h1p + h2p < 360 ? 360 : -360;
    hb /= 2;
  }
  const T =
    1 -
    0.17 * Math.cos(((hb - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * hb * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hb + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hb - 63) * Math.PI) / 180);
  const dTh = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2),
    SC = 1 + 0.045 * Cbp,
    SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin((2 * dTh * Math.PI) / 180) * RC;
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}
export function minPair(hexes, names, kind) {
  let best = { d: 1e9 };
  for (let i = 0; i < hexes.length; i++)
    for (let j = i + 1; j < hexes.length; j++) {
      const d = de2000(simulate(hexes[i], kind), simulate(hexes[j], kind));
      if (d < best.d) best = { d, a: names[i], b: names[j] };
    }
  return best;
}
