import type { SourceItemType } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import { detailFields, missingRequired } from "../field-registry";
import type { FormValues } from "../descriptor-values";
import { kindOfEntry, valuesOfEntry, type CatalogueEntry } from "../import-model";

/**
 * The container entry (D47, frames 7a-7g; T242) without rendering anything: the kinds its chip
 * offers, where an identifier moves the chip, what "Criar livro" creates with, and what blocks it.
 * The entry itself ("Título, ISBN, DOI ou link") is read by `recogniseCatalogueEntry`: an ISBN-10
 * or ISBN-13 with its check digit, a DOI, a link, else a title. Nothing here asks any service.
 */

/** The chip's kinds on the entry page: what a book, a magazine's issue or a paper is made as. */
export const containerEntryKinds = ["Book", "PeriodicalIssue", "AcademicPaper"] as const;
export type ContainerEntryKind = (typeof containerEntryKinds)[number];

export function isContainerEntryKind(kind: SourceItemType): kind is ContainerEntryKind {
  return (containerEntryKinds as readonly string[]).includes(kind);
}

/**
 * The kind after the entry changed: an ISBN makes a book and a DOI a paper, unless the person set
 * the chip by hand (a magazine's issue with an ISBN stays an issue). A title or a link moves nothing.
 */
export function kindAfterEntry(input: {
  current: SourceItemType;
  entry: CatalogueEntry;
  byHand: boolean;
}): SourceItemType {
  const identified = kindOfEntry(input.entry);
  return identified && !input.byHand ? identified : input.current;
}

/** Whether the entry's identifier would have moved the chip, but the chip was set by hand. */
export function identifierHeld(input: {
  current: SourceItemType;
  entry: CatalogueEntry;
  byHand: boolean;
}): boolean {
  const identified = kindOfEntry(input.entry);
  return input.byHand && identified !== null && identified !== input.current;
}

/**
 * Whether a typed ISBN or DOI has no field in the kind set by hand (an issue keeps no ISBN, a book
 * no DOI): it is not saved, and the entry says so instead of dropping it silently.
 */
export function identifierDropped(kind: SourceItemType, entry: CatalogueEntry): boolean {
  if (entry.kind !== "isbn" && entry.kind !== "doi") return false;
  const fields = new Set(detailFields(kind).map((field) => field.name));
  return Object.keys(valuesOfEntry(entry)).some((name) => !fields.has(name));
}

/**
 * The values "Criar livro" creates with: what the form holds, the entry's title when no record
 * gave one, and a typed ISBN or DOI in its empty field. A value the person or a record wrote is
 * never replaced. A link is never a container's: it goes to the web article's composer instead.
 */
export function entryCreateValues(entry: CatalogueEntry, values: FormValues): FormValues {
  if (entry.kind === "url" || entry.kind === "empty") return { ...values };
  const typed = valuesOfEntry(entry);
  const filled = Object.entries(typed).filter(([name]) => !(values[name] ?? "").trim());
  return { ...values, ...Object.fromEntries(filled.map(([name, value]) => [name, value.trim()])) };
}

export type EntryGate =
  { ready: true } | { ready: false; reason: "title" | "publicationTitle" | "link" };

/**
 * What blocks the entry's primary: a link (it is a web article, not a container), a missing title
 * (an ISBN with no record still needs one), and an issue without its publication's name.
 */
export function entryCreateGate(
  kind: SourceItemType,
  entry: CatalogueEntry,
  values: FormValues
): EntryGate {
  if (entry.kind === "url") return { ready: false, reason: "link" };
  const missing = missingRequired(kind, values);
  if (missing.includes("title")) return { ready: false, reason: "title" };
  if (missing.includes("publicationTitle")) return { ready: false, reason: "publicationTitle" };
  return { ready: true };
}

