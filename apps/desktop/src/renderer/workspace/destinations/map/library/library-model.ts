import { formatObjectAddress, parseObjectAddress } from "@app/domain";
import type { Translator } from "@app/i18n";

import type {
  RelationsLibraryEdge,
  RelationsLibraryResult
} from "../../../../../shared/ipc-relations-library";
import type { SearchOmniItem } from "../../../../../shared/ipc-search";
import type {
  LivingArea,
  LivingCluster,
  LivingData,
  LivingEdge,
  LivingNode
} from "../../../../components/graph/living/types";
import { connectionCountParts } from "../../../../lib/connection-words";
import type { DialDirection } from "../../../../components/viz/dial/dial-model";
import { countPhrase, pluralize } from "../../../../components/viz/headline";
import { kindOrder, type RelationKind } from "../../../../components/viz/scales";

/**
 * The Grafo's whole-library views as data (F7, the owner's request of 2026-12-10): the answer of
 * `relations.library` turned into what the living graph draws (`LivingData`, by index) and what the
 * panel beside it says (the areas' key, the search, a chosen note's connections, the counts). Pure:
 * the same answer and words always give the same model, in the same order: areas by the notes they
 * hold (then id), the group of notes with no place last; clusters by area, then size, then id;
 * notes by cluster (the notes with no place last), then connections, then id; relations as the
 * read ranked them.
 *
 * The notes with no place are no ramo of the picture: the scene has them with no cluster (-1), so
 * its layout scatters them round the outside (a thin outer layer of the globe, a ring round the
 * plane) and no area of the scene holds them. Only the key keeps them a row of their own ("Sem
 * lugar"), the last of `areas`, one index past the scene's areas.
 */

/** The id of the group of notes with no place in the tree yet (no topic of the tree has it). */
export const noPlaceId = "no-place";

/** The words the model needs, already localized. */
export interface LibraryWords {
  /** A topic with no name yet. */
  unnamedTopic: string;
  /** A note with no title. */
  untitledNote: string;
  /** The group of notes with no place. */
  noPlace: string;
}

/** A row of the key of the areas ("Ramos"): swatch, name and notes drawn. */
export interface LibraryAreaRow {
  /**
   * Its index in the key: the same index in `data.areas` for a ramo; the group with no place is the
   * last row and has no area in the scene (`data.areas.length`).
   */
  index: number;
  /** The area's topic, or null for the group with no place. */
  topicId: string | null;
  title: string;
  /** `--graph-topic-<hue + 1>`, or null for the neutral group. */
  hue: number | null;
  /** Notes of the area drawn. */
  notes: number;
}

/** Where a note sits: its area and, below it, its own topic (absent when it sits on the area). */
export interface LibraryPlace {
  area: LibraryAreaRow;
  topic: { id: string; title: string } | null;
}

/** One connection of a chosen note, as its row in the panel says it. */
export interface LibraryConnection {
  /** The relation's id (the note page's relation of the same id carries its explanation). */
  id: string;
  /** Index into `data.edges`. */
  edge: number;
  /** Index into `data.nodes`: the note at the other end. */
  other: number;
  kind: RelationKind;
  suggested: boolean;
  /** Seen from the chosen note. */
  direction: DialDirection;
}

export interface LibraryCounts {
  /** Notes drawn. */
  notes: number;
  /** Relations drawn: decided ones and suggestions apart. */
  connections: number;
  suggestions: number;
  /** Areas drawn (the group with no place is not one). */
  areas: number;
  /** Notes drawn with no relation drawn. */
  orphans: number;
  /** Relations drawn per kind, suggestions included. */
  kinds: ReadonlyMap<RelationKind, number>;
  /** The library's, drawn or not. */
  noteTotal: number;
  relationTotal: number;
}

