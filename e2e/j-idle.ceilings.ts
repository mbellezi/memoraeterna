// What J-idle's contrast scan (X12) leaves out by the design's tags, per place, exactly: the chart roots
// (`data-contrast-drawing`) and key swatches (`data-contrast-key`, with a label of its own) it counts in each
// theme (`ContrastResult.skipped`). The spec fails a place whose counts differ in either direction: the clone
// is deterministic, so more may be a tag that hides a glyph and fewer a chart that stopped being judged. A new
// chart or key on a place changes its entry here, deliberately, in the commit that adds it. Measured
// 2026-11-22: the Map's Árvore is one chart root and nine key swatches (the key's chips and marks, the
// readout table's rows); no other place draws a chart or a key.
export interface SkippedCeiling {
  drawing: number;
  swatch: number;
}

export const skippedCeilings: Record<string, SkippedCeiling> = {
  home: { drawing: 0, swatch: 0 },
  explore: { drawing: 0, swatch: 0 },
  library: { drawing: 0, swatch: 0 },
  inbox: { drawing: 0, swatch: 0 },
  map: { drawing: 1, swatch: 9 },
  settings: { drawing: 0, swatch: 0 }
};
