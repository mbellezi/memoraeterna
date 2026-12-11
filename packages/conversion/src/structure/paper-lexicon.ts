/**
 * The lexical role of a scholarly article's heading: what a reader recognizes from its words alone
 * (an abstract, a body section such as Methods, back matter such as References, an appendix, a
 * contents list, or metadata that is never a division: keywords, author lines, journal labels).
 *
 * A heading has a role only when its whole title is a known label, a run of known labels joined by
 * "and"/"e"/"y"/"et"/"und"/commas ("Results and discussion", "Conclusions, limitations and future
 * research"), or a label followed by a colon ("Introduction: from cells to cognition"). A label that
 * merely starts a longer title is not the label: "Results of the second experiment" and "Notes on
 * method" are ordinary headings. Appendix labels may be followed by anything ("Appendix B: Proofs").
 *
 * Portuguese and English are covered alike, with Spanish, French, Italian and German forms.
 */
import { canonicalHeadingText, foldHeadingText } from "./shared.js";

export type PaperSectionRole =
  "frontmatter" | "core" | "backmatter" | "appendix" | "toc" | "metadata" | "unknown";

/** The stage of a body section in the usual order of an article. */
export type PaperSectionStage =
  "introduction" | "methods" | "results" | "discussion" | "conclusion";

export interface PaperRole {
  role: PaperSectionRole;
  stage?: PaperSectionStage;
  /** An introduction proper (not a literature review): nothing of the body comes before it. */
  opening?: boolean;
  /** Abstract-like front matter (abstract, resumo, author summary). */
  abstract?: boolean;
  /** "Summary": an abstract before the body, a conclusion after it. */
  summary?: boolean;
  /** A keywords label: the abstract it closes ends with its list. */
  keywords?: boolean;
  /** A notes label (notes, notas): repeated after each section in some reports. */
  notes?: boolean;
  /** A references label: what follows it is back matter or appendices. */
  references?: boolean;
  /** An article-type label ("Review", "Perspective"): metadata unless prose follows it. */
  articleType?: boolean;
  /** The language of the label, when the label is found in one language only. */
  language?: PaperLanguage;
}

/** The languages whose labels the lexicon reads, and in which a derived title is written. */
export type PaperLanguage = "pt" | "en" | "es" | "fr" | "it" | "de";

const OPENING = [
  "introduction",
  "introducao",
  "introduccion",
  "introduzione",
  "einleitung",
  "background",
  "antecedentes",
  "hintergrund",
  "palavras iniciais",
  "consideracoes iniciais",
  "consideraciones iniciales",
  "notas introdutorias",
  "nota introdutoria",
  "introduction generale",
  "introductory remarks",
  "preliminary remarks",
  "remarques preliminaires"
];

const INTRODUCTION = [
  "fundamentacao teorica",
  "referencial teorico",
  "marco teorico",
  "theoretical framework",
  "theoretical background",
  "conceptual framework",
  "cadre theorique",
  "quadro teorico",
  "theoretischer rahmen",
  "revisao de literatura",
  "revisao da literatura",
  "revisao bibliografica",
  "literature review",
  "review of the literature",
  "related work",
  "related works",
  "trabalhos relacionados",
  "revue de la litterature",
  "etat de l art",
  "stato dell arte",
  "objective",
  "objectives",
  "objetivo",
  "objetivos",
  "objectivo",
  "objectivos",
  "aim",
  "aims",
  "purpose"
];

