import type { Translator } from "@app/i18n";

import { shortDate } from "../../../lib/date-format";
import type { NotePath } from "./source-controller";
import { SourceNoteRows } from "./source-note-rows";
import type { NoteRow } from "./source-panel-model";

/**
 * "Notas do texto anterior" (T241, MNOTES): the notes the person edited or approved that an update
 * left with the previous text. They stay kept and open as the other notes do, but no longer feed
 * Ask and search; the line under the heading says so, with the date of the version they cite. The
 * group is folded while the source has current notes and open when it has none; nothing is drawn
 * when there are none to list.
 */
export function PreviousNotes({
  t,
  rows,
  versionAt,
  now,
  open,
  paths,
  onOpen
}: {
  t: Translator;
  rows: readonly NoteRow[];
  versionAt: string | null;
  /** When the page was read: the date is said against it. */
  now: number;
  /** Open at first (the source has no current notes). */
  open: boolean;
  paths: ReadonlyMap<string, NotePath>;
  onOpen: (address: string, options?: { replace?: boolean }) => void;
}) {
  if (rows.length === 0) return null;
  const line = versionAt
    ? t("sourcePage.notes.previousLine", {
        values: { date: shortDate(t.locale, new Date(versionAt), new Date(now)) }
      })
    : t("sourcePage.notes.previousLineUndated");
  return (
    <details data-previous-notes="" open={open} className="mt-6 border-t border-border pt-3">
      <summary className="cursor-pointer rounded-md text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        {t("sourcePage.notes.previousHeading", { values: { count: rows.length } })}
      </summary>
      <p className="m-0 mt-1 mb-2 text-xs text-secondary-foreground [text-wrap:pretty]">{line}</p>
      <SourceNoteRows
        t={t}
        rows={rows}
        paths={paths}
        generating={false}
        expectsMore={false}
        onOpen={onOpen}
      />
    </details>
  );
}
