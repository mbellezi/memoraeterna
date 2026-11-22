import { describe, expect, it } from "vitest";

import { guessTextLanguage, languageGuessConfig } from "./language-guess";

const texts = {
  "pt-BR":
    "Fabiano, sinha Vitória, os dois meninos e a cachorra Baleia atravessam a caatinga seca a pé, " +
    "fugindo da estiagem. O capítulo abre o ciclo do livro: a família chega a uma fazenda " +
    "abandonada e fica, sem saber por quanto tempo. A linguagem é seca como a paisagem, com " +
    "frases curtas, quase sem diálogo, e o narrador fica perto de cada um deles.",
  en:
    "Hawking begins with the life of a star: while it burns hydrogen, the pressure of the heat " +
    "balances gravity. When the fuel runs out, the star contracts, and its fate depends on the " +
    "mass it has left. This is the first step of the argument that he builds in the chapter, " +
    "and it is the one that the rest of the book will return to.",
  es:
    "La memoria no es un archivo que se guarda y se consulta: cada vez que se recuerda algo, se " +
    "vuelve a construir. Por eso los recuerdos cambian con el tiempo y con las preguntas que les " +
    "hacemos. El autor muestra que la práctica de recuperar es más eficaz que la de releer, y " +
    "que el esfuerzo es parte del aprendizaje.",
  fr:
    "La mémoire n'est pas une archive que l'on consulte : chaque fois que l'on se souvient de " +
    "quelque chose, on le reconstruit. C'est pour cela que les souvenirs changent avec le temps " +
    "et avec les questions que nous leur posons. L'auteur montre que la récupération est plus " +
    "efficace que la relecture, et que l'effort fait partie de l'apprentissage.",
  it:
    "La memoria non è un archivio che si consulta: ogni volta che si ricorda qualcosa, lo si " +
    "ricostruisce. Per questo i ricordi cambiano con il tempo e con le domande che gli facciamo. " +
    "L'autore mostra che il recupero è più efficace della rilettura, e che lo sforzo fa parte " +
    "dell'apprendimento, anche quando sembra il contrario per chi studia molto."
} as const;

describe("the part composer's language guess", () => {
  it.each(Object.entries(texts))("names %s", (language, text) => {
    expect(guessTextLanguage(text)).toBe(language);
  });

  it("guesses nothing before the text has 40 words", () => {
    const short = texts.en
      .split(/\s+/u)
      .slice(0, languageGuessConfig.minWords - 1)
      .join(" ");
    expect(guessTextLanguage(short)).toBeNull();
    expect(guessTextLanguage("")).toBeNull();
  });

  it("guesses nothing when no language leads", () => {
    const numbers = Array.from({ length: 60 }, (_, index) => String(index)).join(" ");
    expect(guessTextLanguage(numbers)).toBeNull();
  });

  it("reads only the start of a long text", () => {
    const french = `${texts.fr} `.repeat(Math.ceil(languageGuessConfig.maxChars / texts.fr.length));
    const long = `${french}${"the of and to ".repeat(2000)}`;
    expect(guessTextLanguage(long)).toBe("fr");
  });
});
