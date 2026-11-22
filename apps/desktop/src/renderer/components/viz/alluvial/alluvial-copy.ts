import type { MessageKey, Translator } from "@app/i18n";

import { countPhrase, formatCount, joinPhrases, pluralize, sentenceCase } from "../headline";
import { delta } from "../scales";
import type { AlluvialBlockText, AlluvialTexts } from "./alluvial-layout";
import type { AlluvialBlock, AlluvialModel, AlluvialRow } from "./alluvial-model";

/**
 * The alluvial's words (F6 T215, design §5.5), every one a template filled by the model's own
 * numbers (A9): the headline, the impact numbers and their definition line, each block's label
 * and provenance, the key, the table and the readout. Names are the stored titles, never ids.
 */

/** The message pairs chosen by a count (literal keys: no key is built at run time). */
const templates = {
  headlineMoved: {
    one: "inbox.structure.headline.movedOne",
    other: "inbox.structure.headline.movedOther"
  },
  headlinePathOnly: {
    one: "inbox.structure.headline.pathOnlyOne",
    other: "inbox.structure.headline.pathOnlyOther"
  },
  headlineTopics: {
    one: "inbox.structure.headline.topicsOne",
    other: "inbox.structure.headline.topicsOther"
  },
  newPath: {
    one: "inbox.structure.impact.newPathOne",
    other: "inbox.structure.impact.newPathOther"
  },
  moved: { one: "inbox.structure.impact.movedOne", other: "inbox.structure.impact.movedOther" },
  newTopics: {
    one: "inbox.structure.impact.newTopicsOne",
    other: "inbox.structure.impact.newTopicsOther"
  },
  leaving: {
    one: "inbox.structure.impact.leavingOne",
    other: "inbox.structure.impact.leavingOther"
  },
  renamed: {
    one: "inbox.structure.impact.renamedOne",
    other: "inbox.structure.impact.renamedOther"
  },
  relocated: {
    one: "inbox.structure.impact.relocatedOne",
    other: "inbox.structure.impact.relocatedOther"
  },
  lost: { one: "inbox.structure.impact.lostOne", other: "inbox.structure.impact.lostOther" },
  fold: { one: "inbox.structure.foldOne", other: "inbox.structure.foldOther" },
  to: { one: "inbox.structure.provenance.toOne", other: "inbox.structure.provenance.toOther" },
  toMany: {
    one: "inbox.structure.provenance.toManyOne",
    other: "inbox.structure.provenance.toManyOther"
  }
} as const satisfies Readonly<Record<string, { one: MessageKey; other: MessageKey }>>;

type TemplateName = keyof typeof templates;

const plural = (
  t: Translator,
  name: TemplateName,
  count: number,
  values: Readonly<Record<string, string | number>> = {}
) => pluralize(t, templates[name], count, values);

/** The kicker: what the drawing is ("Antes e depois · mesma escala dos dois lados"). */
export function alluvialKicker(t: Translator): string {
  return t("inbox.structure.kicker");
}

/** The figure's name: the scope it reorganises. */
export function alluvialLabel(t: Translator, model: AlluvialModel): string {
  return model.scope
    ? t("inbox.structure.label", { values: { scope: model.scope } })
    : t("inbox.structure.labelRoot");
}

/**
 * The finding, from the model's numbers: how many of the notes change topic and how the topic count
 * changes ("33 das 168 notas trocam de tópico, e 6 tópicos viram 5"); a change that moves no note
 * says what it does instead.
 */
export function alluvialHeadline(t: Translator, model: AlluvialModel): string {
  const { impact, topics, notes } = model;
  const total = Math.max(notes.before, notes.after);
  const first =
    impact.moved > 0
      ? plural(t, "headlineMoved", impact.moved, { total })
      : impact.newPath > 0
        ? plural(t, "headlinePathOnly", impact.newPath)
        : t("inbox.structure.headline.none");
  if (topics.before === topics.after || impact.moved === 0) return sentenceCase(first, t.locale);
  const second = plural(t, "headlineTopics", topics.before, {
    before: countPhrase(t, "topics", topics.before),
    after: formatCount(t.locale, topics.after)
  });
  return sentenceCase(t("inbox.structure.headline.join", { values: { first, second } }), t.locale);
}

export interface ImpactFact {
  id: string;
  value: string;
  label: string;
}

/** The six impact numbers (design §5.5), in its order; "renomeado" and "movido" only when there are. */
export function impactFacts(t: Translator, model: AlluvialModel): ImpactFact[] {
  const { impact } = model;
  const fact = (id: TemplateName, count: number): ImpactFact => ({
    id,
    value: formatCount(t.locale, count),
    label: plural(t, id, count)
  });
  return [
    fact("newPath", impact.newPath),
    fact("moved", impact.moved),
    fact("newTopics", impact.newTopics),
    fact("leaving", impact.leaving),
    ...(impact.renamed > 0 || impact.relocated === 0 ? [fact("renamed", impact.renamed)] : []),
    ...(impact.relocated > 0 ? [fact("relocated", impact.relocated)] : []),
    fact("lost", impact.lostConnections)
  ];
}

