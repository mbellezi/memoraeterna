import { describe, expect, it } from "vitest";

import { messages } from "./index.js";

// es, fr and it values keep their accents. For each locale a curated word list holds the
// ASCII spellings that are never the word meant (the accented spelling is, or the ASCII form is a
// different word that no value uses), and a few patterns catch a whole family at once: -cion and
// -sion in Spanish, -ee in French, the accent-bearing endings in Italian. The lists come from the
// files: they were built by checking every word of the three catalogs against the macOS spelling
// dictionaries, then keeping the spellings that were wrong in context. A value that has to stay
// as it is goes in `skipped`, with the reason; an entry no rule flags any more fails the test.

type Locale = "es" | "fr" | "it";

interface Rules {
  readonly words: readonly string[];
  readonly patterns: readonly RegExp[];
}

const edge = (source: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "iu");

const rules: Record<Locale, Rules> = {
  es: {
    words: [
      "accion",
      "aplicacion",
      "autenticacion",
      "autorizacion",
      "conexion",
      "configuracion",
      "creacion",
      "descripcion",
      "direccion",
      "duracion",
      "edicion",
      "importacion",
      "integracion",
      "notificacion",
      "operacion",
      "penalizacion",
      "publicacion",
      "recuperacion",
      "revision",
      "seccion",
      "subseccion",
      "sesion",
      "sincronizacion",
      "suscripcion",
      "verificacion",
      "version",
      "tamano",
      "resumenes",
      "academico",
      "generico",
      "periodico",
      "politica",
      "apendice",
      "titulo",
      "subtitulo",
      "articulo",
      "capitulo",
      "numero",
      "pagina",
      "paginas",
      "hibrida",
      "despues",
      "ademas",
      "tambien",
      "maximo",
      "maximos",
      "minimo",
      "salio",
      "encontro",
      "devolvio",
      "agoto",
      "expiro",
      "cancelo",
      "reintentara",
      "intentalo",
      "revisala",
      "valido",
      "validos",
      "no esta (?:instalad[oa]|list[oa]|disponible|autorizad[oa]|en uso|conectad[oa])",
      "aun no"
    ],
    patterns: [
      // -cion and -sion without the accent are never valid; the plural -ciones is spelled so.
      /(?<![\p{L}\p{N}])[a-z]{2,}(?:cion|sion)(?![\p{L}\p{N}])/iu,
      // the accent that "nombre" and "nombres" never take
      /(?<![\p{L}\p{N}])nómbres?(?![\p{L}\p{N}])/iu
    ]
  },
  fr: {
    words: [
      "reessayer",
      "reessayez",
      "theme",
      "deconnecter",
      "deconnecte",
      "demarrage",
      "demarrer",
      "demarre",
      "preparation",
      "requete",
      "reseau",
      "echoue",
      "echec",
      "necessite",
      "modele",
      "modeles",
      "memoire",
      "element",
      "elements",
      "operation",
      "tache",
      "taches",
      "resume",
      "resumes",
      "selectionne",
      "selectionnes",
      "executer",
      "repond",
      "securise",
      "verifie",
      "reponse",
      "telechargement",
      "verification",
      "numero",
      "periodique",
      "academique",
      "generique",
      "debut",
      "annee",
      "duree",
      "creation",
      "arriere",
      "metadonnees",
      "revision",
      "similarite",
      "apres",
      "fenetre",
      "temperature",
      "penalite",
      "defaut",
      "tres",
      "generation",
      "bibliotheque",
      "parametre",
      "integration",
      "acces",
      "echange",
      "edition",
      "editeur",
      "etre",
      "ete",
      "arret",
      "pret",
      "prete",
      "etend",
      "chaine",
      "francais",
      "facon",
      "lecon",
      "ca",
      "a ete"
    ],
    patterns: [
      // an ASCII word ending in -ee is a participle that lost its é (enregistree, terminee)
      /(?<![\p{L}\p{N}])[a-z]{3,}ee(?![\p{L}\p{N}])/iu
    ]
  },
  it: {
    words: [
      "puo",
      "gia",
      "piu",
      "cosi",
      "perche",
      "pero",
      "sara",
      "verra",
      "attivita",
      "similarita",
      "penalita",
      "possibilita",
      "velocita",
      "qualita",
      "funzionalita",
      "utilita",
      "capacita",
      "disponibilita",
      "compatibilita",
      "novita",
      "liberta",
      "universita",
      "citta",
      "verita",
      "quantita",
      "non e",
      "si e",
      "e (?:stato annullato|stata inviata|andato|scaduta|scaduto|cambiato|troppo grande|mancante)"
    ],
    patterns: [/^E (?:richiesta|stato|stata|necessari[oa])(?![\p{L}\p{N}])/iu]
  }
};

interface Skip {
  /** An exact key, or a key prefix that ends with a dot. */
  readonly key: string;
  readonly reason: string;
}

