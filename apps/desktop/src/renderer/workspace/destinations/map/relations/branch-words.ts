import type { Translator } from "@app/i18n";

import {
  countPhrase,
  formatCount,
  joinPhrases,
  kindOrder,
  pluralize,
  type RelationKind
} from "../../../../components/viz";
import { relationsBranchLimits } from "../../../../../shared/ipc-relations-branch";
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

/**
 * "166 conexões e 34 sugestões ligam 96 das 100 notas em 5 tópicos": the finding, from the numbers
 * the drawing holds (D1: a connection is decided, a suggestion is a suggestion, never one sum). A
 * branch the read drew only in part leads with what is shown instead ("As 400 notas mais ligadas de
 * 1.000: 809 conexões e 144 sugestões em 8 tópicos", D2, round 6 G5).
 */
export function branchHeadline(t: Translator, model: BranchModel): string {
  const suggested = suggestedCount(model);
  const decided = model.edges.length - suggested;
  const parts = [
    decided > 0 ? countPhrase(t, "connections", decided) : "",
    suggested > 0 ? countPhrase(t, "suggestions", suggested) : ""
  ].filter((part) => part !== "");
  const linked = connectedNotes(model);
  const topics = model.groups.filter((group) => !group.unplaced).length;
  // A read that was cut LEADS with what is shown (round 6, G5): "As 400 notas mais ligadas de 1.000: …",
  // naming the limit that applied, then the same counts; ", que ligam A delas" only when A is
  // smaller than the notes drawn. The subtitle keeps only the advice.
  if (model.capReason !== null) {
    const values = {
      drawn: formatCount(t.locale, model.nodes.length),
      total: formatCount(t.locale, model.totalNotes),
      limit: formatCount(t.locale, relationsBranchLimits.perTopicMax),
      connections: joinPhrases(t.locale, parts),
      topics: countPhrase(t, "topics", topics),
      // "que liga" / "que ligam": the verb agrees with the connections it follows.
      linked:
        linked < model.nodes.length
          ? pluralize(
              t,
              {
                one: "mapRelations.headline.capLinkedOne",
                other: "mapRelations.headline.capLinkedOther"
              },
              parts.length > 1 ? 2 : decided > 0 ? decided : suggested,
              { linked }
            )
          : ""
    };
    if (model.capReason === "both" && topics > 0)
      return t("mapRelations.headline.capBoth", { values });
    if (model.capReason === "perTopic" && topics > 0)
      return t("mapRelations.headline.capPerTopic", { values });
    return t(
      topics > 0 ? "mapRelations.headline.capGlobal" : "mapRelations.headline.capGlobalPlain",
      { values }
    );
  }
  const notes =
    linked < model.totalNotes
      ? t("mapRelations.headline.ofNotes", {
          values: {
            linked: formatCount(t.locale, linked),
            total: countPhrase(t, "notes", model.totalNotes)
          }
        })
      : countPhrase(t, "notes", linked);
  const values = { connections: joinPhrases(t.locale, parts), notes };
  // Two parts ("connections and suggestions") agree with the plural verb whatever their numbers.
  const governing = parts.length > 1 ? 2 : decided > 0 ? decided : suggested;
  // A branch whose notes the tree has not placed (a source) names no topics; "Sem tópico" is not one.
  if (topics === 0)
    return pluralize(
      t,
      { one: "mapRelations.headline.plainOne", other: "mapRelations.headline.plainOther" },
      governing,
      values
    );
  return pluralize(
    t,
    { one: "mapRelations.headline.one", other: "mapRelations.headline.other" },
    governing,
    { ...values, topics: countPhrase(t, "topics", topics) }
  );
}

/**
 * Under the headline, what the read left out, said truthfully (V4): the limit of the whole branch
 * (400 notes) or the limit for each topic (80), the numbers drawn and total; the read's relation cut
 * in its own words; nothing when the whole branch is drawn.
 */
export function branchCutNotice(t: Translator, model: BranchModel): string | undefined {
  if (model.capReason !== null)
    // The numbers are in the headline now; the line keeps the advice (round 6, G5).
    return t(
      model.capReason === "perTopic" ? "mapRelations.cap.perTopic" : "mapRelations.cap.global"
    );
  return model.truncated ? t("mapRelationsTable.notice.truncated") : undefined;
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
  /** The decided connections of the kind: the number the row prints (D1). */
  decided: number;
  /** Its suggestions, said beside it. */
  suggested: number;
}

