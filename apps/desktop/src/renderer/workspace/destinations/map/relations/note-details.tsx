import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { confidenceBand, type NotePage, type NotePageRelation } from "@app/domain";
import type { Translator } from "@app/i18n";

import { noteRefPlainText } from "../../../../components/note-page/NoteRefText";
import { MarkdownPreview } from "../../../../components/reading/MarkdownEditor";
import { Button } from "../../../../components/ui/button";
import { Skeleton } from "../../../../components/ui/skeleton";
import { ReadoutSection } from "../../../../components/viz";
import { confidenceKey } from "../../../context-model";

/**
 * What the Grafo's note readout reads of a chosen note beyond the branch (the owner's request of
 * 2026-12-03): its summary and its text at the top, where the table of the same connections stood,
 * and, for each of its connections, what makes it clearer in little room: the written explanation,
 * the confidence of a suggestion, and whether the owner kept it. One read, `notes.page`.
 */

/** Reads a note's page; null when the note is gone. */
export type ReadNotePage = (noteId: string) => Promise<NotePage | null>;

export const readNotePage: ReadNotePage = (noteId) =>
  window.app.notes.page({ noteId, relationLimit: noteDetailsConfig.relationLimit });

export const noteDetailsConfig = {
  /** Every relation a page answers at once (notePageLimits.relationPageMax). */
  relationLimit: 50,
  /** A note only pointed at is read once the pointer rests this long; a chosen one at once. */
  hoverDelayMs: 150,
  /** Pages kept per lens, so moving between notes reads each once. */
  cacheSize: 40
} as const;

export type NoteDetailsState =
  | { status: "loading" }
  | { status: "ready"; page: NotePage }
  | { status: "missing" }
  | { status: "failed" };

/** A small first-in-first-out store of the pages read, per lens. */
export function createNotePageCache(size: number = noteDetailsConfig.cacheSize) {
  const pages = new Map<string, NotePage | null>();
  return {
    get: (noteId: string) => pages.get(noteId),
    has: (noteId: string) => pages.has(noteId),
    set(noteId: string, page: NotePage | null) {
      pages.delete(noteId);
      pages.set(noteId, page);
      while (pages.size > size) pages.delete(pages.keys().next().value as string);
    }
  };
}
export type NotePageCache = ReturnType<typeof createNotePageCache>;