// Empty on purpose: no es, fr or it value needs an unaccented spelling. Add an entry only with a
// reason (a brand, an identifier, a word that is right both ways in that value).
const skipped: Record<Locale, readonly Skip[]> = { es: [], fr: [], it: [] };

const flat = (node: unknown, path = "", out: [string, string][] = []): [string, string][] => {
  if (typeof node === "string") out.push([path, node]);
  else if (node !== null && typeof node === "object")
    for (const [key, value] of Object.entries(node))
      flat(value, path === "" ? key : `${path}.${key}`, out);
  return out;
};

const matches = (entry: Skip, key: string): boolean =>
  entry.key.endsWith(".") ? key.startsWith(entry.key) : key === entry.key;

function flagged(locale: Locale, value: string): boolean {
  const text = value.replace(/\{[^{}]*\}/gu, " ");
  const { words, patterns } = rules[locale];
  return edge(words.join("|")).test(text) || patterns.some((pattern) => pattern.test(text));
}

/** The values of a catalog that lack accents, minus the skipped ones. */
function lacking(locale: Locale, catalog: unknown): string[] {
  return flat(catalog)
    .filter(([key]) => !skipped[locale].some((entry) => matches(entry, key)))
    .filter(([, value]) => flagged(locale, value))
    .map(([key, value]) => `${key}: ${value}`);
}

const locales: readonly Locale[] = ["es", "fr", "it"];

describe.each(locales)("%s values", (locale) => {
  it("keep their accents", () => {
    expect(lacking(locale, messages[locale])).toEqual([]);
  });

  it("have a skip list whose every entry is still needed", () => {
    const entries = flat(messages[locale]);
    const stale = skipped[locale].filter(
      (entry) => !entries.some(([key, value]) => matches(entry, key) && flagged(locale, value))
    );
    expect(stale).toEqual([]);
    for (const entry of skipped[locale]) expect(entry.reason.trim()).not.toBe("");
  });
});

describe("the es, fr and it word lists", () => {
  // Plants one value in a copy of the catalog; the locale files are never edited.
  const planted = (locale: Locale, key: string, value: string): unknown => {
    const copy = structuredClone(messages[locale]) as Record<string, unknown>;
    const path = key.split(".");
    let node = copy;
    for (const part of path.slice(0, -1)) node = node[part] as Record<string, unknown>;
    node[path[path.length - 1] as string] = value;
    return copy;
  };

  it.each<[Locale, string, string, string]>([
    ["es", "word of the list", "import.metadataFields.title", "Titulo del libro"],
    ["es", "the -cion suffix", "shell.toasts.dismiss", "Descartar notificacion"],
    ["es", "the -sion suffix", "errors.ai.oauthNotConnected", "Inicia sesion de nuevo"],
    ["es", "a verb that lost its accent", "errors.common.timeout", "La operación agoto el tiempo"],
    ["es", "an accent on nombre", "import.metadataFields.title", "Tu nómbre"],
    ["es", "a missing accent on está", "errors.database.notReady", "La base no esta lista"],
    ["fr", "word of the list", "shell.actions.retry", "Reessayer"],
    ["fr", "a word in a sentence", "errors.common.network", "La requete a échoué"],
    ["fr", "the -ee suffix", "errors.common.permissionDenied", "Permission refusee"],
    [
      "fr",
      "a missing accent on à",
      "errors.localModels.checksumMismatch",
      "Il a echoue a la lecture"
    ],
    ["fr", "a missing cedilla", "errors.common.unknown", "Ca ne marche pas"],
    ["it", "word of the list", "errors.ai.unsupportedTask", "Non puo farlo"],
    ["it", "an -ita word", "errors.ai.unsupportedTask", "Questa attivita non esiste"],
    ["it", "a verb e", "errors.common.timeout", "L'operazione e scaduta"],
    ["it", "a sentence-initial E", "errors.common.unauthorized", "E richiesta l'autorizzazione"]
  ])("fail on a planted %s in %s", (locale, _label, key, value) => {
    expect(lacking(locale, planted(locale, key, value))).toEqual([`${key}: ${value}`]);
  });

  it.each<[Locale, string, string, string]>([
    ["es", "import.metadataFields.title", "Título del libro", "tiene su tilde"],
    ["es", "errors.database.notReady", "La base aún no está lista", "usa aún y está"],
    ["es", "import.metadataFields.title", "Tu nombre", "nombre sin tilde es lo correcto"],
    ["fr", "shell.actions.retry", "Réessayer", "tiene su accent"],
    ["fr", "errors.common.network", "La requête a échoué à la lecture", "à et échoué"],
    ["it", "errors.ai.unsupportedTask", "Non può farlo", "usa può"],
    ["it", "errors.common.timeout", "L'operazione è scaduta", "usa è"]
  ])("accept the accented %s value %s (%s)", (locale, key, value) => {
    expect(lacking(locale, planted(locale, key, value))).toEqual([]);
  });
});
