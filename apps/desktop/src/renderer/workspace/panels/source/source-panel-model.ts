import type { ObjectAnchor } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { connectionCountParts } from "../../../lib/connection-words";
import { shortDate, timeOfDay } from "../../../lib/date-format";
import type { PassageAnchor } from "../../../lib/object-navigation";

/**
 * The rules of the Source panel that need no renderer: which tab an address opens, the note rows
 * and where each note rests in the text, and the meta line under the title. Every function is pure;
 * `now` is the instant of the read, so nothing here ticks.
 */

export const sourceTabs = ["overview", "notes", "connections", "content", "details"] as const;
export type SourceTab = (typeof sourceTabs)[number];

/** The notes the Overview lists before "see all"; the Notes tab pages by `notesPageSize`. */
export const overviewNotes = 6;
export const notesPageSize = 30;

/** The Conexões tab lists this many relations, then "Mostrar mais", as the Notes tab does. */
export const connectionsPageSize = 30;

/**
 * The work a part of a source belongs to (a paper imported in divisions): the root of its
 * breadcrumbs (root first, the source itself last). Null for a source that is a whole work. The
 * tree lists the work, so the header and Recentes name a part with it (gate U2, 11-17).
 */
export function workTitleOf(
  detail: Pick<SourceDetail, "breadcrumbs" | "parentSourceItemId">
): string | null {
  if (detail.parentSourceItemId === null || detail.breadcrumbs.length < 2) return null;
  const work = detail.breadcrumbs[0]!.title.trim();
  return work === "" ? null : work;
}

/** A source as a list names it: a part follows its work ("<work> › <part>"). */
export function sourceListName(
  detail: Pick<SourceDetail, "breadcrumbs" | "parentSourceItemId" | "title">
): string {
  const work = workTitleOf(detail);
  return work ? `${work} › ${detail.title}` : detail.title;
}

/** The relations the Conexões tab lists, split as its heading counts them: a kept one is applied. */
export function relationCounts(relations: SourceDetail["relations"]): {
  applied: number;
  suggested: number;
} {
  const suggested = relations.filter((relation) => relation.state === "suggested").length;
  return { applied: relations.length - suggested, suggested };
}

/**
 * The Conexões tab's own count: the kept connections, with the suggestions after it in the app's
 * one wording (`connectionCountParts`): "Conexões 0 · 235 sugestões", so the tab never reads a
 * suggestion as a connection.
 */
export function connectionsTabCount(
  t: Translator,
  relations: SourceDetail["relations"]
): { count: string; aside?: string } {
  const { applied, suggested } = relationCounts(relations);
  const count = new Intl.NumberFormat(t.locale).format(applied);
  const aside = connectionCountParts(t, applied, suggested)[1];
  return aside === undefined ? { count } : { count, aside };
}

/** A note that arrived this recently, while the source is still being made, is "agora mesmo". */
export const freshNoteMs = 2 * 60_000;

/**
 * The tab an address opens (design record 6.2, D10): a relation anchor opens Connections, a passage
 * or a span opens Content, anything else the Overview.
 */
export function tabForAnchor(anchor: ObjectAnchor | undefined): SourceTab {
  if (anchor?.relation) return "connections";
  if (anchor?.passage || anchor?.span) return "content";
  return "overview";
}

/** The passage an address asks to show, or null. A span alone finds its chunk through the span. */
export function passageOf(anchor: ObjectAnchor | undefined): PassageAnchor | null {
  if (!anchor?.passage && !anchor?.span) return null;
  return { chunkId: anchor.passage ?? null, sourceSpanId: anchor.span ?? null, documentId: null };
}

/**
 * Where a note rests in the text: the section (the heading the passage sits under) when the text
 * has sections, else a page when the passage has one, else the passage's number.
 */
export type NoteSection =
  | { kind: "heading"; title: string }
  | { kind: "page"; page: number }
  | { kind: "passage"; index: number };

export interface NoteRow {
  id: string;
  /** `memora://note/<id>`: what a click opens beside the panel. */
  address: string;
  title: string;
  createdAt: string;
  section: NoteSection | null;
  /** Arrived within `freshNoteMs` of the read while the source was still being made. */
  fresh: boolean;
}

