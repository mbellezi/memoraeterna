/**
 * The text "Colar vários capítulos" opens with on the book's screens (T242, frames 6a, 6b): a short
 * text before the first heading, then the book's last three planned chapters under `#` headings.
 * Written for these screens; the words are the fixture's own.
 */

/** A paragraph written over several source lines. */
const paragraph = (...sentences: string[]) => sentences.join(" ");

const pt = [
  paragraph(
    "Antes dos três últimos capítulos, uma nota de leitura: eles retomam o que o livro construiu",
    "até aqui, do espaço-tempo curvo às partículas, e perguntam o que ainda falta para uma só teoria."
  ),
  "",
  // H2: as a PDF gives it, in title case: the plan's title is saved, the pasted one said beside it.
  "# Buracos de Minhoca e Viagem no Tempo",
  "",
  paragraph(
    "Gödel, 1949: uma solução das equações de Einstein em que se volta no tempo.",
    "O capítulo pergunta se a física permite atalhos entre regiões distantes do espaço",
    "e o que impediria uma viagem ao passado. A conjectura de proteção cronológica diz",
    "que as leis conspiram para que isso nunca aconteça em escala macroscópica."
  ),
  "",
  "# A unificação da física",
  "",
  paragraph(
    "Juntar a relatividade geral e a mecânica quântica é o problema que atravessa o livro.",
    "As teorias parciais descrevem bem seus domínios, mas falham juntas perto de uma singularidade.",
    "As cordas são uma candidata, ainda sem uma previsão que se possa testar."
  ),
  "",
  "# Conclusão",
  "",
  paragraph(
    "Por que o universo se dá ao trabalho de existir? A pergunta fica aberta.",
    "Uma teoria completa diria como o universo funciona, não por que ele existe;",
    "essa outra pergunta seria de todos, cientistas e filósofos."
  )
].join("\n");

const en = [
  paragraph(
    "Before the last three chapters, a reading note: they gather what the book has built so far,",
    "from curved space-time to the particles, and ask what is still missing for a single theory."
  ),
  "",
  "# Wormholes And Time Travel",
  "",
  paragraph(
    "Gödel, 1949: a solution of Einstein's equations in which one goes back in time.",
    "The chapter asks whether physics allows shortcuts between distant regions of space",
    "and what would stop a journey to the past. The chronology protection conjecture says",
    "the laws conspire so that it never happens at a large scale."
  ),
  "",
  "# The Unification of Physics",
  "",
  paragraph(
    "Joining general relativity and quantum mechanics is the problem that runs through the book.",
    "The partial theories describe their own domains well, but fail together near a singularity.",
    "Strings are a candidate, still without a prediction that can be tested."
  ),
  "",
  "# Conclusion",
  "",
  paragraph(
    "Why does the universe go to the bother of existing? The question stays open.",
    "A complete theory would say how the universe works, not why it exists;",
    "that other question would be everyone's, scientists and philosophers alike."
  )
].join("\n");

export const bulkScreenText = (locale: string): string => (locale.startsWith("pt") ? pt : en);

/**
 * Twelve chapters pasted at once (T243: rows in sight with a long list): the screen's `rows12`
 * state. Each heading a short title of its own, each text a line, so the list runs past the window.
 */
export const bulkScreenTwelve = (locale: string): string =>
  Array.from({ length: 12 }, (_, index) => {
    const n = index + 1;
    return locale.startsWith("pt")
      ? `# Ensaio ${n}\n\nUm texto curto do ensaio ${n}, colado com os outros onze.`
      : `# Essay ${n}\n\nA short text of essay ${n}, pasted with the other eleven.`;
  }).join("\n\n");

/**
 * The paste the flags screen opens with (T242 H5): a heading on a number a written chapter holds
 * (7), a chapter whose text is already in the Library under another title, and two "Interlúdio"
 * with two texts. `flagsLibraryMark` is in the second one's text only: the screen's fake
 * `findDuplicate` answers for it.
 */
export const flagsLibraryMark = "seta psicológica";

const flagsPt = [
  "# Capítulo 7 — Notas de releitura",
  "",
  paragraph(
    "Relendo o capítulo sobre a radiação dos buracos negros: a temperatura cai quando a massa",
    "cresce, e um buraco negro grande quase não emite nada."
  ),
  "",
  "# Sobre a seta do tempo",
  "",
  paragraph(
    "Três setas apontam do passado para o futuro: a termodinâmica, a cosmológica e a",
    `${flagsLibraryMark}, que é a da memória: lembramos o passado, não o futuro.`
  ),
  "",
  "# Interlúdio",
  "",
  "Uma pausa entre as partes: o que o leitor já tem para seguir adiante.",
  "",
  "# Interlúdio",
  "",
  "Outra pausa, antes das perguntas finais: o que ainda falta para uma só teoria."
].join("\n");

