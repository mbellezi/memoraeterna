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

export const sourceTabs = [
  "parts",
  "overview",
  "notes",
  "connections",
  "content",
  "details"
] as const;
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
 * or a span opens Content, anything else the Overview, and a container (a book, an issue, a paper)
 * its parts, "Capítulos" (D47 "The workbench").
 */
export function tabForAnchor(anchor: ObjectAnchor | undefined, container = false): SourceTab {
  if (anchor?.relation) return "connections";
  if (anchor?.passage || anchor?.span) return "content";
  return container ? "parts" : "overview";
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
  /**
   * The newest note, arrived within `freshNoteMs` of the read while the source was still being
   * made; no other row is fresh.
   */
  fresh: boolean;
  /**
   * A note of the previous text (MNOTES): the superseded text it cites, when that version was
   * saved, and the source that text belongs to (the source itself, or one of its parts).
   */
  cited?: { documentId: string; at: string; sourceItemId: string };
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
  const rows = detail.atomicNotes
    .map((note) => ({
      id: note.id,
      address: `memora://note/${note.id}`,
      title: note.title,
      createdAt: note.createdAt,
      section: sectionOf(detail, headings, note, parts),
      fresh: false
    }))
    .sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) || left.id.localeCompare(right.id)
    );
  // Only the newest row carries the new-dot (eighth reading: every visible row said "agora mesmo").
  const [newest] = rows;
  if (newest) newest.fresh = generating && now - Date.parse(newest.createdAt) <= freshNoteMs;
  return rows;
}

/**
 * The notes the person edited or approved that an update left with the previous text (T241,
 * MNOTES): kept, out of Ask and search, listed apart. The source detail carries them as its
 * optional `previousVersionNotes` (`sourceDetailSchema`: each row a note as `atomicNotes` holds it,
 * plus `citedVersionAt`, when the text version it cites was saved, and `citedDocumentId`, that
 * version's document). A row carries the meta a current note's does when it can be read (P4): its
 * part, or its section in the cited version when `detail.documents` still lists that version's
 * document (its headings are read from its Markdown); when it does not, the row names no section
 * rather than one of the current text's.
 */
export function previousNoteRows(
  detail: SourceDetail,
  parts: ReadonlyMap<string, string> = new Map()
): {
  rows: NoteRow[];
} {
  // V8: the date the group's line names is the newest of THIS source's own versions the page can
  // open (`PreviousNotes`), never one a part's row cites: no date is chosen here over all rows.
  const rows: NoteRow[] = [];
  for (const note of detail.previousVersionNotes ?? []) {
    rows.push({
      id: note.id,
      address: `memora://note/${note.id}`,
      title: note.title,
      createdAt: note.createdAt,
      // The section is the previous text's: the current headings would name the wrong one.
      section: previousSection(detail, note, parts),
      fresh: false,
      cited: {
        documentId: note.citedDocumentId,
        at: note.citedVersionAt,
        sourceItemId: note.sourceItemId
      }
    });
  }
  rows.sort(
    (left, right) =>
      (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0) ||
      left.id.localeCompare(right.id)
  );
  return { rows };
}

/**
 * What "Atualizar notas" does to the source's current notes (T243), counted as main does it. The
 * update is a reingestion of this source alone (`scope: "source_only"`) under
 * `preserve_reviewed_archive_pending`: in the transaction that makes the new notes current,
 * `atomicNoteRepository.replaceGeneratedForSource` archives every note made from this source (not
 * its parts) that automation may still change (`ownership = 'source'`, active or pending review,
 * not human-protected); approved and human-protected notes are never archived and stay on the
 * replaced text, where `listPreviousVersionNotes` lists them as "Notas do texto anterior".
 */
export function notesUpdateCounts(detail: SourceDetail): {
  archived: number;
  kept: number;
  others: number;
} {
  let archived = 0;
  let kept = 0;
  for (const note of detail.atomicNotes) {
    if (note.sourceItemId !== detail.id) continue;
    if (note.status === "rejected" || note.status === "archived") continue;
    if (note.status === "approved" || note.humanProtected) kept += 1;
    // `ownership` defaults to "source" in the read's schema: only a knowledge-owned note stays.
    else if (note.ownership !== "knowledge") archived += 1;
  }
  // T243: every other note the tab counts (a part's: the update is `source_only`; one the knowledge
  // owns; one already archived or rejected) is left as it is, so the groups add up to the tab's count.
  return { archived, kept, others: detail.atomicNotes.length - archived - kept };
}

