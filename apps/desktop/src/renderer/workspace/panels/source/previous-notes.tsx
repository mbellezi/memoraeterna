import { useEffect, useRef } from "react";
import { ChevronRight, History } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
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
/** The group is open at first while it has this many rows or fewer (T243). */
const openUpTo = 5;

export function PreviousNotes({
  t,
  rows,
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
  // The version the line names AND opens (V8): the newest of this source's own texts the rows cite.
  // A part's newer text, which the page cannot open here, never hides it nor dates the line; with
  // no openable version the line names no date ("uma versão anterior").
  const newest = rows.reduce<NoteRow["cited"]>(
    (found, row) =>
      row.cited &&
      versions?.has(row.cited.documentId) &&
      (!found || Date.parse(row.cited.at) > Date.parse(found.at))
        ? row.cited
        : found,
    undefined
  );
  const line = newest
    ? t("sourcePage.notes.previousLine", {
        values: { date: shortDate(t.locale, new Date(newest.at), new Date(now)) }
      })
    : t("sourcePage.notes.previousLineUndated");
  const shown = newest && onShowVersion ? newest.documentId : null;
  return (
    <details
      ref={ref}
      data-previous-notes=""
      // T243: open while the group is short (five rows or fewer): the pointer's sentence leads to
      // rows in sight, not to a folded heading.
      open={open || rows.length <= openUpTo}
      className="group mt-6 scroll-mt-24 border-t border-border pt-3"
    >
      {/* A6: the kit's chevron, as the page's other disclosures ("Saiba mais"), never the
          browser's text triangle. */}
      <summary
        className={cn(
          "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-semibold text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          "[&::-webkit-details-marker]:hidden"
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-secondary-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <History aria-hidden="true" className="size-4 shrink-0 text-secondary-foreground" />
        {t("sourcePage.notes.previousHeading", { values: { count: rows.length } })}
      </summary>
      <p className="m-0 mt-1 mb-2 text-xs text-secondary-foreground [text-wrap:pretty]">{line}</p>
      {/* A6: the way to that version on its own line, its focus ring clear of the sentence. */}
      {shown ? (
        <p className="m-0 mb-2">
          <button
            type="button"
            data-previous-version=""
            className={cn(inlineLink, "text-xs")}
            onClick={() => onShowVersion?.(shown)}
          >
            {t("sourcePage.notes.previousShowVersion")}
          </button>
        </p>
      ) : null}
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
