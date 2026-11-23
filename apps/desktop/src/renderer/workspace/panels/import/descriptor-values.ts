import {
  SourceDescriptorSchema,
  type Creator,
  type MetadataFieldProvenance,
  type SourceDescriptor,
  type SourceItemType
} from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { FileMetadataExtractionResult } from "../../../../shared/ipc";
import { normalizeTags } from "../../../components/ui/tag-input";

/**
 * The form's values and the descriptor they make (D20). One flat record of strings per form, so
 * the field registry, the edit form, the composer's "Detalhes" and the catalogue all write the same
 * shape; `buildDescriptor` turns it into the schema's descriptor, `draftToValues` reads one back.
 * Creators are one line each, `role: name | affiliation` (the role and affiliation optional).
 */
export type FormValues = Record<string, string>;
export type FieldProvenance = Record<string, MetadataFieldProvenance>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The kinds that hold parts: a book's chapters, an issue's articles, a paper's sections. */
export function isContainerType(
  type: SourceItemType
): type is "Book" | "PeriodicalIssue" | "AcademicPaper" {
  return type === "Book" || type === "PeriodicalIssue" || type === "AcademicPaper";
}

/** The kinds that cannot exist without a parent; the kind chip leaves them out (D46). */
export const kindsNeedingParent: readonly SourceItemType[] = ["BookChapter", "DocumentSection"];

/** The kinds the catalogue can look up by title, ISBN or DOI. */
export function supportsEnrichment(type: SourceItemType): boolean {
  return type === "Book" || type === "AcademicPaper" || type === "StandaloneArticle";
}

/** The values a new form of this kind starts with: a daily note's date is today. */
export function initialValues(type: SourceItemType, today: Date = new Date()): FormValues {
  return {
    language: "und",
    ...(type === "DailyNote" ? { noteDate: today.toISOString().slice(0, 10) } : {}),
    ...(type === "PeriodicalIssue" ? { publicationTitle: "" } : {})
  };
}

/** The title a text suggests: its first non-empty line, without a heading's marks, at most 160. */
export function suggestSourceTitle(content: string): string {
  return (content.split("\n").find((line) => line.trim()) ?? "")
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .trim()
    .slice(0, 160);
}

/** The kind a chosen file suggests: an EPUB or a file with an ISBN is a book, a DOI a paper. */
export function suggestedFileType(file: Pick<FileMetadataExtractionResult, "mimeType" | "draft">) {
  const values = file.draft.values;
  if (file.mimeType === "application/epub+zip" || values.isbn13 || values.isbn10) return "Book";
  if (values.doi) return "AcademicPaper";
  return "GenericDocument";
}

const creatorRoles = new Set<Creator["role"]>([
  "author",
  "editor",
  "translator",
  "organizer",
  "channel",
  "host",
  "contributor"
]);

/**
 * The words a creator's role is written with in the five interface languages and in older
 * imports ("autor", "tradutora", "curatore"): each names one of the schema's roles.
 */
const roleWords: Readonly<Record<string, Creator["role"]>> = {
  autor: "author",
  autora: "author",
  auteur: "author",
  autore: "author",
  writer: "author",
  editora: "editor",
  éditeur: "editor",
  éditrice: "editor",
  curatore: "editor",
  tradutor: "translator",
  tradutora: "translator",
  traductor: "translator",
  traductora: "translator",
  traducteur: "translator",
  traductrice: "translator",
  traduttore: "translator",
  organizador: "organizer",
  organizadora: "organizer",
  organisateur: "organizer",
  organizzatore: "organizer",
  org: "organizer",
  apresentador: "host",
  presentador: "host",
  animateur: "host",
  conduttore: "host",
  canal: "channel",
  chaîne: "channel",
  canale: "channel",
  colaborador: "contributor",
  colaboradora: "contributor",
  contributeur: "contributor",
  collaboratore: "contributor"
};

/**
 * The schema's role a written role word names: its own name, a word of an interface language, or
 * "contributor" for a word the list does not hold (an older import's "ilustrador").
 */