const METHODS = [
  "methods",
  "method",
  "methodology",
  "materials and methods",
  "material and methods",
  "materials and method",
  "methods and materials",
  "data and methods",
  "patients and methods",
  "subjects and methods",
  "study design",
  "experimental",
  "experimental section",
  "experimental procedures",
  "experimental design",
  "case presentation",
  "case description",
  "metodos",
  "metodo",
  "metodologia",
  "metodologia da pesquisa",
  "material e metodos",
  "materiais e metodos",
  "material e metodo",
  "materiais e metodo",
  "procedimentos metodologicos",
  "percurso metodologico",
  "parte experimental",
  "relato de caso",
  "relato do caso",
  "apresentacao do caso",
  "descricao do caso",
  "materiales y metodos",
  "material y metodos",
  "metodos y materiales",
  "materiel et methodes",
  "materiels et methodes",
  "materiaux et methodes",
  "methodologie",
  "methodes",
  "materiali e metodi",
  "metodi",
  "methoden",
  "methodik",
  "methode",
  "material und methoden"
];

const RESULTS = [
  "experimental results",
  "resultados experimentais",
  "resultados experimentales",
  "resultats experimentaux",
  "results",
  "result",
  "findings",
  "resultados",
  "resultado",
  "resultats",
  "risultati",
  "ergebnisse"
];

const DISCUSSION = [
  "discussion",
  "discussions",
  "discussao",
  "discussoes",
  "discusion",
  "discussione",
  "diskussion",
  "general discussion",
  "limitations",
  "limitacoes",
  "strengths and limitations"
];

const CONCLUSION = [
  "conclusion",
  "conclusions",
  "concluding remarks",
  "final remarks",
  "final considerations",
  "closing remarks",
  "summary and conclusions",
  "summary and conclusion",
  "conclusao",
  "conclusoes",
  "consideracoes finais",
  "palavras finais",
  "comentarios finais",
  "observacoes finais",
  "conclusiones",
  "consideraciones finales",
  "remarques finales",
  "considerations finales",
  "conclusion generale",
  "conclusioni",
  "considerazioni finali",
  "schlussfolgerungen",
  "schlussbemerkungen",
  "fazit",
  "ausblick",
  "outlook",
  "perspectives",
  "future work",
  "trabalhos futuros",
  "travaux futurs",
  "lavori futuri"
];

/** Words that may follow a body label in a joined title ("Conclusions, limitations and ..."). */
const COMPLEMENTS = [
  "implications",
  "implicacoes",
  "limitations",
  "limitacoes",
  "future research",
  "future work",
  "future directions",
  "perspectives",
  "perspectivas",
  "recommendations",
  "recomendacoes",
  "recomendaciones",
  "outlook",
  "motivation",
  "motivacao",
  "other results",
  "policy implications",
  "trabalhos futuros"
];

const ABSTRACTS = [
  "abstract",
  "resumo",
  "resumen",
  "resume",
  "riassunto",
  "sommario",
  "sintesi",
  "zusammenfassung",
  "author summary",
  "plain language summary",
  "lay summary",
  "executive summary",
  "extended abstract",
  "resumo expandido",
  "graphical abstract"
];

const FRONTMATTER = [
  "highlights",
  "preface",
  "prefacio",
  "foreword",
  "avant propos",
  "premessa",
  "notations",
  "nomenclature"
];

const REFERENCES = [
  "references",
  "reference list",
  "references cited",
  "literature cited",
  "works cited",
  "cited literature",
  "bibliography",
  "bibliografia",
  "bibliographie",
  "referencias",
  "referencias bibliograficas",
  "referencias citadas",
  "bibliografia consultada",
  "riferimenti bibliografici",
  "riferimenti",
  "literatur",
  "literaturverzeichnis",
  "fontes e bibliografia"
];

const NOTES = [
  "notes",
  "notas",
  "note",
  "nota",
  "endnotes",
  "notas de rodape",
  "notas de fim",
  "notes and references"
];

