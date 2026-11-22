// Bar 3: the share of a note's occupied hex neighbours that are among its 30 nearest vectors.
import { directions, gosperCells } from "./curve.js";

const cellKey = (q: number, r: number) => (q + 1_000_000) * 2_097_152 + (r + 1_000_000);

export interface LocalityInput {
  /** Curve index → note id or null. */
  cellNote: readonly (string | null)[];
  /** Note id → its k nearest note ids (only notes with a vector have an entry). */
  neighbours: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface LocalityResult {
  mean: number;
  measured: number;
  /** Notes with a vector but no occupied neighbour (not measured). */
  isolated: number;
}

export function locality(input: LocalityInput): LocalityResult {
  const { cellNote, neighbours } = input;
  const curve = gosperCells(cellNote.length);
  const at = new Map<number, string>();
  cellNote.forEach((note, i) => {
    if (note !== null) at.set(cellKey(curve[i * 2]!, curve[i * 2 + 1]!), note);
  });
  let sum = 0;
  let measured = 0;
  let isolated = 0;
  cellNote.forEach((note, i) => {
    if (note === null) return;
    const near = neighbours.get(note);
    if (!near) return;
    let occupied = 0;
    let hits = 0;
    for (const [dq, dr] of directions) {
      const other = at.get(cellKey(curve[i * 2]! + dq, curve[i * 2 + 1]! + dr));
      if (other === undefined || !neighbours.has(other)) continue;
      occupied += 1;
      if (near.has(other)) hits += 1;
    }
    if (occupied === 0) {
      isolated += 1;
      return;
    }
    sum += hits / occupied;
    measured += 1;
  });
  return { mean: measured === 0 ? Number.NaN : sum / measured, measured, isolated };
}
