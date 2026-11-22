import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  clipAtWord,
  deciderKey,
  explanationByline,
  noteRelationOf,
  relationEnds,
  relationSentence,
  relationWay,
  writtenWhen
} from "./ObjectLinkModel";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lo = uuid(1);
const hi = uuid(2);
const passage = (n: number) => ({
  sourceId: uuid(10 + n),
  chunkId: uuid(20 + n),
  excerpt: `excerpt ${n}`,
  anchor: `passage=${uuid(20 + n)}`
});
const pair = { lo, hi, passages: { lo: passage(1), hi: passage(2) } };
const now = new Date(2026, 10, 22, 10, 0, 0);
/** The catalog and the dates hold their words together with no-break spaces: compare what is read. */
const plain = (text: string) => text.replace(/\u00a0|\u202f/gu, " ");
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
    expect(relationEnds(pair, lo)).toEqual({
      thisId: hi,
      there: passage(1),
      here: passage(2)
    });
    expect(relationEnds(pair, hi.toUpperCase())).toEqual({
      thisId: lo,
      there: passage(2),
      here: passage(1)
    });
  });

  it("is nothing for a note that is no end of it", () => {
    expect(relationEnds(pair, uuid(3))).toBeNull();
  });
});

describe("the direction the card may state", () => {
  const way = (direction: "lo_to_hi" | "hi_to_lo" | "symmetric" | "unknown", shown = true) =>
    relationWay({ lo, hi, direction, directionShown: shown }, hi);

  it("is the other note's when it is the subject, this note's when it is", () => {
    // `lo_to_hi`: the lower id is the subject, and this note is the higher one.
    expect(way("lo_to_hi")).toBe("in");
    expect(way("hi_to_lo")).toBe("out");
  });

  it("is none for a symmetric or unknown pair, and for any direction nobody gave", () => {
    expect(way("symmetric")).toBe("none");
    expect(way("unknown")).toBe("none");
    expect(way("lo_to_hi", false)).toBe("none");
    expect(way("hi_to_lo", false)).toBe("none");
  });
});

describe("the sentence of the relation", () => {
  it("is one whole sentence per direction, its last two words held together", () => {
    const into = relationSentence(pt, "supports", "in");
    expect(plain(into.template)).toBe("{title} apoia esta nota");
    expect(into.template).toContain("esta\u00a0nota");
    expect([into.linked, into.undirected]).toEqual([null, false]);
    expect(plain(relationSentence(pt, "supports", "out").template)).toBe("Esta nota apoia {title}");
  });

  it("says a directed type without a direction as 'linked', never as an arrow", () => {
    const linked = relationSentence(pt, "extends", "none");
    expect(linked.undirected).toBe(true);
    expect(linked.template).toContain("{subject} e {object} estão ligadas:");
    expect(linked.linked).toBe("uma estende a outra");
    expect(relationSentence(en, "depends_on", "none").linked).toBe("one depends on the other");
  });

  it("reads a kind with no direction of its own through its own phrases, in or out", () => {
    expect(plain(relationSentence(pt, "related", "none").template)).toBe(
      "Esta nota está relacionada a {title}"
    );
    // A contradiction the decider directed still reads "{title} contradiz esta nota".
    expect(plain(relationSentence(pt, "contradicts", "in").template)).toBe(
      "{title} contradiz esta nota"
    );
    // A type the app does not know reads as related, never as its raw value.
    expect(relationSentence(pt, "novel_type", "none").template).toContain("{title}");
  });
});

describe("who decided", () => {
  const base = { decider: { key: "k", kind: "model" as const }, ownerVerdictAt: null };

  it("is the Gardener for a model or a rule, in the past for a decision and a suggestion apart", () => {
    expect(deciderKey({ ...base, state: "applied" })).toBe("objectLink.relation.decider.gardener");
    expect(deciderKey({ ...base, state: "suggested" })).toBe(
      "objectLink.relation.decider.gardenerSuggested"
    );
    expect(
      deciderKey({ decider: { key: "r", kind: "rule" }, state: "kept", ownerVerdictAt: null })
    ).toBe("objectLink.relation.decider.gardener");
  });

  it("is the owner once the owner kept or removed it, whoever proposed it", () => {
    expect(deciderKey({ ...base, state: "kept", ownerVerdictAt: at(20, 9, 0) })).toBe(
      "objectLink.relation.decider.owner"
    );
    expect(
      deciderKey({
        decider: { key: "owner", kind: "owner" },
        state: "applied",
        ownerVerdictAt: null
      })
    ).toBe("objectLink.relation.decider.owner");
  });

  it("is 'no record' for a relation from before the decider was recorded", () => {
    const unknown = { decider: { key: "unknown", kind: "unknown" as const }, ownerVerdictAt: null };
    expect(deciderKey({ ...unknown, state: "applied" })).toBe(
      "objectLink.relation.decider.unknown"
    );
    expect(deciderKey({ ...unknown, state: "suggested" })).toBe(
      "objectLink.relation.decider.unknownSuggested"
    );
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
    expect(clipAtWord("  one\n two   three ", 50)).toBe("one two three");
  });

  it("ends after the last sentence that fits when that keeps most of the room, with no mark", () => {
    const text = "First sentence is here. Second one goes on and on without an end in sight at all";
    expect(clipAtWord(text, 40)).toBe("First sentence is here.");
  });

  it("else breaks at a clause, or at the last whole word, with an ellipsis and no dangling article", () => {
    const clause =
      "A nota conta como o sal conservava os alimentos; esta mostra por que a acidez funciona e ela impede o crescimento";
    expect(clipAtWord(clause, 75)).toBe("A nota conta como o sal conservava os alimentos…");
    const words = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda";
    expect(clipAtWord(words, 28)).toBe("alpha beta gamma delta…");
    const cut = clipAtWord(
      "Ela impede o crescimento dos patógenos de todos os tipos conhecidos",
      22
    );
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/\s(o|de|a)…$/u);
  });
});