/** The note's page for the readout: from the cache, or read after `delayMs`. */
export function useNoteDetails(
  noteId: string,
  read: ReadNotePage,
  cache: NotePageCache,
  delayMs: number
): { state: NoteDetailsState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  // What the last read for a note and an attempt answered; the state is derived from it and the
  // cache, so a note already read shows at once and the effect only answers asynchronously.
  const [answer, setAnswer] = useState<{
    noteId: string;
    attempt: number;
    state: NoteDetailsState;
  } | null>(null);
  const hit = cache.has(noteId);
  useEffect(() => {
    if (hit) return undefined;
    let live = true;
    const timer = setTimeout(
      () => {
        // A read that throws at once (no bridge) fails like one that rejects.
        Promise.resolve()
          .then(() => read(noteId))
          .then(
            (page) => {
              cache.set(noteId, page);
              if (live)
                setAnswer({
                  noteId,
                  attempt,
                  state: page ? { status: "ready", page } : { status: "missing" }
                });
            },
            () => {
              if (live) setAnswer({ noteId, attempt, state: { status: "failed" } });
            }
          );
      },
      attempt > 0 ? 0 : delayMs
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [noteId, read, cache, delayMs, attempt, hit]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  let state: NoteDetailsState = { status: "loading" };
  if (hit) {
    const page = cache.get(noteId) ?? null;
    state = page ? { status: "ready", page } : { status: "missing" };
  } else if (answer && answer.noteId === noteId && answer.attempt === attempt) {
    state = answer.state;
  }
  return { state, retry };
}

/** The summary and the text of the chosen note, the text folded to a few lines with "Mostrar tudo". */
export function NoteDetails({
  t,
  state,
  onRetry
}: {
  t: Translator;
  state: NoteDetailsState;
  onRetry: () => void;
}) {
  if (state.status === "missing") return null;
  if (state.status === "loading")
    return (
      <div className="grid gap-2" data-note-details="loading" aria-busy="true">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    );
  if (state.status === "failed")
    return (
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary-foreground"
        data-note-details="failed"
      >
        <span>{t("mapRelations.readout.note.failed")}</span>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t("ui.retry")}
        </Button>
      </div>
    );
  const { note } = state.page;
  const hasText = note.bodyMarkdown.trim() !== note.ideaStatement.trim();
  return (
    <div className="grid min-w-0 gap-4" data-note-details="ready">
      <ReadoutSection title={t("mapRelations.readout.note.summary")}>
        <p
          lang={note.language ?? undefined}
          className="m-0 text-sm leading-snug text-foreground [overflow-wrap:break-word]"
        >
          {note.ideaStatement}
        </p>
      </ReadoutSection>
      {hasText ? (
        <ReadoutSection title={t("mapRelations.readout.note.text")}>
          {/* Keyed by the note: another note's text starts folded. */}
          <FoldedText key={note.id} t={t} markdown={note.bodyMarkdown} language={note.language} />
        </ReadoutSection>
      ) : null}
    </div>
  );
}

/** The note's text in the panel's sans, folded under `max-h-48` when it runs longer. */
function FoldedText({
  t,
  markdown,
  language
}: {
  t: Translator;
  markdown: string;
  language: string | null;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const measure = () => setOverflows(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (open || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [markdown, open]);
  const folded = !open && overflows;
  return (
    <div className="grid min-w-0 gap-1">
      <div
        ref={box}
        lang={language ?? undefined}
        data-note-text={open ? "open" : "folded"}
        className={
          open
            ? "min-w-0"
            : "relative max-h-48 min-w-0 overflow-hidden" +
              (folded ? " [mask-image:linear-gradient(to_bottom,black_70%,transparent)]" : "")
        }
      >
        <MarkdownPreview markdown={markdown} emptyLabel="" compact />
      </div>
      {open || overflows ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="w-fit rounded-sm text-xs font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {open ? t("mapRelations.readout.note.showLess") : t("mapRelations.readout.note.showAll")}
        </button>
      ) : null}
    </div>
  );
}

/** What a connection row of the note adds: the state in words and the written explanation. */
export interface ConnectionDetail {
  /** "sugerida, confiança média" or "mantida por você"; null for an applied one. */
  state: string | null;
  /**
   * The explanation a model wrote, whole (the row folds it to two lines), its `<note-ref>` tags as
   * the words the Note page uses: "esta nota", the other note's quoted title.
   */
  explanation: string | null;
}

export function connectionDetail(
  t: Translator,
  relation:
    | (Pick<NotePageRelation, "state" | "probability" | "explanation"> & {
        other: Pick<NotePageRelation["other"], "id" | "title">;
      })
    | undefined,
  /** The chosen note: its `<note-ref>` reads "esta nota". */
  noteId: string
): ConnectionDetail | null {
  if (!relation) return null;
  const written = relation.explanation?.text.trim();
  const explanation = written
    ? noteRefPlainText(
        written,
        noteId,
        { id: relation.other.id, name: relation.other.title },
        t
      ).trim() || null
    : null;
  if (relation.state === "suggested") {
    const word = confidenceBand(relation.probability);
    return {
      state:
        word === "unknown"
          ? t("mapRelationsTable.suggested")
          : t("mapRelations.phrase.pair", {
              values: { first: t("mapRelationsTable.suggested"), second: t(confidenceKey(word)) }
            }),
      explanation
    };
  }
  if (relation.state === "kept") return { state: t("mapRelations.readout.note.kept"), explanation };
  return { state: null, explanation };
}