export interface LibraryModel {
  data: LivingData;
  /** The key of the areas, in `data.areas` order. */
  areas: readonly LibraryAreaRow[];
  /** A note's index by id. */
  byId: ReadonlyMap<string, number>;
  /** Each note's relations drawn (indices into `data.edges`). */
  incident: readonly (readonly number[])[];
  /** Each cluster's topic and its place under its area. */
  places: readonly LibraryPlace[];
  /** The place of a note with no place (no cluster), or null when every note has one. */
  noPlace: LibraryPlace | null;
  /** The notes with no place (indices), in `data.nodes` order. */
  unplaced: readonly number[];
  /** Each note's creation, in epoch milliseconds (null when the read says none). */
  created: readonly (number | null)[];
  /** Each note's source id, or null. */
  sources: readonly (string | null)[];
  /** The notes drawn under each topic of the tree, its subtopics' included (by topic id). */
  topicNotes: ReadonlyMap<string, readonly number[]>;
  /** The area of each topic of the tree that holds notes drawn (by topic id). */
  topicArea: ReadonlyMap<string, number>;
  counts: LibraryCounts;
  truncated: boolean;
}

/** Text as the search compares it: no accents, no case, one space between words. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

const byId = (left: { id: string }, right: { id: string }) =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

/** FNV-1a over a sequence of strings: a short, stable digest of the set drawn. */
function digest(parts: Iterable<string>): string {
  let hash = 0x811c9dc5;
  for (const part of parts) {
    for (let index = 0; index < part.length; index += 1) {
      hash ^= part.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x2c;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** 1: a to b; -1: b to a; 0: no arrow (a direction nobody gave, or a kind that reads both ways). */
function arrowOf(edge: RelationsLibraryEdge): -1 | 0 | 1 {
  return edge.direction === "lo_to_hi" ? 1 : edge.direction === "hi_to_lo" ? -1 : 0;
}

/** The model of one answer: what the scene draws and what the panel says, by index. */
export function buildLibraryModel(
  answer: RelationsLibraryResult,
  words: LibraryWords
): LibraryModel {
  const topics = new Map(answer.topics.map((topic) => [topic.id, topic]));
  const titleOf = (title: string) => (title.trim() === "" ? words.unnamedTopic : title);

  // Each note's own topic and its area; a note whose topic the tree does not list has no place.
  const placed = answer.notes.map((note) => {
    const topic = note.topicId === null ? undefined : topics.get(note.topicId);
    const area = topic ? topics.get(topic.areaId) : undefined;
    return { note, topic: topic && area ? topic : undefined, area };
  });

  // Areas: by the notes they hold here, then id; the group with no place last.
  const areaSize = new Map<string, number>();
  let unplaced = 0;
  for (const entry of placed) {
    if (entry.topic && entry.area)
      areaSize.set(entry.area.id, (areaSize.get(entry.area.id) ?? 0) + 1);
    else unplaced += 1;
  }
  const areaTopics = [...areaSize.keys()]
    .map((id) => topics.get(id)!)
    .sort((left, right) => areaSize.get(right.id)! - areaSize.get(left.id)! || byId(left, right));
  const areas: LibraryAreaRow[] = areaTopics.map((topic, index) => ({
    index,
    topicId: topic.id,
    title: titleOf(topic.title),
    hue: topic.hue,
    notes: areaSize.get(topic.id)!
  }));
  if (unplaced > 0)
    areas.push({
      index: areas.length,
      topicId: null,
      title: words.noPlace,
      hue: null,
      notes: unplaced
    });
  const areaIndex = new Map(areaTopics.map((topic, index) => [topic.id, index]));

  // Clusters: the topics that hold notes themselves (an area can be one), by area, size, then id.
  // A note with no place is in none.
  const clusterSize = new Map<string, number>();
  for (const entry of placed) {
    if (!entry.topic) continue;
    clusterSize.set(entry.topic.id, (clusterSize.get(entry.topic.id) ?? 0) + 1);
  }
  const clusterArea = (key: string) => areaIndex.get(topics.get(key)!.areaId)!;
  const clusterKeys = [...clusterSize.keys()].sort(
    (left, right) =>
      clusterArea(left) - clusterArea(right) ||
      clusterSize.get(right)! - clusterSize.get(left)! ||
      (left < right ? -1 : left > right ? 1 : 0)
  );
  const clusterIndex = new Map(clusterKeys.map((key, index) => [key, index]));
  const clusters: LivingCluster[] = clusterKeys.map((key) => ({
    id: key,
    label: titleOf(topics.get(key)!.title),
    area: clusterArea(key),
    size: clusterSize.get(key)!
  }));
  const places: LibraryPlace[] = clusterKeys.map((key) => {
    const area = areas[clusterArea(key)]!;
    const topic = topics.get(key)!;
    return {
      area,
      topic: topic.depth > 1 ? { id: topic.id, title: titleOf(topic.title) } : null
    };
  });
  const noPlace: LibraryPlace | null = unplaced > 0 ? { area: areas.at(-1)!, topic: null } : null;

  // Notes: by cluster (the ones with no place last), then connections, then id.
  const rank = (cluster: number) => (cluster < 0 ? clusterKeys.length : cluster);
  const ordered = placed
    .map((entry) => ({
      note: entry.note,
      cluster: entry.topic ? clusterIndex.get(entry.topic.id)! : -1
    }))
    .sort(
      (left, right) =>
        rank(left.cluster) - rank(right.cluster) ||
        right.note.degree - left.note.degree ||
        byId(left.note, right.note)
    );
  const nodes: LivingNode[] = ordered.map(({ note, cluster }) => ({
    id: note.id,
    label: note.title.trim() === "" ? words.untitledNote : note.title,
    cluster,
    degree: note.degree
  }));
  const index = new Map(nodes.map((node, at) => [node.id, at]));

  // Relations: as the read ranked them, both ends drawn.
  const edges: LivingEdge[] = [];
  const incident: number[][] = nodes.map(() => []);
  const kinds = new Map<RelationKind, number>();
  let suggestions = 0;
  for (const edge of answer.edges) {
    const a = index.get(edge.a);
    const b = index.get(edge.b);
    if (a === undefined || b === undefined || a === b) continue;
    const at = edges.length;
    edges.push({
      id: edge.id,
      a,
      b,
      kind: edge.stance,
      suggested: edge.suggested,
      arrow: arrowOf(edge)
    });
    incident[a]!.push(at);
    incident[b]!.push(at);
    kinds.set(edge.stance, (kinds.get(edge.stance) ?? 0) + 1);
    if (edge.suggested) suggestions += 1;
  }

  // The scene's areas are the ramos: the key's row with no place has none.
  const livingAreas: LivingArea[] = areas.flatMap((area) =>
    area.topicId === null ? [] : [{ id: area.topicId, label: area.title, hue: area.hue ?? -1 }]
  );
  const key = `${nodes.length}.${edges.length}.${digest([
    ...nodes.map((node) => node.id),
    ...edges.map((edge) => `${edge.id}:${edge.a}:${edge.b}`)
  ])}`;
  // Each topic's notes, its subtopics' included: a note counts under its topic and every parent.
  const notesInOrder = ordered.map((entry) => entry.note);
  const topicNotes = new Map<string, number[]>();
  const topicArea = new Map<string, number>();
  notesInOrder.forEach((note, at) => {
    let topic = note.topicId === null ? undefined : topics.get(note.topicId);
    const area = topic ? areaIndex.get(topic.areaId) : undefined;
    for (let guard = 0; topic && guard < 64; guard += 1) {
      const list = topicNotes.get(topic.id) ?? [];
      list.push(at);
      topicNotes.set(topic.id, list);
      if (area !== undefined) topicArea.set(topic.id, area);
      topic = topic.parentId === null ? undefined : topics.get(topic.parentId);
    }
  });
  const created = notesInOrder.map((note) => {
    const time = Date.parse(note.createdAt);
    return Number.isFinite(time) ? time : null;
  });
  return {
    data: { key, areas: livingAreas, clusters, nodes, edges },
    areas,
    byId: index,
    incident,
    places,
    noPlace,
    unplaced: nodes.flatMap((node, at) => (node.cluster < 0 ? [at] : [])),
    created,
    sources: notesInOrder.map((note) => note.sourceId),
    topicNotes,
    topicArea,
    counts: {
      notes: nodes.length,
      connections: edges.length - suggestions,
      suggestions,
      areas: areas.filter((area) => area.topicId !== null).length,
      orphans: incident.filter((list) => list.length === 0).length,
      kinds,
      noteTotal: answer.noteTotal,
      relationTotal: answer.relationTotal
    },
    truncated: answer.truncated
  };
}

/**
 * Whether a read again brought back the answer on screen. The lens then keeps the model it has, so
 * the scene, its layout, its camera and the choice stay as they are.
 */
export function sameLibraryAnswer(left: RelationsLibraryResult, right: RelationsLibraryResult) {
  if (
    left.noteTotal !== right.noteTotal ||
    left.relationTotal !== right.relationTotal ||
    left.truncated !== right.truncated ||
    left.topics.length !== right.topics.length ||
    left.notes.length !== right.notes.length ||
    left.edges.length !== right.edges.length
  )
    return false;
  const same = <T extends object>(a: readonly T[], b: readonly T[]) =>
    a.every((item, at) => {
      const other = b[at] as Record<string, unknown>;
      return Object.entries(item).every(([name, value]) => other[name] === value);
    });
  return (
    same(left.topics, right.topics) &&
    same(left.notes, right.notes) &&
    same(left.edges, right.edges)
  );
}

/** The place of a note: its area and its own topic. */
export function placeOf(model: LibraryModel, node: number): LibraryPlace {
  const cluster = model.data.nodes[node]!.cluster;
  return cluster < 0 ? model.noPlace! : model.places[cluster]!;
}

/** The area of a note, as an index into the key (`areas`): the group with no place is the last. */
export function areaOf(model: LibraryModel, node: number): number {
  return placeOf(model, node).area.index;
}

/** The connections of a note, by kind (the legend's order), then the other note's title, then id. */
export function connectionsOf(model: LibraryModel, node: number): LibraryConnection[] {
  const { nodes, edges } = model.data;
  const rows = (model.incident[node] ?? []).map((at): LibraryConnection => {
    const edge = edges[at]!;
    const other = edge.a === node ? edge.b : edge.a;
    const direction: DialDirection =
      edge.arrow === 0 ? "none" : (edge.arrow === 1) === (edge.a === node) ? "out" : "in";
    return {
      id: edge.id,
      edge: at,
      other,
      kind: edge.kind,
      suggested: edge.suggested,
      direction
    };
  });
  return rows.sort(
    (left, right) =>
      kindOrder.indexOf(left.kind) - kindOrder.indexOf(right.kind) ||
      nodes[left.other]!.label.localeCompare(nodes[right.other]!.label) ||
      (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

/** A note's connections in groups of one kind each, in the legend's order. */
export function connectionGroups(
  rows: readonly LibraryConnection[]
): { kind: RelationKind; rows: LibraryConnection[] }[] {
  const groups: { kind: RelationKind; rows: LibraryConnection[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.kind === row.kind) last.rows.push(row);
    else groups.push({ kind: row.kind, rows: [row] });
  }
  return groups;
}

/** The notes a note is joined to, once each, in the order its connections are listed. */
export function neighboursOf(model: LibraryModel, node: number): number[] {
  return [...new Set(connectionsOf(model, node).map((row) => row.other))];
}

/**
 * "19 conexões · 2 sugestões": a count line of the lens (the chosen note, the hover card), the
 * decided relations and the suggestions apart, the suggestions only when there are some.
 */
export function countLine(t: Translator, connections: number, suggestions: number): string {
  return connectionCountParts(t, connections, suggestions).join(" · ");
}

/** A note's relations drawn: decided ones and suggestions apart. */
export function noteCounts(
  model: LibraryModel,
  node: number
): { connections: number; suggestions: number } {
  let suggestions = 0;
  const incident = model.incident[node] ?? [];
  for (const at of incident) if (model.data.edges[at]!.suggested) suggestions += 1;
  return { connections: incident.length - suggestions, suggestions };
}

/** One row of "Ligações com outros ramos": another area and the relations between the two. */
export interface CrossAreaRow {
  /** Index into `data.areas`. */
  area: number;
  connections: number;
  suggestions: number;
}

/**
 * The links of an area with every other area: the relations drawn with one end in each, decided
 * ones and suggestions apart; the most first (all relations, then decided ones), then the key's order.
 */
export function crossAreaLinks(model: LibraryModel, area: number): CrossAreaRow[] {
  const rows = new Map<number, CrossAreaRow>();
  for (const edge of model.data.edges) {
    const a = areaOf(model, edge.a);
    const b = areaOf(model, edge.b);
    if (a === b || (a !== area && b !== area)) continue;
    const other = a === area ? b : a;
    const row = rows.get(other) ?? { area: other, connections: 0, suggestions: 0 };
    if (edge.suggested) row.suggestions += 1;
    else row.connections += 1;
    rows.set(other, row);
  }
  return [...rows.values()].sort(
    (left, right) =>
      right.connections + right.suggestions - (left.connections + left.suggestions) ||
      right.connections - left.connections ||
      left.area - right.area
  );
}

/**
 * The notes at either end of the relations drawn between two ramos (indices into `areas`): what a
 * row of "Ligações com outros ramos" holds up, both ramos' notes that take part, in `data.nodes` order.
 */
export function pairNotes(model: LibraryModel, first: number, second: number): number[] {
  if (first === second) return [];
  const found = new Set<number>();
  for (const edge of model.data.edges) {
    const a = areaOf(model, edge.a);
    const b = areaOf(model, edge.b);
    if ((a === first && b === second) || (a === second && b === first)) {
      found.add(edge.a);
      found.add(edge.b);
    }
  }
  return [...found].sort((left, right) => left - right);
}

/** A note that joins ramos: how many ramos other than its own it reaches, and by how many relations. */
export interface BridgeNote {
  node: number;
  /** Ramos other than its own reached by at least one of its relations (the group with no place is none). */
  areas: number;
  /** Those ramos (indices into `areas`), in the key's order. */
  reached: readonly number[];
  /** Its relations to notes of those ramos. */
  cross: number;
}

/**
 * "Pontes entre ramos": the notes with relations to `minAreas` or more ramos other than their own,
 * the ones that reach the most ramos first, then by relations across, then the most connected, then
 * by title.
 */
export function bridgeNotes(model: LibraryModel, minAreas: number): BridgeNote[] {
  const { nodes, edges } = model.data;
  const found: BridgeNote[] = [];
  nodes.forEach((_, node) => {
    const own = areaOf(model, node);
    const reached = new Set<number>();
    let cross = 0;
    for (const at of model.incident[node] ?? []) {
      const edge = edges[at]!;
      const area = areaOf(model, edge.a === node ? edge.b : edge.a);
      if (area === own || model.areas[area]!.topicId === null) continue;
      reached.add(area);
      cross += 1;
    }
    if (reached.size >= minAreas)
      found.push({
        node,
        areas: reached.size,
        reached: [...reached].sort((left, right) => left - right),
        cross
      });
  });
  return found.sort(
    (left, right) =>
      right.areas - left.areas ||
      right.cross - left.cross ||
      nodes[right.node]!.degree - nodes[left.node]!.degree ||
      nodes[left.node]!.label.localeCompare(nodes[right.node]!.label) ||
      left.node - right.node
  );
}

/** A row of a list of "Atalhos" that is no bridge: the note and its number (connections, suggestions, a date). */
export interface PresetRow {
  node: number;
  value: number;
}

/** "Mais conectadas": the `count` notes with the most relations drawn (at least one), then by title. */
export function hubNotes(model: LibraryModel, count: number): PresetRow[] {
  const { nodes } = model.data;
  return nodes
    .map((_, node) => ({ node, value: (model.incident[node] ?? []).length }))
    .filter((row) => row.value > 0)
    .sort(
      (left, right) =>
        right.value - left.value ||
        nodes[left.node]!.label.localeCompare(nodes[right.node]!.label) ||
        left.node - right.node
    )
    .slice(0, count);
}

/** "Com sugestões": the notes with a suggestion waiting, the most first, then by title. */
export function suggestedNotes(model: LibraryModel): PresetRow[] {
  const { nodes, edges } = model.data;
  const found: PresetRow[] = [];
  nodes.forEach((_, node) => {
    let value = 0;
    for (const at of model.incident[node] ?? []) if (edges[at]!.suggested) value += 1;
    if (value > 0) found.push({ node, value });
  });
  return found.sort(
    (left, right) =>
      right.value - left.value ||
      nodes[left.node]!.label.localeCompare(nodes[right.node]!.label) ||
      left.node - right.node
  );
}

/** "Novas": the notes made in the `days` before `now`, the newest first (`value` is when). */
export function recentNotes(model: LibraryModel, now: number, days: number): PresetRow[] {
  const since = now - days * 86_400_000;
  const found: PresetRow[] = [];
  model.created.forEach((time, node) => {
    if (time !== null && time >= since && time <= now) found.push({ node, value: time });
  });
  return found.sort((left, right) => right.value - left.value || left.node - right.node);
}

/** What narrows the notes drawn: a least count of connections, ramos hidden, a set to keep. */
export interface NoteFilter {
  /** Notes with fewer relations drawn leave the picture; 0 keeps them all. */
  minConnections: number;
  /** Areas (indices) whose notes leave the picture. */
  hiddenAreas: ReadonlySet<number>;
  /** Only these notes stay ("Só os resultados"); null keeps them all. */
  only: ReadonlySet<number> | null;
}

/**
 * The notes drawn under `filter`: the intersection of every narrowing that is on, or null when none
 * is (the scene then draws every note).
 */
export function visibleNotes(model: LibraryModel, filter: NoteFilter): Set<number> | null {
  const { minConnections, hiddenAreas, only } = filter;
  if (minConnections <= 0 && hiddenAreas.size === 0 && only === null) return null;
  const kept = new Set<number>();
  model.data.nodes.forEach((_, node) => {
    if (only !== null && !only.has(node)) return;
    if ((model.incident[node] ?? []).length < minConnections) return;
    if (hiddenAreas.size > 0 && hiddenAreas.has(areaOf(model, node))) return;
    kept.add(node);
  });
  return kept;
}

/** The "Atalhos": each a highlight in the picture and a list in the panel, one at a time. */
export type PresetKind = "bridges" | "hubs" | "orphans" | "suggested" | "recent";
export const presetKinds: readonly PresetKind[] = [
  "bridges",
  "hubs",
  "orphans",
  "suggested",
  "recent"
];

/** The filters the person set in the panel, as the panel shows and changes them. */
export interface FilterState {
  /** The relation kinds drawn; null draws every kind. */
  kinds: ReadonlySet<RelationKind> | null;
  suggested: boolean;
  /** "Só pontes entre ramos". */
  crossAreas: boolean;
  /** "Notas sem conexão" drawn. */
  orphans: boolean;
  /** "Conexões mínimas"; 0 is "Qualquer número". */
  minConnections: number;
}

export const restingFilters: FilterState = {
  kinds: null,
  suggested: true,
  crossAreas: false,
  orphans: true,
  minConnections: 0
};

/**
 * Settings that cannot do what they say together (the panel disables or explains them, and the
 * count of filters on and the status line's chips leave out what does nothing).
 */
export interface FilterConflicts {
  /** "Notas sem conexão" cannot apply: "Conexões mínimas" (1 or more) already leaves those notes out. */
  orphansCovered: boolean;
  /** "Só pontes entre ramos" has no pair to bridge: fewer than two ramos have notes in the picture. */
  noBridges: boolean;
  /** The preset "Sem conexão" holds up notes that are out of the picture. */
  orphanPresetHidden: boolean;
}

/** The conflicts of `filter` over the notes drawn (`visible`, null for all) and the preset on. */
export function filterConflicts(
  model: LibraryModel,
  filter: FilterState,
  visible: ReadonlySet<number> | null,
  preset: PresetKind | null
): FilterConflicts {
  const ramos = new Set<number>();
  model.data.nodes.forEach((node, at) => {
    if (node.cluster < 0 || (visible !== null && !visible.has(at))) return;
    ramos.add(areaOf(model, at));
  });
  const orphansCovered = filter.minConnections > 0;
  return {
    orphansCovered,
    noBridges: ramos.size < 2,
    orphanPresetHidden: preset === "orphans" && (orphansCovered || !filter.orphans)
  };
}

/** A filter the person turned on, as its chip in the status line names it. */
export type FilterId =
  "preset" | "hiddenAreas" | "kinds" | "suggested" | "crossAreas" | "minConnections" | "orphans";

/**
 * The filters that are on and do something, in the panel's order: the header's "N ativos" counts
 * them and the status line has one chip each. "Notas sem conexão" hidden while "Conexões mínimas"
 * already leaves those notes out does nothing more, so it is neither counted nor said.
 */
export function activeFilters(
  filter: FilterState,
  hiddenAreas: number,
  preset: PresetKind | null,
  conflicts: Pick<FilterConflicts, "orphansCovered">
): FilterId[] {
  const ids: FilterId[] = [];
  if (preset !== null) ids.push("preset");
  if (hiddenAreas > 0) ids.push("hiddenAreas");
  if (filter.kinds !== null) ids.push("kinds");
  if (!filter.suggested) ids.push("suggested");
  if (filter.crossAreas) ids.push("crossAreas");
  if (filter.minConnections > 0) ids.push("minConnections");
  if (!filter.orphans && !conflicts.orphansCovered) ids.push("orphans");
  return ids;
}

/** Why a note of the search's results is not in the picture, or `drawn` when it is. */
export type HitPlace = "drawn" | "filtered" | "hiddenArea" | "noPlace" | "cut";

/**
 * Where a note found by the search stands: drawn; left out by a filter (a ramo hidden, or another
 * narrowing); or not in the read at all (`cut` when the read was bounded, else `noPlace`).
 */
export function hitPlace(
  model: LibraryModel,
  node: number | null,
  shown: {
    visible: ReadonlySet<number> | null;
    hiddenAreas: ReadonlySet<number>;
    orphans: boolean;
  }
): HitPlace {
  if (node === null) return model.truncated ? "cut" : "noPlace";
  if (shown.hiddenAreas.has(areaOf(model, node))) return "hiddenArea";
  if (shown.visible !== null && !shown.visible.has(node)) return "filtered";
  if (!shown.orphans && (model.incident[node] ?? []).length === 0) return "filtered";
  return "drawn";
}

/** Text with no punctuation, accents or case, for telling whether one text only repeats another. */
function bareText(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Whether a summary only says the title again (punctuation, accents and case aside). */
export function repeatsTitle(summary: string, title: string): boolean {
  return bareText(summary) === bareText(title);
}

/** Whether a search's snippet says something its title does not (an excerpt of the title adds nothing). */
export function snippetAdds(snippet: string | null, title: string): boolean {
  if (snippet === null) return false;
  const said = bareText(snippet);
  return said !== "" && !bareText(title).includes(said);
}

/** The highest "Conexões mínimas" worth offering: the most relations a note has drawn, up to `cap`. */
export function minConnectionsMax(model: LibraryModel, cap: number): number {
  let most = 0;
  for (const list of model.incident) most = Math.max(most, list.length);
  return Math.max(1, Math.min(cap, most));
}

/** "Notas sem conexão": the notes drawn with no relation drawn, by ramo (the key's order), then title. */
export function orphanNotes(model: LibraryModel): number[] {
  const { nodes } = model.data;
  return nodes
    .map((_, node) => node)
    .filter((node) => (model.incident[node] ?? []).length === 0)
    .sort(
      (left, right) =>
        areaOf(model, left) - areaOf(model, right) ||
        nodes[left]!.label.localeCompare(nodes[right]!.label) ||
        left - right
    );
}

/** "1.240 notas · 3.410 conexões · 212 sugestões · 9 ramos": the card's headline. */
export function libraryHeadline(t: Translator, model: LibraryModel): string {
  const { counts } = model;
  return [
    countPhrase(t, "notes", counts.notes),
    countLine(t, counts.connections, counts.suggestions),
    pluralize(
      t,
      { one: "mapLibrary.count.areasOne", other: "mapLibrary.count.areasOther" },
      counts.areas
    )
  ].join(" · ");
}

/**
 * What the read left out, in words, or null when it drew the whole library: the notes when a note
 * was left out ("Mostrando as 6.000 notas mais conectadas de 8.412"), else the relations.
 */
export function truncationWords(t: Translator, model: LibraryModel): string | null {
  if (!model.truncated) return null;
  const { counts } = model;
  if (counts.noteTotal > counts.notes)
    return pluralize(
      t,
      { one: "mapLibrary.truncated.notesOne", other: "mapLibrary.truncated.notesOther" },
      counts.notes,
      { total: counts.noteTotal }
    );
  const drawn = counts.connections + counts.suggestions;
  return pluralize(
    t,
    { one: "mapLibrary.truncated.relationsOne", other: "mapLibrary.truncated.relationsOther" },
    drawn,
    { total: Math.max(counts.relationTotal, drawn) }
  );
}

/** One result of the app's search as the lens lists it: what it is, and what of it is drawn. */
export interface SearchHit {
  /** The object's address (what opens it). */
  address: string;
  kind: "note" | "topic" | "source";
  id: string;
  title: string;
  snippet: string | null;
  /** A note drawn: its index; null for a note out of the picture and for a topic or a source. */
  node: number | null;
  /** The notes drawn that it holds: a note itself, a topic's subtree, a source's notes. */
  notes: readonly number[];
  /** A topic's area (its ramo), when it holds notes drawn. */
  area: number | null;
}

/**
 * The search's answer as hits, once each (a passage counts for its source), in the answer's order:
 * the notes, the topics and the sources, each with the notes of the picture it holds.
 */
export function searchHits(model: LibraryModel, items: readonly SearchOmniItem[]): SearchHit[] {
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  let bySource: Map<string, number[]> | null = null;
  const sourceNotes = (id: string) => {
    if (!bySource) {
      bySource = new Map();
      model.sources.forEach((source, node) => {
        if (source === null) return;
        const list = bySource!.get(source) ?? [];
        list.push(node);
        bySource!.set(source, list);
      });
    }
    return bySource.get(id) ?? [];
  };
  for (const item of items) {
    const parsed = parseObjectAddress(item.address);
    if (!parsed) continue;
    const kind = parsed.kind;
    if (kind !== "note" && kind !== "topic" && kind !== "source") continue;
    const key = `${kind}:${parsed.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = kind === "note" ? (model.byId.get(parsed.id) ?? null) : null;
    hits.push({
      address: formatObjectAddress({ kind, id: parsed.id }),
      kind,
      id: parsed.id,
      title: item.title,
      snippet: item.snippet?.trim() ? item.snippet.trim() : null,
      node,
      notes:
        kind === "note"
          ? node === null
            ? []
            : [node]
          : kind === "topic"
            ? (model.topicNotes.get(parsed.id) ?? [])
            : sourceNotes(parsed.id),
      area: kind === "topic" ? (model.topicArea.get(parsed.id) ?? null) : null
    });
  }
  const order = { note: 0, topic: 1, source: 2 } as const;
  return hits
    .map((hit, at) => ({ hit, at }))
    .sort((left, right) => order[left.hit.kind] - order[right.hit.kind] || left.at - right.at)
    .map((entry) => entry.hit);
}
