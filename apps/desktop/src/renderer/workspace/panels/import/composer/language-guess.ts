/**
 * The part composer's language guess (D47, final-plan item 8): when the book has no language, the
 * part's text says which one it is, once it is long enough. The domain's `guessLanguage`
 * (`packages/domain/src/topic-tree/stopwords/index.ts`) is the model, but the renderer bundle cannot
 * reach it: `@app/domain/topic-tree` has no renderer alias (`npm run build -w @app/desktop` failed
 * on it, T239's bundling proof), and the alias file is counted. So this is the small renderer
 * heuristic the card allows: the same scoring (stopword hits, a minimum score and a lead over the
 * runner-up) over short lists of each language's most frequent function words, the words that
 * tell the five content languages apart. Local: nothing leaves the Mac.
 */

/** The languages it can name, as the language field writes them. */
export const guessedLanguages = ["pt-BR", "en", "es", "fr", "it"] as const;
export type GuessedLanguage = (typeof guessedLanguages)[number];

export const languageGuessConfig = {
  /** The text is read from its start up to this many characters. */
  maxChars: 2000,
  /** Nothing is guessed before the text has this many words. */
  minWords: 40,
  /** The winner needs this many hits, and this lead over the runner-up. */
  minScore: 4,
  minLead: 2
} as const;

/**
 * Each language's commonest function words (articles, prepositions, pronouns, conjunctions, the
 * commonest verbs), folded: lower case, no accents. A word two languages share counts half for each.
 */
const stopwords: Readonly<Record<GuessedLanguage, readonly string[]>> = {
  "pt-BR": (
    "o a os as um uma de do da dos das em no na nos nas por para com que nao se e ao aos " +
    "pelo pela mais mas como ele ela eles isso esta este sao foi ser tem seu sua quando " +
    "muito tambem ja entre sobre ate depois"
  ).split(" "),
  en: (
    "the of and to in is that it was for on are with as his they be at this have from or " +
    "by but not what all were when we there can an which their if has will would its into " +
    "than them these been who about after"
  ).split(" "),
  es: (
    "el la los las un una de del en y que por para con no se su sus al es lo como mas " +
    "pero sin sobre este esta entre cuando muy tambien hasta donde porque fue ser son hay " +
    "ya le les todo desde nos ella ellos despues"
  ).split(" "),
  fr: (
    "le la les un une des de du et en que qui dans pour pas sur au aux avec ce cette il " +
    "elle ils est sont ne se son sa ses par plus mais ou comme on nous vous leur tout " +
    "etait ont aussi quand apres entre sans"
  ).split(" "),
  it: (
    "il lo la i gli le un uno una di del della dei delle e che in per con non si su al " +
    "alla da dal come piu ma anche sono era questo questa quando molto tra fra ha hanno " +
    "nel nella suo sua loro dopo essere gia"
  ).split(" ")
};

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

let owners: Map<string, GuessedLanguage[]> | null = null;
function wordOwners(): Map<string, GuessedLanguage[]> {
  if (owners) return owners;
  owners = new Map();
  for (const language of guessedLanguages)
    for (const word of stopwords[language])
      owners.set(word, [...(owners.get(word) ?? []), language]);
  return owners;
}

/** The words of a text: letters and digits with inner apostrophes, folded. */
export function words(text: string): string[] {
  return fold(text)
    .split(/[^\p{L}\p{N}'’]+/u)
    .map((word) => word.replace(/^['’]+|['’]+$/gu, ""))
    .filter(Boolean);
}

/**
 * The language of a part's text, or null: fewer than 40 words, or no language leads clearly. Reads
 * the first 2,000 characters only, so a long text costs the same as a short one.
 */
export function guessTextLanguage(text: string): GuessedLanguage | null {
  const head = text.slice(0, languageGuessConfig.maxChars);
  const tokens = words(head);
  if (tokens.length < languageGuessConfig.minWords) return null;
  const hits = Object.fromEntries(guessedLanguages.map((language) => [language, 0])) as Record<
    GuessedLanguage,
    number
  >;
  const table = wordOwners();
  for (const token of tokens) {
    // "l'homme" and "dell'arte" carry an article before the apostrophe.
    const owning = table.get(token) ?? table.get(token.split(/['’]/u)[0] ?? "");
    if (!owning) continue;
    for (const language of owning) hits[language] += 1 / owning.length;
  }
  const [top, next] = guessedLanguages
    .map((language) => ({ language, score: hits[language] }))
    .sort((a, b) => b.score - a.score);
  return top &&
    next &&
    top.score >= languageGuessConfig.minScore &&
    top.score - next.score >= languageGuessConfig.minLead
    ? top.language
    : null;
}