const BACKMATTER = [
  "acknowledgment",
  "acknowledgments",
  "acknowledgement",
  "acknowledgements",
  "agradecimento",
  "agradecimentos",
  "nota de agradecimento",
  "agradecimiento",
  "agradecimientos",
  "remerciements",
  "ringraziamenti",
  "danksagung",
  "funding",
  "funding information",
  "funding sources",
  "financiamento",
  "fontes de financiamento",
  "financiacion",
  "financiamiento",
  "declarations",
  "declaration",
  "declaration of competing interest",
  "declaration of interests",
  "declaration of interest",
  "declaracoes",
  "declaraciones",
  "dichiarazioni",
  "competing interests",
  "conflict of interest",
  "conflicts of interest",
  "conflito de interesse",
  "conflito de interesses",
  "conflitos de interesse",
  "conflitos de interesses",
  "conflicto de intereses",
  "conflits d interets",
  "conflitti di interesse",
  "interessenkonflikt",
  "disclosure",
  "disclosures",
  "data availability",
  "data availability statement",
  "availability of data and materials",
  "availability of data",
  "disponibilidade de dados",
  "declaracao de disponibilidade de dados",
  "disponibilidad de datos",
  "author contributions",
  "authors contributions",
  "author contribution",
  "contribuicao dos autores",
  "contribuicoes dos autores",
  "contribuicao de autoria",
  "contribucion de los autores",
  "credit authorship contribution statement",
  "author statements",
  "author statement",
  "colaboradores",
  "ethics statement",
  "ethics approval",
  "ethics approval and consent to participate",
  "ethical approval",
  "consent for publication",
  "consent to publish",
  "informed consent",
  "consideracoes eticas",
  "supplementary material",
  "supplementary materials",
  "supplementary information",
  "supplementary data",
  "supplemental material",
  "supporting information",
  "material suplementar",
  "informacoes suplementares",
  "additional information",
  "informacoes adicionais",
  "abbreviations",
  "list of abbreviations",
  "abreviaturas",
  "lista de abreviaturas",
  "glossary",
  "glossario",
  "about the authors",
  "sobre os autores",
  "notes on contributors",
  "supplementary files",
  "supplementary methods"
];

const APPENDICES = [
  "appendix",
  "appendices",
  "apendice",
  "apendices",
  "annex",
  "annexes",
  "annexe",
  "anexo",
  "anexos",
  "appendice",
  "appendici",
  "anhang",
  "online appendix",
  "supplementary appendix"
];

const CONTENTS = [
  "table of contents",
  "contents",
  "sumario",
  "indice",
  "sommaire",
  "list of figures",
  "list of tables",
  "lista de figuras",
  "lista de tabelas",
  "lista de quadros"
];

/** Keyword labels: the whole title, or the label then a colon and the list ("Keywords: a; b"). */
const KEYWORDS = [
  "keywords",
  "keyword",
  "key words",
  "palavras chave",
  "palavras chaves",
  "descritores",
  "descriptors",
  "palabras clave",
  "mots cles",
  "parole chiave",
  "schlusselworter",
  "index terms",
  "jel classification",
  "jel codes"
];

/** Metadata labels: the whole title, or the label then a colon ("Received: 4 May 2024"). */
const METADATA = [
  "correspondence",
  "correspondencia",
  "endereco para correspondencia",
  "corresponding author",
  "autor correspondente",
  "autor para correspondencia",
  "autor de correspondencia",
  "auteur correspondant",
  "autore corrispondente",
  "affiliation",
  "affiliations",
  "author details",
  "author information",
  "how to cite",
  "como citar",
  "como citar este artigo",
  "suggested citation",
  "cite this article",
  "citation",
  "received",
  "accepted",
  "published",
  "academic editor",
  "copyright",
  "orcid",
  "orcid ids",
  "author",
  "authors",
  "autor",
  "autores",
  "auteur",
  "auteurs",
  "autori",
  "editor",
  "editors",
  "open access",
  "license",
  "licence",
  "terms and conditions",
  "rights and permissions",
  "publisher s note",
  "publishers note",
  "license and terms",
  "original article",
  "research article",
  "review article",
  "article",
  "artigo",
  "artigos",
  "articulo",
  "articulos",
  "artigo original",
  "artigo de revisao",
  "artigo cientifico",
  "case report",
  "short communication",
  "brief communication",
  "comunicacao breve",
  "comunicacion breve",
  "research note",
  "research letter",
  "editorial",
  "resenha",
  "book review",
  "review essay",
  "full research paper",
  "research paper",
  "original research",
  "original paper",
  "open",
  "policy forum",
  "project muse",
  "modelo institucional"
];