/** A kind's name in a sentence ("o tipo fica Edição de periódico"), each key written out. */
export const kindNameKeys: Readonly<Record<SourceItemType, MessageKey>> = {
  PersonalNote: "import.sourceTypes.PersonalNote",
  DailyNote: "import.sourceTypes.DailyNote",
  WebArticle: "import.sourceTypes.WebArticle",
  Book: "import.sourceTypes.Book",
  BookChapter: "import.sourceTypes.BookChapter",
  StandaloneArticle: "import.sourceTypes.StandaloneArticle",
  PeriodicalIssue: "import.sourceTypes.PeriodicalIssue",
  AcademicPaper: "import.sourceTypes.AcademicPaper",
  DocumentSection: "import.sourceTypes.DocumentSection",
  Video: "import.sourceTypes.Video",
  GenericDocument: "import.sourceTypes.GenericDocument"
};

const filledKeys: Readonly<Record<"isbn" | "doi", Readonly<Record<string, MessageKey>>>> = {
  isbn: {
    openLibrary: "import.container.filled.isbn.openLibrary",
    googleBooks: "import.container.filled.isbn.googleBooks",
    crossref: "import.container.filled.isbn.crossref",
    other: "import.container.filled.isbn.other"
  },
  doi: {
    openLibrary: "import.container.filled.doi.openLibrary",
    googleBooks: "import.container.filled.doi.googleBooks",
    crossref: "import.container.filled.doi.crossref",
    other: "import.container.filled.doi.other"
  }
};

/**
 * The status of the only record of a typed identifier, filled on arrival (D47, frames 7d, 7f):
 * "Preenchido pelo catálogo: o único registro deste DOI, do Crossref." Each provider keeps its own
 * article; one the copy does not name says its name (`{provider}`).
 */
export function filledKey(identifier: "isbn" | "doi", providerKey: string | undefined): MessageKey {
  return filledKeys[identifier][providerKey ?? "other"] ?? filledKeys[identifier].other!;
}

/** The primary's words: "Criar livro", "Criar edição", "Criar artigo acadêmico". */
export const createKeys: Readonly<Record<ContainerEntryKind, MessageKey>> = {
  Book: "import.container.create.Book",
  PeriodicalIssue: "import.container.create.PeriodicalIssue",
  AcademicPaper: "import.container.create.AcademicPaper"
};

/** What ⌘↵ does beside the record list (G6): "cria o livro". */
export const recordCreateKeys: Readonly<Record<ContainerEntryKind, MessageKey>> = {
  Book: "import.container.keys.create.Book",
  PeriodicalIssue: "import.container.keys.create.PeriodicalIssue",
  AcademicPaper: "import.container.keys.create.AcademicPaper"
};

/** The fold under the chip that opens the composer's text: "Texto do livro inteiro". */
export const wholeTextKeys: Readonly<Record<ContainerEntryKind, MessageKey>> = {
  Book: "import.container.wholeText.Book",
  PeriodicalIssue: "import.container.wholeText.PeriodicalIssue",
  AcademicPaper: "import.container.wholeText.AcademicPaper"
};

/** The footer's "Próximo:" line for each kind, when no record list asks for a choice first. */
export const nextKeys: Readonly<Record<ContainerEntryKind, MessageKey>> = {
  Book: "import.container.next.Book",
  PeriodicalIssue: "import.container.next.PeriodicalIssue",
  AcademicPaper: "import.container.next.AcademicPaper"
};

/**
 * The footer's next step while records are on screen (S7): the hint row by the records says how to
 * choose one or create; the footer says only what follows.
 */
export const nextAfterKeys: Readonly<Record<ContainerEntryKind, MessageKey>> = {
  Book: "import.container.next.after.Book",
  PeriodicalIssue: "import.container.next.after.PeriodicalIssue",
  AcademicPaper: "import.container.next.after.AcademicPaper"
};

/** The status line of a blocked primary, by what blocks it. */
export const gateKeys: Readonly<Record<"title" | "publicationTitle" | "link", MessageKey>> = {
  title: "import.container.missing.title",
  publicationTitle: "import.container.missing.publicationTitle",
  link: "import.container.missing.link"
};
