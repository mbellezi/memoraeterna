import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { messages } from "./index.js";

// Every pt-BR value of every namespace keeps its accents. Two rules find an unaccented value:
//  1. a word list of the words a plain-ASCII value tends to drop ("nao", "possivel", ...); "esta"
//     is a demonstrative when it comes before a noun, so it only counts as a verb in front of the
//     words that follow it as one;
//  2. the suffix rule: an ASCII word that ends in -ao or -oes (-cao, -coes, -sao, ...) is never a
//     valid pt-BR word, because those endings are always written -ão and -ões.
// A value that has to stay as it is goes in `skipped`, with the reason; an entry that no longer
// matches a key, or that no rule flags any more, fails the test so the list cannot rot.

const wordList = [
  "nao",
  "sao",
  "ja",
  "voce",
  "voces",
  "tambem",
  "ate",
  "alem",
  "apos",
  "configuracao",
  "configuracoes",
  "conexao",
  "informacao",
  "informacoes",
  "possivel",
  "disponivel",
  "compativel",
  "incompativel",
  "invalido",
  "invalida",
  "memoria",
  "evidencia",
  "evidencias",
  "pagina",
  "paginas",
  "relacao",
  "relacoes",
  "autenticacao",
  "atomica",
  "automatica",
  "automatico",
  "necessaria",
  "obrigatoria",
  "hibrida",
  "hibrido",
  "maximo",
  "minimo",
  "medio",
  "padrao",
  "saida",
  "raciocinio",
  "presenca",
  "endereco",
  "conteudo",
  "concluido",
  "concluida",
  "dimensoes",
  "video",
  "videos",
  "esta (?:em|pronto|pronta|configurad[oa]|ausente|dispon[ií]vel|instalad[oa]|ocupad[oa]|autorizad[oa])"
];

const unaccentedWord = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${wordList.join("|")})(?![\\p{L}\\p{N}])`,
  "iu"
);
const unaccentedSuffix = /(?<![\p{L}\p{N}])[a-z]{2,}(?:ao|oes)(?![\p{L}\p{N}])/iu;

interface Skip {
  /** An exact key, or a key prefix that ends with a dot. */
  readonly key: string;
  readonly reason: string;
}

// Empty on purpose: no pt-BR value needs an unaccented spelling. Add an entry only with a reason.
const skipped: readonly Skip[] = [];

const flat = (node: unknown, path = "", out: [string, string][] = []): [string, string][] => {
  if (typeof node === "string") out.push([path, node]);
  else if (node !== null && typeof node === "object")
    for (const [key, value] of Object.entries(node))
      flat(value, path === "" ? key : `${path}.${key}`, out);
  return out;
};

const isSkipped = (key: string): boolean =>
  skipped.some((entry) =>
    entry.key.endsWith(".") ? key.startsWith(entry.key) : key === entry.key
  );

const flagged = (value: string): boolean => {
  const text = value.replace(/\{[^{}]*\}/gu, " ");
  return unaccentedWord.test(text) || unaccentedSuffix.test(text);
};

/** The keys of a catalog whose value lacks accents, minus the skipped ones. */
function lacking(catalog: unknown): string[] {
  return flat(catalog)
    .filter(([key, value]) => !isSkipped(key) && flagged(value))
    .map(([key, value]) => `${key}: ${value}`);
}

describe("pt-BR values of every namespace", () => {
  it("keep their accents", () => {
    expect(lacking(messages["pt-BR"])).toEqual([]);
  });

  it("have a skip list whose every entry is still needed", () => {
    const entries = flat(messages["pt-BR"]);
    const stale = skipped.filter(
      (entry) =>
        !entries.some(
          ([key, value]) =>
            (entry.key.endsWith(".") ? key.startsWith(entry.key) : key === entry.key) &&
            flagged(value)
        )
    );
    expect(stale).toEqual([]);
    for (const entry of skipped) expect(entry.reason.trim()).not.toBe("");
  });
});

describe("pt-BR messages of the Chrome extension", () => {
  it("keep their accents", () => {
    const file = new URL(
      "../../../apps/chrome-extension/public/_locales/pt_BR/messages.json",
      import.meta.url
    );
    const chrome = JSON.parse(readFileSync(file, "utf8")) as Record<string, { message: string }>;
    const catalog = Object.fromEntries(
      Object.entries(chrome).map(([key, entry]) => [key, entry.message])
    );
    expect(Object.keys(catalog).length).toBeGreaterThan(10);
    expect(lacking(catalog)).toEqual([]);
  });
});

describe("the pt-BR accent rules", () => {
  // Plants one unaccented value in a copy of the catalog; the locale file is never edited.
  const planted = (key: string, value: string): unknown => {
    const copy = structuredClone(messages["pt-BR"]) as Record<string, unknown>;
    const path = key.split(".");
    let node = copy;
    for (const part of path.slice(0, -1)) node = node[part] as Record<string, unknown>;
    node[path[path.length - 1] as string] = value;
    return copy;
  };

  it.each([
    [
      "a word of the list in a namespace the old test skipped",
      "import.unspecifiedLanguage",
      "Nao e possivel"
    ],
    ["a plural from the list", "knowledge.relations.empty", "Nenhuma evidencias aqui"],
    ["the suffix rule on a word the list does not hold", "home.calm.body", "Sincronizacao pausada"],
    ["the -oes suffix", "settings.ai.provider", "Dimensoes do modelo"],
    ["a verb use of esta", "shell.actions.save", "A base esta pronta"]
  ])("fail on %s", (_label, key, value) => {
    const found = lacking(planted(key, value));
    expect(found).toEqual([`${key}: ${value}`]);
  });

  it("accept the same values with their accents", () => {
    expect(lacking(planted("import.unspecifiedLanguage", "Não é possível"))).toEqual([]);
    expect(lacking(planted("home.calm.body", "Sincronização pausada"))).toEqual([]);
    expect(lacking(planted("shell.actions.save", "A base está pronta"))).toEqual([]);
  });

  it("leave the demonstrative esta alone", () => {
    expect(lacking(planted("home.calm.body", "Esta nota"))).toEqual([]);
  });
});