/**
 * Article-type labels a journal prints over the title ("Review", "Perspective"): metadata when the
 * heading holds no prose, an ordinary section title when it does (`articleType` lets the detector
 * tell them apart).
 */
const ARTICLE_TYPES = ["review", "letter", "perspective", "opinion"];

/** Labels of a structured abstract that are not body labels, with their stage. */
const ABSTRACT_LABELS: Array<[label: string, stage: number]> = [
  ["context", 0],
  ["contexto", 0],
  ["design", 1],
  ["setting", 1],
  ["participants", 1],
  ["interventions", 1],
  ["measurements", 1],
  ["main outcome measures", 1],
  ["methods and findings", 1],
  ["desenho", 1],
  ["interpretation", 4],
  ["implications", 4],
  ["contribution", 4],
  ["trial registration", 4],
  ["registration", 4]
];

const STAGE_ORDER: Record<PaperSectionStage, number> = {
  introduction: 0,
  methods: 1,
  results: 2,
  discussion: 3,
  conclusion: 4
};

interface LabelEntry {
  role: PaperSectionRole;
  stage?: PaperSectionStage;
  flags?: Partial<
    Pick<
      PaperRole,
      "opening" | "abstract" | "summary" | "notes" | "references" | "keywords" | "articleType"
    >
  >;
}

const LABELS = new Map<string, LabelEntry>();
function addLabels(labels: string[], entry: LabelEntry): void {
  for (const label of labels) if (!LABELS.has(label)) LABELS.set(label, entry);
}
addLabels(OPENING, { role: "core", stage: "introduction", flags: { opening: true } });
addLabels(INTRODUCTION, { role: "core", stage: "introduction" });
addLabels(METHODS, { role: "core", stage: "methods" });
addLabels(RESULTS, { role: "core", stage: "results" });
addLabels(DISCUSSION, { role: "core", stage: "discussion" });
addLabels(CONCLUSION, { role: "core", stage: "conclusion" });
addLabels(ABSTRACTS, { role: "frontmatter", flags: { abstract: true } });
addLabels(["summary"], { role: "frontmatter", flags: { abstract: true, summary: true } });
addLabels(FRONTMATTER, { role: "frontmatter" });
addLabels(REFERENCES, { role: "backmatter", flags: { references: true } });
addLabels(NOTES, { role: "backmatter", flags: { notes: true } });
addLabels(BACKMATTER, { role: "backmatter" });
addLabels(APPENDICES, { role: "appendix" });
addLabels(CONTENTS, { role: "toc" });
addLabels(KEYWORDS, { role: "metadata", flags: { keywords: true } });
addLabels(ARTICLE_TYPES, { role: "metadata", flags: { articleType: true } });
addLabels(METADATA, { role: "metadata" });

/**
 * The labels found in one language only (folded as the lexicon reads them). Labels shared by
 * several languages ("introduction", "resultados", "bibliografia") are no evidence of either.
 */
