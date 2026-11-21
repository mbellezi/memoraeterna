/**
 * The contact sheet of a surface (F6 T201): one page that puts every capture of the surface in the
 * run on a sheet, a row per variant, theme and mode, each cell named by what it rendered (read from
 * its sidecar), and, where the design record has the same dataset (`recordFrames`), the record's own
 * PNG frame beside the capture. `run.ts` writes the HTML next to the captures; the capture process
 * renders it to a PNG a critic can read with the image reader. Pure: strings in, string out.
 */
import { recordFrames, type RecordFrame } from "./fixtures/variants";
import type { Sidecar } from "./verify";

/** The scale the sheet draws the captures at: half size, so a 1440 px capture is 720 px wide. */
export const sheetScale = 0.5;
export const sheetWidth = 2200;
/** Rows per sheet page; a longer surface continues on `contact-sheet-2.png`. */
export const rowsPerSheet = 3;

export interface SheetCell {
  /** Relative to the sheet's folder. */
  file: string;
  caption: string;
  width: number;
  height: number;
}

export interface SheetRecord {
  /** Relative to the sheet's folder. */
  src: string;
  top: number;
  height: number;
  caption: string;
  note: string | null;
}

export interface SheetRow {
  heading: string;
  cells: SheetCell[];
  record: SheetRecord | null;
}

const escapeHtml = (text: string): string =>
  text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");

const themeOrder: Readonly<Record<string, number>> = { dark: 0, light: 1 };
const modeOrder: Readonly<Record<string, number>> = { success: 0, empty: 1, error: 2, loading: 3 };
const visionOrder: Readonly<Record<string, number>> = { greyscale: 1, deutan: 2, protan: 3 };

export interface SheetEntry {
  /** The PNG, relative to the run folder: `<surface>/<name>.png`. */
  file: string;
  sidecar: Sidecar;
}

const captionOf = (sidecar: Sidecar): string =>
  [
    `${sidecar.width}`,
    sidecar.state ?? "base",
    ...(sidecar.vision ? [sidecar.vision] : []),
    ...(sidecar.timing?.layoutMs != null
      ? [`ready ${Math.round(sidecar.timing.layoutMs)} ms`]
      : []),
    ...(sidecar.labelDriftPx !== null ? [`drift ${sidecar.labelDriftPx} px`] : []),
    ...(sidecar.verified ? [] : ["NOT VERIFIED"])
  ].join(" · ");

/**
 * Groups a surface's captures into rows: dark before light, success before the other modes, and in a
 * row the wider capture first, then the states, then the filtered copies. `recordPath` resolves a
 * record file name to a path relative to the sheet's folder, or null when that PNG is not there.
 */
export function sheetRows(
  entries: readonly SheetEntry[],
  recordPath: (file: string) => string | null,
  frames: Readonly<Record<string, RecordFrame>> = recordFrames
): SheetRow[] {
  const groups = new Map<string, SheetEntry[]>();
  for (const entry of entries) {
    const { sidecar } = entry;
    const key = `${sidecar.variant.requested ?? ""}|${sidecar.theme}|${sidecar.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const rows = [...groups.values()].map((group): SheetRow => {
    const first = group[0]!.sidecar;
    const cells = [...group]
      .sort(
        (a, b) =>
          b.sidecar.width - a.sidecar.width ||
          Number(a.sidecar.state !== null) - Number(b.sidecar.state !== null) ||
          (a.sidecar.state ?? "").localeCompare(b.sidecar.state ?? "") ||
          (visionOrder[a.sidecar.vision ?? ""] ?? 0) - (visionOrder[b.sidecar.vision ?? ""] ?? 0)
      )
      .map((entry): SheetCell => ({
        // The sheet sits in the surface's folder, beside the captures.
        file: entry.file.slice(entry.file.lastIndexOf("/") + 1),
        caption: captionOf(entry.sidecar),
        width: entry.sidecar.size?.width ?? entry.sidecar.width,
        height: entry.sidecar.size?.height ?? 900
      }));
    const frame = first.variant.requested ? frames[first.variant.requested] : undefined;
    const source = frame ? recordPath(frame.file.replace("{theme}", first.theme)) : null;
    return {
      heading: [first.variant.requested ?? "default dataset", first.theme, first.mode, first.locale]
        .filter(Boolean)
        .join(" · "),
      cells,
      record:
        frame && source
          ? {
              src: source,
              top: frame.top,
              height: frame.height,
              caption: `record: ${frame.file.replace("{theme}", first.theme)}`,
              note: frame.note ?? null
            }
          : null
    };
  });
  return rows.sort((a, b) => {
    const [aVariant = "", aTheme = "", aMode = ""] = a.heading.split(" · ");
    const [bVariant = "", bTheme = "", bMode = ""] = b.heading.split(" · ");
    return (
      aVariant.localeCompare(bVariant, "en", { numeric: true }) ||
      (themeOrder[aTheme] ?? 9) - (themeOrder[bTheme] ?? 9) ||
      (modeOrder[aMode] ?? 9) - (modeOrder[bMode] ?? 9)
    );
  });
}

/** Splits rows over sheet pages. */
export function paginate<T>(rows: readonly T[], perPage = rowsPerSheet): T[][] {
  const pages: T[][] = [];
  for (let at = 0; at < rows.length; at += perPage) pages.push(rows.slice(at, at + perPage));
  return pages;
}

export function contactSheetHtml(options: {
  surface: string;
  run: string;
  page: number;
  pages: number;
  rows: readonly SheetRow[];
}): string {
  const scaled = (value: number) => Math.round(value * sheetScale);
  const rows = options.rows
    .map((row) => {
      const cells = row.cells.map(
        (cell) =>
          `<figure><img src="${escapeHtml(cell.file)}" width="${scaled(cell.width)}" height="${scaled(cell.height)}" alt="${escapeHtml(cell.caption)}"><figcaption>${escapeHtml(cell.caption)}</figcaption></figure>`
      );
      const record = row.record
        ? `<figure class="record"><div style="width:${scaled(1440)}px;height:${scaled(row.record.height)}px;background:url('${escapeHtml(row.record.src)}') 0 -${scaled(row.record.top)}px / ${scaled(1440)}px auto no-repeat"></div><figcaption>${escapeHtml(row.record.caption)}${row.record.note ? ` · ${escapeHtml(row.record.note)}` : ""}</figcaption></figure>`
        : null;
      // The record's frame goes right after the first (widest) capture, so the two are side by side.
      const joined = (record ? [cells[0] ?? "", record, ...cells.slice(1)] : cells).join("");
      return `<section><h2>${escapeHtml(row.heading)}</h2><div class="row">${joined}</div></section>`;
    })
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(options.surface)} contact sheet</title><style>
body{margin:0;padding:24px;width:${sheetWidth - 48}px;background:#0b0e13;color:#d8dee9;font:13px/18px -apple-system,Inter,sans-serif}
h1{margin:0 0 4px;font:600 20px/28px -apple-system,Inter,sans-serif}
p{margin:0 0 20px;color:#8f9bb0}
h2{margin:20px 0 8px;font:600 14px/20px -apple-system,Inter,sans-serif;color:#9fb3d1}
.row{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}
figure{margin:0}
img,.record div{display:block;border:1px solid #2a3140}
figcaption{margin-top:4px;color:#8f9bb0;font-size:12px;max-width:720px}
</style></head><body><h1>${escapeHtml(options.surface)}</h1><p>run ${escapeHtml(options.run)} · page ${options.page} of ${options.pages} · captures at half size</p>
${rows}
</body></html>
`;
}
