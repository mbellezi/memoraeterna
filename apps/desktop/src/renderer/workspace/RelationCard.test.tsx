import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import type { RelationDetail } from "@app/domain";

import {
  defaultRelationCard,
  relationCardIds,
  relationDetailOf,
  relationObjectOf,
  screenNow,
  type RelationCardFixture
} from "./relation-card-fixtures";
import {
  RelationCard,
  relationSurfaceState,
  type RelationCardState,
  type RelationPreview
} from "./RelationCard";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const noop = () => undefined;
/** The catalog holds the last two words of a sentence together with a no-break space. */
const plain = (text: string) => text.replaceAll("\u00a0", " ");

const ptScenario: RelationCardFixture = {
  ...defaultRelationCard,
  otherTitle: "No séc. XIX, sal e acidez conservavam alimentos sem gelo",
  thisTitle: "O ácido lático baixa o pH e inibe patógenos",
  otherPath: ["História da ciência", "Conservação de alimentos"],
  there: "Antes das geladeiras, a despensa tinha duas armas: o sal e o ácido.",
  here: "Abaixo de um pH de 4,2, o crescimento dos patógenos é inibido.",
  explanation: "As duas notas descrevem a mesma barreira por lados diferentes."
};

function ready(
  overrides: Partial<RelationCardFixture> = {},
  detail: Partial<RelationDetail> = {}
): RelationCardState {
  const scenario = { ...ptScenario, ...overrides };
  return {
    status: "ready",
    item: relationObjectOf(scenario),
    detail: { ...relationDetailOf(scenario), ...detail },
    otherId: relationCardIds.otherNote
  };
}

const preview = (state: RelationCardState): RelationPreview => ({ state, retry: noop });
/** The markup, with the comments React puts between adjacent text nodes taken out. */
const card = (state: RelationCardState, t = pt) =>
  renderToString(<RelationCard t={t} preview={preview(state)} now={screenNow} />).replaceAll(
    "<!-- -->",
    ""
  );