const LANGUAGE_LABELS: Record<PaperLanguage, string[]> = {
  pt: [
    "introducao",
    "palavras iniciais",
    "consideracoes iniciais",
    "notas introdutorias",
    "nota introdutoria",
    "fundamentacao teorica",
    "referencial teorico",
    "revisao de literatura",
    "revisao da literatura",
    "revisao bibliografica",
    "trabalhos relacionados",
    "objectivo",
    "objectivos",
    "metodologia da pesquisa",
    "material e metodos",
    "materiais e metodos",
    "material e metodo",
    "materiais e metodo",
    "procedimentos metodologicos",
    "percurso metodologico",
    "parte experimental",
    "relato de caso",
    "relato do caso",
    "apresentacao do caso",
    "descricao do caso",
    "resultados experimentais",
    "discussao",
    "discussoes",
    "limitacoes",
    "conclusao",
    "conclusoes",
    "consideracoes finais",
    "palavras finais",
    "comentarios finais",
    "observacoes finais",
    "trabalhos futuros",
    "resumo",
    "resumo expandido",
    "fontes e bibliografia",
    "notas de rodape",
    "notas de fim",
    "agradecimento",
    "agradecimentos",
    "nota de agradecimento",
    "financiamento",
    "fontes de financiamento",
    "declaracoes",
    "conflito de interesse",
    "conflito de interesses",
    "conflitos de interesse",
    "conflitos de interesses",
    "disponibilidade de dados",
    "declaracao de disponibilidade de dados",
    "contribuicao dos autores",
    "contribuicoes dos autores",
    "contribuicao de autoria",
    "consideracoes eticas",
    "material suplementar",
    "informacoes suplementares",
    "informacoes adicionais",
    "glossario",
    "sobre os autores",
    "palavras chave",
    "palavras chaves",
    "descritores"
  ],
  es: [
    "introduccion",
    "consideraciones iniciales",
    "materiales y metodos",
    "material y metodos",
    "metodos y materiales",
    "resultados experimentales",
    "discusion",
    "conclusiones",
    "consideraciones finales",
    "resumen",
    "agradecimiento",
    "agradecimientos",
    "financiacion",
    "financiamiento",
    "declaraciones",
    "conflicto de intereses",
    "disponibilidad de datos",
    "contribucion de los autores",
    "palabras clave"
  ],
  fr: [
    "introduction generale",
    "remarques preliminaires",
    "cadre theorique",
    "revue de la litterature",
    "etat de l art",
    "materiel et methodes",
    "materiels et methodes",
    "materiaux et methodes",
    "methodologie",
    "methodes",
    "resultats",
    "resultats experimentaux",
    "remarques finales",
    "considerations finales",
    "conclusion generale",
    "travaux futurs",
    "resume",
    "remerciements",
    "bibliographie",
    "conflits d interets",
    "mots cles",
    "sommaire",
    "annexe",
    "annexes"
  ],
  it: [
    "introduzione",
    "stato dell arte",
    "materiali e metodi",
    "metodi",
    "risultati",
    "discussione",
    "conclusioni",
    "considerazioni finali",
    "lavori futuri",
    "riassunto",
    "sommario",
    "sintesi",
    "ringraziamenti",
    "riferimenti bibliografici",
    "riferimenti",
    "dichiarazioni",
    "conflitti di interesse",
    "parole chiave",
    "appendice",
    "appendici"
  ],
  de: [
    "einleitung",
    "hintergrund",
    "theoretischer rahmen",
    "methoden",
    "methodik",
    "methode",
    "material und methoden",
    "ergebnisse",
    "diskussion",
    "schlussfolgerungen",
    "schlussbemerkungen",
    "fazit",
    "ausblick",
    "zusammenfassung",
    "danksagung",
    "literatur",
    "literaturverzeichnis",
    "interessenkonflikt",
    "schlusselworter",
    "anhang"
  ],
  en: [
    "abstract",
    "author summary",
    "plain language summary",
    "lay summary",
    "executive summary",
    "extended abstract",
    "graphical abstract",
    "summary",
    "highlights",
    "foreword",
    "background",
    "introductory remarks",
    "preliminary remarks",
    "theoretical framework",
    "theoretical background",
    "conceptual framework",
    "literature review",
    "review of the literature",
    "related work",
    "related works",
    "objective",
    "objectives",
    "aim",
    "aims",
    "purpose",
    "methods",
    "method",
    "methodology",
    "materials and methods",
    "material and methods",
    "materials and method",
    "methods and materials",
    "data and methods",
    "patients and methods",
    "subjects and methods",
    "study design",
    "experimental section",
    "experimental procedures",
    "experimental design",
    "case presentation",
    "case description",
    "experimental results",
    "results",
    "result",
    "findings",
    "discussions",
    "general discussion",
    "limitations",
    "strengths and limitations",
    "conclusions",
    "concluding remarks",
    "final remarks",
    "final considerations",
    "closing remarks",
    "summary and conclusions",
    "summary and conclusion",
    "outlook",
    "future work",
    "references",
    "reference list",
    "references cited",
    "literature cited",
    "works cited",
    "cited literature",
    "bibliography",
    "notes",
    "endnotes",
    "notes and references",
    "acknowledgment",
    "acknowledgments",
    "acknowledgement",
    "acknowledgements",
    "funding",
    "funding information",
    "funding sources",
    "declarations",
    "declaration of competing interest",
    "declaration of interests",
    "declaration of interest",
    "competing interests",
    "conflict of interest",
    "conflicts of interest",
    "data availability",
    "data availability statement",
    "availability of data and materials",
    "author contributions",
    "authors contributions",
    "author contribution",
    "credit authorship contribution statement",
    "author statements",
    "ethics statement",
    "supplementary material",
    "supplementary materials",
    "supplementary information",
    "supporting information",
    "additional information",
    "abbreviations",
    "list of abbreviations",
    "glossary",
    "about the authors",
    "supplementary methods",
    "appendix",
    "appendices",
    "table of contents",
    "contents",
    "keywords",
    "keyword",
    "key words",
    "index terms"
  ]
};
const LABEL_LANGUAGE = new Map<string, PaperLanguage>();
for (const [language, labels] of Object.entries(LANGUAGE_LABELS) as Array<
  [PaperLanguage, string[]]
>)
  for (const label of labels) LABEL_LANGUAGE.set(label, language);