interface Heading {
  offset: number;
  level: number;
  title: string;
}

/** The ATX headings of a Markdown text with their offsets, fenced code left out. */
function headingsOf(markdown: string): Heading[] {
  const found: Heading[] = [];
  let offset = 0;
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s{0,3}(```|~~~)/u.test(line)) fenced = !fenced;
    else if (!fenced) {
      const match = /^\s{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/u.exec(line);
      if (match) found.push({ offset, level: match[1]!.length, title: match[2]!.trim() });
    }
    offset += line.length + 1;
  }
  return found;
}

/**
 * The headings that divide a document into sections: those of the shallowest level that occurs at
 * least twice (one title heading divides nothing), the rule the ruler's own sections follow.
 */
function sectionHeadings(markdown: string): Heading[] {
  const all = headingsOf(markdown);
  const counts = new Map<number, number>();
  for (const heading of all) counts.set(heading.level, (counts.get(heading.level) ?? 0) + 1);
  const level = [...counts]
    .filter(([, count]) => count >= 2)
    .map(([value]) => value)
    .sort((left, right) => left - right)[0];
  return level === undefined ? [] : all.filter((heading) => heading.level === level);
}

function sectionOf(
  detail: SourceDetail,
  headings: ReadonlyMap<string, Heading[]>,
  note: SourceDetail["atomicNotes"][number],
  parts: ReadonlyMap<string, string>
): NoteSection | null {
  const chunkId = note.evidenceChunkId;
  // A note of a part (a division of a paper, a chapter of a book) rests in the part's own text,
  // which the source's read does not carry: the part is its section.
  const part = note.sourceItemId === detail.id ? undefined : parts.get(note.sourceItemId);
  if (part) return { kind: "heading", title: part };
  for (const document of detail.documents) {
    const chunk = document.chunks.find((candidate) => candidate.id === chunkId);
    if (!chunk) continue;
    if (chunk.startOffset !== null) {
      let under: Heading | undefined;
      for (const heading of headings.get(document.id) ?? [])
        if (heading.offset <= chunk.startOffset) under = heading;
      if (under) return { kind: "heading", title: under.title };
    }
    return chunk.page
      ? { kind: "page", page: chunk.page }
      : { kind: "passage", index: chunk.chunkIndex + 1 };
  }
  return null;
}

/** The note's section as words ("seção Medellín", "p. 7", "trecho 3"). */
export function sectionWords(section: NoteSection, t: Translator): string {
  return section.kind === "heading"
    ? t("sourcePage.notes.section", { values: { name: section.title } })
    : section.kind === "page"
      ? t("sourcePage.notes.page", { values: { page: section.page } })
      : t("sourcePage.notes.passage", { values: { index: section.index } });
}

/** The parts of the source its notes rest on (a note made from a division of a paper). */
export function noteParts(detail: SourceDetail): string[] {
  return [
    ...new Set(
      detail.atomicNotes
        .map((note) => note.sourceItemId)
        .filter((sourceItemId) => sourceItemId !== detail.id)
    )
  ];
}

/**
 * The source's notes, newest first (the order the design lists them while they arrive): its own
 * and its parts', the notes its strip counts. Main already chose them (the current notes made from
 * the source's tree, `listedOnSourcePage`), so every note of the detail is a row and the list's
 * length is the strip's number. `parts` names the parts (by id) a note may rest on.
 */
export function noteRows(
  detail: SourceDetail,
  now: number,
  generating: boolean,
  parts: ReadonlyMap<string, string> = new Map()
): NoteRow[] {
  const headings = new Map(
    detail.documents.map((document) => [document.id, sectionHeadings(document.canonicalMarkdown)])
  );
  return detail.atomicNotes
    .map((note) => ({
      id: note.id,
      address: `memora://note/${note.id}`,
      title: note.title,
      createdAt: note.createdAt,
      section: sectionOf(detail, headings, note, parts),
      fresh: generating && now - Date.parse(note.createdAt) <= freshNoteMs
    }))
    .sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) || left.id.localeCompare(right.id)
    );
}

// ---------------------------------------------------------------------------
// The meta line

