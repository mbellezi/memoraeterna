// What J-idle's contrast scan (X12) leaves out by the design's tags, per place, exactly: the chart roots
// (`data-contrast-drawing`), their marks (`data-contrast-mark`, judged by the screens' scan on what they are
// painted on) and key swatches (`data-contrast-key`, with a label of its own beside it) it counts in each
// theme (`ContrastResult.skipped`). The spec fails a place whose counts differ in either direction: the clone
// is deterministic, so more may be a tag that hides a glyph and fewer a chart that stopped being judged. A new
// chart or key on a place changes its entry here, deliberately, in the commit that adds it. Measured
// 2026-11-22: the Map's Árvore is one chart root and nine key swatches (the key's chips and marks, the
// readout table's rows) and one mark (its path bar); no other place draws a chart or a key. The key
// follows the base's tree: on the BASE-J of the `journeys-f6` record (O-REC, 2026-11-25) it was eight
// swatches and the mark; on the BASE-J of the record pass of 2026-11-26 (D82), whose tree is flat (six topics under
// the root, no area), it was nine swatches and no mark (the chart drew no path bar on that tree); since T233's round 2 (2026-11-26) a tree
// whose blocks all share one colour class draws its key as one line with one swatch, so on that base (a first import:
// every note new) it is seven, read in both themes by the first replay after that merge; a new BASE-J re-measures it.
// Since 2026-12-10 a new workspace's Map opens on the Grafo's globe (`mapDefaultLens`, `defaultGraphScope`), a WebGL
// scene with no tagged drawing: on a BASE-J built after that (the record of 2026-12-11) the Map leaves nothing out.
// An older base whose stored workspace kept the Árvore still draws its chart there.
export interface SkippedCeiling {
  drawing: number;
  swatch: number;
  /** `data-contrast-mark`s inside a drawing: the screens' scan judges them, this page counts them. */
  mark: number;
}

export const skippedCeilings: Record<string, SkippedCeiling> = {
  home: { drawing: 0, swatch: 0, mark: 0 },
  explore: { drawing: 0, swatch: 0, mark: 0 },
  library: { drawing: 0, swatch: 0, mark: 0 },
  inbox: { drawing: 0, swatch: 0, mark: 0 },
  map: { drawing: 0, swatch: 0, mark: 0 },
  settings: { drawing: 0, swatch: 0, mark: 0 }
};
