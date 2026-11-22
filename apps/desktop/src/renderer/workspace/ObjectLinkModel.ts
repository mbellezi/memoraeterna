import {
  formatObjectAddress,
  parseObjectAddress,
  type ObjectKind,
  type ObjectRef,
  type ObjectResolved,
  type RelationDetail,
  type RelationPassageRef
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { dateTime, timeOfDay } from "../lib/date-format";
import { isSingular } from "../lib/plural";
import { relationTypeView } from "../lib/relation-stance";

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
  side: "left" | "right";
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

// ---------------------------------------------------------------------------------------------
// The relation card (design record §10.1, F6 T218): everything it says is a plain function of one
// `objects.relationDetail` row, the note the link points at (the other end) and the clock.

/** The relation card is wider than the object card: it holds a sentence and two passages. */
export const relationCardWidthRem = 24;
/** The height the relation card is taken to have before it is drawn. */
export const relationCardHeightRem = 28;

/** What the card quotes is cut at a word, so no quote or title ends inside one. */
export const relationQuoteMax = 150;
export const relationExplanationMax = 220;
export const relationTitleMax = 140;

/**
 * `text` cut to at most `max` characters for display, never inside a word. A cut falls after the
 * last sentence that fits when that keeps at least two fifths of the room (no mark: what shows
 * ends cleanly); else at the last clause break ("; ", ": ", ", ") in the last 40 %, or the last
 * whole word, with "…" and without a dangling "o" or "de" before it. A text that fits is returned
 * as it is, its white space tidied.
 */
export function clipAtWord(text: string, max: number): string {
  const whole = text.replace(/\s+/gu, " ").trim();
  if (whole.length <= max) return whole;
  const head = whole.slice(0, max + 1);
  const sentence = [...head.matchAll(/[.!?…](?=\s)/gu)].at(-1);
  if (sentence && sentence.index + 1 >= max * 0.4) return head.slice(0, sentence.index + 1);
  const clause = [...head.matchAll(/[;:,—–](?=\s)/gu)].at(-1);
  const space = head.lastIndexOf(" ");
  const cut =
    clause && clause.index >= max * 0.6
      ? head.slice(0, clause.index)
      : space > 0
        ? head.slice(0, space)
        : head.slice(0, max);
  const trimmed = cut.replace(/[\s,;:.\-–—]+$/u, "").replace(/(?:\s\p{Ll}{1,2})+$/u, "");
  return `${trimmed === "" ? cut : trimmed}…`;
}

/** The two ends of a relation as the card reads them: this note's side and the other note's. */
export interface RelationEnds {
  thisId: string;
  /** "Trecho de lá": the passage the other note rests on. */
  there: RelationPassageRef | null;
  /** "Trecho daqui": the passage this note rests on. */
  here: RelationPassageRef | null;
}

/**
 * The ends of `detail` seen from the note the link points at (`otherId`); null when that note is no
 * end of the relation (the card then says the connection is not there, never another one's facts).
 */
export function relationEnds(
  detail: Pick<RelationDetail, "lo" | "hi" | "passages">,
  otherId: string
): RelationEnds | null {
  const other = otherId.toLowerCase();
  if (detail.lo.toLowerCase() === other)
    return { thisId: detail.hi, there: detail.passages.lo, here: detail.passages.hi };
  if (detail.hi.toLowerCase() === other)
    return { thisId: detail.lo, there: detail.passages.hi, here: detail.passages.lo };
  return null;
}

/** Where the relation points, seen from this note: the other note is its subject ("in") or its object. */
export type RelationWay = "in" | "out" | "none";

/**
 * The direction the card may state. Only a direction an owner or a decider gave (or a legacy row
 * was decided with) is one: a typer's guess is never stated (decision 31b, `directionShown`).
 */
export function relationWay(
  detail: Pick<RelationDetail, "lo" | "hi" | "direction" | "directionShown">,
  thisId: string
): RelationWay {
  if (!detail.directionShown) return "none";
  const subject =
    detail.direction === "lo_to_hi"
      ? detail.lo
      : detail.direction === "hi_to_lo"
        ? detail.hi
        : null;
  if (subject === null) return "none";
  return subject.toLowerCase() === thisId.toLowerCase() ? "out" : "in";
}

const nbsp = String.fromCharCode(0xa0);

/** What the direction sentence is made of: the translated template and what fills its tokens. */
export interface RelationSentence {
  /** The template with `{title}` (and `{subject}`, `{object}`, `{word}` for a linked pair). */
  template: string;
  /** The words a linked pair carries ("uma apoia a outra"), else null. */
  linked: string | null;
  /** True when the sentence names no direction: the pair is only linked. */
  undirected: boolean;
}

/**
 * The relation in words, from this note: one whole sentence per direction, its last word held to
 * the one before it ("{title} apoia esta nota"). A directed type nobody gave a direction to says
 * the notes are linked and how ("estão ligadas: uma apoia a outra"), never an arrow it was not given.
 */
export function relationSentence(t: Translator, type: string, way: RelationWay): RelationSentence {
  const view = relationTypeView(type);
  const hold = (template: string) => template.replace(/ ([^\s{}]+)$/u, `${nbsp}$1`);
  if (view.directed && way === "none")
    return {
      template: hold(t("notePage.card.undirected")),
      linked: t(view.linkedKey ?? view.verbKey),
      undirected: true
    };
  if (way === "in")
    return {
      template: hold(
        view.sentences.titleToThis
          ? t(view.sentences.titleToThis)
          : `{title} ${t(view.sentences.onThis)}`
      ),
      linked: null,
      undirected: false
    };
  return { template: hold(t(view.sentences.thisToTitle)), linked: null, undirected: false };
}

/** The decider's line before the confidence: who decided, or who suggested, in the owner's words. */
export function deciderKey(
  detail: Pick<RelationDetail, "decider" | "state" | "ownerVerdictAt">
): MessageKey {
  const suggested = detail.state === "suggested";
  // A relation the owner kept or removed is the owner's decision, whoever proposed it.
  if (detail.decider.kind === "owner" || (detail.ownerVerdictAt !== null && !suggested))
    return "objectLink.relation.decider.owner";
  const machine = detail.decider.kind === "model" || detail.decider.kind === "rule";
  if (suggested)
    return machine
      ? "objectLink.relation.decider.gardenerSuggested"
      : "objectLink.relation.decider.unknownSuggested";
  return machine ? "objectLink.relation.decider.gardener" : "objectLink.relation.decider.unknown";
}

/** Who wrote the stored explanation, and when: "Explicação escrita pela IA local · ontem, 23:14". */
export function explanationByline(
  t: Translator,
  writer: RelationDetail["writer"],
  now: Date
): string {
  if (writer === null) return t("objectLink.relation.explanation.stored");
  const when = writtenWhen(t, writer.writtenAt, now);
  const key: MessageKey =
    writer.kind === "local"
      ? "objectLink.relation.explanation.local"
      : writer.kind === "remote"
        ? "objectLink.relation.explanation.remote"
        : "objectLink.relation.explanation.owner";
  return t(key, { values: { when } });
}

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/**
 * "hoje, 23:14", "ontem, 23:14", else the app's one date ("3 nov, 23:14"; the year only when it is
 * not this one). Computed from `now` at render; nothing ticks it.
 */
export function writtenWhen(t: Translator, iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const days = Math.round((dayStart(now).getTime() - dayStart(at).getTime()) / 86_400_000);
  // A time never breaks from its "PM": its spaces are non-breaking.
  const time = timeOfDay(t.locale, at).replace(/\s/gu, nbsp);
  if (days === 0) return t("objectLink.relation.when.today", { values: { time } });
  if (days === 1) return t("objectLink.relation.when.yesterday", { values: { time } });
  return dateTime(t.locale, at, now);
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
