import { describe, expect, it } from "vitest";
import { createTranslator, type LanguageCode } from "@app/i18n";
import type { NotePageRelation, RelationDetail } from "@app/domain";

import { noteRelationOf } from "./ObjectLinkModel";
import {
  clipText,
  deciderOf,
  evidenceOfDetail,
  evidenceOfRow,
  explanationByline,
  hasEvidence,
  relationEnds,
  relationSentence,
  relationWay,
  writtenWhen
} from "./relation-evidence";
import { cardContent } from "../components/note-page/note-page-model";
import { relationCardIds, relationDetailOf, defaultRelationCard } from "./relation-card-fixtures";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const locales: LanguageCode[] = ["pt-BR", "en", "es", "fr", "it"];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lo = uuid(1);
const hi = uuid(2);
const passage = (n: number, excerpt = `excerpt ${n}`) => ({
  sourceId: uuid(10 + n),
  chunkId: uuid(20 + n),
  excerpt,
  anchor: `passage=${uuid(20 + n)}`
});
const pair = { lo, hi, passages: { lo: passage(1), hi: passage(2) } };
const now = new Date(2026, 10, 22, 10, 0, 0);
/** The catalog and the dates hold their words together with no-break spaces: compare what is read. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/gu, " ");
const at = (day: number, hours: number, minutes: number) =>
  new Date(2026, 10, day, hours, minutes).toISOString();

describe("the link into a note's relation", () => {
  it("is a note address with a relation anchor, and nothing else", () => {
    expect(noteRelationOf(`memora://note/${lo}#relation=${uuid(9)}`)).toEqual({
      noteId: lo,
      relationId: uuid(9)
    });
    expect(noteRelationOf(`memora://note/${lo}`)).toBeNull();
    // A source relation keeps the generic card.
    expect(noteRelationOf(`memora://source/${lo}#relation=${uuid(9)}`)).toBeNull();
    expect(noteRelationOf("not an address")).toBeNull();
  });
});

describe("the ends of the relation", () => {
  it("reads the passage of the note the link points at as 'there', whichever id is lower", () => {
    expect(relationEnds(pair, lo)).toEqual({ thisId: hi, there: passage(1), here: passage(2) });
    expect(relationEnds(pair, hi.toUpperCase())).toEqual({
      thisId: lo,
      there: passage(2),
      here: passage(1)
    });
  });

  it("is nothing for a note that is no end of it", () => {
    expect(relationEnds(pair, uuid(3))).toBeNull();
    expect(hasEvidence({ ...pair, explanation: "x" }, uuid(3))).toBe(false);
  });

  it("counts a passage with no text, or only white space, as missing", () => {
    const blank = { lo, hi, passages: { lo: passage(1, "  \n "), hi: passage(2, "") } };
    expect(hasEvidence({ ...blank, explanation: null }, lo)).toBe(false);
    expect(hasEvidence({ ...blank, explanation: "  " }, lo)).toBe(false);
    expect(hasEvidence({ ...blank, explanation: "Why." }, lo)).toBe(true);
    const detail = relationDetailOf({ ...defaultRelationCard, there: "  ", here: "Text." });
    const evidence = evidenceOfDetail(
      pt,
      detail,
      relationEnds(detail, relationCardIds.otherNote)!,
      "Title",
      now
    );
    expect([evidence.there, evidence.here?.text]).toEqual([null, "Text."]);
  });
});

/** The six stances' stored types, directed and not, as the note page's `relationTypeView` has them. */
const directedTypes = ["supports", "extends", "depends_on", "example_of", "clarifies"];
const undirectedTypes = [
  "contradicts",
  "related",
  "similar_to",
  "contrasts",
  "mentions",
  "same_as"
];

