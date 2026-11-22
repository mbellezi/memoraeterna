/**
 * Note titles for the synthetic fixtures (the Ramo's 40-topic and 300-row branches and the branch
 * graph's density sets): pt-BR and en, 3 to 120 characters, built from word pools with a seeded
 * generator, so a set is the same on every machine and every run. They read like notes (a claim, a
 * short label, a long sentence) because the label board is judged on text that wraps and cuts the
 * way real titles do.
 */
import type { FixtureLanguage, Random, Text } from "./lang";

const n = (pt: string, en: string): Text => [pt, en];

const shortWords: readonly Text[] = [
  n("Cal", "Lime"),
  n("Chá", "Tea"),
  n("Sal", "Salt"),
  n("Mel", "Honey"),
  n("Pão", "Bread"),
  n("Ritmo", "Pace"),
  n("Sono", "Sleep"),
  n("Foco", "Focus"),
  n("Dado", "Datum"),
  n("Eco", "Echo"),
  n("Prova", "Proof"),
  n("Lista", "List"),
  n("Passo 1", "Step 1"),
  n("Ano 3", "Year 3")
];

const subjects: readonly Text[] = [
  n("A economia na reaprendizagem", "Relearning savings"),
  n("A medida de savings", "The savings measure"),
  n("O efeito de espaçamento", "The spacing effect"),
  n("A recuperação ativa", "Active retrieval"),
  n("O sono de ondas lentas", "Slow-wave sleep"),
  n("A fermentação lática", "Lactic fermentation"),
  n("A replicação de 1885", "The 1885 replication"),
  n("O pré-registro", "Preregistration"),
  n("Os dados abertos", "Open data"),
  n("A revisão por pares", "Peer review"),
  n("O ensino de leitura", "Reading instruction"),
  n("A memória de trabalho", "Working memory"),
  n("A decisão sob incerteza", "Decision under uncertainty"),
  n("A paisagem sonora", "The soundscape"),
  n("O hábito de estudo", "The study habit"),
  n("A tradução de poesia", "Poetry translation")
];

const verbs: readonly Text[] = [
  n("cai", "drops"),
  n("cresce", "grows"),
  n("depende de", "depends on"),
  n("explica", "explains"),
  n("contradiz", "contradicts"),
  n("confirma", "confirms"),
  n("estende", "extends"),
  n("limita", "limits"),
  n("prevê", "predicts"),
  n("reduz", "reduces"),
  n("exige", "requires"),
  n("sustenta", "supports")
];

const objects: readonly Text[] = [
  n("o intervalo da próxima revisão", "the interval to the next review"),
  n("a retenção em listas curtas", "retention in short lists"),
  n("o conhecimento prévio do aprendiz", "the learner's prior knowledge"),
  n("o custo de cada repetição", "the cost of each repetition"),
  n("a curva de esquecimento de longo prazo", "the long-term forgetting curve"),
  n("a confiança nas conclusões", "confidence in the conclusions"),
  n("o material aprendido", "the learned material"),
  n("as condições do experimento", "the experiment's conditions"),
  n("o ruído das medidas indiretas", "the noise of indirect measures"),
  n("a escala da amostra", "the scale of the sample"),
  n("o contexto de uso", "the context of use"),
  n("a escolha do critério", "the choice of criterion")
];

const tails: readonly Text[] = [
  n("em adultos saudáveis", "in healthy adults"),
  n("quando há pouco tempo", "when time is short"),
  n("mesmo sem lembrança consciente", "even without conscious recall"),
  n("nos primeiros dias depois da lista", "in the first days after the list"),
  n("segundo a replicação mais recente", "according to the latest replication"),
  n("em tarefas motoras e verbais", "in motor and verbal tasks")
];

export type TitleLength = "short" | "medium" | "long";

/** The longest title a fixture makes; the product's own limit is wider. */
export const maxTitleLength = 120;
export const minTitleLength = 3;

/** Words a title never ends on (round 4, item 8): a cut falls back to the word before them. */
const trailing: Readonly<Record<FixtureLanguage, readonly string[]>> = {
  "pt-BR": [
    "a",
    "as",
    "o",
    "os",
    "um",
    "uma",
    "de",
    "do",
    "da",
    "dos",
    "das",
    "em",
    "no",
    "na",
    "nos",
    "nas",
    "e",
    "ou",
    "que",
    "com",
    "para",
    "por",
    "ao",
    "aos",
    "sob",
    "segundo",
    "entre",
    "como",
    "se",
    "mas"
  ],
  en: [
    "a",
    "an",
    "the",
    "of",
    "in",
    "on",
    "at",
    "to",
    "and",
    "or",
    "with",
    "for",
    "by",
    "from",
    "than",
    "as"
  ]
};

function cut(title: string, limit: number, language: FixtureLanguage = "pt-BR"): string {
  if (title.length <= limit) return title;
  const head = title.slice(0, limit + 1);
  const space = head.lastIndexOf(" ");
  const cutTitle = (space > 2 ? head.slice(0, space) : title.slice(0, limit)).trimEnd();
  // A cut title never ends on a function word or a comma: it ends on the word before.
  const words = cutTitle.split(" ");
  while (
    words.length > 3 &&
    (trailing[language].includes(
      words
        .at(-1)!
        .toLowerCase()
        .replace(/[,;:]$/u, "")
    ) ||
      /[,;:]$/u.test(words.at(-1)!))
  )
    words.pop();
  return words.join(" ").replace(/[,;:]$/u, "");
}

/** One title: `short` is 3-12 characters, `medium` 25-60, `long` 80-120 (cut at a word). */
export function noteTitle(random: Random, language: FixtureLanguage, length: TitleLength): string {
  const pick = (pool: readonly Text[]): string => {
    const value = random.pick(pool);
    return language === "pt-BR" ? value[0] : value[1];
  };
  if (length === "short") return pick(shortWords);
  const parts = [pick(subjects), pick(verbs), pick(objects)];
  if (length === "long") parts.push(pick(tails), "·", pick(subjects).toLowerCase());
  else if (random.next() < 0.4) parts.push(pick(tails));
  const joined = parts.join(" ").replace(/ · /u, ", ");
  return cut(
    language === "pt-BR" ? contract(joined) : joined,
    length === "long" ? maxTitleLength : 60,
    language
  );
}

/** The pt-BR contractions a pool concatenation leaves open: "depende de o" reads "depende do" (F6 T214 D3). */
export function contract(text: string): string {
  return text
    .replace(
      /(?<![\p{L}])(de|em) (o|a|os|as)(?![\p{L}])/gu,
      (_, preposition: string, article: string) =>
        preposition === "de" ? `d${article}` : `n${article}`
    )
    .replace(/(?<![\p{L}])De (o|a|os|as)(?![\p{L}])/gu, (_, article: string) => `D${article}`);
}

/** A title length drawn like a library's: many medium, some short, some long. */
export function drawLength(random: Random): TitleLength {
  return (["short", "medium", "long"] as const)[random.weighted([2, 7, 3])] ?? "medium";
}
