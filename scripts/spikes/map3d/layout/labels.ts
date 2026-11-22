// Step 6 of the layout (§2.2): label priority and the greedy CPU placement the lens runs on each camera
// settle. Pure: the lens measures the boxes with the loaded bundled font (`document.fonts.load` first)
// and projects them to screen space; this module orders and places them.
//  - Priority: level-1 areas first, then depth (shallower first), then weight (heavier first), then id.
//  - Placement: greedy collision in priority order in screen space; a label overlapping a placed one is
//    not drawn.
//  - Persistence (Mapbox's rule): a label keeps the zoom at which it first appeared and stays shown at
//    closer zooms, so labels do not flicker; a remembered label is placed before new ones.
import { compareIds } from "./prng.js";

export interface LabelCandidate {
  id: string;
  depth: number;
  weight: number;
}

export function labelPriority(candidates: readonly LabelCandidate[]): LabelCandidate[] {
  return [...candidates].sort((a, b) => {
    const areaA = a.depth === 1 ? 0 : 1;
    const areaB = b.depth === 1 ? 0 : 1;
    return areaA - areaB || a.depth - b.depth || b.weight - a.weight || compareIds(a.id, b.id);
  });
}

export interface ScreenBox {
  id: string;
  /** Left, top, width, height in CSS px. */
  x: number;
  y: number;
  width: number;
  height: number;
}

const overlaps = (a: ScreenBox, b: ScreenBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Places boxes (in priority order) greedily. `firstShown` maps a label to the zoom at which it first
 * appeared; at a zoom at least that close it is placed first and kept. Returns the shown ids in placing
 * order and the updated memory.
 */
export function placeLabels(
  boxes: readonly ScreenBox[],
  zoom: number,
  firstShown: ReadonlyMap<string, number> = new Map()
): { shown: string[]; firstShown: Map<string, number> } {
  const remembered = boxes.filter((box) => (firstShown.get(box.id) ?? Infinity) <= zoom);
  const others = boxes.filter((box) => !((firstShown.get(box.id) ?? Infinity) <= zoom));
  const placed: ScreenBox[] = [];
  const memory = new Map(firstShown);
  for (const box of [...remembered, ...others]) {
    if (placed.some((other) => overlaps(other, box))) continue;
    placed.push(box);
    if (!memory.has(box.id) || (memory.get(box.id) as number) > zoom) memory.set(box.id, zoom);
  }
  return { shown: placed.map((box) => box.id), firstShown: memory };
}