/** Every label read in one language only, for the lexicon's own consistency test. */
export function languageTaggedLabels(): Array<[label: string, language: PaperLanguage]> {
  return [...LABEL_LANGUAGE.entries()];
}

/** Whether a folded label (as `paperLabelText` gives it) is a label of the lexicon. */
export function isPaperLabel(label: string): boolean {
  return LABELS.has(label);
}

/**
 * The title of the derived division that holds a body printed before its first titled section,
 * in the paper's language: neutral, since the document prints none.
 */
export const UNTITLED_LEAD_TITLES: Record<PaperLanguage, string> = {
  pt: "Texto inicial sem título",
  en: "Untitled opening",
  es: "Texto inicial sin título",
  fr: "Texte initial sans titre",
  it: "Testo iniziale senza titolo",
  de: "Einleitender Text ohne Titel"
};

/**
 * A paper's language from the labels its headings print: the language most of the labels read in
 * one language belong to; a tie goes to the language of the first such label (the original's
 * abstract comes before its translation); English when no label says.
 */
export function paperLanguage(roles: Iterable<PaperRole>): PaperLanguage {
  const counts = new Map<PaperLanguage, number>();
  let first: PaperLanguage | undefined;
  for (const role of roles) {
    if (!role.language) continue;
    first ??= role.language;
    counts.set(role.language, (counts.get(role.language) ?? 0) + 1);
  }
  let best: PaperLanguage = first ?? "en";
  for (const [language, count] of counts) if (count > (counts.get(best) ?? 0)) best = language;
  return best;
}

const COMPLEMENT_SET = new Set(COMPLEMENTS);
const APPENDIX_SET = new Set(APPENDICES);
const ABSTRACT_LABEL_STAGES = new Map(ABSTRACT_LABELS);
const CONNECTORS = new Set(["and", "e", "y", "et", "und", "ou", "or", "o"]);

/** Bounds of the label parser; each is tested on both sides in `paper.test.ts`. */
export const PAPER_LEXICON_LIMITS = {
  /** The longest label, in words: the parser never looks further ahead. */
  maxLabelWords: 6,
  /** Titles longer than this are never a label (a label is a few words). */
  maxLabelTitleLength: 120
} as const;