/** The impact numbers as one line (the context panel's, design §5.5 "Context panel"). */
export function impactLine(t: Translator, model: AlluvialModel): string {
  return impactFacts(t, model)
    .filter((fact) => fact.id === "newPath" || fact.id === "moved" || fact.id === "lost")
    .map((fact) => `${fact.value}\u00a0${fact.label}`)
    .join(" · ");
}

/** "Caminho novo: …; 14 das 37 só porque Repetição espaçada vira Espaçamento e revisão." */
export function definitionLine(t: Translator, model: AlluvialModel): string {
  const { impact, renames } = model;
  if (impact.pathOnly === 0 || impact.newPath === 0) return t("inbox.structure.definition");
  const values = {
    count: formatCount(t.locale, impact.pathOnly),
    total: formatCount(t.locale, impact.newPath)
  };
  if (renames.length === 1 && impact.relocated === 0)
    return t("inbox.structure.definitionRename", {
      values: { ...values, from: renames[0]!.from, to: renames[0]!.to }
    });
  return t("inbox.structure.definitionPaths", { values });
}

/** The word of a block's name where it has none of its own (the fold, the notes with no topic). */
export function blockName(t: Translator, block: AlluvialBlock): string {
  if (block.kind === "fold") return plural(t, "fold", block.topics);
  if (block.kind === "none") return t("inbox.structure.none");
  return block.name;
}

/** The line under a name: "46 notas", "21 notas · sai". */
export function blockMeta(t: Translator, block: AlluvialBlock): string {
  const notes = countPhrase(t, "notes", block.notes);
  if (block.kind === "leaves") return t("inbox.structure.metaLeaves", { values: { notes } });
  if (block.kind === "none" && block.side === "after")
    return t("inbox.structure.metaOut", { values: { notes } });
  return notes;
}

/** The word after a name on the right ("novo", "renomeado", "movido"), or null. */
export function blockTag(t: Translator, block: AlluvialBlock): string | null {
  if (block.kind === "new") return t("inbox.structure.tag.new");
  if (block.path?.renamed) return t("inbox.structure.tag.renamed");
  if (block.path?.moved) return t("inbox.structure.tag.moved");
  return null;
}

type Source = AlluvialRow["sources"][number];
type Target = AlluvialRow["targets"][number];

const fromPart = (t: Translator, source: Source) =>
  t(source.leaves ? "inbox.structure.provenance.fromLeaves" : "inbox.structure.provenance.from", {
    values: { count: formatCount(t.locale, source.notes), name: source.name }
  });

const toPart = (t: Translator, target: Target) =>
  plural(t, "to", target.notes, { name: target.name });

/**
 * What happened to a topic, from the flows, most detailed first: every source and target named,
 * then the two largest and the rest counted, then counts only ("+16 de 2 tópicos"). The layout
 * takes the first form that fits its two lines; none is ever cut (it is not the person's text).
 */
export function provenanceForms(t: Translator, row: AlluvialRow): string[] {
  const head: string[] = [];
  if (row.wasName)
    head.push(t("inbox.structure.provenance.was", { values: { name: row.wasName } }));
  if (row.path?.moved && row.parentName)
    head.push(t("inbox.structure.provenance.under", { values: { name: row.parentName } }));
  const join = (groups: string[]) => groups.filter(Boolean).join("; ");
  const ins = row.sources;
  const outs = row.targets;
  if (ins.length === 0 && outs.length === 0)
    return [join(head.length > 0 ? head : [t("inbox.structure.provenance.same")])];
  const all = join([
    ...head,
    ins.length > 0
      ? joinPhrases(
          t.locale,
          ins.map((s) => fromPart(t, s))
        )
      : "",
    outs.length > 0
      ? joinPhrases(
          t.locale,
          outs.map((x) => toPart(t, x))
        )
      : ""
  ]);
  const forms = [all];
  const short = <T extends { notes: number }>(
    list: readonly T[],
    part: (item: T) => string,
    rest: (count: number, topics: number) => string
  ): string => {
    if (list.length <= 2) return joinPhrases(t.locale, list.map(part));
    const others = list.slice(2);
    const notes = others.reduce((total, item) => total + item.notes, 0);
    return joinPhrases(t.locale, [...list.slice(0, 2).map(part), rest(notes, others.length)]);
  };
  const restIn = (count: number, topics: number) =>
    t("inbox.structure.provenance.fromMany", {
      values: { count: formatCount(t.locale, count), topics: countPhrase(t, "topics", topics) }
    });
  const restOut = (count: number, topics: number) =>
    plural(t, "toMany", count, { topics: countPhrase(t, "topics", topics) });
  forms.push(
    join([
      ...head,
      ins.length > 0 ? short(ins, (s) => fromPart(t, s), restIn) : "",
      outs.length > 0 ? short(outs, (x) => toPart(t, x), restOut) : ""
    ])
  );
  const inNotes = ins.reduce((total, s) => total + s.notes, 0);
  const outNotes = outs.reduce((total, x) => total + x.notes, 0);
  forms.push(
    join([
      ...head,
      ins.length > 0 ? restIn(inNotes, ins.length) : "",
      outs.length > 0 ? restOut(outNotes, outs.length) : ""
    ])
  );
  return [...new Set(forms)];
}