export function creatorRoleOf(word: string): Creator["role"] {
  const role = word.trim().toLowerCase();
  if (creatorRoles.has(role as Creator["role"])) return role as Creator["role"];
  return roleWords[role] ?? "contributor";
}

/** The word names a role of the list: its own name, or a word of a language for one. */
export function creatorRoleKnown(word: string): boolean {
  const role = word.trim().toLowerCase();
  return creatorRoles.has(role as Creator["role"]) || role in roleWords;
}

/** A creator line's role word and the rest: "ilustrador: Ana Prado" → ["ilustrador", "Ana Prado"]. */
export function creatorLineParts(line: string): { word: string | null; body: string } {
  const match = line.trim().match(/^([\p{L}][\p{L}-]*)\s*:\s*(.*)$/u);
  return match ? { word: match[1]!, body: match[2]! } : { word: null, body: line.trim() };
}

/** A name that itself reads as "word: …" ("Who: The Doctor"): its role is always written out. */
const readsAsRole = (body: string) => /^[\p{L}][\p{L}-]*\s*:/u.test(body.trim());

/** The word is a role word stored for any creator of the record (an older import's "ilustrador"). */
function storedRoleWord(stored: unknown, word: string): boolean {
  if (!Array.isArray(stored)) return false;
  const wanted = word.trim().toLowerCase();
  return stored.some(
    (item) =>
      isRecord(item) && typeof item.role === "string" && item.role.trim().toLowerCase() === wanted
  );
}

/**
 * A creator line's role word and the rest, when the leading word IS a role (T241 rounds 5 and 6,
 * R1, A2): a word that names a role of the list (the schema's own or a word of an interface
 * language), or a role word stored for any creator of this record: the app wrote that word into
 * the field, so the person may keep it while changing the name ("ilustrador: Ana Maria"). Any other
 * leading word is part of the name: "Who: The Doctor", "Platão: Diálogos".
 */
export function splitCreatorLine(
  line: string,
  stored?: unknown
): { word: string | null; body: string } {
  const parts = creatorLineParts(line);
  if (!parts.word || creatorRoleKnown(parts.word)) return parts;
  if (storedRoleWord(stored, parts.word)) return parts;
  return { word: null, body: line.trim() };
}

/**
 * Creator lines as creators. `stored`: the creators a source holds, whose own role words (an older
 * import's "ilustrador") still read as roles on their lines.
 */
export function parseCreators(value: string, stored?: unknown): Creator[] {
  return value.split(/\n/).flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed) return [];
    // A role word the list does not hold is read as "contributor" (the name never takes it in).
    const { word, body } = splitCreatorLine(trimmed, stored);
    const role = word ? creatorRoleOf(word) : "author";
    const [name, affiliation] = body.split("|", 2).map((part) => part.trim());
    return name ? [{ name, role, ...(affiliation ? { affiliation } : {}) }] : [];
  });
}

/** The words a creators field shows for each role, in the interface's language (authors bare). */
export type CreatorRoleLabels = Readonly<Record<Creator["role"], string>>;

/**
 * Creator lines as one field reads them: "Helena Duarte; editor: Ana Souza" (authors bare). With
 * the interface's labels, a role the list holds is written in its language ("colaborador: Ana");
 * a stored word the list does not hold is shown as stored ("ilustrador: Ana"). An author whose
 * name itself reads as "word: …" keeps its label ("autor: Who: The Doctor"), so the field reads
 * back the same creator (R1); a role with no name yet ("autor:") stays as written (R3).
 */
export function creatorsToField(value: string, labels?: CreatorRoleLabels): string {
  return value
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      const { word, body } = creatorLineParts(trimmed);
      if (!word) return trimmed;
      const known = creatorRoles.has(word.toLowerCase() as Creator["role"])
        ? (word.toLowerCase() as Creator["role"])
        : null;
      if (!known) return trimmed;
      const label = labels?.[known] ?? known;
      if (!body.trim()) return `${label}:`;
      if (known === "author" && !readsAsRole(body)) return body;
      return `${label}: ${body}`;
    })
    .filter(Boolean)
    .join("; ");
}

