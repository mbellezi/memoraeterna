// What the Atlas shows of a chosen note or topic (F7; the mockup the owner approved on 2026-11-20):
// a note's relations as rows and as arcs to the related notes that are on the map, a topic's
// neighbours as arcs between territories. Pure: it reads answers the lens already has
// (`objects.neighborhood`, `topics.page`) against the map's own index.
import type { ObjectNeighborhood, TopicPage } from "@app/domain";

import { relationBranchStance } from "../../../../../shared/ipc-relations-branch";
import type { TopicsAtlasTopic } from "../../../../../shared/ipc-topics-atlas";
import { relationTypeView, stances, type Stance } from "../../../../lib/relation-stance";
import type { AtlasIndex } from "./atlas-model";

export type AtlasSelection = { kind: "topic"; id: string } | { kind: "note"; id: string };

export interface NoteRelationRow {
  /** The relation's id. */
  id: string;
  noteId: string;
  title: string;
  type: string;
  stance: Stance;
  /** How it reads from the chosen note: toward the other note, from it, or with no direction. */
  arrow: "out" | "in" | "none";
  /** Nobody kept it yet. */
  suggested: boolean;
  /** The other note has a place on the map (an arc is drawn to it). */
  onMap: boolean;
}

/** The chosen note's own relations, in the answer's rank order (its related notes' order). */
export function noteRelationRows(
  neighborhood: ObjectNeighborhood,
  index: AtlasIndex
): NoteRelationRow[] {
  const focus = neighborhood.focus;
  const rank = new Map(neighborhood.nodes.map((node, at) => [node.id, at]));
  const titles = new Map(neighborhood.nodes.map((node) => [node.id, node.title]));
  const rows: NoteRelationRow[] = [];
  for (const edge of neighborhood.edges) {
    if (edge.lo !== focus && edge.hi !== focus) continue;
    const other = edge.lo === focus ? edge.hi : edge.lo;
    const forward =
      edge.direction === "lo_to_hi" ? edge.lo : edge.direction === "hi_to_lo" ? edge.hi : null;
    rows.push({
      id: edge.id,
      noteId: other,
      title: titles.get(other) ?? "",
      type: edge.type,
      stance: relationTypeView(edge.type).stance,
      arrow: forward === null ? "none" : forward === focus ? "out" : "in",
      suggested: edge.state === "suggested",
      onMap: index.notes.has(other)
    });
  }
  return rows.sort((a, b) => (rank.get(a.noteId) ?? 0) - (rank.get(b.noteId) ?? 0));
}

/** How many of the rows each stance has, in the legend's order. */
export function stanceCounts(
  rows: readonly { stance: Stance }[]
): { stance: Stance; count: number }[] {
  return stances.map((stance) => ({
    stance,
    count: rows.filter((row) => row.stance === stance).length
  }));
}

/** A topic page's connection counts by stored type, as the six stances of the legend. */
export function topicStanceCounts(page: TopicPage): { stance: Stance; count: number }[] {
  const totals = new Map<Stance, number>(stances.map((stance) => [stance, 0]));
  for (const [type, count] of Object.entries(page.relationStances)) {
    const stance = relationBranchStance(type);
    totals.set(stance, (totals.get(stance) ?? 0) + count);
  }
  return stances.map((stance) => ({ stance, count: totals.get(stance) ?? 0 }));
}

export interface TopicNeighbour {
  topic: TopicsAtlasTopic;
  count: number;
}

/** The neighbouring topics of a page that are on the map and connected, strongest first. */
export function topicNeighbours(page: TopicPage, index: AtlasIndex): TopicNeighbour[] {
  return page.relatedTopics
    .flatMap((related) => {
      const topic = index.byId.get(related.id);
      return topic && related.relationCount > 0 ? [{ topic, count: related.relationCount }] : [];
    })
    .sort((a, b) => b.count - a.count);
}

/** The path from a topic's area down to the topic itself. */
export function topicPath(index: AtlasIndex, topic: TopicsAtlasTopic): TopicsAtlasTopic[] {
  const path: TopicsAtlasTopic[] = [];
  for (let at: TopicsAtlasTopic | undefined = topic; at;) {
    path.unshift(at);
    at = at.parentId ? index.byId.get(at.parentId) : undefined;
  }
  return path;
}