describe("the relation card", () => {
  it("says the kind, who decided and how sure, where it points, where it goes and both passages", () => {
    const html = card(ready());
    expect(html).toContain('data-surface="object-card"');
    expect(html).toContain('data-card="relation"');
    expect(html).toContain('data-state="success"');
    expect(html).toContain('data-relation-kind="supports"');
    expect(html).toContain("Apoio");
    expect(html).toContain("Jardineiro decidiu");
    expect(html).toContain("confiança alta (91%)");
    // The other note is the subject: "<title> apoia esta nota", the title quoted.
    expect(html).toContain('data-relation-sentence="in"');
    expect(html).toContain("“No séc. XIX, sal e acidez conservavam alimentos sem gelo”");
    expect(html).toContain("apoia esta nota");
    expect(html).toContain("data-go-to");
    expect(html).toContain("Vai para");
    expect(html).toContain("História da ciência");
    expect(html).toContain("Conservação de alimentos");
    expect(html).toContain("Trecho da outra nota");
    expect(html).toContain("Antes das geladeiras");
    expect(html).toContain("Trecho desta nota");
    expect(html).toContain("Abaixo de um pH de 4,2");
    expect(html).toContain("Explicação escrita pela IA local · ontem, 23:14");
    expect(html).toContain("As duas notas descrevem a mesma barreira");
    expect(html).toContain("abrir ao lado");
    expect(html).toContain("espiar");
  });

  it("puts the other passage first, whichever end of the pair it sits on", () => {
    // The other note is the lower id here; swap it so it is the higher one.
    const detail = relationDetailOf(ptScenario);
    const swapped: Partial<RelationDetail> = {
      lo: detail.hi,
      hi: detail.lo,
      passages: { lo: detail.passages.hi, hi: detail.passages.lo },
      direction: "hi_to_lo"
    };
    const html = card(ready({}, swapped));
    expect(html.indexOf("Antes das geladeiras")).toBeLessThan(html.indexOf("Abaixo de um pH"));
    expect(html).toContain('data-relation-sentence="in"');
  });

  it("states the direction from this note's side: this note is the subject", () => {
    const html = card(ready({ way: "out" }));
    expect(html).toContain('data-relation-sentence="out"');
    expect(html).toContain("Esta nota apoia");
    expect(html).not.toContain("apoia esta nota");
  });

  it("holds the passages' places: one passage missing says so on that side only", () => {
    const html = card(ready({ there: null }));
    expect(html).toContain('data-state="success"');
    expect(html).toContain('data-passage="none"');
    expect(html).toContain("A outra nota não guarda um trecho para esta conexão.");
    expect(html).toContain("Abaixo de um pH de 4,2");
    const other = card(ready({ here: null }));
    expect(other).toContain("Esta nota não guarda um trecho para esta conexão.");
    expect(other).toContain("Antes das geladeiras");
  });

  it("leaves the explanation out when none is stored, and names its writer when one is", () => {
    const bare = card(ready({ explanation: null, writer: null }));
    expect(bare).not.toContain("Explicação escrita");
    expect(bare).not.toContain("data-relation-explanation");
    expect(card(ready({ writer: "remote" }))).toContain(
      "Explicação escrita pela IA na nuvem · ontem, 23:14"
    );
    expect(card(ready({ writer: "owner" }))).toContain(
      "Explicação escrita por você · ontem, 23:14"
    );
    // A stored explanation whose provenance is unknown is shown as stored, never as someone's.
    expect(card(ready({ writer: null }))).toContain("Explicação guardada");
  });

  it("says an unknown confidence and an unknown decider in words, never a number", () => {
    const html = card(
      ready({ state: "suggested", probability: null, decider: "unknown", writer: null })
    );
    expect(html).toContain("Sugerida, sem registro de autor");
    expect(html).toContain("confiança desconhecida");
    expect(html).not.toContain("%)");
  });

  it("words a suggestion by the Gardener and a kept one as the owner's", () => {
    expect(card(ready({ state: "suggested", probability: 0.64 }))).toContain("Jardineiro sugeriu");
    // The owner's decision carries no machine confidence beside it, as on the note page.
    const kept = card(ready({ state: "kept", decider: "model", probability: 0.64 }));
    expect(kept).toContain("Você decidiu");
    expect(kept).not.toContain("confiança");
  });

  it("says the confidence in one lower-case grammar, and 'unknown' when no probability is stored", () => {
    expect(card(ready({ state: "suggested", probability: 0.64 }))).toContain(
      "confiança média (64%)"
    );
    expect(card(ready({ state: "suggested", probability: null }))).toContain(
      "confiança desconhecida"
    );
    expect(card(ready())).not.toMatch(/Confiança:/u);
  });

  it("never states a direction nobody gave: a guessed one reads as linked", () => {
    const html = card(ready({ type: "example_of", way: "none", directionShown: false }));
    expect(html).toContain('data-relation-sentence="none"');
    expect(plain(html)).toContain("estão ligadas como exemplo; a direção não foi registrada");
    expect(html).not.toContain("é exemplo desta nota");
    // Only the other note's quoted title is in the stronger face, here as in every form.
    expect(html.match(/<strong/gu)).toHaveLength(1);
    // The typer's arrow is not stated even when the stored pair has one.
    const guessed = card(
      ready({ type: "supports", way: "in", directionShown: false }, { direction: "lo_to_hi" })
    );
    expect(guessed).toContain('data-relation-sentence="none"');
    expect(plain(guessed)).toContain("estão ligadas como apoio; a direção não foi registrada");
  });

  it("reads a kind with no direction of its own the same both ways", () => {
    const html = card(ready({ type: "related", way: "none", directionShown: true }));
    expect(html).toContain('data-relation-kind="related"');
    expect(html).toContain("Esta nota está relacionada a");
  });

  it("falls back to the place of the note the link points at when the read gave no path", () => {
    const scenario = { ...ptScenario, otherPath: [] };
    const html = card({
      status: "ready",
      item: {
        ...relationObjectOf(ptScenario),
        path: [{ kind: "topic", id: relationCardIds.thisNote, title: "Microbiologia" }]
      },
      detail: relationDetailOf(scenario),
      otherId: relationCardIds.otherNote
    });
    expect(html).toContain("Vai para");
    expect(html).toContain("Microbiologia");
    // A note with no place at all has no box: the card does not say it goes "para Sem lugar".
    const none = card({
      status: "ready",
      item: { ...relationObjectOf(ptScenario), path: [] },
      detail: relationDetailOf(scenario),
      otherId: relationCardIds.otherNote
    });
    expect(none).not.toContain("data-go-to");
  });

  it("clips a long passage at a word, with the whole text on hover", () => {
    const long = "uma palavra ".repeat(60).trim();
    const html = card(ready({ there: long, here: long }));
    expect(html).toContain("…");
    expect(html).toContain(`title="${long}"`);
    expect(html).not.toContain("palavr…");
    // Quotes read in the text's own direction and language.
    expect(html).toContain('dir="auto"');
  });

  it("shows the explanation whole, however long: no button, the card's own height scrolls it", () => {
    const sentences = "Esta é uma frase completa sobre a barreira do pH. ".repeat(14).trim();
    const html = card(ready({ explanation: sentences }));
    expect(html).toContain("data-relation-explanation");
    expect(html).not.toContain("Ver tudo");
    expect(html).not.toContain("<button");
    expect(html.split("barreira do pH.").length - 1).toBe(14);
  });

  it("holds one measure: every quote and the explanation wrap to the card's full width", () => {
    const html = card(ready());
    // No balancing that breaks a line early (text-wrap: pretty) on the quotes or the explanation.
    for (const part of html.split("<blockquote").slice(1))
      expect(part.split("</blockquote>")[0]).not.toContain("text-wrap:pretty");
    expect(html.split("data-relation-explanation")[1]!.split("</p>")[0]).not.toContain(
      "text-wrap:pretty"
    );
  });

  it("puts how sure in the primary ink at the body size, and who decided in the secondary", () => {
    const html = card(ready());
    expect(html).toMatch(
      /<span class="text-sm font-medium whitespace-nowrap text-foreground">confiança alta \(91%\)/u
    );
    expect(html).toMatch(
      /<span class="text-xs text-secondary-foreground"[^>]*>Jardineiro decidiu/u
    );
  });

  it("explains the Gardener where it is named, from the catalog", () => {
    const html = card(ready());
    expect(html).toContain(`title="${pt("home.gardener.tip")}"`);
    // Nothing to explain when the owner decided.
    expect(card(ready({ state: "kept" }))).not.toContain(pt("home.gardener.tip"));
  });

  it("gives 'Esta nota' the weight of the rest in every form: only the quoted title is stronger", () => {
    for (const type of [
      "supports",
      "extends",
      "depends_on",
      "example_of",
      "contradicts",
      "related"
    ])
      for (const way of ["in", "out", "none"] as const) {
        const html = card(ready({ type, way, directionShown: way !== "none" }));
        expect(html.match(/<strong/gu), `${type} ${way}`).toHaveLength(1);
      }
  });

  it("styles a missing passage as a quote placeholder at the quotes' size", () => {
    const html = card(ready({ there: null }));
    expect(html).toMatch(
      /<p class="(?=[^"]*border-dashed)(?=[^"]*text-sm)[^"]*">A outra nota não guarda/u
    );
  });

  it("is the empty state when neither note keeps a passage nor an explanation is stored", () => {
    const state = ready({ there: null, here: null, explanation: null, writer: null });
    expect(relationSurfaceState(state)).toBe("empty");
    const html = card(state);
    expect(html).toContain('data-state="empty"');
    expect(html).toContain("Nenhuma das duas notas guarda um trecho para esta conexão.");
    // What the card still knows stays: the kind, who decided and where it goes.
    expect(html).toContain("Apoio");
    expect(html).toContain("Vai para");
  });

  it("holds its layout while loading: a busy status and bars, and says only what it knows", () => {
    const html = card({ status: "loading" });
    expect(html).toContain('data-state="loading"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Carregando");
    // The keys come with the content, not before it.
    expect(html).not.toContain("abrir ao lado");
  });

  it("says plainly what failed, keeps nothing changed and offers one way back", () => {
    const html = card({ status: "error" });
    expect(html).toContain('data-state="error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Não foi possível ler a prévia.");
    expect(html.match(/Tentar de novo/gu)).toHaveLength(1);
    // Failed, the card says only what it knows: no keys.
    expect(html).not.toContain("abrir ao lado");
  });

  it("is empty for a connection that no longer shows, or whose note is no end of it", () => {
    const gone = card({ status: "missing" });
    expect(gone).toContain('data-state="empty"');
    expect(gone).toContain("Esta conexão não aparece mais.");
    const stranger: RelationCardState = {
      ...(ready() as Extract<RelationCardState, { status: "ready" }>),
      otherId: relationCardIds.relation
    };
    expect(relationSurfaceState(stranger)).toBe("empty");
    expect(card(stranger)).toContain("Esta conexão não aparece mais.");
    expect(card(stranger)).not.toContain("Trecho da outra nota");
  });

  it("reads in English", () => {
    const html = card(
      ready({
        otherTitle: "In the 19th century, salt and acidity kept food without ice",
        there: "Salt pulled the water out.",
        here: "Below a pH of 4.2 pathogens stop.",
        explanation: "Both describe one barrier."
      }),
      en
    );
    expect(html).toContain("Support");
    expect(html).toContain("The Gardener decided");
    expect(html).toContain("high confidence (91%)");
    expect(html).toContain("supports this note");
    expect(html).toContain("Go to");
    expect(html).toContain("Passage from the other note");
    expect(html).toContain("Passage from this note");
    expect(html).toContain("Explanation written by the local AI · yesterday, 11:14");
  });
});