const flagsEn = [
  "# Chapter 7 — Rereading Notes",
  "",
  paragraph(
    "Rereading the chapter on black hole radiation: the temperature falls as the mass grows,",
    "and a large black hole gives off almost nothing."
  ),
  "",
  "# On the Arrow of Time",
  "",
  paragraph(
    "Three arrows point from past to future: the thermodynamic, the cosmological and the",
    `${flagsLibraryMark}, which is memory's: we remember the past, not the future.`
  ),
  "",
  "# Interlude",
  "",
  "A pause between the parts: what the reader already has to go on.",
  "",
  "# Interlude",
  "",
  "Another pause, before the last questions: what is still missing for a single theory."
].join("\n");

/** Two chapters the book has written, pasted again (the flags screen's empty state). */
export const flagsWrittenText = (locale: string): string =>
  locale.startsWith("pt")
    ? "# Nossa imagem do universo\n\nA tartaruga sob a Terra.\n\n# Espaço e tempo\n\nGalileu e Newton."
    : "# Our Picture of the Universe\n\nThe turtle under the Earth.\n\n# Space and Time\n\nGalileo and Newton.";

export const bulkFlagsText = (locale: string): string =>
  locale.startsWith("pt") ? flagsPt : flagsEn;

/**
 * The flags paste with a line before the first heading and chapter 7 (heading and text) pasted
 * again at the end (T243 R1, R2): the flags screen's `repeat` states. The copy is a repeat of the
 * row "Capítulo 7", and the line waits to join that row (the first that will be created); the row
 * clashes with the written chapter 7, so it can be left out, which drops the copy's answer and
 * undoes the join.
 */
export const bulkFlagsRepeatText = (locale: string): string => {
  const base = bulkFlagsText(locale);
  // A repeat is the same heading and the same text (K1d): chapter 7 pasted twice.
  const seven = base.split("\n\n").slice(0, 2).join("\n\n");
  const lead = locale.startsWith("pt")
    ? "Antes de tudo, uma nota sobre o que reli nesta semana."
    : "First, a note on what I reread this week.";
  return `${lead}\n\n${base}\n\n${seven}`;
};

/**
 * The paste with `##` subheadings under its chapters (T243 V1): the heading-level switch is offered,
 * so a join made at `#` and the switch to `##` can be captured (the join goes with the split).
 */
export const bulkScreenLevels = (locale: string): string => {
  const pt = locale.startsWith("pt");
  const lead = pt
    ? "Uma nota antes de tudo: os dois últimos capítulos, com as seções de cada um."
    : "A note before anything: the last two chapters, with the sections of each.";
  const parts = pt
    ? [
        "# A unificação da física",
        "## Relatividade e quântica",
        "Duas teorias que descrevem bem seus domínios.",
        "## As cordas",
        "Uma candidata, ainda sem previsão testável.",
        "# Conclusão",
        "## A pergunta aberta",
        "Por que o universo se dá ao trabalho de existir?"
      ]
    : [
        "# The Unification of Physics",
        "## Relativity and Quanta",
        "Two theories that describe their own domains well.",
        "## Strings",
        "A candidate, still without a testable prediction.",
        "# Conclusion",
        "## The Open Question",
        "Why does the universe go to the bother of existing?"
      ];
  return [lead, ...parts].join("\n\n");
};

/**
 * One text three times (T243 V2): "Interlúdio" pasted thrice before the flags paste's last row, so
 * the middle copy can be answered "Não criar" in a capture.
 */
export const bulkFlagsThreeText = (locale: string): string => {
  const pause = locale.startsWith("pt")
    ? "# Interlúdio\n\nUma pausa entre as partes: o que o leitor já tem para seguir adiante."
    : "# Interlude\n\nA pause between the parts: what the reader already has to go on.";
  const end = locale.startsWith("pt")
    ? "# Sobre a seta do tempo\n\nTrês setas apontam do passado para o futuro."
    : "# On the Arrow of Time\n\nThree arrows point from past to future.";
  return [pause, pause, pause, end].join("\n\n");
};

/**
 * A row taken back after an attempt whose text a row this paste saved has (T243 V3): two "Notas"
 * with one text and a last chapter; the second copy saved, the last chapter not; the first copy,
 * left out and taken back, is a repeat of the saved one.
 */
export const bulkResumeRepeatText = (locale: string): string =>
  locale.startsWith("pt")
    ? "# Notas de leitura\n\nO mesmo texto, colado duas vezes.\n\n# Notas de leitura\n\nO mesmo texto, colado duas vezes.\n\n# Conclusão\n\nPor que o universo se dá ao trabalho de existir?"
    : "# Reading Notes\n\nThe same text, pasted twice.\n\n# Reading Notes\n\nThe same text, pasted twice.\n\n# Conclusion\n\nWhy does the universe go to the bother of existing?";