describe("the direction the card may state", () => {
  const way = (
    type: string,
    direction: "lo_to_hi" | "hi_to_lo" | "symmetric" | "unknown",
    shown = true
  ) => relationWay({ lo, hi, type, direction, directionShown: shown }, hi);

  it("is the other note's when it is the subject, this note's when it is, on a directed kind", () => {
    for (const type of directedTypes) {
      // `lo_to_hi`: the lower id is the subject, and this note is the higher one.
      expect(way(type, "lo_to_hi"), type).toBe("in");
      expect(way(type, "hi_to_lo"), type).toBe("out");
    }
  });

  it("is none for a kind that reads the same both ways, in both orientations, as on the note page", () => {
    for (const type of undirectedTypes) {
      expect(way(type, "lo_to_hi"), type).toBe("none");
      expect(way(type, "hi_to_lo"), type).toBe("none");
    }
    // A type the app does not know reads as related.
    expect(way("novel_type", "lo_to_hi")).toBe("none");
  });

  it("is none for a symmetric or unknown pair, and for any direction nobody gave", () => {
    for (const type of directedTypes) {
      expect(way(type, "symmetric"), type).toBe("none");
      expect(way(type, "unknown"), type).toBe("none");
      expect(way(type, "lo_to_hi", false), type).toBe("none");
      expect(way(type, "hi_to_lo", false), type).toBe("none");
    }
  });
});

describe("the sentence of the relation", () => {
  it("is one whole sentence per direction, its last two words held together", () => {
    const into = relationSentence(pt, "supports", "in");
    expect(plain(into.template)).toBe("{title} apoia esta nota");
    expect(into.template).toContain("esta nota");
    expect([into.kind, into.undirected]).toEqual([null, false]);
    expect(plain(relationSentence(pt, "supports", "out").template)).toBe("Esta nota apoia {title}");
  });

  it("holds the directed templates in the five locales: the title once, no stray token", () => {
    for (const code of locales) {
      const t = createTranslator(code);
      for (const type of directedTypes) {
        for (const way of ["in", "out"] as const) {
          const { template } = relationSentence(t, type, way);
          expect(template.match(/\{title\}/gu), `${code} ${type} ${way}`).toHaveLength(1);
          expect(template.replace(/\{title\}/gu, ""), `${code} ${type} ${way}`).not.toMatch(
            /[{}]/u
          );
          expect(template.trim().length, `${code} ${type} ${way}`).toBeGreaterThan(8);
        }
      }
    }
  });

  it("says a directed kind without a direction as linked as that kind, and that none was recorded", () => {
    const linked = relationSentence(pt, "example_of", "none");
    expect(linked.undirected).toBe(true);
    expect(plain(linked.template)).toBe(
      "Esta nota e {title} estão ligadas como {kind}; a direção não foi registrada."
    );
    expect(linked.kind).toBe("exemplo");
    for (const code of locales) {
      const t = createTranslator(code);
      for (const type of directedTypes) {
        const sentence = relationSentence(t, type, "none");
        expect(sentence.template, `${code} ${type}`).toContain("{title}");
        expect(sentence.undirected).toBe(true);
        // No subject and no arrow: nothing of "supports this note" is said.
        expect(sentence.template).not.toContain(t(`notePage.sentences.${type}.onThis` as never));
        // The kind is named where the language has one, and `{kind}` is filled.
        if (sentence.kind !== null) expect(sentence.template).toContain("{kind}");
      }
    }
  });

  it("reads a kind with no direction of its own through its symmetric phrase, whatever the way", () => {
    for (const type of undirectedTypes) {
      for (const way of ["none", "in", "out"] as const) {
        const sentence = relationSentence(pt, type, way);
        expect(plain(sentence.template), `${type} ${way}`).toMatch(/^Esta nota .+ \{title\}$/u);
        expect(sentence.undirected).toBe(false);
      }
    }
    expect(plain(relationSentence(pt, "contradicts", "in").template)).toBe(
      "Esta nota contradiz {title}"
    );
  });
});