/** A previous note's section: its part, or its place in the cited version's own text, else none. */
function previousSection(
  detail: SourceDetail,
  note: NonNullable<SourceDetail["previousVersionNotes"]>[number],
  parts: ReadonlyMap<string, string>
): NoteSection | null {
  const cited = detail.documents.find((document) => document.id === note.citedDocumentId);
  // A note of a part rests in the part's own text: `sectionOf` names the part.
  return sectionOf(
    { ...detail, documents: cited ? [cited] : [] },
    new Map(cited ? [[cited.id, sectionHeadings(cited.canonicalMarkdown)]] : []),
    note,
    parts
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

// ---------------------------------------------------------------------------
// Deleting the source

/**
 * What the confirmation counts, from the source as the panel read it. The notes are the ones the
 * deletion removes that the page lists: the source's own (`sourceItemId` is this source, and not
 * one written from a person's question, which belongs to the knowledge and stays), current and not
 * rejected, which is what the Notes tab lists. Earlier versions of a note go with it but the page
 * never lists them, so they are not named. A connection counts only when one of its ends is a note
 * that goes: the page also reads the connections of question notes, which stay with them.
 */
export interface DeletePlan {
  title: string;
  notes: number;
  /** Of `notes`, the ones a person edited: they are the person's work and go as well. */
  editedNotes: number;
  /** Notes from the person's questions that cite this source and stay, evidence included. */
  keptNotes: number;
  passages: number;
  /** The kept or applied connections of the notes that go, counted apart from the suggestions. */
  connections: number;
  /** The suggestions waiting on the notes that go (the Conexões tab counts them apart too). */
  suggestions: number;
  /** A run is making notes right now: the deletion stops it. */
  generating: boolean;
}

/**
 * The source's current text. After a text edit the detail still carries the replaced text, whose
 * history row is not current, until the update run makes the new one consultable (MNOTES): its
 * passages stay resolvable for a citation, but the page reads and counts only the current text.
 */
export function currentDocuments(detail: SourceDetail): SourceDetail["documents"] {
  const replaced = new Set(detail.history.filter((item) => !item.isCurrent).map((item) => item.id));
  return detail.documents.filter((document) => !replaced.has(document.id));
}

export function deletePlan(detail: SourceDetail, generating: boolean): DeletePlan {
  // The detail lists the notes of the source's tree (its own and its parts', the Notes tab's rows):
  // the parts go with the source, so their notes are counted with its own.
  const owned = detail.atomicNotes.filter(
    (note) =>
      note.ownership !== "knowledge" &&
      note.supersessionStatus === "current" &&
      note.status !== "rejected"
  );
  // Every source-owned note of the tree goes, earlier versions included: a relation of one of
  // them goes by cascade, whatever its status.
  const going = new Set(
    detail.atomicNotes.filter((note) => note.ownership !== "knowledge").map((note) => note.id)
  );
  // Connections and suggestions are counted apart, as the Conexões tab behind the dialog counts
  // them (gate U2, the interactions' first reading: "2 conexões" over "Conexões 1 · 1 sugestão").
  const { applied, suggested } = relationCounts(
    detail.relations.filter(
      (relation) => going.has(relation.sourceAtomicNoteId) || going.has(relation.targetAtomicNoteId)
    )
  );
  return {
    title: detail.title,
    notes: owned.length,
    editedNotes: owned.filter((note) => note.humanProtected).length,
    keptNotes: detail.atomicNotes.filter(
      (note) => note.ownership === "knowledge" && note.supersessionStatus === "current"
    ).length,
    // What the deletion really removes: every text's passages, a replaced one's included.
    passages: detail.documents.reduce((total, document) => total + document.chunks.length, 0),
    connections: applied,
    suggestions: suggested,
    generating
  };
}

/** The parts inside the source (a book's chapters), counted when the confirmation opens. */
export type PartsRead =
  { status: "loading" } | { status: "ready"; children: number } | { status: "error" };

/**
 * Whether "Excluir fonte…" can be chosen now. A deletion in flight or a request to make notes that
 * has not been answered yet would race it, so the item waits, with its reason, until they end.
 */
export type DeleteAvailability = { enabled: true } | { enabled: false; reason: "busy" };

export function deleteAvailability(input: {
  deleting: boolean;
  starting: boolean;
}): DeleteAvailability {
  return input.deleting || input.starting ? { enabled: false, reason: "busy" } : { enabled: true };
}

export interface DeleteLine {
  id: "notes" | "edited" | "none" | "passages" | "connections" | "parts" | "files" | "running";
  text: string;
  /** The parts are still being counted: the line is drawn as a skeleton and read as `text`. */
  counting?: true;
}

/** "N notas feitas a partir dela": the one form or the many form, by the count. */
const counted = (t: Translator, count: number, one: MessageKey, many: MessageKey): string =>
  t(count === 1 ? one : many, { values: { count } });

/** Nothing was made from the source yet and it has no parts: the "empty" confirmation. */
export function nothingMade(plan: DeletePlan, parts: PartsRead): boolean {
  return (
    plan.notes === 0 &&
    plan.connections === 0 &&
    plan.suggestions === 0 &&
    parts.status === "ready" &&
    parts.children === 0
  );
}

/** What goes with the source, one line each, in the order a person would look for it. */
export function goesLines(plan: DeletePlan, parts: PartsRead, t: Translator): DeleteLine[] {
  const lines: DeleteLine[] = [];
  if (nothingMade(plan, parts)) lines.push({ id: "none", text: t("sourcePage.delete.goes.none") });
  if (plan.notes > 0) {
    lines.push({
      id: "notes",
      text: counted(
        t,
        plan.notes,
        "sourcePage.delete.goes.notesOne",
        "sourcePage.delete.goes.notes"
      )
    });
    if (plan.editedNotes > 0)
      lines.push({
        id: "edited",
        text: counted(
          t,
          plan.editedNotes,
          "sourcePage.delete.goes.editedOne",
          "sourcePage.delete.goes.edited"
        )
      });
  }
  if (plan.passages > 0)
    lines.push({
      id: "passages",
      text: counted(
        t,
        plan.passages,
        "sourcePage.delete.goes.passagesOne",
        "sourcePage.delete.goes.passages"
      )
    });
  if (plan.connections > 0 || plan.suggestions > 0) {
    // "1 conexão · 1 sugestão entre as notas dela e outras notas", in the app's one wording; a
    // part that is 0 is left out.
    const counts = connectionCountParts(t, plan.connections, plan.suggestions);
    if (plan.connections === 0) counts.shift();
    lines.push({
      id: "connections",
      text: t("sourcePage.delete.goes.links", { values: { counts: counts.join(" · ") } })
    });
  }
  if (parts.status === "loading")
    lines.push({ id: "parts", text: t("sourcePage.delete.goes.partsCounting"), counting: true });
  else if (parts.status === "error")
    lines.push({ id: "parts", text: t("sourcePage.delete.goes.partsUnknown") });
  else if (parts.children > 0)
    lines.push({
      id: "parts",
      text: counted(
        t,
        parts.children,
        "sourcePage.delete.goes.partsOne",
        "sourcePage.delete.goes.parts"
      )
    });
  lines.push({ id: "files", text: t("sourcePage.delete.goes.files") });
  if (plan.generating) lines.push({ id: "running", text: t("sourcePage.delete.goes.running") });
  return lines;
}

/** What stays: the notes written from the person's questions that cite the source, and the rest. */
export function staysLines(plan: DeletePlan, t: Translator): string[] {
  const lines: string[] = [];
  if (plan.keptNotes > 0)
    lines.push(
      counted(
        t,
        plan.keptNotes,
        "sourcePage.delete.stays.knowledgeOne",
        "sourcePage.delete.stays.knowledge"
      )
    );
  lines.push(t("sourcePage.delete.stays.others"));
  // T243, as main does it (source-deletion-service.ts): the topics are not deleted, the placements of
  // the deleted notes go and their topics are queued for repair in the same transaction
  // (`topicHooks.itemsRemoved`, lines 312-314); only the copies the app stored are removed (its own
  // assets folder and the upload copies folder, `removeFiles`, lines 368-381), never a file elsewhere;
  // those removals are said under "Vai junto" (T243 r3). A topic left empty is dissolved, not joined
  // (`mergeLeafInto`'s "dissolve", packages/domain/src/topic-tree/operations.ts:205-222).
  lines.push(t("sourcePage.delete.stays.topics"));
  lines.push(t("sourcePage.delete.stays.original"));
  return lines;
}