/**
 * Removes the spacing accents a converter splits from their letters ("INTRODUC ¸ ˜ AO",
 * "REFER ˆ ENCIAS"), the leading numbering ("2.1 ", "1.INTRODUÇÃO", "1-INTRODUÇÃO") and bullets,
 * and parenthetical remarks, then folds the title to lowercase words without accents.
 */
export function paperLabelText(title: string): string {
  const joined = joinSplitAccents(title.slice(0, PAPER_LEXICON_LIMITS.maxLabelTitleLength * 2))
    .replace(/\([^()]{0,200}\)/g, " ")
    .replace(/^\s*\d{1,3}(?:\.\d{1,3}){0,5}[.-](?=\p{Lu})/u, "");
  const folded = foldHeadingText(joined)
    .replace(/^[\s·•▪◦–—*-]+/u, "")
    .replace(/^\s*(?:(?:section|secao|seccion|sezione)\s+)?\d+(?:\s*\.\s*\d+)*(?:\s*[.):])?\s+/, "")
    .replace(/^\s*[ivxlcdm]+[.)]\s+/i, "")
    .replace(/^\s*[a-z][.)]\s+/i, "");
  return canonicalHeadingText(folded);
}

/**
 * Joins the first letter a converter splits from the rest of a word set in small caps
 * ("I NTRODUCTION", "M ATERIALS AND M ETHODS"). Used only when the joined title is a label: a
 * lettered heading ("A DETAILED SETUP") stays as printed.
 */
