import type { MessageKey, Translator } from "@app/i18n";
import type {
  ObjectNeighborhood,
  ObjectNeighborhoodEdge,
  ObjectNeighborhoodPlace
} from "@app/domain";

import { connectionCountWords } from "../../../lib/connection-words";
import { relationTypeView } from "../../../lib/relation-stance";
import {
  formatCount,
  joinPhrases,
  pluralize,
  sentenceCase,
  type PluralTemplate
} from "../headline";
import { isSingular } from "../../../lib/plural";
import { kindOrder, kindPhrase, kindWord, type ConfidenceBand, type RelationKind } from "../scales";

/**
 * The dial's model (F6 T212, D7; design §5.1): the widened neighbourhood of one note read as the
 * dial reads it. One neighbour per depth-1 note, with its relation's kind (the six stances), its
 * direction seen from the focus, its confidence band and whether it is a suggestion, in the dial's
 * order (kind clockwise from 12 o'clock, then band, then title), and every sentence the dial and
 * its readout say about it. Visibility and states are the read's (`note-relation-sql.ts` decided
 * them): nothing is filtered here. A pure function of the answer and the translator.
 */

/** Where an edge points, seen from the focus: in (the neighbour → this note), out, or none given. */
export type DialDirection = "in" | "out" | "none";

/** A neighbour's band on the dial: the three rings, or no stored probability (legacy, F5 Q37). */
export type DialBand = ConfidenceBand | "unknown";

export interface DialNeighbour {
  /** The neighbour note's id: the dial's mark id. */
  id: string;
  /** The relation's id (`objects.relationDetail`). */
  edgeId: string;
  kind: RelationKind;
  direction: DialDirection;
  band: DialBand;
  suggested: boolean;
  /** The owner kept it. */
  kept: boolean;
  title: string;
  place: ObjectNeighborhoodPlace | null;
  /** In another área than the focus (`path[0]`); false when either has no place. */
  otherBranch: boolean;
  /** On the focus's own topic: the meta line names no place. */
  sameTopic: boolean;
}

export interface DialModel {
  focus: { id: string; title: string; place: ObjectNeighborhoodPlace | null };
  /** In the dial's order: kind (clockwise), band (alta first), then title. */
  neighbours: DialNeighbour[];
  /** Related notes in all, drawn or not (`neighbourTotal`). */
  total: number;
  truncated: boolean;
}

/**
 * The kinds a relation is drawn in whose direction is never told (it reads the same both ways).
 * A contradiction has a direction ("contradiz esta nota" / "esta nota contradiz"; T212 round 2).
 */
const undirectedKinds: ReadonlySet<RelationKind> = new Set(["related"]);

const bandOrder: Readonly<Record<DialBand, number>> = { high: 0, medium: 1, low: 2, unknown: 3 };

/** The direction of `edge` as seen from `focus`: the shown direction only (decision 31b). */
export function directionFromFocus(edge: ObjectNeighborhoodEdge, focus: string): DialDirection {
  if (edge.direction === "symmetric" || edge.direction === "unknown") return "none";
  // `lo_to_hi`: the lower id is the subject. The neighbour is the subject → it points at this note.
  const subject = edge.direction === "lo_to_hi" ? edge.lo : edge.hi;
  return subject === focus ? "out" : "in";
}

