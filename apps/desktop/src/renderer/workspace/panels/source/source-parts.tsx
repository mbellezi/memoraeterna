import { AtomicNoteRelationTypeSchema } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";
import { relationStateKey } from "../../../components/note-page/note-page-model";
import { relationTypeView } from "../../../lib/relation-stance";

// The words and fields the Source page's tabs share (F5 T139).

/**
 * What a row of a source's relation list says after the relation word (D60, which retired F3's band
 * words for the F5 vocabulary): the state a person needs to know ("Sugerida", "Mantida"), and
 * nothing of how sure the matcher was: never a band word and never a percentage. The confidence
 * word of a row ("confiança alta") needs the relation's calibrated probability, which the source
 * detail does not carry yet; until it does, an unknown confidence leaves the relation word alone.
 * An applied relation says nothing.
 */
export function relationStateLabel(
  relation: { state: "applied" | "suggested" | "withdrawn" | "kept" },
  t: Translator
): string {
  const key = relationStateKey(relation.state);
  return key === null ? "" : t(key);
}

const legacyRelationTypes = new Set(AtomicNoteRelationTypeSchema.options as readonly string[]);

/** The legacy types keep their Library words; the relations v2 write types read as on the Note page. */
export function relationTypeKey(type: string): MessageKey {
  return legacyRelationTypes.has(type)
    ? (`knowledge.relations.types.${type}` as MessageKey)
    : relationTypeView(type).wordKey;
}

export function metadataEntries(metadata: Record<string, unknown>): Array<[string, string]> {
  const descriptor = metadata.descriptor;
  if (!descriptor || typeof descriptor !== "object") return [];
  const values = descriptor as Record<string, unknown>;
  return [
    "title",
    "subtitle",
    "creators",
    "language",
    "publicationDate",
    "publisher",
    "edition",
    "isbn10",
    "isbn13",
    "doi",
    "issn",
    "venue",
    "year",
    "series",
    "volume",
    "issue",
    "chapterNumber",
    "sectionNumber",
    "pageCount",
    "url",
    "siteName",
    "platform",
    "channel",
    "durationSeconds",
    "tags",
    "subjects",
    "keywords",
    "abstract",
    "description"
  ].flatMap((key): Array<[string, string]> => {
    const value = values[key];
    if (value === undefined || value === null || value === "") return [];
    const formatted = Array.isArray(value)
      ? value
          .map((item) =>
            typeof item === "object" && item && "name" in item ? String(item.name) : String(item)
          )
          .join(", ")
      : String(value);
    return formatted ? [[key, formatted]] : [];
  });
}
