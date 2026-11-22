import {
  formatObjectAddress,
  parseObjectAddress,
  type ObjectKind,
  type ObjectRef,
  type ObjectResolved
} from "@app/domain";
import type { MessageKey } from "@app/i18n";

import { isSingular } from "../lib/plural";

/**
 * What an object link, its hover card and quick-look say about an object, as plain functions over
 * `objects.resolveMany`'s answer (design record §10): the counts that suit the kind, the place
 * above it, how its address is anchored, and the state the card or the sheet is in.
 */

/** The anchors that carry text of their own: the card shows that text as "Trecho". */
export function anchorsPassage(address: string): boolean {
  const anchor = parseObjectAddress(address)?.anchor;
  return anchor?.passage !== undefined || anchor?.span !== undefined;
}

/** A link into a relation: its card says where the other end sits ("Vai para <path>"). */
export function isRelationLink(address: string): boolean {
  return parseObjectAddress(address)?.anchor?.relation !== undefined;
}

/**
 * The relation a link into a note names (`memora://note/<id>#relation=<id>`): the card of such a
 * link is the relation's own, read from `objects.relationDetail`. A relation anchor on any other
 * kind (a source relation) keeps the generic card with its "Vai para" box.
 */
export function noteRelationOf(address: string): { noteId: string; relationId: string } | null {
  const parsed = parseObjectAddress(address);
  const relationId = parsed?.anchor?.relation;
  return parsed?.kind === "note" && relationId !== undefined
    ? { noteId: parsed.id, relationId }
    : null;
}

/** The address without its anchor: what the object itself is. */
export function objectOfAddress(address: string): string {
  const parsed = parseObjectAddress(address);
  return parsed ? formatObjectAddress({ kind: parsed.kind, id: parsed.id }) : address;
}

/** One count of the card's line: the message pair and the number. */
export interface PreviewCount {
  /** `preview.counts.<name>`; the line picks `.one` or `.other`. */
  name: "answers" | "items" | "notes" | "passages" | "sources" | "subtopics";
  count: number;
}

/**
 * The counts that suit the kind, in reading order, without the zeros that say nothing. A topic's
 * `notes` is `topic_stats.n`, the items placed under it (a source counts, a note still waiting for
 * its vector does not), so it is worded as items in the topic, never as an exact note count.
 */
export function previewCounts(item: Pick<ObjectResolved, "kind" | "counts">): PreviewCount[] {
  const counts = item.counts ?? {};
  const pick = (name: PreviewCount["name"], key: string): PreviewCount[] => {
    const value = counts[key];
    return value !== undefined && value > 0 ? [{ name, count: value }] : [];
  };
  switch (item.kind) {
    case "source":
      return [...pick("notes", "notes"), ...pick("passages", "passages")];
    case "note":
      return pick("sources", "sources");
    case "topic":
      return [...pick("items", "notes"), ...pick("subtopics", "children")];
    case "entity":
      return pick("notes", "notes");
    case "question":
      return pick("answers", "answers");
  }
}

/** The message key of one count (`one` or `other` by the locale's rule, `isSingular`). */
export function countKey(entry: PreviewCount, locale = "en"): MessageKey {
  const form = isSingular(locale, entry.count) ? "one" : "other";
  return `preview.counts.${entry.name}.${form}` as MessageKey;
}

/** The topics above an object, root first; an untitled one is `""` and the caller words it. */
export function placeOf(item: Pick<ObjectResolved, "path">): ObjectRef[] {
  return (item.path ?? []).filter((ref) => ref.kind === "topic");
}

/** What the card and the sheet are in. */
export type PreviewState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | { status: "ready"; item: ObjectResolved };

export type SurfaceState = "loading" | "empty" | "error" | "success";

/**
 * The four states of the surface (D1): loading until the read answers, error when it failed, empty
 * when there is nothing to show (no object at that address, or one with no text yet), else success.
 */
export function surfaceState(state: PreviewState): SurfaceState {
  switch (state.status) {
    case "loading":
      return "loading";
    case "error":
      return "error";
    case "missing":
      return "empty";
    case "ready":
      return state.item.preview.trim() === "" ? "empty" : "success";
  }
}

/** The title to show: the object's own, or the kind's word for an object with none yet. */
export function titleOf(item: Pick<ObjectResolved, "title">, fallback: string): string {
  return item.title.trim() === "" ? fallback : item.title;
}

export const kindWordKeys: Record<ObjectKind, MessageKey> = {
  source: "objects.kinds.source",
  note: "objects.kinds.note",
  topic: "objects.kinds.topic",
  question: "objects.kinds.question",
  entity: "objects.kinds.entity"
};

// ---------------------------------------------------------------------------------------------
// Where the card hangs (design record §10.1).

/** The sides of a box, in pixels of the viewport. */
export interface PlaceRect {
  left: number;
  right: number;
}

export interface CardPlacement {
  side: "left" | "right" | "top" | "bottom";
  /** The distance from the link's own edge to the card: past the text block the link is in. */
  sideOffset: number;
  /**
   * Which way the card runs from the link (`cardRun`): down from its top (the default, "start"),
   * or up from its foot ("end"), moved by `alignOffset` px along the link.
   */
  align?: "start" | "end";
  alignOffset?: number;
}