/** The dial's sort: kind order, band (alta first, unknown last), then title in the given collation. */
export function compareNeighbours(a: DialNeighbour, b: DialNeighbour, locale = "pt-BR"): number {
  return (
    kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
    bandOrder[a.band] - bandOrder[b.band] ||
    a.title.localeCompare(b.title, locale) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * The dial's model of one neighbourhood answer. Depth-2 notes are not drawn (the dial is depth 1,
 * spec 3.1 "Depth"); an edge between two neighbours is not the focus's, so it is not drawn either.
 * When the focus and a neighbour share several edges, the strongest one (the read's order) stands.
 */
export function buildDialModel(answer: ObjectNeighborhood, untitled = "—"): DialModel {
  // An answer without its focus node (nothing to draw) still names the focus by its id.
  const focusNode = answer.nodes.find((node) => node.id === answer.focus) ?? {
    id: answer.focus,
    title: "",
    place: null
  };
  const nodes = new Map(answer.nodes.map((node) => [node.id, node] as const));
  const seen = new Set<string>();
  const neighbours: DialNeighbour[] = [];
  for (const edge of answer.edges) {
    const other = edge.lo === answer.focus ? edge.hi : edge.hi === answer.focus ? edge.lo : null;
    // A self-edge (the focus related to itself) is no neighbour.
    if (other === null || other === answer.focus || seen.has(other)) continue;
    const node = nodes.get(other);
    if (!node) continue;
    seen.add(other);
    const kind = relationTypeView(edge.type).stance;
    const focusPlace = focusNode.place;
    neighbours.push({
      id: node.id,
      edgeId: edge.id,
      kind,
      direction: undirectedKinds.has(kind) ? "none" : directionFromFocus(edge, answer.focus),
      // A relation the owner kept sits on the alta ring as a decided mark (spec D7 "Which ring").
      band: edge.state === "kept" ? "high" : edge.confidence,
      suggested: edge.state === "suggested",
      kept: edge.state === "kept",
      // A title of spaces would draw an empty label: the placeholder names it.
      title: node.title.trim() === "" ? untitled : node.title,
      place: node.place,
      otherBranch:
        node.place !== null && focusPlace !== null && node.place.areaId !== focusPlace.areaId,
      sameTopic:
        node.place !== null && focusPlace !== null && node.place.topicId === focusPlace.topicId
    });
  }
  neighbours.sort((a, b) => compareNeighbours(a, b));
  return {
    focus: { id: focusNode.id, title: focusNode.title, place: focusNode.place },
    neighbours,
    total: Math.max(answer.neighbourTotal, neighbours.length),
    truncated: answer.truncated
  };
}

/** The dial draws at most this many neighbours (`objectNeighborhoodLimits.nodes` minus the focus). */
export const dialLimit = 40;

/** Up to 12 neighbours: the full regime (discs, spokes, three-line names); 13-40: density. */
export const fullRegimeMax = 12;

/**
 * The dial's opening selection (spec T212): up to 12 neighbours the first in the sweep is selected,
 * so the readout is never empty; 13-40 open with none and the "Leitura" block in its place.
 */
export function openingSelection(model: Pick<DialModel, "neighbours">): string | null {
  const count = model.neighbours.length;
  return count > 0 && count <= fullRegimeMax ? model.neighbours[0]!.id : null;
}

// ---------------------------------------------------------------------------------------------
// Words

const stem: Readonly<Record<RelationKind, string>> = {
  supports: "supports",
  contradicts: "contradicts",
  extends: "extends",
  depends_on: "dependsOn",
  example_of: "exampleOf",
  related: "related"
};
/** The stem capitalised, for keys that follow a word ("pendingSupportsOne"). */
const stemUpper = Object.fromEntries(
  Object.entries(stem).map(([k, value]) => [k, value[0]!.toUpperCase() + value.slice(1)])
) as Readonly<Record<RelationKind, string>>;

/**
 * The phrase of one neighbour's relation to this note, by direction (D7's direction words):
 * "apoia esta nota" (in), "apoiada por esta nota" (out), "contradiz esta nota" (in), "esta nota
 * contradiz" (out), "esta nota depende desta" (dependsOn, out). Related reads the same both ways.
 * With no direction given it is still a predicate of the note ("ligada por apoio a esta nota",
 * "em contradição com esta nota"; T212 round 3: one grammar, no bare noun).
 */
export function relationPhrase(t: Translator, k: RelationKind, direction: DialDirection): string {
  if (k === "related") return kindPhrase(t, k, 1, "readout");
  if (direction === "none") return t(`map.grafo.center.phrase.${stem[k]}None` as MessageKey);
  if (k === "depends_on")
    return direction === "out"
      ? kindPhrase(t, k, 1, "readout")
      : t("map.grafo.center.phrase.dependsOnIn");
  if (direction === "in") return kindPhrase(t, k, 1, "readout");
  return t(`map.grafo.center.phrase.${stem[k]}Out` as MessageKey);
}

/**
 * The selected neighbour's relation words (T212 round 4): a decided relation and a suggestion whose
 * direction the decider gave read as a predicate ("apoia esta nota", the suggestion prefixed
 * "sugerida · "); a suggestion with no direction says what it was suggested as ("sugerida como
 * apoio"), never "ligada por apoio a esta nota".
 */
export function selectionPhrase(
  t: Translator,
  item: Pick<DialNeighbour, "kind" | "direction" | "suggested">
): { prefix: string; phrase: string } {
  if (item.suggested && item.direction === "none")
    return {
      prefix: "",
      phrase: t("map.grafo.center.readout.suggestedAs", {
        values: { kind: kindWord(t, item.kind, 1) }
      })
    };
  return {
    prefix: item.suggested ? `${t("map.grafo.center.meta.suggested")} · ` : "",
    phrase: relationPhrase(t, item.kind, item.direction)
  };
}

/** The one direction every edge of a sector whose direction is known points, or null. */
function sectorWay(members: readonly Pick<DialNeighbour, "direction">[]): DialDirection | null {
  const ways = new Set(members.map((member) => member.direction).filter((way) => way !== "none"));
  return ways.size === 1 ? [...ways][0]! : null;
}

/**
 * The sector header's first line (D7, design D-V12 round 4; T212 rounds 2 and 4): the phrase with
 * the sector's whole count when every edge whose direction is known points the same way ("apoiam
 * esta nota · 4"; an unknown direction does not split it), else the kind's noun and count ("apoio ·
 * 4"), each label then saying its own direction. dependsOn out carries its count inside ("esta nota
 * depende de 5"). The count is always the total, suggestions included; how many of them are
 * suggestions is the header's second line (`sectorSuggested`). English uses participles
 * ("supporting this note · 4"): a bare plural verb reads as a command.
 */
export function sectorHeader(
  t: Translator,
  k: RelationKind,
  members: readonly Pick<DialNeighbour, "direction">[],
  form: "phrase" | "noun" = "phrase"
): string {
  const count = members.length;
  const values = { count: formatCount(t.locale, count) };
  const n = isSingular(t.locale, count) ? "One" : "Other";
  const way = form === "noun" ? null : sectorWay(members);
  // The noun form ("contraddizione · 5") is the chart's fallback where the phrase would push the
  // figure past its host (T212 round 5); related has one form.
  if (form === "noun" && k !== "related")
    return t("map.grafo.center.header.mixed", {
      values: { kind: kindWord(t, k, 1), count: values.count }
    });
  return k === "related"
    ? t(`map.grafo.center.header.related${n}` as MessageKey, { values })
    : way === null && k === "contradicts"
      ? t(`map.grafo.center.header.contradictsNone${n}` as MessageKey, { values })
      : way === null
        ? t("map.grafo.center.header.mixed", {
            values: { kind: kindWord(t, k, 1), count: values.count }
          })
        : t(`map.grafo.center.header.${stem[k]}${way === "in" ? "In" : "Out"}${n}` as MessageKey, {
            values
          });
}

/**
 * The sector header's second line: "1 sugerida", "3 sugeridas"; empty when the sector holds no
 * suggestion (T212 round 4: the header and the standfirst, which counts decided connections only,
 * never look contradictory, and the first line keeps one form).
 */
export function sectorSuggested(
  t: Translator,
  members: readonly { suggested?: boolean }[]
): string {
  const suggested = members.filter((member) => member.suggested).length;
  if (suggested === 0) return "";
  return t(
    isSingular(t.locale, suggested)
      ? "map.grafo.center.header.allSuggestedOne"
      : "map.grafo.center.header.allSuggestedOther",
    { values: { count: formatCount(t.locale, suggested) } }
  );
}

/** Whether a sector's header carries its direction (so its labels need not say theirs). */
export function headerIsDirected(
  k: RelationKind,
  members: readonly Pick<DialNeighbour, "direction">[]
): boolean {
  return k === "related" || sectorWay(members) !== null;
}

/** The members of each sector, in the dial's order. */
export function sectors(model: Pick<DialModel, "neighbours">): {
  kind: RelationKind;
  members: DialNeighbour[];
}[] {
  return kindOrder
    .map((k) => ({ kind: k, members: model.neighbours.filter((each) => each.kind === k) }))
    .filter((sector) => sector.members.length > 0);
}

/** A topic's title, or the locale's "unnamed topic" (never a made-up name). */
export function topicName(t: Translator, title: string | null): string {
  return title ?? t("map.grafo.center.meta.unnamedTopic");
}

/** A small-dial row's words: the title, and "· sugerida" for a suggestion. */
export function itemTitle(t: Translator, item: Pick<DialNeighbour, "title" | "suggested">): string {
  return item.suggested ? `${item.title} · ${t("context.graph.suggested")}` : item.title;
}

/** The prefix of a meta part that names another branch; the dial draws the arrow as a path. */
export const otherBranchPrefix = "↗ ";

/** The suffix of a dense label whose neighbour lies in another branch (round 3: after the name). */
export const otherBranchTail = " ↗";

/**
 * A label's meta line (design §5.1 round 4 polish: "sugerida" first in every label): "sugerida",
 * the direction when the header does not carry it, "confiança desconhecida" for an unknown band,
 * then the place ("em <leaf topic>", "↗ <área>" in another branch, nothing on the focus's own
 * topic), joined by " · ".
 */
export function metaLine(t: Translator, item: DialNeighbour, directedHeader: boolean): string {
  const parts: string[] = [];
  if (item.suggested) {
    parts.push(t("map.grafo.center.meta.suggested"));
    // In a sector whose header says no direction, a suggestion the decider gave one says it
    // (T212 round 5: "sugerida · apoia esta nota").
    if (!directedHeader && item.direction !== "none")
      parts.push(relationPhrase(t, item.kind, item.direction));
  } else if (!directedHeader && item.direction === "none")
    parts.push(t("map.grafo.center.meta.noDirection"));
  else if (!directedHeader) parts.push(relationPhrase(t, item.kind, item.direction));
  if (item.band === "unknown") parts.push(t("map.grafo.center.meta.unknownConfidence"));
  if (item.place && !item.sameTopic)
    parts.push(
      item.otherBranch
        ? `${otherBranchPrefix}${topicName(t, item.place.areaTitle)}`
        : t("map.grafo.center.meta.inPlace", {
            values: { place: topicName(t, item.place.topicTitle) }
          })
    );
  return parts.join(" · ");
}

const pick = (one: MessageKey, other: MessageKey): PluralTemplate => ({ one, other });

/**
 * The standfirst (spec T212 "Standfirst template"): the fact clause counts decided connections only
 * (incoming supports, outgoing supports, contradictions, and at ≤12 the other branches of decided
 * links), then the suggestion clause counts suggestions by kind, so no connection is in both.
 */
export function standfirst(t: Translator, model: Pick<DialModel, "neighbours">): string {
  const { locale } = t;
  const list = model.neighbours;
  const decided = list.filter((each) => !each.suggested);
  const count = (test: (each: DialNeighbour) => boolean) => decided.filter(test).length;
  const supportsIn = count((each) => each.kind === "supports" && each.direction === "in");
  const supportsOut = count((each) => each.kind === "supports" && each.direction === "out");
  const supportsNone = count((each) => each.kind === "supports" && each.direction === "none");
  const contradictsIn = count((each) => each.kind === "contradicts" && each.direction === "in");
  const contradictsOut = count((each) => each.kind === "contradicts" && each.direction === "out");
  const contradictsNone = count((each) => each.kind === "contradicts" && each.direction === "none");
  const branches =
    list.length <= fullRegimeMax
      ? new Set(decided.filter((each) => each.otherBranch).map((each) => each.place!.areaId)).size
      : 0;
  const phrase = (n: number, template: PluralTemplate) => (n > 0 ? pluralize(t, template, n) : "");
  const facts = [
    phrase(
      supportsIn,
      pick(
        "map.grafo.center.standfirst.supportedByOne",
        "map.grafo.center.standfirst.supportedByOther"
      )
    ),
    phrase(
      supportsOut,
      pick("map.grafo.center.standfirst.supportsOne", "map.grafo.center.standfirst.supportsOther")
    ),
    phrase(
      supportsNone,
      pick(
        "map.grafo.center.standfirst.supportsUndirectedOne",
        "map.grafo.center.standfirst.supportsUndirectedOther"
      )
    ),
    contradictsIn > 0
      ? t("map.grafo.center.standfirst.contradictedBy", {
          values: { count: formatCount(locale, contradictsIn) }
        })
      : "",
    contradictsOut > 0
      ? t("map.grafo.center.standfirst.contradicts", {
          values: { count: formatCount(locale, contradictsOut) }
        })
      : "",
    phrase(
      contradictsNone,
      pick(
        "map.grafo.center.standfirst.contradictsUndirectedOne",
        "map.grafo.center.standfirst.contradictsUndirectedOther"
      )
    ),
    phrase(
      branches,
      pick(
        "map.grafo.center.standfirst.otherBranchesOne",
        "map.grafo.center.standfirst.otherBranchesOther"
      )
    )
  ].filter(Boolean);
  const factClause =
    facts.length > 0
      ? sentenceCase(joinPhrases(locale, facts), locale)
      : t("map.grafo.center.standfirst.none");
  const suggested = list.filter((each) => each.suggested);
  if (suggested.length === 0) return `${factClause}.`;
  // Up to 12 a suggestion whose neighbour lies in another branch marks its noun "(\u2197)": the fact
  // clause counts decided links only, so the \u2197 marks beside the suggestion are accounted for.
  const full = list.length <= fullRegimeMax;
  const kinds = kindOrder
    .map((k) => {
      const ofKind = suggested.filter((each) => each.kind === k);
      const n = ofKind.length;
      if (n === 0) return "";
      // "2 apoios"; English "2 as support" (T212 round 4: the noun stays undirected).
      const words = t(
        `map.grafo.center.standfirst.pending${stemUpper[k]}${isSingular(locale, n) ? "One" : "Other"}` as MessageKey,
        { values: { count: formatCount(locale, n) } }
      );
      return full && ofKind.some((each) => each.otherBranch)
        ? t("map.grafo.center.standfirst.otherBranchMark", { values: { kind: words } })
        : words;
    })
    .filter(Boolean)
    .join(", ");
  const pending = pluralize(
    t,
    pick("map.grafo.center.standfirst.pendingOne", "map.grafo.center.standfirst.pendingOther"),
    suggested.length,
    { kinds }
  );
  return `${factClause}${t("map.grafo.center.standfirst.separator")}${pending}.`;
}

/** How many of the neighbours are decided (accepted or applied) and how many still await a decision. */
export function decidedAndSuggested(list: readonly Pick<DialNeighbour, "suggested">[]): {
  decided: number;
  suggested: number;
} {
  const suggested = list.filter((each) => each.suggested).length;
  return { decided: list.length - suggested, suggested };
}

/**
 * The dial's count in words (T233 round 3, ruling 2): "11 conexões", "14 sugestões" or "3 conexões
 * e 11 sugestões" (the app's one phrase, `connectionCountWords`); when the dial draws the strongest
 * of more, "40 de 57 ligações": the hidden ones' states are unknown, so no word of state is used.
 */
export function connectionsCount(
  t: Translator,
  model: Pick<DialModel, "neighbours" | "total">
): string {
  const shown = model.neighbours.length;
  if (model.total > shown)
    return t("map.grafo.center.connectionsOf", {
      values: { shown: formatCount(t.locale, shown), total: formatCount(t.locale, model.total) }
    });
  const { decided, suggested } = decidedAndSuggested(model.neighbours);
  return connectionCountWords(t, decided, suggested);
}

/** The kicker of a state with no drawing: the note's topic when it is known, never "uma nota". */
export function plainKicker(t: Translator, place: ObjectNeighborhoodPlace | null): string {
  return place
    ? t("map.grafo.center.kickerPlain", { values: { topic: topicName(t, place.topicTitle) } })
    : t("map.grafo.center.kickerPlainNoPlace");
}

/** "Grafo · nota do tópico Medida de savings · 11 conexões" ("40 de 57 conexões" when truncated). */
export function kicker(
  t: Translator,
  model: Pick<DialModel, "focus" | "neighbours" | "total">
): string {
  const connections = connectionsCount(t, model);
  const place = model.focus.place;
  return place
    ? t("map.grafo.center.kicker", {
        values: { topic: topicName(t, place.topicTitle), connections }
      })
    : t("map.grafo.center.kickerNoPlace", { values: { connections } });
}

/** "3 conexões e 11 sugestões", "14 sugestões", "11 conexões": the footer's and the small dial's line. */
export function connectionsLine(t: Translator, list: readonly DialNeighbour[]): string {
  const { decided, suggested } = decidedAndSuggested(list);
  return connectionCountWords(t, decided, suggested);
}

/** The truncation note (design §4.5 round 3 copy), or "" when every related note is drawn. */
export function truncationNote(t: Translator, model: Pick<DialModel, "neighbours" | "total">) {
  const shown = model.neighbours.length;
  const rest = model.total - shown;
  if (rest <= 0) return "";
  return t(rest === 1 ? "map.grafo.center.truncationOne" : "map.grafo.center.truncationOther", {
    values: {
      shown: formatCount(t.locale, shown),
      total: formatCount(t.locale, model.total),
      rest: formatCount(t.locale, rest)
    }
  });
}

/** "confiança alta (88%)", "confiança alta" without a percentage, "confiança desconhecida". */
export function confidenceText(t: Translator, value: DialBand, probability: number | null) {
  if (value === "unknown") return t("map.grafo.center.meta.unknownConfidence");
  const word = t(`viz.bands.${value}` as MessageKey);
  return probability === null
    ? t("viz.bands.confidence", { values: { band: word } })
    : t("map.grafo.center.readout.confidencePercent", {
        values: { band: word, percent: formatPercent(t.locale, probability) }
      });
}

/** A probability as the language's own percent ("41%", French "41 %"): one style everywhere. */
export function formatPercent(locale: string, probability: number): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
    Math.round(probability * 100) / 100
  );
}