/**
 * The field's text back to creator lines. A role word in the interface's language is read back as
 * its role; any other word is kept as typed, for the save to read it (a stored role word, to name
 * it; any other, as part of the name). A label with no name yet stays as typed (R3).
 */
export function creatorsFromField(value: string, labels?: CreatorRoleLabels): string {
  const byLabel = new Map(
    Object.entries(labels ?? {}).map(([role, label]) => [label.toLowerCase(), role])
  );
  return value
    .split(";")
    .map((part) => {
      const trimmed = part.trim();
      const { word, body } = creatorLineParts(trimmed);
      const role = word ? byLabel.get(word.toLowerCase()) : undefined;
      if (!role || !body.trim()) return trimmed;
      return role === "author" && !readsAsRole(body) ? body : `${role}: ${body}`;
    })
    .filter(Boolean)
    .join("\n");
}

const removeUndefined = (input: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));

/** The descriptor the values make, parsed by the schema (a failure names what is missing). */
export function buildDescriptor(
  type: SourceItemType,
  values: FormValues,
  coverAssetId: string | null,
  fieldProvenance: FieldProvenance = {},
  /** The creators the source holds: their own role words read as roles (`parseCreators`). */
  storedCreators?: unknown
) {
  const optional = (key: string) => values[key]?.trim() || undefined;
  const number = (key: string) => (optional(key) ? Number(optional(key)) : undefined);
  const list = (key: string) =>
    optional(key)
      ?.split(/\n|,/)
      .map((value) => value.trim())
      .filter(Boolean) ?? [];
  const pages = optional("pageStart")
    ? {
        start: optional("pageStart")!,
        ...(optional("pageEnd") ? { end: optional("pageEnd")! } : {})
      }
    : undefined;
  const provenance = {
    ...Object.fromEntries(
      Object.entries(values)
        .filter(([, value]) => value?.trim())
        .map(([key]) => [key, fieldProvenance[key] ?? { source: "manual" as const }])
    ),
    ...(coverAssetId ? { cover: fieldProvenance.cover ?? { source: "manual" as const } } : {})
  };
  const base = {
    type,
    title: values.title?.trim() ?? "",
    language: optional("language") ?? "und",
    creators: parseCreators(values.creators ?? "", storedCreators),
    tags: normalizeTags(list("tags")),
    provenance,
    ...(optional("subtitle") ? { subtitle: optional("subtitle") } : {}),
    ...(optional("publicationDate") ? { publicationDate: optional("publicationDate") } : {}),
    ...(optional("description") ? { description: optional("description") } : {}),
    ...(coverAssetId ? { cover: { assetId: coverAssetId } } : {})
  };
  const specific = specificFields(type, optional, number, list, pages);
  return SourceDescriptorSchema.safeParse(removeUndefined({ ...base, ...specific }));
}

/** The keys of a kind's own fields the form writes, each from the form's values. */
function specificFields(
  type: SourceItemType,
  optional: (key: string) => string | undefined,
  number: (key: string) => number | undefined,
  list: (key: string) => string[],
  pages: unknown
): Record<string, unknown> {
  return type === "PersonalNote"
    ? { context: optional("context") }
    : type === "DailyNote"
      ? { noteDate: optional("noteDate") }
      : type === "WebArticle"
        ? { url: optional("url"), siteName: optional("siteName"), imageUrl: optional("imageUrl") }
        : type === "Book"
          ? {
              edition: optional("edition"),
              publisher: optional("publisher"),
              isbn10: optional("isbn10"),
              isbn13: optional("isbn13"),
              series: optional("series"),
              volume: optional("volume"),
              pageCount: number("pageCount"),
              subjects: list("subjects")
            }
          : type === "BookChapter"
            ? {
                parentSourceItemId: optional("parentSourceItemId"),
                chapterNumber: optional("chapterNumber"),
                pages
              }
            : type === "PeriodicalIssue"
              ? {
                  publicationTitle: optional("publicationTitle"),
                  issn: optional("issn"),
                  volume: optional("volume"),
                  issue: optional("issue"),
                  publisher: optional("publisher"),
                  pageCount: number("pageCount")
                }
              : type === "AcademicPaper"
                ? {
                    doi: optional("doi"),
                    venue: optional("venue"),
                    year: number("year"),
                    abstract: optional("abstract"),
                    keywords: list("keywords"),
                    pages
                  }
                : type === "DocumentSection"
                  ? {
                      parentSourceItemId: optional("parentSourceItemId"),
                      sectionNumber: optional("sectionNumber"),
                      pages
                    }
                  : type === "StandaloneArticle"
                    ? {
                        parentSourceItemId: optional("parentSourceItemId"),
                        doi: optional("doi"),
                        periodicalTitle: optional("periodicalTitle"),
                        volume: optional("volume"),
                        issue: optional("issue"),
                        pages
                      }
                    : type === "Video"
                      ? {
                          url: optional("url"),
                          channel: optional("channel"),
                          durationSeconds: number("durationSeconds"),
                          platform: optional("platform"),
                          videoId: optional("videoId"),
                          thumbnailUrl: optional("thumbnailUrl")
                        }
                      : {
                          creationDate: optional("creationDate"),
                          mimeType: optional("mimeType")
                        };
}

