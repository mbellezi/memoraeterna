/**
 * Writes `apps/desktop/src/renderer/components/viz/font-metrics.json`: the advance widths of the
 * two bundled faces (Inter and Source Serif 4, every subset WOFF2 file that `@fontsource-variable`'s
 * `wght.css` declares and `styles.css` imports) for every code point a file's `unicode-range`
 * claims and its cmap maps, at the weights the charts draw (F6 T200, D17). The LabelBoard
 * measures text through a `measure(text, font)` port; in the renderer that is the canvas after
 * `document.fonts.ready`, and in tests (no DOM) it is this table, so the two must agree within 2 px
 * (design "must be seen" item 2). The renderer program cannot read a font file (`node:fs`,
 * `node:zlib`), which is why the table is generated once and committed.
 *
 * Ported from the design record's `docs/design/f6-mockups/gen-lib.mjs:16-130` (the WOFF2 reader:
 * table directory, brotli, `cmap`, `hmtx`, `hhea`, `head`). One deviation, so the table matches what
 * the canvas draws: the record scaled the 400 advances by ×1.03 (500) and ×1.05 (550) as a guess;
 * this reads the fonts' own variations instead (`fvar`, `avar`, `HVAR`), so each weight's advance is
 * the font's. The 3 % safety margin stays, applied by the LabelBoard to both measures alike.
 *
 * Run once (`npx tsx scripts/screens/fixtures/gen-font-metrics.ts`) whenever a font package
 * changes; `--check` exits 1 when the committed table differs from the fonts. Reads only the two
 * font packages (their `wght.css` and the WOFF2 files it names); writes only the table.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const out = join(repo, "apps/desktop/src/renderer/components/viz/font-metrics.json");

/**
 * The faces the charts use, by the family name the LabelBoard's `VizFont` gives them, and the
 * stylesheet `styles.css` imports for each: every subset file it declares is read (latin,
 * latin-ext, cyrillic, greek, vietnamese), each for the code points its `unicode-range` claims, as
 * the browser picks them (T200 review S8).
 */
const faces = {
  ui: {
    name: "Inter Variable",
    css: "node_modules/@fontsource-variable/inter/wght.css",
    pkg: "node_modules/@fontsource-variable/inter/package.json"
  },
  reading: {
    name: "Source Serif 4 Variable",
    css: "node_modules/@fontsource-variable/source-serif-4/wght.css",
    pkg: "node_modules/@fontsource-variable/source-serif-4/package.json"
  }
} as const;

export interface SubsetFace {
  /** The WOFF2 file, relative to the stylesheet. */
  file: string;
  /** The `unicode-range` as inclusive [first, last] code point pairs. */
  ranges: [number, number][];
}

/** The `@font-face` rules of a fontsource stylesheet, in declaration order. */
export function subsetFaces(css: string): SubsetFace[] {
  const rules = css.split("@font-face").slice(1);
  return rules.flatMap((rule) => {
    const file = /url\(\.\/([^)]+\.woff2)\)/u.exec(rule)?.[1];
    const range = /unicode-range:\s*([^;]+);/u.exec(rule)?.[1];
    if (!file || !range) return [];
    const ranges = range.split(",").map((part): [number, number] => {
      const [first, last] = part.trim().replace(/^U\+/iu, "").split("-");
      const start = Number.parseInt(first!, 16);
      return [start, last === undefined ? start : Number.parseInt(last, 16)];
    });
    return [{ file, ranges }];
  });
}

/**
 * One face's metrics over all its subset files: a code point counts when a file's range claims it
 * and its cmap holds it; where ranges overlap (combining marks) the last declared rule wins, as in
 * the browser. Vertical metrics come from the latin file.
 */
function mergedFaceMetrics(cssPath: string, family: string, version: string): FaceMetrics {
  const subsets = subsetFaces(readFileSync(cssPath, "utf8"));
  const directory = dirname(cssPath);
  const merged = new Map<number, Record<string, number>>();
  let latin: FaceMetrics | null = null;
  for (const subset of [...subsets].reverse()) {
    const metrics = faceMetrics(readFileSync(join(directory, subset.file)), family, version);
    if (/-latin-wght/u.test(subset.file)) latin = metrics;
    metrics.codepoints.forEach((cp, index) => {
      if (merged.has(cp)) return;
      if (!subset.ranges.some(([first, last]) => cp >= first && cp <= last)) return;
      merged.set(
        cp,
        Object.fromEntries(
          Object.entries(metrics.advances).map(([weight, list]) => [weight, list[index]!])
        )
      );
    });
  }
  if (!latin) throw new Error(`${cssPath} declares no latin subset`);
  const codepoints = [...merged.keys()].sort((a, b) => a - b);
  const advances: Record<string, number[]> = {};
  for (const weight of metricWeights)
    advances[String(weight)] = codepoints.map((cp) => merged.get(cp)![String(weight)]!);
  return { ...latin, codepoints, advances };
}