export function joinSmallCaps(title: string): string {
  return title.replace(/(^|[\s(])(\p{Lu}) (\p{Lu}{2,})(?=$|[^\p{L}])/gu, "$1$2$3");
}

/**
 * The title and role of a printed heading: a small-caps split is joined when the joined title is
 * a label and the printed one is not.
 */
export function readPaperHeadingTitle(title: string): { title: string; role: PaperRole } {
  const role = paperSectionRole(title);
  if (role.role !== "unknown" || !/(?:^|\s)\p{Lu} \p{Lu}{2}/u.test(title.slice(0, 400)))
    return { title, role };
  const joined = joinSmallCaps(title.slice(0, PAPER_LEXICON_LIMITS.maxLabelTitleLength * 2));
  const joinedRole = paperSectionRole(joined);
  return joinedRole.role === "unknown" ? { title, role } : { title: joined, role: joinedRole };
}

/** Joins the spacing accents a converter splits from their letters: "INTRODUC ¸ ˜ AO". */
export function joinSplitAccents(value: string): string {
  return value.replace(/[ \t]{0,3}[¨¯´¸ˆˇ˘˙˚˜`][ \t]{0,3}/gu, "");
}

const SPACING_ACCENTS: Record<string, string> = {
  "\u00b4": "\u0301",
  "\u02c6": "\u0302",
  "\u02dc": "\u0303",
  "\u00a8": "\u0308",
  "\u00b8": "\u0327",
  "\u02c7": "\u030c",
  "\u02da": "\u030a"
};

/**
 * Puts back the accents a converter split from their letters, when the split shows (a spacing
 * accent next to a space): "Referˆ encias" -> "Referências", "INTRODUC ¸ ˜ AO" -> "INTRODUÇÃO",
 * "representa¸ c˜ ao" -> "representação". A cedilla joins the c before it, else the c after it;
 * the other accents join the letter after them. "D´Avila" (no space) is left as printed.
 */
export function repairSplitAccents(value: string): string {
  if (!/[\u00b4\u02c6\u02dc\u00a8\u00b8\u02c7\u02da]/u.test(value)) return value;
  let output = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    const mark = SPACING_ACCENTS[character];
    const spaced = /\s/.test(value[index - 1] ?? "") || /\s/.test(value[index + 1] ?? "");
    if (!mark || !spaced) {
      output += character;
      continue;
    }
    const trimmed = output.replace(/\s+$/, "");
    if (mark === "\u0327" && /[cC]$/.test(trimmed)) {
      output = trimmed + mark;
      while (/\s/.test(value[index + 1] ?? "")) index += 1;
      continue;
    }
    let next = index + 1;
    while (next < value.length && next - index <= 2 && /\s/.test(value[next]!)) next += 1;
    const letter = value[next] ?? "";
    if (/^[A-Za-z\u0131]$/.test(letter)) {
      output = trimmed + (letter === "\u0131" ? "i" : letter) + mark;
      index = next;
    } else {
      output += character;
    }
  }
  return output.normalize("NFC");
}

/** The role of an article heading from its words (see the module comment). */
export function paperSectionRole(title: string): PaperRole {
  const text = paperLabelText(title);
  if (!text || text.length > PAPER_LEXICON_LIMITS.maxLabelTitleLength) return { role: "unknown" };
  const words = text.split(" ");
  const appendix = APPENDIX_SET.has(words[0]!) || APPENDIX_SET.has(words.slice(0, 2).join(" "));
  if (appendix) return { role: "appendix" };
  const parsed = parseLabelRun(words);
  if (parsed) return parsed;
  // "Introduction: from cells to cognition", "Keywords: a; b": a label, a colon, then more.
  const colon = /^([^:–—]{1,60})\s*(?::|\s[–—-]\s)/u.exec(foldHeadingText(title));
  if (colon) {
    const head = parseLabelRun(paperLabelText(colon[1]!).split(" "));
    if (head) return head;
  }
  return { role: "unknown" };
}

function parseLabelRun(words: string[]): PaperRole | null {
  let first: LabelEntry | undefined;
  let language: PaperLanguage | undefined;
  let index = 0;
  let expectLabel = true;
  while (index < words.length) {
    if (!expectLabel && CONNECTORS.has(words[index]!)) {
      index += 1;
      expectLabel = true;
      continue;
    }
    let matched = 0;
    let entry: LabelEntry | undefined;
    const longest = Math.min(PAPER_LEXICON_LIMITS.maxLabelWords, words.length - index);
    for (let length = longest; length > 0; length -= 1) {
      const candidate = words.slice(index, index + length).join(" ");
      const found = LABELS.get(candidate);
      if (found && (first === undefined || found.role !== "metadata")) {
        matched = length;
        entry = found;
        language ??= LABEL_LANGUAGE.get(candidate);
        break;
      }
      if (first !== undefined && COMPLEMENT_SET.has(candidate)) {
        matched = length;
        break;
      }
    }
    if (matched === 0) return null;
    if (first === undefined) first = entry;
    // A joined title takes the role of its first label, except "summary and conclusions".
    else if (first.flags?.summary && entry?.stage === "conclusion") first = entry;
    index += matched;
    expectLabel = false;
  }
  if (!first || expectLabel) return null;
  return {
    role: first.role,
    ...(first.stage ? { stage: first.stage } : {}),
    ...first.flags,
    ...(language ? { language } : {})
  };
}

/** The order of a body stage, for the labels of a structured abstract. */
export function paperStageOrder(stage: PaperSectionStage): number {
  return STAGE_ORDER[stage];
}

/**
 * The stage of a heading read as a label of a structured abstract (Background, Methods, Results,
 * Conclusions, plus labels found only in abstracts: Design, Setting, Interpretation...), or null.
 */
export function abstractLabelStage(title: string): number | null {
  const role = paperSectionRole(title);
  if (role.role === "core" && role.stage) return STAGE_ORDER[role.stage];
  return ABSTRACT_LABEL_STAGES.get(paperLabelText(title)) ?? null;
}

/** Whether a heading is a label found only in structured abstracts ("Design", "Methods and findings"). */
export function isAbstractOnlyLabel(title: string): boolean {
  return ABSTRACT_LABEL_STAGES.has(paperLabelText(title));
}