/** The form fields that hold a list, joined with commas while edited. */
const listKeys = ["tags", "subjects", "keywords"] as const;

const commonKeys = [
  "type",
  "title",
  "language",
  "creators",
  "tags",
  "provenance",
  "subtitle",
  "publicationDate",
  "description",
  "cover"
];

/** Every descriptor key the form writes for a kind (a cleared field is one of them, and stays cleared). */
export function formOwnedKeys(type: SourceItemType): ReadonlySet<string> {
  const none = () => undefined;
  return new Set([
    ...commonKeys,
    ...Object.keys(specificFields(type, none, none, () => [], undefined))
  ]);
}

/** A descriptor (or a file's or the catalogue's draft values) read back as form values. */
export function draftToValues(values: Record<string, unknown>): FormValues {
  return Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      if (value === undefined || value === null || key === "cover" || key === "provenance")
        return [];
      if (key === "creators" && Array.isArray(value))
        return [
          [
            key,
            value
              .map((item) => {
                if (!isRecord(item) || typeof item.name !== "string") return "";
                const role = typeof item.role === "string" ? item.role : "author";
                return `${role}: ${item.name}${typeof item.affiliation === "string" ? ` | ${item.affiliation}` : ""}`;
              })
              .filter(Boolean)
              .join("\n")
          ]
        ];
      if (Array.isArray(value)) return [[key, value.join(", ")]];
      if (key === "pages" && isRecord(value))
        return [
          ["pageStart", String(value.start ?? "")],
          ["pageEnd", String(value.end ?? "")]
        ];
      if (isRecord(value)) return [];
      return [[key, String(value)]];
    })
  );
}

/** A provenance record with a page range spread to the two page fields that show it. */
export function expandProvenance(provenance: FieldProvenance): FieldProvenance {
  return {
    ...provenance,
    ...(provenance.pages ? { pageStart: provenance.pages, pageEnd: provenance.pages } : {})
  };
}

/** The stored creators that have a name: the field's lines, in their order. */
export function namedCreators(stored: unknown): Array<Record<string, unknown>> {
  return Array.isArray(stored)
    ? stored.filter(
        (item): item is Record<string, unknown> => isRecord(item) && typeof item.name === "string"
      )
    : [];
}

/** A name as the matching compares it: no accents, one case, single spaces. */
export function normalCreatorName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("und")
    .replace(/\s+/g, " ")
    .trim();
}

/** Levenshtein distance between two short strings. */
function editDistance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= right.length; j += 1)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1)
      );
    row = next;
  }
  return row[right.length]!;
}

/**
 * How alike two normalized names are when they are near enough to be the same person (A1), else
 * null: an edit distance within max(2, a quarter of the longer name) and under half of it (so "Ana"
 * is never "Bia"), or one name's words a subset of the other's ("Ana" and "Ana Maria").
 */