/** The weights of `tokens.css` (`--weight-regular`, `-medium`, `-semibold`, `-bold`). */
export const metricWeights = [400, 500, 550, 650] as const;

// The WOFF2 known-table index (WOFF2 spec, 5.1).
const knownTags = [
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
  "Sill"
];

interface Table {
  buf: Buffer;
  transformed: boolean;
}

/** The decompressed tables of a WOFF2 file (gen-lib.mjs:82-119). */
export function woff2Tables(file: Buffer): Map<string, Table> {
  if (file.toString("latin1", 0, 4) !== "wOF2") throw new Error("not a WOFF2 file");
  const numTables = file.readUInt16BE(12);
  const totalCompressed = file.readUInt32BE(20);
  let p = 48;
  const base128 = (): number => {
    let value = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = file[p++]!;
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw new Error("bad UIntBase128");
  };
  const directory: { tag: string; length: number; transformed: boolean }[] = [];
  for (let i = 0; i < numTables; i += 1) {
    const flags = file[p++]!;
    const index = flags & 63;
    const version = (flags >> 6) & 3;
    let tag: string;
    if (index === 63) {
      tag = file.toString("latin1", p, p + 4);
      p += 4;
    } else tag = knownTags[index]!;
    const original = base128();
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    const length = transformed ? base128() : original;
    directory.push({ tag, length, transformed });
  }
  const data = brotliDecompressSync(file.subarray(p, p + totalCompressed));
  const tables = new Map<string, Table>();
  let offset = 0;
  for (const entry of directory) {
    tables.set(entry.tag, {
      buf: data.subarray(offset, offset + entry.length),
      transformed: entry.transformed
    });
    offset += entry.length;
  }
  return tables;
}

function table(tables: Map<string, Table>, tag: string): Buffer {
  const found = tables.get(tag);
  if (!found) throw new Error(`no ${tag} table`);
  return found.buf;
}

/** Code point → glyph id from the best `cmap` subtable (format 12, else 4; gen-lib.mjs:133-178). */
export function readCmap(cmap: Buffer): Map<number, number> {
  const subtables = cmap.readUInt16BE(2);
  let best: { offset: number; format: number } | null = null;
  for (let i = 0; i < subtables; i += 1) {
    const offset = cmap.readUInt32BE(8 + 8 * i);
    const format = cmap.readUInt16BE(offset);
    if (format === 12) best = { offset, format };
    else if (format === 4 && (!best || best.format !== 12)) best = { offset, format };
  }
  if (!best) throw new Error("no format 4 or 12 cmap");
  const map = new Map<number, number>();
  const o = best.offset;
  if (best.format === 4) {
    const segX2 = cmap.readUInt16BE(o + 6);
    const ends = o + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const rangeOffsets = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s += 1) {
      const end = cmap.readUInt16BE(ends + 2 * s);
      const start = cmap.readUInt16BE(starts + 2 * s);
      const delta = cmap.readInt16BE(deltas + 2 * s);
      const rangeOffset = cmap.readUInt16BE(rangeOffsets + 2 * s);
      for (let c = start; c <= end && c !== 0xffff; c += 1) {
        let glyph: number;
        if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
        else {
          glyph = cmap.readUInt16BE(rangeOffsets + 2 * s + rangeOffset + 2 * (c - start));
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph) map.set(c, glyph);
      }
    }
  } else {
    const groups = cmap.readUInt32BE(o + 12);
    for (let i = 0; i < groups; i += 1) {
      const start = cmap.readUInt32BE(o + 16 + 12 * i);
      const end = cmap.readUInt32BE(o + 20 + 12 * i);
      const first = cmap.readUInt32BE(o + 24 + 12 * i);
      for (let c = start; c <= end; c += 1) map.set(c, first + (c - start));
    }
  }
  return map;
}

/** The default instance's advance of every glyph (`hmtx`, transformed or not; gen-lib.mjs:126-132). */
function readAdvances(tables: Map<string, Table>): number[] {
  const hhea = table(tables, "hhea");
  const count = hhea.readUInt16BE(34);
  const hmtx = tables.get("hmtx")!;
  const advances: number[] = [];
  for (let i = 0; i < count; i += 1)
    advances.push(
      hmtx.transformed ? hmtx.buf.readUInt16BE(1 + 2 * i) : hmtx.buf.readUInt16BE(4 * i)
    );
  return advances;
}

const f2dot14 = (buf: Buffer, at: number) => buf.readInt16BE(at) / 16384;
const fixed = (buf: Buffer, at: number) => buf.readInt32BE(at) / 65536;

