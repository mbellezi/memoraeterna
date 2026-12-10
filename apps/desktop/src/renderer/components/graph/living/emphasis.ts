import type { LivingModel } from "./model";
import { livingSceneConfig as config } from "./scene-config";
import { stances } from "../../../lib/relation-stance";
import type { LivingFilter } from "./types";

/**
 * What the person's choices make of each mark (the owner's rule for every graph: a chosen note, its
 * relations and its neighbours keep their strength, the rest recedes). The answer is a target per
 * note, relation and area that the scene eases toward; nothing is rebuilt.
 */
export interface EmphasisState {
  selected: number | null;
  hovered: number | null;
  focusArea: number | null;
  hintArea: number | null;
  filter: LivingFilter;
  /** How far a choice reaches: 1 its neighbours, 2 theirs too (quieter). */
  depth?: 1 | 2;
  /** Notes the host points at: whole and named, the rest as under a hover; a choice wins. */
  spotlight?: ReadonlySet<number> | null;
  /** The globe keeps a little more of the receded context than the plane (it reads as depth). */
  globe?: boolean;
}

export interface EmphasisTargets {
  /** 0 gone (filtered), the recede level, or 1. */
  note: Float32Array;
  relation: Float32Array;
  /**
   * The strength a relation is drawn with in the emphasis layer (its kind's hue, wider, with its
   * glyph and arrow): 1 the chosen note's own, `depth2.relation` the second ring's, 0 none.
   */
  hot: Float32Array;
  area: Float32Array;
  /** 2: the note in focus (named whole, heavier); 1: a name that must be shown; 0: by rank. */
  forced: Uint8Array;
  /**
   * 1: named regardless of the zoom, ranked by degree within the names' budget (a spotlight's set,
   * the second ring); 0: by the level of detail; -1 never named (outside a spotlight).
   */
  named: Int8Array;
}

export function createEmphasisTargets(model: LivingModel, areas: number): EmphasisTargets {
  return {
    note: new Float32Array(model.nodes),
    relation: new Float32Array(model.edges),
    hot: new Float32Array(model.edges),
    area: new Float32Array(areas),
    forced: new Uint8Array(model.nodes),
    named: new Int8Array(model.nodes)
  };
}

/** Whether a relation is drawn at all under the filter. */
export function relationShown(model: LivingModel, edge: number, filter: LivingFilter): boolean {
  if (model.edgeSuggested[edge] && !filter.suggested) return false;
  const a = model.edgeA[edge]!;
  const b = model.edgeB[edge]!;
  if (filter.crossAreas && model.nodeArea[a] === model.nodeArea[b]) return false;
  if (filter.visible && (!filter.visible.has(a) || !filter.visible.has(b))) return false;
  return filter.kinds === null || filter.kinds.has(stances[model.edgeKind[edge]!]!);
}

/** Whether a note is drawn at all under the filter (its own relations already decided). */
export function noteShown(
  model: LivingModel,
  note: number,
  filter: LivingFilter,
  relationsShown: number
): boolean {
  if (filter.visible && !filter.visible.has(note)) return false;
  return filter.orphans || (filter.visible ? relationsShown > 0 : model.drawnDegree[note]! > 0);
}

/** The share of its strength the receded context keeps under a choice: a little more in the globe. */
export function contextShare(globe: boolean): number {
  return globe ? config.emphasis.selection.globe : config.emphasis.selection.flat;
}