function nameLikeness(left: string, right: string): number | null {
  const longer = Math.max(left.length, right.length);
  if (longer === 0) return null;
  const distance = editDistance(left, right);
  if (distance <= Math.max(2, Math.floor(longer / 4)) && distance * 2 < longer)
    return 1 - distance / longer;
  const leftWords = new Set(left.split(" "));
  const rightWords = new Set(right.split(" "));
  const [few, many] =
    leftWords.size <= rightWords.size ? [leftWords, rightWords] : [rightWords, leftWords];
  if ([...few].every((word) => many.has(word))) return (few.size / many.size) * 0.9;
  return null;
}

const storedRoleOf = (item: Record<string, unknown>): Creator["role"] =>
  creatorRoleOf(typeof item.role === "string" ? item.role : "author");

/**
 * Which stored creator each written creator is (T241 round 6, A1), by its place among the stored
 * ones that have a name (`namedCreators`), or null for a new one; one to one, best first. An
 * identifier never moves to a different person, so place alone never pairs:
 * 1. the same name (case, accents and spaces aside) and the same role; then the same name with
 *    another role, only where one stored and one written creator have that name (two stored
 *    creators of one name are told apart by role; when neither role nor anything else tells them
 *    apart, none of them pairs);
 * 2. among the rest, names near enough (`nameLikeness`), the most alike first, ties by place;
 * 3. anything else is a new creator and carries nothing. A stored creator left unpaired loses its
 *    details (sort name, identifiers, an old nickname), which the edit page names before the save.
 */
export function matchStoredCreators(
  written: ReadonlyArray<{ name: string; role: Creator["role"] }>,
  stored: unknown
): Array<number | null> {
  const named = namedCreators(stored);
  const storedNames = named.map((item) => normalCreatorName(String(item.name)));
  const writtenNames = written.map((item) => normalCreatorName(item.name));
  const matched: Array<number | null> = written.map(() => null);
  const used = new Set<number>();
  const pairWhere = (same: (i: number, j: number) => boolean, key: (i: number) => string) => {
    const groups = new Map<string, { mine: number[]; theirs: number[] }>();
    written.forEach((_, i) => {
      if (matched[i] !== null) return;
      const group = groups.get(key(i)) ?? { mine: [], theirs: [] };
      group.mine.push(i);
      groups.set(key(i), group);
    });
    for (const group of groups.values()) {
      const [i] = group.mine;
      const theirs = named
        .map((_, j) => j)
        .filter((j) => !used.has(j) && i !== undefined && same(i, j));
      // One on each side, or nothing: two of one kind on either side cannot be told apart.
      if (group.mine.length === 1 && theirs.length === 1 && i !== undefined) {
        matched[i] = theirs[0]!;
        used.add(theirs[0]!);
      }
    }
  };
  pairWhere(
    (i, j) => storedNames[j] === writtenNames[i] && storedRoleOf(named[j]!) === written[i]!.role,
    (i) => `${writtenNames[i]}\u0000${written[i]!.role}`
  );
  pairWhere(
    (i, j) => storedNames[j] === writtenNames[i],
    (i) => writtenNames[i]!
  );
  const near: Array<{ i: number; j: number; likeness: number }> = [];
  written.forEach((_, i) => {
    if (matched[i] !== null) return;
    named.forEach((_, j) => {
      // The same name that step 1 left unpaired stays so: it could not be told apart.
      if (used.has(j) || storedNames[j] === writtenNames[i]) return;
      const likeness = nameLikeness(writtenNames[i]!, storedNames[j]!);
      if (likeness !== null) near.push({ i, j, likeness });
    });
  });
  near.sort(
    (a, b) => b.likeness - a.likeness || Math.abs(a.i - a.j) - Math.abs(b.i - b.j) || a.i - b.i
  );
  for (const { i, j } of near) {
    if (matched[i] !== null || used.has(j)) continue;
    matched[i] = j;
    used.add(j);
  }
  return matched;
}