/** The `wght` axis of `fvar`: its index, minimum, default and maximum. */
function readWeightAxis(fvar: Buffer): {
  index: number;
  count: number;
  min: number;
  def: number;
  max: number;
} {
  const axesOffset = fvar.readUInt16BE(4);
  const count = fvar.readUInt16BE(8);
  const size = fvar.readUInt16BE(10);
  for (let i = 0; i < count; i += 1) {
    const at = axesOffset + i * size;
    if (fvar.toString("latin1", at, at + 4) === "wght")
      return {
        index: i,
        count,
        min: fixed(fvar, at + 4),
        def: fixed(fvar, at + 8),
        max: fixed(fvar, at + 12)
      };
  }
  throw new Error("no wght axis");
}

/** The normalized coordinate of a weight, mapped through `avar` when the font has one. */
function normalizedWeight(
  tables: Map<string, Table>,
  weight: number
): { axis: number; axes: number; value: number } {
  const axis = readWeightAxis(table(tables, "fvar"));
  const clamped = Math.min(axis.max, Math.max(axis.min, weight));
  let value =
    clamped < axis.def
      ? (clamped - axis.def) / (axis.def - axis.min)
      : clamped > axis.def
        ? (clamped - axis.def) / (axis.max - axis.def)
        : 0;
  const avar = tables.get("avar")?.buf;
  if (avar) {
    let p = 8;
    for (let a = 0; a < avar.readUInt16BE(6); a += 1) {
      const pairs = avar.readUInt16BE(p);
      p += 2;
      if (a === axis.index) {
        const map: [number, number][] = [];
        for (let k = 0; k < pairs; k += 1)
          map.push([f2dot14(avar, p + 4 * k), f2dot14(avar, p + 4 * k + 2)]);
        for (let k = 1; k < map.length; k += 1) {
          const [x0, y0] = map[k - 1]!;
          const [x1, y1] = map[k]!;
          if (value <= x1) {
            value = x1 === x0 ? y0 : y0 + ((value - x0) * (y1 - y0)) / (x1 - x0);
            break;
          }
        }
      }
      p += 4 * pairs;
    }
  }
  return { axis: axis.index, axes: axis.count, value };
}

/**
 * The advance delta of every glyph at a normalized coordinate, from `HVAR`'s item variation store
 * (OpenType 1.9, "Item variation store" and "HVAR"): a delta-set index map (or the glyph id as the
 * inner index of data set 0), region scalars from the axis tents, and the summed deltas.
 */
function advanceDeltas(
  tables: Map<string, Table>,
  glyphs: number,
  coord: { axis: number; axes: number; value: number }
): number[] {
  const hvar = table(tables, "HVAR");
  const storeOffset = hvar.readUInt32BE(4);
  const mapOffset = hvar.readUInt32BE(8);
  const store = storeOffset;
  const regionsOffset = store + hvar.readUInt32BE(store + 2);
  const dataCount = hvar.readUInt16BE(store + 6);
  const axisCount = hvar.readUInt16BE(regionsOffset);
  const regionCount = hvar.readUInt16BE(regionsOffset + 2);
  const scalars: number[] = [];
  for (let r = 0; r < regionCount; r += 1) {
    let scalar = 1;
    for (let a = 0; a < axisCount; a += 1) {
      const at = regionsOffset + 4 + (r * axisCount + a) * 6;
      const start = f2dot14(hvar, at);
      const peak = f2dot14(hvar, at + 2);
      const end = f2dot14(hvar, at + 4);
      const v = a === coord.axis ? coord.value : 0;
      if (start > peak || peak > end) continue;
      if (start < 0 && end > 0 && peak !== 0) continue;
      if (peak === 0) continue;
      if (v < start || v > end) scalar = 0;
      else if (v === peak) continue;
      else if (v < peak) scalar *= (v - start) / (peak - start);
      else scalar *= (end - v) / (end - peak);
    }
    scalars.push(scalar);
  }
  const dataSets: number[][][] = [];
  for (let d = 0; d < dataCount; d += 1) {
    const at = store + hvar.readUInt32BE(store + 8 + 4 * d);
    const itemCount = hvar.readUInt16BE(at);
    const wordDeltaCount = hvar.readUInt16BE(at + 2);
    const regionIndexCount = hvar.readUInt16BE(at + 4);
    const regionIndexes: number[] = [];
    for (let k = 0; k < regionIndexCount; k += 1)
      regionIndexes.push(hvar.readUInt16BE(at + 6 + 2 * k));
    const longWords = (wordDeltaCount & 0x8000) !== 0;
    const words = wordDeltaCount & 0x7fff;
    const rowSize = words * (longWords ? 4 : 2) + (regionIndexCount - words) * (longWords ? 2 : 1);
    let p = at + 6 + 2 * regionIndexCount;
    const rows: number[][] = [];
    for (let item = 0; item < itemCount; item += 1, p += rowSize) {
      const row: number[] = [];
      let q = p;
      for (let k = 0; k < regionIndexCount; k += 1) {
        if (k < words) {
          row.push(longWords ? hvar.readInt32BE(q) : hvar.readInt16BE(q));
          q += longWords ? 4 : 2;
        } else {
          row.push(longWords ? hvar.readInt16BE(q) : hvar.readInt8(q));
          q += longWords ? 2 : 1;
        }
      }
      rows.push(row.map((delta, k) => delta * scalars[regionIndexes[k]!]!));
    }
    dataSets.push(rows);
  }
  const indexOf = (glyph: number): [number, number] => {
    if (mapOffset === 0) return [0, glyph];
    const format = hvar.readUInt8(mapOffset);
    const entryFormat = hvar.readUInt8(mapOffset + 1);
    const mapCount =
      format === 0 ? hvar.readUInt16BE(mapOffset + 2) : hvar.readUInt32BE(mapOffset + 2);
    const dataStart = mapOffset + (format === 0 ? 4 : 6);
    const entrySize = ((entryFormat & 0x30) >> 4) + 1;
    const innerBits = (entryFormat & 0x0f) + 1;
    const at = dataStart + Math.min(glyph, mapCount - 1) * entrySize;
    let entry = 0;
    for (let k = 0; k < entrySize; k += 1) entry = entry * 256 + hvar.readUInt8(at + k);
    return [Math.floor(entry / 2 ** innerBits), entry % 2 ** innerBits];
  };
  const deltas: number[] = [];
  for (let glyph = 0; glyph < glyphs; glyph += 1) {
    const [outer, inner] = indexOf(glyph);
    const row = dataSets[outer]?.[inner];
    deltas.push(row ? row.reduce((sum, value) => sum + value, 0) : 0);
  }
  return deltas;
}