/** Writes the targets of `state` into `out` (no allocation: the arrays are the scene's own). */
export function computeEmphasis(
  model: LivingModel,
  state: EmphasisState,
  out: EmphasisTargets
): EmphasisTargets {
  const { note, relation, hot, area, forced, named } = out;
  const { selected, hovered, focusArea, hintArea, filter } = state;
  const n = model.nodes;
  const levels = config.emphasis;
  forced.fill(0);
  hot.fill(0);
  named.fill(0);
  for (let e = 0; e < model.edges; e += 1) relation[e] = relationShown(model, e, filter) ? 1 : 0;
  for (let i = 0; i < n; i += 1) {
    let shown = 0;
    if (filter.visible && !filter.orphans)
      for (let k = model.start[i]!; k < model.start[i + 1]!; k += 1)
        if (relation[model.via[k]!]! > 0) shown += 1;
    note[i] = noteShown(model, i, filter, shown) ? 1 : 0;
  }
  // A note left out (`visible`) is never chosen, hovered or named.
  area.fill(1);

  const chosen =
    selected !== null && selected >= 0 && selected < n && note[selected]! > 0 ? selected : null;
  if (chosen !== null) {
    // The chosen note, its shown relations and their other ends stay; with depth 2 the second ring
    // stays too, quieter; everything else recedes to the context share.
    const share = contextShare(state.globe ?? false);
    const keep = forced;
    keep[chosen] = 2;
    for (let k = model.start[chosen]!; k < model.start[chosen + 1]!; k += 1) {
      const edge = model.via[k]!;
      if (relation[edge] === 0) continue;
      hot[edge] = 1;
      const other = model.neighbour[k]!;
      if (keep[other] === 0) keep[other] = 1;
    }
    // Ring 2: a note not yet kept, one relation from a ring-1 note (named is its ring mark here).
    if (state.depth === 2) {
      for (let i = 0; i < n; i += 1) {
        if (keep[i] !== 1) continue;
        for (let k = model.start[i]!; k < model.start[i + 1]!; k += 1) {
          const edge = model.via[k]!;
          if (relation[edge] === 0 || hot[edge] === 1) continue;
          const other = model.neighbour[k]!;
          if (keep[other] === 2) continue;
          // Between two ring-1 notes, or out to ring 2: quieter than the chosen note's own.
          hot[edge] = levels.depth2.relation;
          if (keep[other] === 0) named[other] = 1;
        }
      }
    }
    for (let i = 0; i < n; i += 1) {
      if (keep[i] !== 0) continue;
      note[i]! *= named[i] === 1 ? levels.depth2.note : share;
    }
    for (let e = 0; e < model.edges; e += 1) if (hot[e] === 0) relation[e]! *= share;
    const own = model.nodeArea[chosen]!;
    for (let a = 0; a < area.length; a += 1) area[a] = a === own ? Math.min(1, share * 2) : share;
    if (hovered !== null && hovered >= 0 && hovered < n && forced[hovered] === 0)
      forced[hovered] = 1;
    return out;
  }

  const spotlight = state.spotlight && state.spotlight.size > 0 ? state.spotlight : null;
  if (spotlight) {
    // The set (and the relations among them) whole and named, by rank within the budget; the rest
    // recedes exactly as around a chosen note (a search's results light up in the graph).
    const share = contextShare(state.globe ?? false);
    for (let i = 0; i < n; i += 1) {
      if (spotlight.has(i)) named[i] = note[i]! > 0 ? 1 : 0;
      else {
        note[i]! *= share;
        named[i] = -1;
      }
    }
    for (let e = 0; e < model.edges; e += 1)
      if (!spotlight.has(model.edgeA[e]!) || !spotlight.has(model.edgeB[e]!)) relation[e]! *= share;
    const lit = new Set<number>();
    for (const i of spotlight) if (i >= 0 && i < n) lit.add(model.nodeArea[i]!);
    for (let a = 0; a < area.length; a += 1) if (!lit.has(a)) area[a] = share;
  } else if (focusArea !== null && focusArea >= 0 && focusArea < area.length) {
    for (let i = 0; i < n; i += 1)
      if (model.nodeArea[i] !== focusArea) note[i]! *= levels.focusArea.note;
    for (let e = 0; e < model.edges; e += 1) {
      const inside =
        (model.nodeArea[model.edgeA[e]!] === focusArea ? 1 : 0) +
        (model.nodeArea[model.edgeB[e]!] === focusArea ? 1 : 0);
      if (inside === 1) relation[e]! *= 0.35;
      else if (inside === 0) relation[e]! *= levels.focusArea.relation;
    }
    for (let a = 0; a < area.length; a += 1) if (a !== focusArea) area[a] = levels.focusArea.area;
  } else if (hintArea !== null && hintArea >= 0 && hintArea < area.length) {
    for (let i = 0; i < n; i += 1)
      if (model.nodeArea[i] !== hintArea) note[i]! *= levels.hintArea.note;
    for (let e = 0; e < model.edges; e += 1)
      if (
        model.nodeArea[model.edgeA[e]!] !== hintArea &&
        model.nodeArea[model.edgeB[e]!] !== hintArea
      )
        relation[e]! *= levels.hintArea.relation;
    for (let a = 0; a < area.length; a += 1) if (a !== hintArea) area[a] = levels.hintArea.area;
  }

  if (hovered !== null && hovered >= 0 && hovered < n && note[hovered]! > 0) {
    // A lighter selection: the note and its neighbours named, its relations in their kinds' hues.
    forced[hovered] = 2;
    for (let k = model.start[hovered]!; k < model.start[hovered + 1]!; k += 1) {
      const edge = model.via[k]!;
      if (relation[edge] === 0) continue;
      hot[edge] = 1;
      const other = model.neighbour[k]!;
      if (forced[other] === 0) forced[other] = 1;
    }
    for (let i = 0; i < n; i += 1) if (forced[i] === 0) note[i]! *= levels.hover.note;
    for (let e = 0; e < model.edges; e += 1)
      if (hot[e] === 0) relation[e]! *= levels.hover.relation;
    const own = model.nodeArea[hovered]!;
    for (let a = 0; a < area.length; a += 1) if (a !== own) area[a]! *= levels.hover.area;
  }
  return out;
}