const descriptorOf = (detail: SourceDetail): Record<string, unknown> => {
  const descriptor = detail.metadata.descriptor;
  return descriptor && typeof descriptor === "object"
    ? (descriptor as Record<string, unknown>)
    : {};
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : typeof value === "number"
      ? String(value)
      : null;

/** The creators' names, as the descriptor holds them. */
function creatorNames(descriptor: Record<string, unknown>): string[] {
  const creators = descriptor.creators;
  if (!Array.isArray(creators)) return [];
  return creators
    .map((creator) =>
      typeof creator === "string"
        ? creator
        : creator && typeof creator === "object" && "name" in creator
          ? String((creator as { name: unknown }).name)
          : ""
    )
    .filter((name) => name.trim() !== "");
}

/** "A e B", "A, B e C", or "A et al." from the fourth name on; a list formatter owns the "e". */
export function creatorsText(names: readonly string[], locale: string, t: Translator): string {
  if (names.length === 0) return "";
  if (names.length > 3) return t("sourcePage.meta.etAl", { values: { name: names[0] ?? "" } });
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/** The year of a source: the descriptor's `year`, else the first four digits of its publication date. */
function yearOf(descriptor: Record<string, unknown>): string | null {
  const year = text(descriptor.year);
  if (year) return year;
  const date = text(descriptor.publicationDate);
  const match = date ? /^\d{4}/u.exec(date) : null;
  return match ? match[0] : null;
}

/** When the source was added: its oldest stored version. */
export function addedAt(detail: SourceDetail): string | null {
  const times = detail.history.map((entry) => Date.parse(entry.createdAt)).filter(Number.isFinite);
  return times.length === 0 ? null : new Date(Math.min(...times)).toISOString();
}

const sameLocalDay = (left: number, right: number) =>
  new Date(left).toDateString() === new Date(right).toDateString();

/** "adicionada hoje, 09:12", "adicionada ontem, 18:40" or "adicionada em 3 nov". */
export function addedWords(iso: string, now: number, locale: string, t: Translator): string {
  const when = Date.parse(iso);
  const time = timeOfDay(locale, new Date(when));
  if (sameLocalDay(when, now)) return t("sourcePage.meta.addedToday", { values: { time } });
  if (sameLocalDay(when, now - 24 * 3_600_000))
    return t("sourcePage.meta.addedYesterday", { values: { time } });
  // The app's one date ("12 nov"; the year only for another year), as the note and the topic say it.
  const date = shortDate(locale, new Date(when), new Date(now));
  return t("sourcePage.meta.addedOn", { values: { date } });
}

/**
 * The meta line's items, in the design's order: the type, who wrote it (and the year), where it was
 * published, how long it is, when it was added. An item with no data is left out, never guessed.
 */
export function metaItems(detail: SourceDetail, now: number, t: Translator): string[] {
  const descriptor = descriptorOf(detail);
  const items: string[] = [t(`sourcePage.types.${detail.type}` as MessageKey)];
  const who = creatorsText(creatorNames(descriptor), t.locale, t);
  const year = yearOf(descriptor);
  if (who) items.push(year ? `${who} (${year})` : who);
  else if (year) items.push(year);
  const venue = text(descriptor.venue) ?? text(descriptor.siteName) ?? text(descriptor.channel);
  const volume = text(descriptor.volume);
  if (venue)
    items.push(volume ? t("sourcePage.meta.volume", { values: { venue, volume } }) : venue);
  const pages = Number(descriptor.pageCount);
  if (Number.isInteger(pages) && pages > 0)
    items.push(
      t(pages === 1 ? "sourcePage.meta.pagesOne" : "sourcePage.meta.pages", {
        values: { count: pages }
      })
    );
  const added = addedAt(detail);
  if (added) items.push(addedWords(added, now, t.locale, t));
  return items;
}

/** The pieces of a sentence around one token (`{link}` or `{key}`): the text before, the text after. */
export function splitSentence(sentence: string, token: string): [string, string] | null {
  const at = sentence.indexOf(token);
  return at < 0 ? null : [sentence.slice(0, at), sentence.slice(at + token.length)];
}