export interface FaceMetrics {
  family: string;
  version: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  codepoints: number[];
  /** Per weight, the advance of each code point of `codepoints`, in font units (rounded). */
  advances: Record<string, number[]>;
}

export function faceMetrics(fontFile: Buffer, family: string, version: string): FaceMetrics {
  const tables = woff2Tables(fontFile);
  const head = table(tables, "head");
  const hhea = table(tables, "hhea");
  const cmap = readCmap(table(tables, "cmap"));
  const base = readAdvances(tables);
  const glyphCount = table(tables, "maxp").readUInt16BE(4);
  const codepoints = [...cmap.keys()].sort((a, b) => a - b);
  const advanceOf = (deltas: number[], glyph: number) =>
    Math.round(base[Math.min(glyph, base.length - 1)]! + (deltas[glyph] ?? 0));
  const advances: Record<string, number[]> = {};
  for (const weight of metricWeights) {
    const deltas = advanceDeltas(tables, glyphCount, normalizedWeight(tables, weight));
    advances[String(weight)] = codepoints.map((cp) => advanceOf(deltas, cmap.get(cp)!));
  }
  return {
    family,
    version,
    unitsPerEm: head.readUInt16BE(18),
    ascender: hhea.readInt16BE(4),
    descender: hhea.readInt16BE(6),
    codepoints,
    advances
  };
}

export function buildMetrics(): Record<string, unknown> {
  const result: Record<string, FaceMetrics> = {};
  for (const [key, face] of Object.entries(faces)) {
    const version = (JSON.parse(readFileSync(join(repo, face.pkg), "utf8")) as { version: string })
      .version;
    result[key] = mergedFaceMetrics(join(repo, face.css), face.name, version);
  }
  return {
    generator: "scripts/screens/fixtures/gen-font-metrics.ts",
    weights: [...metricWeights],
    faces: result
  };
}

/** The table as the repository formats JSON (prettier, with the repository's options). */
export async function formatMetrics(metrics: Record<string, unknown>): Promise<string> {
  const prettier = await import("prettier");
  const options = (await prettier.resolveConfig(out)) ?? {};
  return prettier.format(JSON.stringify(metrics), { ...options, parser: "json" });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = await formatMetrics(buildMetrics());
  if (process.argv.includes("--check")) {
    const committed = readFileSync(out, "utf8");
    if (committed !== text) {
      console.error("font-metrics.json differs from the bundled fonts; run the generator");
      process.exit(1);
    }
    console.log("font-metrics.json matches the bundled fonts");
  } else {
    writeFileSync(out, text);
    console.log(`wrote ${out}`);
  }
}