/** The drawn relations by kind, in the legend's order, only the kinds drawn. */
export function kindTotals(model: BranchModel): KindTotal[] {
  const totals = new Map<RelationKind, KindTotal>();
  for (const edge of model.edges) {
    const total = totals.get(edge.stance) ?? { kind: edge.stance, decided: 0, suggested: 0 };
    if (edge.suggested) total.suggested += 1;
    else total.decided += 1;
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

export interface TopicSummary {
  id: string;
  title: string;
  notes: number;
  /** The relations with both ends in the topic. */
  inside: { decided: number; suggested: number };
  /** The relations with one end in it, by the other topic, most connected first. */
  links: {
    id: string;
    title: string;
    decided: number;
    suggested: number;
    /** By kind, the connections and the suggestions apart (D1): a kind with none of one says none of it. */
    byKind: { kind: RelationKind; decided: number; suggested: number }[];
  }[];
}

/** A topic read as the readout reads it: its notes, what stays inside it, and its links to each other topic by kind. */
export function topicSummary(model: BranchModel, topicId: string): TopicSummary | null {
  const group = model.groups.find((entry) => entry.id === topicId);
  if (!group) return null;
  const groupOf = new Map(model.nodes.map((node) => [node.id, node.groupId]));
  const titles = new Map(model.groups.map((entry) => [entry.id, entry.title]));
  const inside = { decided: 0, suggested: 0 };
  const links = new Map<
    string,
    {
      decided: number;
      suggested: number;
      kinds: Map<RelationKind, { decided: number; suggested: number }>;
    }
  >();
  for (const edge of model.edges) {
    const a = groupOf.get(edge.a) ?? null;
    const b = groupOf.get(edge.b) ?? null;
    if (a !== topicId && b !== topicId) continue;
    if (a === b) {
      if (edge.suggested) inside.suggested += 1;
      else inside.decided += 1;
      continue;
    }
    const other = (a === topicId ? b : a) ?? "";
    const link = links.get(other) ?? { decided: 0, suggested: 0, kinds: new Map() };
    if (edge.suggested) link.suggested += 1;
    else link.decided += 1;
    const kind = link.kinds.get(edge.stance) ?? { decided: 0, suggested: 0 };
    if (edge.suggested) kind.suggested += 1;
    else kind.decided += 1;
    link.kinds.set(edge.stance, kind);
    links.set(other, link);
  }
  return {
    id: group.id,
    title: group.title,
    notes: group.notes,
    inside,
    links: [...links.entries()]
      .map(([id, link]) => ({
        id,
        title: titles.get(id) ?? "",
        decided: link.decided,
        suggested: link.suggested,
        byKind: kindOrder.flatMap((kind) =>
          link.kinds.has(kind) ? [{ kind, ...link.kinds.get(kind)! }] : []
        )
      }))
      .sort(
        (a, b) =>
          b.decided - a.decided || b.suggested - a.suggested || a.title.localeCompare(b.title)
      )
  };
}

/**
 * Every note that holds a drawn relation in the order of the overview's "Notas mais ligadas": by
 * connections drawn, then by suggestions, then by title, then by id. The canvas names notes in this
 * order (round 7, H5), so the notes the list shows are the first the picture names.
 */
export function rankedNotes(
  model: BranchModel
): { node: BranchNode; decided: number; suggested: number }[] {
  const counts = new Map<string, { decided: number; suggested: number }>();
  for (const edge of model.edges)
    for (const id of [edge.a, edge.b]) {
      const entry = counts.get(id) ?? { decided: 0, suggested: 0 };
      if (edge.suggested) entry.suggested += 1;
      else entry.decided += 1;
      counts.set(id, entry);
    }
  return model.nodes
    .filter((node) => counts.has(node.id))
    .map((node) => ({ node, ...counts.get(node.id)! }))
    .sort(
      (a, b) =>
        b.decided - a.decided ||
        b.suggested - a.suggested ||
        (a.node.title < b.node.title ? -1 : a.node.title > b.node.title ? 1 : 0) ||
        (a.node.id < b.node.id ? -1 : 1)
    );
}

/**
 * The drill chip's accessible name: its visible text first, then the action (round 9, M5): "Tópicos ·
 * Prática · 29 notas, voltar aos tópicos", so a voice-control user who says what they read is understood.
 */
export function drillChipLabel(t: Translator, chip: string): string {
  const back = t("mapRelations.drill.back");
  return t("mapRelations.drill.chipLabel", {
    values: { chip, action: back.charAt(0).toLocaleLowerCase(t.locale) + back.slice(1) }
  });
}
