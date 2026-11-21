import type { SourceItemType } from "@app/domain";
import type { MessageKey } from "@app/i18n";

/**
 * The one field registry of a source's form (D20, D47): which fields a kind has, in which order,
 * how wide each one is drawn and which ones describe a series. The edit form at
 * `import?source=`, the composer's "Detalhes", the catalogue's page and, from T241, the form in
 * place on the Source page all mount from it, so a field has one name everywhere: the label of
 * `import.metadataFields.<name>`.
 *
 * Widths (D47): short fields are sized to their content: a number about 96 px, pages, a year or a
 * date about 160 px, an identifier (ISBN, ISSN, DOI) about 240 px; the rest take the column.
 * `carry` marks a field that describes a series rather than one source (authorship, tags,
 * language, context, the publisher or site name); T236's "Repetir da anterior" copies only those.
 */

export type FieldControl = "text" | "multiline" | "tags" | "creators" | "language" | "date";
export type FieldWidth = "number" | "short" | "identifier" | "full";

export interface FieldSpec {
  readonly name: string;
  readonly control: FieldControl;
  readonly width: FieldWidth;
  readonly carry?: true;
  /** A long value (a link, a DOI, a journal's name): its label goes above and the control takes the row. */
  readonly wide?: true;
}

const spec = (
  name: string,
  control: FieldControl = "text",
  width: FieldWidth = "full",
  carry?: true
): FieldSpec => (carry ? { name, control, width, carry } : { name, control, width });

const wideSpec = (name: string, width: FieldWidth = "full"): FieldSpec => ({
  name,
  control: "text",
  width,
  wide: true
});

/** Every field a form can show, by name. */
export const fieldSpecs: Readonly<Record<string, FieldSpec>> = Object.fromEntries(
  [
    spec("title"),
    spec("subtitle"),
    spec("creators", "creators", "full", true),
    spec("language", "language", "short", true),
    spec("description", "multiline"),
    spec("tags", "tags", "full", true),
    spec("context", "multiline", "full", true),
    spec("noteDate", "date", "short"),
    wideSpec("url"),
    spec("siteName", "text", "full", true),
    spec("publicationDate", "date", "short"),
    wideSpec("imageUrl"),
    spec("edition"),
    spec("publisher", "text", "full", true),
    spec("isbn10", "text", "identifier"),
    spec("isbn13", "text", "identifier"),
    spec("series"),
    spec("volume", "text", "number"),
    spec("pageCount", "text", "number"),
    spec("subjects"),
    spec("chapterNumber", "text", "number"),
    spec("pageStart", "text", "short"),
    spec("pageEnd", "text", "short"),
    wideSpec("publicationTitle"),
    spec("issn", "text", "identifier"),
    spec("issue", "text", "number"),
    wideSpec("doi", "identifier"),
    wideSpec("venue"),
    spec("year", "text", "short"),
    spec("abstract", "multiline"),
    spec("keywords"),
    spec("sectionNumber", "text", "number"),
    wideSpec("periodicalTitle"),
    spec("channel"),
    spec("durationSeconds", "text", "number"),
    spec("platform"),
    spec("videoId", "text", "identifier"),
    wideSpec("thumbnailUrl"),
    spec("creationDate", "date", "short"),
    spec("mimeType")
  ].map((field) => [field.name, field])
);

/** Each kind's own fields, after the common ones, in the order the form shows them. */
const kindFields: Readonly<Record<SourceItemType, readonly string[]>> = {
  PersonalNote: ["context"],
  DailyNote: ["noteDate"],
  WebArticle: ["url", "siteName", "publicationDate", "imageUrl"],
  Book: [
    "isbn13",
    "publisher",
    "publicationDate",
    "edition",
    "isbn10",
    "series",
    "volume",
    "pageCount",
    "subjects"
  ],
  BookChapter: ["chapterNumber", "pageStart", "pageEnd", "publicationDate"],
  PeriodicalIssue: [
    "publicationTitle",
    "issn",
    "volume",
    "issue",
    "publicationDate",
    "publisher",
    "pageCount"
  ],
  AcademicPaper: [
    "doi",
    "venue",
    "year",
    "publicationDate",
    "pageStart",
    "pageEnd",
    "abstract",
    "keywords"
  ],
  DocumentSection: ["sectionNumber", "pageStart", "pageEnd", "publicationDate"],
  StandaloneArticle: [
    "doi",
    "periodicalTitle",
    "volume",
    "issue",
    "publicationDate",
    "pageStart",
    "pageEnd"
  ],
  Video: ["url", "channel", "durationSeconds", "platform", "videoId", "publicationDate"],
  GenericDocument: ["creationDate", "mimeType"]
};

/** The fields a kind cannot be saved without (beyond the title and the text). */
const requiredFields: Partial<Record<SourceItemType, readonly string[]>> = {
  DailyNote: ["noteDate"],
  PeriodicalIssue: ["publicationTitle"]
};

export interface KindField extends FieldSpec {
  readonly required: boolean;
}

/**
 * The fields of a kind's "Detalhes", title excluded (the title is the page's `h1` or its own field):
 * subtitle, then the fields a series shares and a person edits most (authorship, language, tags;
 * frames 5d and 9a), then the kind's own fields, then the long texts (description, the note's
 * context) last.
 */
export function detailFields(type: SourceItemType): KindField[] {
  const own = kindFields[type].filter((name) => name !== "context");
  const names = [
    "subtitle",
    "creators",
    "language",
    "tags",
    ...own,
    "description",
    ...(type === "PersonalNote" ? ["context"] : [])
  ];
  const required = requiredFields[type] ?? [];
  return names.map((name) => ({ ...fieldSpecs[name]!, required: required.includes(name) }));
}

/** The required fields of a kind; the composer shows them beside the kind chip, not in "Detalhes". */
export function requiredDetailFields(type: SourceItemType): string[] {
  return [...(requiredFields[type] ?? [])];
}

/** The fields a series shares (T236's "Repetir da anterior" reads these). */
export function carryFields(type: SourceItemType): string[] {
  return detailFields(type)
    .filter((field) => field.carry)
    .map((field) => field.name);
}

/** The width class of a field's control (tokens of the spacing scale, never a raw pixel value). */
export const widthClass: Readonly<Record<FieldWidth, string>> = {
  number: "w-24",
  short: "w-40",
  identifier: "w-60",
  full: "w-full"
};

export const fieldLabelKey = (name: string): MessageKey =>
  `import.metadataFields.${name}` as MessageKey;

/** Whether the values hold every field the kind requires, the title included. */
export function missingRequired(type: SourceItemType, values: Record<string, string>): string[] {
  return ["title", ...requiredDetailFields(type)].filter((name) => !values[name]?.trim());
}
