import type { Translator } from "@app/i18n";

import { noteRefSegments } from "./note-page-model";

const nameLength = 80;

const shortName = (name: string) =>
  name.length > nameLength ? `${name.slice(0, nameLength - 1).trimEnd()}…` : name;

/**
 * The same text as plain words, for a place that holds a string (a folded line and its tooltip):
 * the same words `NoteRefText` draws, never a raw tag or an ID.
 */
export function noteRefPlainText(
  text: string,
  thisId: string,
  other: { id: string; name: string },
  t: Translator
): string {
  return noteRefSegments(text.trimStart(), { thisId, otherId: other.id })
    .map((segment, index) =>
      typeof segment === "string"
        ? segment
        : segment.ref === "this"
          ? t(index === 0 ? "notePage.card.thisNoteSubject" : "notePage.card.thisNoteObject")
          : segment.ref === "other"
            ? t("notePage.card.quoted", { values: { text: shortName(other.name) } })
            : t("notePage.relations.otherNote")
    )
    .join("");
}

/**
 * Model-written text with canonical `<note-ref id="..." />` tags, as safe React nodes: this note
 * reads "this note", the other note reads as its quoted name (the one the card's sentence uses: its
 * title in a panel, its idea elsewhere), and any other reference stays inert text. A raw tag or an
 * ID is never shown.
 */
export function NoteRefText({
  text,
  thisId,
  other,
  t
}: {
  text: string;
  thisId: string;
  other: { id: string; name: string };
  t: Translator;
}) {
  const name = shortName(other.name);
  const segments = noteRefSegments(text.trimStart(), { thisId, otherId: other.id });
  return (
    <>
      {segments.map((segment, index) =>
        typeof segment === "string" ? (
          <span key={index}>{segment}</span>
        ) : segment.ref === "this" ? (
          <strong key={index} className="font-semibold">
            {/* At the start of the text it begins the sentence. */}
            {t(index === 0 ? "notePage.card.thisNoteSubject" : "notePage.card.thisNoteObject")}
          </strong>
        ) : segment.ref === "other" ? (
          <strong key={index} className="font-semibold">
            {t("notePage.card.quoted", { values: { text: name } })}
          </strong>
        ) : (
          <span key={index}>{t("notePage.relations.otherNote")}</span>
        )
      )}
    </>
  );
}