describe("who decided", () => {
  const base = { decider: { key: "k", kind: "model" as const }, ownerVerdictAt: null };

  it("is the Gardener for a model or a rule, in the past for a decision and a suggestion apart", () => {
    expect(deciderOf({ ...base, state: "applied" })).toBe("gardener");
    expect(deciderOf({ ...base, state: "suggested" })).toBe("gardenerSuggested");
    expect(
      deciderOf({ decider: { key: "r", kind: "rule" }, state: "kept", ownerVerdictAt: null })
    ).toBe("gardener");
  });

  it("is the owner once the owner kept or removed it, whoever proposed it", () => {
    expect(deciderOf({ ...base, state: "kept", ownerVerdictAt: at(20, 9, 0) })).toBe("owner");
    expect(
      deciderOf({
        decider: { key: "owner", kind: "owner" },
        state: "applied",
        ownerVerdictAt: null
      })
    ).toBe("owner");
  });

  it("is 'no record' for a relation from before the decider was recorded", () => {
    const unknown = { decider: { key: "unknown", kind: "unknown" as const }, ownerVerdictAt: null };
    expect(deciderOf({ ...unknown, state: "applied" })).toBe("unknown");
    expect(deciderOf({ ...unknown, state: "suggested" })).toBe("unknownSuggested");
  });
});

describe("how sure, in the note page's own rule", () => {
  const detail = (over: Partial<RelationDetail>): RelationDetail => ({
    ...relationDetailOf(defaultRelationCard),
    ...over
  });
  const sure = (over: Partial<RelationDetail>) => {
    const d = detail(over);
    return evidenceOfDetail(pt, d, relationEnds(d, relationCardIds.otherNote)!, "T", now)
      .confidence;
  };

  it("adds the percentage to the word for an applied relation with a calibrated probability", () => {
    expect(sure({ state: "applied", probability: 0.91, confidence: "high" })).toBe(
      "confiança alta (91%)"
    );
  });

  it("says a suggestion's word even with no probability, and nothing for an applied one without", () => {
    expect(sure({ state: "suggested", probability: null, confidence: "unknown" })).toBe(
      "confiança desconhecida"
    );
    expect(sure({ state: "applied", probability: null, confidence: "unknown" })).toBeNull();
  });

  it("says no confidence beside the owner's decision: a kept relation, an owner's decider", () => {
    expect(
      sure({ state: "kept", probability: 0.64, confidence: "medium", ownerVerdictAt: at(20, 9, 0) })
    ).toBeNull();
    expect(
      sure({
        state: "applied",
        probability: 0.64,
        confidence: "medium",
        decider: { key: "owner", kind: "owner" }
      })
    ).toBeNull();
  });
});

describe("the row's evidence is the same model", () => {
  const row = (over: Partial<NotePageRelation> = {}): NotePageRelation => ({
    id: uuid(50),
    type: "supports",
    direction: "incoming",
    directionSource: "decider",
    state: "suggested",
    band: "suggest",
    calibration: "frozen",
    probability: 0.64,
    vetoSource: null,
    decidedBy: { model: "m", kind: "local" },
    typedBy: null,
    explainedBy: { model: "m", kind: "local" },
    decidedAt: null,
    explanation: { text: "Why they relate.", writtenBy: "m" },
    other: {
      id: uuid(51),
      title: "Other title",
      ideaStatement: "Other idea",
      language: "en",
      status: "active",
      superseded: false,
      authorship: "ai",
      sourceItemId: uuid(52),
      sourceTitle: "A book",
      passage: {
        chunkId: uuid(53),
        sourceSpanId: null,
        chunkIndex: 2,
        excerpt: "The other passage.",
        language: "en"
      }
    },
    ...over
  });
  const words = (relation: NotePageRelation, embedded = true) =>
    evidenceOfRow(en, relation, cardContent(relation, null), {
      title: relation.other.title,
      embedded,
      directionNote: null
    });

  it("says the direction from this note on a directed kind, and none on a kind without one", () => {
    expect(words(row({ direction: "incoming" })).way).toBe("in");
    expect(words(row({ direction: "outgoing" })).way).toBe("out");
    expect(words(row({ direction: "unknown" })).way).toBe("none");
    expect(words(row({ type: "contradicts", direction: "incoming" })).way).toBe("none");
  });

  it("says confidence as the panel and the page do: a suggestion always, a kept one never", () => {
    expect(words(row()).confidence).toBe("medium confidence");
    expect(words(row({ probability: null })).confidence).toMatch(/unknown/u);
    expect(words(row({ state: "kept" })).confidence).toBeNull();
    expect(words(row({ state: "kept" })).decider).toBe("owner");
    // On the page the band's own word, never a percentage.
    expect(words(row({ probability: 0.64 }), false).confidence).not.toMatch(/%/u);
  });

  it("carries the other note's passage with its source line, and the stored explanation", () => {
    const evidence = words(row());
    expect(evidence.there).toMatchObject({ text: "The other passage.", lang: "en" });
    expect(evidence.there?.meta).toContain("A book");
    expect(evidence.explanation?.text).toBe("Why they relate.");
    expect(words(row({ explanation: null })).explanation).toBeNull();
  });
});

