import type { Translator } from "@app/i18n";

import { noteRefSegments } from "./note-page-model";

const nameLength = 80;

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
  const name =
    other.name.length > nameLength
      ? `${other.name.slice(0, nameLength - 1).trimEnd()}…`
      : other.name;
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
