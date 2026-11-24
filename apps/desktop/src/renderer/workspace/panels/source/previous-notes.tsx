import { useEffect, useRef } from "react";
import { History } from "lucide-react";
import type { Translator } from "@app/i18n";

import { shortDate } from "../../../lib/date-format";
import { inlineLink } from "./SourceStrip";
import type { NotePath } from "./source-controller";
import { SourceNoteRows } from "./source-note-rows";
import type { NoteRow } from "./source-panel-model";

/**
 * "Notas do texto anterior" (T241, MNOTES): the notes the person edited or approved that an update
 * left with the previous text. They stay kept and open as the other notes do, but no longer feed
 * Ask and search; the line under the heading says so, with the date of the version they cite. The
 * group is folded while the source has current notes and open when it has none; nothing is drawn
 * when there are none to list. The tab's first line points to it (P4): `reveal` counts its clicks,
 * and each one opens the group and brings it into view.
 *
 * The group reads as the previous text's in words, not in colour alone (T243): its heading carries
 * the history glyph, each row ends in the date of the text it cites ("texto de 20 nov"), and the line
 * under the heading opens that version where the page shows earlier texts ("Detalhes › Versões
 * anteriores", read by `knowledge.getSourceDocument`) when it is this source's own text; a part's
 * text is read on the part's page, so the line does not promise it here.
 */
export function PreviousNotes({
  t,
  rows,
  versionAt,
  now,
  open,
  reveal = 0,
  paths,
  onOpen,
  versions,
  onShowVersion
}: {
  t: Translator;
  rows: readonly NoteRow[];
  versionAt: string | null;
  /** When the page was read: the date is said against it. */
  now: number;
  /** Open at first (the source has no current notes). */
  open: boolean;
  /** How many times the pointer line was clicked: each click opens the group and scrolls to it. */
  reveal?: number;
  paths: ReadonlyMap<string, NotePath>;
  onOpen: (address: string, options?: { replace?: boolean }) => void;
  /** The earlier texts of this source the page can open (its history's ids). */
  versions?: ReadonlySet<string>;
  /** Opens one of `versions` under "Detalhes › Versões anteriores". */
  onShowVersion?: (documentId: string) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const group = ref.current;
    if (reveal === 0 || !group) return;
    group.setAttribute("open", "");
    group.scrollIntoView?.({ block: "start", behavior: "smooth" });
    group.querySelector("summary")?.focus({ preventScroll: true });
  }, [reveal]);
  if (rows.length === 0) return null;
  const line = versionAt
    ? t("sourcePage.notes.previousLine", {
        values: { date: shortDate(t.locale, new Date(versionAt), new Date(now)) }
      })
    : t("sourcePage.notes.previousLineUndated");
  // The version the line names: the newest one the rows cite, when the page can open it.
  const newest = rows.reduce<NoteRow["cited"]>(
    (found, row) =>
      row.cited && (!found || Date.parse(row.cited.at) > Date.parse(found.at)) ? row.cited : found,
    undefined
  );
  const shown =
    newest && onShowVersion && versions?.has(newest.documentId) ? newest.documentId : null;
  return (
    <details
      ref={ref}
      data-previous-notes=""
      open={open}
      className="mt-6 scroll-mt-16 border-t border-border pt-3"
    >
      <summary className="cursor-pointer rounded-md text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <History
          aria-hidden="true"
          className="mr-1.5 inline size-4 align-[-3px] text-secondary-foreground"
        />
        {t("sourcePage.notes.previousHeading", { values: { count: rows.length } })}
      </summary>
      <p className="m-0 mt-1 mb-2 text-xs text-secondary-foreground [text-wrap:pretty]">
        {line}
        {shown ? (
          <>
            {" "}
            <button
              type="button"
              data-previous-version=""
              className={inlineLink}
              onClick={() => onShowVersion?.(shown)}
            >
              {t("sourcePage.notes.previousShowVersion")}
            </button>
          </>
        ) : null}
      </p>
      <SourceNoteRows
        t={t}
        rows={rows}
        paths={paths}
        generating={false}
        expectsMore={false}
        now={now}
        onOpen={onOpen}
      />
    </details>
  );
}

/**
 * The Notes tab's first line while notes stayed with the previous text (P4): "2 notas suas ficaram
 * com o texto anterior", a link that opens their group and scrolls to it.
 */
export function PreviousNotesPointer({
  t,
  count,
  onReveal
}: {
  t: Translator;
  count: number;
  onReveal: () => void;
}) {
  if (count === 0) return null;
  return (
    <p
      data-previous-pointer=""
      className="m-0 mb-3 flex items-center gap-1.5 text-sm text-secondary-foreground [&>svg]:size-4 [&>svg]:shrink-0"
    >
      <History aria-hidden="true" />
      <button type="button" onClick={onReveal} className={inlineLink}>
        {t(
          count === 1 ? "sourcePage.notes.previousPointerOne" : "sourcePage.notes.previousPointer",
          {
            values: { count }
          }
        )}
      </button>
    </p>
  );
}
