import { AtomicNoteRelationTypeSchema, relationBandWord } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";
import { relationTypeView } from "../../../lib/relation-stance";

// The words and fields the Source page's tabs share (F5 T139).

/**
 * What the relation list of a source says about how sure the matcher was (F3 D42): a relation the
 * owner kept says so; a relations v2 row says its band as a word ("Strong", "Possible", "Not
 * calibrated"), never a per-pair percentage; only a legacy row, whose score was a fused one, keeps
 * showing the stored percentage.
 */
export function relationConfidenceLabel(
  relation: {
    band: "apply" | "suggest" | null;
    calibration: "frozen" | "provisional" | "uncalibrated" | null;
    state: "applied" | "suggested" | "withdrawn" | "kept";
    finalScore: number;
  },
  t: Translator
): string {
  if (relation.state === "kept") return t("notePage.state.kept");
  if (relation.band === null) return `${Math.round(relation.finalScore * 100)}%`;
  const word = relationBandWord(relation);
  return word === null ? "" : t(`notePage.band.${word}`);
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