/** The change in one word, for the table ("novo", "sai", "renomeado", "movido", "sem mudança"). */
export function changeWord(t: Translator, row: AlluvialRow): string {
  if (row.kind === "new") return t("inbox.structure.tag.new");
  if (row.kind === "leaves") return t("inbox.structure.tag.leaves");
  const words: string[] = [];
  if (row.path?.renamed) words.push(t("inbox.structure.tag.renamed"));
  if (row.path?.moved) words.push(t("inbox.structure.tag.moved"));
  if (row.sources.length > 0) words.push(t("inbox.structure.tag.gains"));
  if (row.targets.length > 0) words.push(t("inbox.structure.tag.loses"));
  return words.length > 0 ? joinPhrases(t.locale, words) : t("inbox.structure.tag.same");
}

/**
 * What the readout and the live region say of a block: its name, its notes on each side and what
 * happened to them ("Medidas de retenção: novo, 9 notas; 6 de Modelos da curva e 3 de Tópico sem
 * nome").
 */
export function blockSentence(t: Translator, model: AlluvialModel, block: AlluvialBlock): string {
  const name = blockName(t, block);
  if (block.kind === "fold" || block.kind === "none")
    return t("inbox.structure.readout.plain", { values: { name, meta: blockMeta(t, block) } });
  const row = model.rows.find((entry) => entry.topicId === block.topicId);
  if (!row) return name;
  const notes = (count: number | null) => countPhrase(t, "notes", count ?? 0);
  const numbers =
    row.kind === "new"
      ? t("inbox.structure.readout.new", { values: { after: notes(row.after) } })
      : row.kind === "leaves"
        ? t("inbox.structure.readout.leaves", { values: { before: notes(row.before) } })
        : t("inbox.structure.readout.both", {
            values: { before: notes(row.before), after: notes(row.after) }
          });
  return t("inbox.structure.readout.topic", {
    values: { name: row.name, numbers, what: provenanceForms(t, row)[0]! }
  });
}

/** Every block's words for the layout: its name, its count line, its tag, provenance and change. */
export function alluvialTexts(t: Translator, model: AlluvialModel): AlluvialTexts {
  const blocks = new Map<string, AlluvialBlockText>();
  for (const block of model.before)
    blocks.set(block.key, {
      name: blockName(t, block),
      meta: blockMeta(t, block),
      tag: null,
      provenance: [],
      delta: null
    });
  for (const block of model.after) {
    const row =
      block.topicId === null ? null : model.rows.find((entry) => entry.topicId === block.topicId);
    const drawsChange = block.kind === "topic" || block.kind === "new";
    blocks.set(block.key, {
      name: blockName(t, block),
      meta: blockMeta(t, block),
      tag: blockTag(t, block),
      provenance: row ? provenanceForms(t, row) : [],
      delta: drawsChange ? delta(block.delta ?? 0, { locale: t.locale }).text : null
    });
  }
  return {
    heads: {
      before: t("inbox.structure.heads.before"),
      after: t("inbox.structure.heads.after"),
      delta: t("inbox.structure.heads.delta")
    },
    blocks
  };
}

/** What the drawing leaves out, as sentences under it (moves outside it, deeper topics, a clamp). */
export function truncationLines(t: Translator, model: AlluvialModel): string[] {
  const lines: string[] = [];
  if (model.hiddenMoves > 0)
    lines.push(
      t("inbox.structure.notes.hiddenMoves", {
        values: { count: formatCount(t.locale, model.hiddenMoves) }
      })
    );
  if (model.hiddenTopics > 0)
    lines.push(
      t("inbox.structure.notes.hiddenTopics", {
        values: { count: formatCount(t.locale, model.hiddenTopics) }
      })
    );
  if (model.clamped) lines.push(t("inbox.structure.notes.clamped"));
  return lines;
}