describe("when the explanation was written", () => {
  it("says today and yesterday with the time, else the app's date", () => {
    expect(writtenWhen(pt, at(22, 8, 5), now)).toBe("hoje, 08:05");
    expect(writtenWhen(pt, at(21, 23, 14), now)).toBe("ontem, 23:14");
    expect(plain(writtenWhen(pt, at(18, 9, 40), now))).toBe("18 nov, 09:40");
    expect(writtenWhen(pt, "not a date", now)).toBe("");
  });

  it("names the writer in one whole sentence, and 'stored' when the provenance is unknown", () => {
    const written = at(21, 23, 14);
    expect(explanationByline(pt, { kind: "local", model: "m", writtenAt: written }, now)).toBe(
      "Explicação escrita pela IA local · ontem, 23:14"
    );
    expect(explanationByline(pt, { kind: "remote", model: "m", writtenAt: written }, now)).toBe(
      "Explicação escrita pela IA na nuvem · ontem, 23:14"
    );
    expect(explanationByline(pt, { kind: "owner", model: null, writtenAt: written }, now)).toBe(
      "Explicação escrita por você · ontem, 23:14"
    );
    expect(explanationByline(pt, null, now)).toBe("Explicação guardada");
  });
});

describe("what the card clips", () => {
  it("returns a text that fits as it is, its white space tidied", () => {
    expect(clipText("  one\n two   three ", 50)).toBe("one two three");
  });

  it("ends after the last sentence that fits when that keeps most of the room, with no mark", () => {
    const text = "First sentence is here. Second one goes on and on without an end in sight at all";
    expect(clipText(text, 40)).toBe("First sentence is here.");
  });

  it("else breaks at a clause, or at the last whole word, with an ellipsis", () => {
    const clause =
      "A nota conta como o sal conservava os alimentos; esta mostra por que a acidez funciona e ela impede o crescimento";
    expect(clipText(clause, 75)).toBe("A nota conta como o sal conservava os alimentos…");
    const words = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda";
    expect(clipText(words, 28)).toBe("alpha beta gamma delta…");
  });

  it("keeps a legitimate short last word", () => {
    expect(clipText("Isso vale para todas as notas de o a e", 26)).toBe("Isso vale para todas as…");
    expect(clipText("one two three four five six", 20)).toBe("one two three four…");
    expect(clipText("a bb cc dd ee ff gg hh ii jj to", 24)).toBe("a bb cc dd ee ff gg hh…");
  });

  it("counts and cuts by what the person sees: an emoji, a letter with its mark, never half", () => {
    const family = "👨‍👩‍👧‍👦";
    expect(clipText(`${family} ${family} ${family}`, 5)).toBe(`${family} ${family} ${family}`);
    const clippedEmoji = clipText(`${family}${family}${family}${family}`, 2);
    expect(clippedEmoji).toBe(`${family}${family}…`);
    expect([...clippedEmoji].every((char) => char.codePointAt(0) !== 0xd83d)).toBe(true);
    // "é" as e + U+0301 is one character: the cut never leaves the e without its mark.
    const combining = "é".repeat(10);
    expect(clipText(combining, 4)).toBe(`${"é".repeat(4)}…`);
    // A flag is one character too.
    expect(clipText("🇧🇷🇧🇷🇧🇷", 2)).toBe("🇧🇷🇧🇷…");
  });

  it("cuts a text with no space at the character that fits", () => {
    expect(clipText("日本語のテキストは空白がありません", 6)).toBe("日本語のテキ…");
  });
});