/** A box of the page, in pixels of the viewport. */
export interface PageRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The marker of a block that reaches into the margin a card hangs in (relation rows, Evidence). */
export const marginOccupiedAttribute = "data-occupies-margin";

/**
 * Which way a card in the margin runs so it covers nothing that sits in that margin (gate U2, the
 * interactions' first reading: run down from its link, the card fell over the suggestion rows and
 * their controls). Down from the link's top when that clears the first occupied block below; else
 * up from the link's foot when that clears the last occupied block above; else ending just above
 * the block below. Null is the default run.
 */
export function cardRun({
  link,
  span,
  occupied,
  height,
  gap
}: {
  link: { top: number; bottom: number };
  /** The columns the card takes: what lies outside them is not in its way. */
  span: { left: number; right: number };
  occupied: readonly PageRect[];
  height: number;
  gap: number;
}): Pick<CardPlacement, "align" | "alignOffset"> | null {
  const across = occupied.filter(
    (rect) => rect.bottom > rect.top && rect.right > span.left && rect.left < span.right
  );
  const floor = Math.min(
    Infinity,
    ...across.filter((rect) => rect.top >= link.bottom).map((rect) => rect.top)
  );
  const ceiling = Math.max(
    -Infinity,
    ...across.filter((rect) => rect.bottom <= link.top).map((rect) => rect.bottom)
  );
  if (link.top + height + gap <= floor) return null;
  if (link.bottom - height - gap >= ceiling) return { align: "end", alignOffset: 0 };
  // Neither run is clear: the card ends just above what is below, whose rows hold controls, and
  // covers the foot of what is above (Evidence's quotes are text) only as far as it must.
  return { align: "start", alignOffset: floor - gap - height - link.top };
}

/**
 * Where a card for a link in running text goes: in the free space beside the text block the link
 * belongs to (the note margin, or the side away from the reading column), never over the rest of
 * its sentence or the lines below. Right of the block when the margin holds the card, else left,
 * else no card. A link with no block around it hangs beside the link itself.
 */
export function cardPlacement({
  link,
  block,
  viewportWidth,
  cardWidth,
  gap,
  edge,
  prefer = "right"
}: {
  link: PlaceRect;
  block: PlaceRect | null;
  viewportWidth: number;
  cardWidth: number;
  gap: number;
  /** The least distance the card keeps from the window edge. */
  edge: number;
  prefer?: "left" | "right";
}): CardPlacement | null {
  const box = block ?? link;
  const right = {
    fits: viewportWidth - box.right - edge >= cardWidth + gap,
    placement: { side: "right", sideOffset: Math.max(0, box.right - link.right) + gap } as const
  };
  const left = {
    fits: box.left - edge >= cardWidth + gap,
    placement: { side: "left", sideOffset: Math.max(0, link.left - box.left) + gap } as const
  };
  const order = prefer === "left" ? [left, right] : [right, left];
  return order.find((candidate) => candidate.fits)?.placement ?? null;
}

/**
 * Where a card goes when no margin holds it (a narrow panel): below its link, or above it when
 * the room above is the larger (the primitive flips it the other way if it still collides). A card
 * is never absent for want of a margin.
 */
export function cardBeside({
  link,
  viewportHeight,
  gap
}: {
  link: { top: number; bottom: number };
  viewportHeight: number;
  gap: number;
}): CardPlacement {
  const side = link.top > viewportHeight - link.bottom ? "top" : "bottom";
  return { side, sideOffset: gap, align: "start", alignOffset: 0 };
}

/** The relation card is 24rem wide where the window allows, less when it does not. */
export const relationCardWidthRem = 24;
/** The least distance a card keeps from the window edge. */
export const cardEdgePx = 8;

/**
 * The relation card's box: its width, cut to the window when that is narrower, and the most height
 * it may take, `100vh - 120` as the design record caps it (the card scrolls inside).
 */
export function relationCardBox(
  viewport: { width: number; height: number },
  rootPx: number
): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(relationCardWidthRem * rootPx, viewport.width - 2 * cardEdgePx)),
    height: Math.max(0, viewport.height - 120)
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown: `[text](memora://<kind>/<uuid>[#anchor])` is an object link.

const idSource = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const anchorSource = `[a-z]+=${idSource}`;

/** The RegExp source of one object link in Markdown, for the renderer's inline splitter. */
export const markdownObjectLinkSource = String.raw`\[[^\]]+\]\(memora:\/\/(?:source|note|topic|question|entity)\/${idSource}(?:#${anchorSource}(?:&${anchorSource})*)?\)`;

const markdownObjectLink = new RegExp(`^\\[([^\\]]+)\\]\\((memora://[^)]+)\\)$`);

/**
 * The label and the canonical address of a Markdown object link, or null when the token is not one
 * or its address is not valid (the renderer then writes the label as plain text, never a dead link).
 */
export function parseMarkdownObjectLink(token: string): { label: string; address: string } | null {
  const match = markdownObjectLink.exec(token);
  const parsed = match?.[2] ? parseObjectAddress(match[2]) : null;
  if (!match?.[1] || !parsed) return null;
  return { label: match[1], address: formatObjectAddress(parsed) };
}
