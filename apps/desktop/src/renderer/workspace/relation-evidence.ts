import {
  confidenceBand,
  type NotePageRelation,
  type RelationDetail,
  type RelationPassageRef
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { relationConfidenceKey, type CardContent } from "../components/note-page/note-page-model";
import { kindWord } from "../components/viz/scales";
import { confidenceText } from "../components/viz/dial/dial-model";
import { dateTime, timeOfDay } from "../lib/date-format";
import { relationTypeView } from "../lib/relation-stance";

/**
 * What a relation's evidence says, as one model (design record §10.1, F6 T218): the hover card of a
 * link into a relation and the evidence card of a note's row (the note page and the context
 * panel's Connections) both build a `RelationEvidence` and draw it with `RelationEvidenceBody`, so
 * their words cannot drift. Every field is stored or derived from stored rows; nothing is
 * generated here. How sure and who decided read through the note page's own functions
 * (`relationConfidenceKey`), so the card never says more than the page does.
 */

/** The passages the card quotes are cut at a sentence or clause, else a word, never inside one. */
export const relationQuoteMax = 150;
export const relationTitleMax = 140;

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** The text as user-perceived characters: an emoji, a letter with its marks, a flag, is one. */
function graphemes(text: string): string[] {
  return segmenter ? [...segmenter.segment(text)].map((part) => part.segment) : [...text];
}

/**
 * `text` cut to at most `max` characters for display, counted as the person sees them and never
 * inside a character, a letter's mark or a word. A cut falls after the last sentence that fits when
 * that keeps `sentenceFrom` of the room (no mark: what shows ends cleanly), else at a clause break
 * ("; ", ": ", ", ") in the last `clauseFrom`, else after the last whole word; a cut text ends with
 * "…". A text with no space is cut at the character that fits. A text that fits is returned as it
 * is, its white space tidied.
 */
export function clipText(
  text: string,
  max: number,
  { sentenceFrom = 0.4, clauseFrom = 0.6 }: { sentenceFrom?: number; clauseFrom?: number } = {}
): string {
  const whole = text.replace(/\s+/gu, " ").trim();
  const parts = graphemes(whole);
  if (parts.length <= max) return whole;
  const head = parts.slice(0, max + 1).join("");
  const sentence = [...head.matchAll(/[.!?…](?=\s)/gu)].at(-1);
  if (sentence && graphemes(head.slice(0, sentence.index + 1)).length >= max * sentenceFrom)
    return head.slice(0, sentence.index + 1);
  const clause = [...head.matchAll(/[;:,—–](?=\s)/gu)].at(-1);
  const space = head.lastIndexOf(" ");
  const cut =
    clause && graphemes(head.slice(0, clause.index)).length >= max * clauseFrom
      ? head.slice(0, clause.index)
      : space > 0
        ? head.slice(0, space)
        : parts.slice(0, max).join("");
  const trimmed = cut.replace(/[\s,;:.\-–—]+$/u, "");
  return `${trimmed === "" ? cut : trimmed}…`;
}

/** A passage with no text of its own counts as missing. */
const hasText = (text: string | null | undefined): text is string =>
  typeof text === "string" && text.trim() !== "";

/** Where the relation points, seen from this note: the other note is its subject ("in") or its object. */
export type RelationWay = "in" | "out" | "none";

/**
 * The direction the card may state. Only a direction an owner or a decider gave (or a legacy row
 * was decided with) is one, and only on a type that has a direction at all: a typer's guess is
 * never stated (decision 31b, `directionShown`), and "contradicts", "related" or "similar to" read
 * the same both ways, as they do on the note page.
 */
export function relationWay(
  detail: Pick<RelationDetail, "lo" | "hi" | "direction" | "directionShown" | "type">,
  thisId: string
): RelationWay {
  if (!detail.directionShown || !relationTypeView(detail.type).directed) return "none";
  const subject =
    detail.direction === "lo_to_hi"
      ? detail.lo
      : detail.direction === "hi_to_lo"
        ? detail.hi
        : null;
  if (subject === null) return "none";
  return subject.toLowerCase() === thisId.toLowerCase() ? "out" : "in";
}

/** The two ends of a relation as the card reads them: this note's side and the other note's. */
export interface RelationEnds {
  thisId: string;
  /** The passage the other note rests on. */
  there: RelationPassageRef | null;
  /** The passage this note rests on. */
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

/**
 * Whether the card has anything to rest on beyond what the relation is: a passage with text on
 * either end, or a stored explanation. The note must be an end of the relation.
 */
export function hasEvidence(
  detail: Pick<RelationDetail, "lo" | "hi" | "passages" | "explanation">,
  otherId: string
): boolean {
  const ends = relationEnds(detail, otherId);
  return (
    ends !== null &&
    (hasText(ends.there?.excerpt) || hasText(ends.here?.excerpt) || hasText(detail.explanation))
  );
}

const nbsp = String.fromCharCode(0xa0);

/** The direction sentence: a template whose `{title}` is the other note, and what fills `{kind}`. */
export interface RelationSentence {
  template: string;
  /** The kind's noun for `{kind}` of a linked pair ("exemplo"), else null. */
  kind: string | null;
  /** True when the sentence names no direction. */
  undirected: boolean;
}

/**
 * The relation in words, from this note: one whole sentence per direction, its last two words held
 * together ("{title} apoia esta nota"); a type with no direction of its own reads through its own
 * symmetric phrase. A directed type nobody gave a direction to says the notes are linked as that
 * kind and that the direction was not recorded: no arrow, no subject.
 */
export function relationSentence(t: Translator, type: string, way: RelationWay): RelationSentence {
  const view = relationTypeView(type);
  const hold = (template: string) => template.replace(/ ([^\s{}]+)$/u, `${nbsp}$1`);
  if (view.directed && way === "none")
    return view.stance === "related"
      ? { template: hold(t("objectLink.relation.linkedPlain")), kind: null, undirected: true }
      : {
          template: hold(t("objectLink.relation.linked")),
          kind: kindWord(t, view.stance, 1),
          undirected: true
        };
  if (view.directed && way === "in" && view.sentences.titleToThis)
    return { template: hold(t(view.sentences.titleToThis)), kind: null, undirected: false };
  return { template: hold(t(view.sentences.thisToTitle)), kind: null, undirected: false };
}

/** Who decided, or suggested, as the card says it. */
export type Decider = "owner" | "gardener" | "gardenerSuggested" | "unknown" | "unknownSuggested";

export const deciderKeys: Readonly<Record<Decider, MessageKey>> = {
  owner: "objectLink.relation.decider.owner",
  gardener: "objectLink.relation.decider.gardener",
  gardenerSuggested: "objectLink.relation.decider.gardenerSuggested",
  unknown: "objectLink.relation.decider.unknown",
  unknownSuggested: "objectLink.relation.decider.unknownSuggested"
};

/** The decider of a relation read through `objects.relationDetail`. */
export function deciderOf(
  detail: Pick<RelationDetail, "decider" | "state" | "ownerVerdictAt">
): Decider {
  const suggested = detail.state === "suggested";
  // A relation the owner kept or removed is the owner's decision, whoever proposed it.
  if (detail.decider.kind === "owner" || (detail.ownerVerdictAt !== null && !suggested))
    return "owner";
  const machine = detail.decider.kind === "model" || detail.decider.kind === "rule";
  if (suggested) return machine ? "gardenerSuggested" : "unknownSuggested";
  return machine ? "gardener" : "unknown";
}

/** One quoted passage: its text, the line under it when the source is known, and its language. */
export interface EvidenceQuote {
  text: string;
  meta: string | null;
  lang: string | null;
}

/** Everything the evidence body draws. */
export interface RelationEvidence {
  type: string;
  way: RelationWay;
  otherTitle: string;
  decider: Decider;
  /**
   * How sure, in the one grammar both cards and the row use ("confiança alta (91%)", "confiança
   * alta", "confiança desconhecida"): null where the note page says nothing (a kept relation, an
   * owner's decision, an applied relation with no calibrated probability).
   */
  confidence: string | null;
  /** Said under the sentence: who gave the direction. */
  directionNote: string | null;
  /** "Vai para": the other note's path, first level down, or null while it is not known. */
  place: readonly string[] | null;
  there: EvidenceQuote | null;
  here: EvidenceQuote | null;
  explanation: { text: string; byline: string | null } | null;
}

/** Who wrote a stored explanation, and when it is known. */
export interface ExplanationWriter {
  kind: "local" | "remote" | "owner" | null;
  writtenAt: string | null;
}

/** A relation's state as the cards and the rows read it (a withdrawn one is only in the note page). */
export type FactsState = "applied" | "kept" | "suggested" | "withdrawn";

/**
 * The fields both cards are built from, whichever read they came from: `objects.relationDetail`
 * (the link's card, and the row's card once it has read the detail) or the note page's row (what the
 * row's card knows before that). One function (`evidenceOf`) turns them into the words.
 */
export interface RelationFacts {
  type: string;
  way: RelationWay;
  title: string;
  state: FactsState;
  decider: Decider;
  /** The stored calibrated probability; null when none. */
  probability: number | null;
  there: EvidenceQuote | null;
  here: EvidenceQuote | null;
  explanation: { text: string; writer: ExplanationWriter | null } | null;
  directionNote: string | null;
  place: readonly string[] | null;
}

const quote = (
  excerpt: string | null | undefined,
  meta: string | null = null,
  lang: string | null = null
): EvidenceQuote | null => (hasText(excerpt) ? { text: excerpt, meta, lang } : null);

/**
 * How sure, as one line, by the note page's own rule (`relationConfidenceKey`): a suggestion always
 * has a word ("desconhecida" with no probability), an applied relation only with a calibrated
 * probability, a kept or withdrawn one none. A card (the row's evidence card, the link's hover card)
 * says the word with its percentage when one is stored ("confiança média (72%)") and says
 * "confiança desconhecida" when it is unknown; a row of the list says the word alone
 * (`percent: false`, D42) and, when the confidence is unknown, nothing (`unknown: false`): the
 * product's main route is uncalibrated, so the word would stand on every row and read as a defect.
 */
export function confidenceLine(
  t: Translator,
  relation: { state: FactsState; probability: number | null },
  { percent = true, unknown = true }: { percent?: boolean; unknown?: boolean } = {}
): string | null {
  if (relationConfidenceKey(relation) === null) return null;
  const band = confidenceBand(relation.probability);
  if (band === "unknown" && !unknown) return null;
  return confidenceText(t, band, percent ? relation.probability : null);
}

/** The verb of who decided a relation, from one place: the row's line and both cards say it. */
export function deciderVerbKey(state: FactsState): MessageKey {
  return state === "suggested"
    ? "objectLink.relation.verb.suggested"
    : "notePage.relations.decided";
}

/** The facts of a relation read through `objects.relationDetail`, from the note the link points at. */
export function factsOfDetail(
  detail: RelationDetail,
  ends: RelationEnds,
  title: string
): RelationFacts {
  const text = hasText(detail.explanation) ? detail.explanation.trim() : null;
  return {
    type: detail.type,
    way: relationWay(detail, ends.thisId),
    title,
    state: detail.state,
    decider: deciderOf(detail),
    probability: detail.probability,
    there: quote(ends.there?.excerpt),
    here: quote(ends.here?.excerpt),
    explanation: text
      ? {
          text,
          writer: detail.writer
            ? { kind: detail.writer.kind, writtenAt: detail.writer.writtenAt }
            : null
        }
      : null,
    directionNote: null,
    place: detail.otherPath
  };
}

/** The facts of a relation row of the note page (`notes.page`): what the row's card knows at once. */
export function factsOfRow(
  t: Translator,
  relation: NotePageRelation,
  content: CardContent,
  {
    title,
    directionNote,
    place
  }: { title: string; directionNote: string | null; place: readonly string[] | null }
): RelationFacts {
  const view = relationTypeView(relation.type);
  const suggested = relation.state === "suggested";
  const decider: Decider =
    relation.state === "kept"
      ? "owner"
      : relation.decidedBy
        ? suggested
          ? "gardenerSuggested"
          : "gardener"
        : suggested
          ? "unknownSuggested"
          : "unknown";
  const label = (source: string, index: number | null) =>
    index === null
      ? source
      : t("notePage.card.passageLabel", { values: { source, number: index + 1 } });
  const here = content.thisPassage;
  const there = content.otherPassage;
  return {
    type: relation.type,
    way:
      !view.directed || relation.direction === "unknown"
        ? "none"
        : relation.direction === "outgoing"
          ? "out"
          : "in",
    title,
    state: relation.state,
    decider,
    probability: relation.probability,
    there: there
      ? quote(there.excerpt, label(there.sourceTitle, there.chunkIndex), there.language)
      : null,
    here: here
      ? quote(here.excerpt, label(here.sourceTitle, here.chunkIndex), here.language)
      : null,
    explanation: content.explanation
      ? {
          text: content.explanation.text,
          writer: relation.explainedBy?.kind
            ? { kind: relation.explainedBy.kind, writtenAt: null }
            : null
        }
      : null,
    directionNote,
    place
  };
}

/**
 * The row's facts once the detail is read: the detail's fields win (who decided, how sure, who wrote
 * the explanation and when, where it goes), and what only the row knows stays (the source line of
 * each passage, who gave the direction, the explanation's text with its note references). A
 * `stale` detail (read before the row changed: the owner kept or removed the relation, chose a
 * direction) never beats what the person just did: the row's state, direction, decider and
 * probability stand until the new detail arrives.
 */
export function mergeFacts(
  detail: RelationFacts,
  row: RelationFacts,
  { stale = false }: { stale?: boolean } = {}
): RelationFacts {
  const merged: RelationFacts = {
    ...detail,
    there: detail.there && {
      ...detail.there,
      meta: row.there?.meta ?? null,
      lang: row.there?.lang ?? null
    },
    here: detail.here && {
      ...detail.here,
      meta: row.here?.meta ?? null,
      lang: row.here?.lang ?? null
    },
    explanation:
      detail.explanation && row.explanation
        ? { text: row.explanation.text, writer: detail.explanation.writer }
        : (detail.explanation ?? row.explanation),
    directionNote: row.directionNote,
    place: detail.place ?? row.place
  };
  return stale
    ? {
        ...merged,
        state: row.state,
        way: row.way,
        decider: row.decider,
        probability: row.probability
      }
    : merged;
}

/** The words of a relation's evidence, from its facts: the one function both cards read through. */
export function evidenceOf(t: Translator, facts: RelationFacts, now: Date): RelationEvidence {
  return {
    type: facts.type,
    way: facts.way,
    otherTitle: facts.title,
    decider: facts.decider,
    confidence:
      facts.decider === "owner"
        ? null
        : confidenceLine(t, { state: facts.state, probability: facts.probability }),
    directionNote: facts.directionNote,
    place: facts.place,
    there: facts.there,
    here: facts.here,
    explanation: facts.explanation
      ? {
          text: facts.explanation.text,
          byline: explanationByline(t, facts.explanation.writer, now)
        }
      : null
  };
}

/**
 * Who wrote the stored explanation, and when it is known: "Explicação escrita pela IA local ·
 * ontem, 23:14", or without the time ("Explicação escrita pela IA local") while only the row's own
 * read is on screen; "Explicação guardada" when nobody known wrote it.
 */
export function explanationByline(
  t: Translator,
  writer: ExplanationWriter | null,
  now: Date
): string {
  if (writer === null || writer.kind === null) return t("objectLink.relation.explanation.stored");
  const key: MessageKey =
    writer.kind === "local"
      ? "objectLink.relation.explanation.local"
      : writer.kind === "remote"
        ? "objectLink.relation.explanation.remote"
        : "objectLink.relation.explanation.owner";
  if (writer.writtenAt === null) return t(key).replace(/\s*·\s*\{when\}/u, "");
  return t(key, { values: { when: writtenWhen(t, writer.writtenAt, now) } });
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