/** The stored creators' details the line does not show (sort name, identifiers): `storedCreatorFor`. */
function keepCreatorDetails(
  creators: SourceDescriptor["creators"],
  stored: unknown
): SourceDescriptor["creators"] {
  if (!Array.isArray(stored)) return creators;
  const named = namedCreators(stored);
  const places = matchStoredCreators(creators, stored);
  return creators.map((creator, index) => {
    const place = places[index];
    const match = place === null || place === undefined ? null : named[place];
    if (!match) return creator;
    return {
      ...creator,
      ...(typeof match.sortName === "string" ? { sortName: match.sortName } : {}),
      ...(isRecord(match.externalIds)
        ? { externalIds: match.externalIds as Record<string, string> }
        : {})
    };
  });
}

/**
 * The descriptor a save writes: the form's fields over the stored descriptor (main replaces the
 * stored one whole). What the form never shows stays as it was: a contents plan (T238), a parent,
 * the cover's own details (a URL-only cover, its MIME type) and their provenance, the creators'
 * sort names and identifiers. A field the form shows and the person cleared stays cleared. A
 * stored descriptor the schema no longer accepts gives way to the form's own.
 */
export function preserveDescriptorDetails(
  descriptor: SourceDescriptor,
  original: Record<string, unknown>,
  values: FormValues
): SourceDescriptor {
  const owned = formOwnedKeys(descriptor.type);
  const carried = Object.fromEntries(Object.entries(original).filter(([key]) => !owned.has(key)));
  const storedCover = isRecord(original.cover) ? original.cover : null;
  const cover = storedCover ? { ...storedCover, ...(descriptor.cover ?? {}) } : descriptor.cover;
  const storedProvenance = isRecord(original.provenance) ? original.provenance : {};
  // The stored provenance of what is carried wins; the form's own covers only what it writes.
  const provenance = {
    ...Object.fromEntries(
      Object.entries(descriptor.provenance).filter(([key]) => !(key in carried))
    ),
    ...Object.fromEntries(
      Object.entries(storedProvenance).filter(
        ([key]) => key in carried || (key === "cover" && storedCover && !descriptor.cover)
      )
    )
  };
  const previousValues = draftToValues(original);
  const creators =
    values.creators === previousValues.creators && original.creators
      ? original.creators
      : keepCreatorDetails(descriptor.creators, original.creators);
  // A list field the person did not touch keeps its stored entries as they were: the field joins
  // them with commas, so splitting it again would cut an entry that holds a comma in two.
  const lists = Object.fromEntries(
    listKeys
      .filter(
        (key) =>
          key in descriptor && Array.isArray(original[key]) && values[key] === previousValues[key]
      )
      .map((key) => [key, original[key]])
  );
  // What the schema refuses goes alone: a carried key it refuses is left out, a kept list, the
  // stored creators, the merged cover or the merged provenance it refuses give way to the form's
  // own; every other carried key stays (B1, T241 round 2). Each pass drops at least one key, so
  // the loop ends, at the latest on the built descriptor, which the schema accepted.
  const candidate: Record<string, unknown> = {
    ...descriptor,
    ...carried,
    ...lists,
    ...(cover ? { cover } : {}),
    provenance,
    creators
  };
  for (;;) {
    const merged = SourceDescriptorSchema.safeParse(candidate);
    if (merged.success) return merged.data;
    // A key the strict schema does not know is named by the issue's `keys`, at the top level.
    const keys = new Set(
      merged.error.issues.flatMap((issue) =>
        issue.code === "unrecognized_keys" && issue.path.length === 0
          ? issue.keys
          : typeof issue.path[0] === "string"
            ? [issue.path[0]]
            : []
      )
    );
    let moved = false;
    for (const key of keys) {
      const own = (descriptor as Record<string, unknown>)[key];
      if (candidate[key] === own) continue;
      if (own === undefined) delete candidate[key];
      else candidate[key] = own;
      moved = true;
    }
    if (!moved) return descriptor;
  }
}

/** The message key an IPC error carries, or the plain unknown one. */
export function errorMessageKey(error: unknown): MessageKey {
  return error instanceof Error &&
    (error.message.startsWith("errors.") || error.message.startsWith("sourceWorkspace."))
    ? (error.message as MessageKey)
    : "errors.common.unknown";
}
