import type { Translator } from "@app/i18n";

import { countPhrase, kindOrder, pluralize, type RelationKind } from "../../../../components/viz";
import { relationTypeView } from "../../../../lib/relation-stance";
import type { BranchDirection, BranchEdge, BranchModel, BranchNode } from "./branch-model";
import { directionFrom } from "./branch-model";

/**
 * The words the Grafo's branch scope says about itself (F6 D8, D17; design §4.2): its kicker, its
 * headline and standfirst filled from its own numbers (owner Q7: templates, no model), and the
 * lists its readout shows. Pure functions of the model and the translator, so the sentence is true
 * for the data the canvas, the table and the readout draw (A9).
 */

/** The notes that take part in a drawn relation: what "N notas" in the headline counts. */
export function connectedNotes(model: BranchModel): number {
  const ends = new Set<string>();
  for (const edge of model.edges) {
    ends.add(edge.a);
    ends.add(edge.b);
  }
  return ends.size;
}

export function suggestedCount(model: BranchModel): number {
  return model.edges.filter((edge) => edge.suggested).length;
}

/** "Grafo · ramo Fermentação", or "Grafo · fonte …": which graph this is. */
export function branchKicker(t: Translator, model: BranchModel): string {
  return t(
    model.scope.kind === "source" ? "mapRelations.kicker.source" : "mapRelations.kicker.branch",
    {
      values: { title: model.scopeTitle }
    }
  );
}

/** "9 conexões ligam 8 notas em 3 tópicos": the finding, from the numbers the drawing holds. */
export function branchHeadline(t: Translator, model: BranchModel): string {
  const connections = model.edges.length;
  const values = {
    connections: countPhrase(t, "connections", connections),
    notes: countPhrase(t, "notes", connectedNotes(model))
  };
  // A branch whose notes the tree has not placed (a source) names no topics.
  if (model.groups.length === 0)
    return pluralize(
      t,
      { one: "mapRelations.headline.plainOne", other: "mapRelations.headline.plainOther" },
      connections,
      values
    );
  return pluralize(
    t,
    { one: "mapRelations.headline.one", other: "mapRelations.headline.other" },
    connections,
    { ...values, topics: countPhrase(t, "topics", model.groups.length) }
  );
}

/** What a dashed line is, said once under the headline; nothing when no suggestion is drawn. */
export function branchStandfirst(t: Translator, model: BranchModel): string | undefined {
  const count = suggestedCount(model);
  if (count === 0) return undefined;
  return pluralize(
    t,
    { one: "mapRelations.standfirst.one", other: "mapRelations.standfirst.other" },
    count
  );
}

export interface KindTotal {
  kind: RelationKind;
  /** All the drawn relations of the kind, suggestions included. */
  count: number;
  suggested: number;
}

/** The drawn relations by kind, in the legend's order, only the kinds drawn. */
export function kindTotals(model: BranchModel): KindTotal[] {
  const totals = new Map<RelationKind, KindTotal>();
  for (const edge of model.edges) {
    const total = totals.get(edge.stance) ?? { kind: edge.stance, count: 0, suggested: 0 };
    total.count += 1;
    if (edge.suggested) total.suggested += 1;
    totals.set(edge.stance, total);
  }
  return kindOrder.flatMap((kind) => {
    const total = totals.get(kind);
    return total ? [total] : [];
  });
}

export interface NoteConnection {
  edge: BranchEdge;
  other: BranchNode;
  /** The relation seen from the note: the other note points at it ("in"), it points ("out"), or none given. */
  direction: "in" | "out" | "none";
  kind: RelationKind;
}

/** A note's drawn relations: by kind in the legend's order, then by the other note's title. */
export function noteConnections(model: BranchModel, noteId: string): NoteConnection[] {
  const notes = new Map(model.nodes.map((node) => [node.id, node]));
  const found: NoteConnection[] = [];
  for (const edge of model.edges) {
    if (edge.a !== noteId && edge.b !== noteId) continue;
    const other = notes.get(edge.a === noteId ? edge.b : edge.a);
    if (!other) continue;
    found.push({
      edge,
      other,
      direction: directionFrom(edge, noteId),
      kind: relationTypeView(edge.type).stance
    });
  }
  return found.sort(
    (a, b) =>
      kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
      a.other.title.localeCompare(b.other.title) ||
      (a.edge.id < b.edge.id ? -1 : 1)
  );
}

/** Whether a relation's direction reads from a subject to an object (De, then Para). */
export const isDirected = (direction: BranchDirection): boolean =>
  direction === "lo_to_hi" || direction === "hi_to_lo";
