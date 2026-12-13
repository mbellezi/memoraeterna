import { useId } from "react";
import { formatObjectAddress, type InboxObject } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { relationTypeView, stanceTextClass } from "../../lib/relation-stance";
import { useFittedLines } from "../../workspace/destinations/fitted-lines";
import { useResolved } from "../../workspace/palette/use-resolved";
import { writtenWhen } from "../../workspace/relation-evidence";
import { noteRefSegments } from "../note-page/note-page-model";
import { MarkdownPreview } from "../reading/MarkdownEditor";
import { Button } from "../ui/button";
import { ObjectKindGlyph, StanceGlyph } from "../ui/glyphs";
import { Skeleton } from "../ui/skeleton";
import { excerptEnd, fitExcerpt, objectName } from "./inbox-model";
import type { InboxNoteLoad, InboxWhy } from "./inbox-state";

/**
 * A note of a connection: a card with the note's title, which opens it, and everything the note
 * says under it. The text is the card's own (it can be selected and read to its end); only the
 * title is the button.
 */
const noteCardClass =
  "flex w-full min-w-0 flex-col items-start gap-2 rounded-lg border border-border bg-surface px-3 py-3";

const noteTitleClass = cn(
  "-mx-1 flex min-w-0 items-start gap-2 rounded-md px-1 text-left text-sm font-semibold text-foreground",
  "hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
);

/**
 * A note's excerpt on at most three lines, cut after a whole word with the one ending of
 * `excerptEnd` (gate U2: the CSS clamp ended "Posteriormente,…" here and "memória …" there). Until
 * its width is known it is the plain clamp; the whole text stays for a screen reader. The box is
 * stretched to the card's width (the card's column aligns its items to the start): sized by its own
 * nowrap lines, it grew with them and the fit measured the grown width (gate U2, 11-18). A card
 * shows it only while the note's whole text is not there: being read, or failed.
 */
export function Excerpt({ text }: { text: string }) {
  const { box, lines } = useFittedLines(text, (measure, width) => fitExcerpt(text, measure, width));
  return (
    <span
      ref={box}
      data-excerpt=""
      className={cn(
        "block w-full min-w-0 self-stretch overflow-hidden font-reading text-sm font-normal text-secondary-foreground",
        lines === null && "line-clamp-3 [overflow-wrap:anywhere]"
      )}
    >
      {lines === null ? (
        excerptEnd(text)
      ) : (
        <>
          <span aria-hidden="true">
            {lines.map((line, at) => (
              <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
                {line}
              </span>
            ))}
          </span>
          <span className="sr-only">{text}</span>
        </>
      )}
    </span>
  );
}

/**
 * Everything a note says: its idea, then its text when the text says more. A text that opens with
 * the idea already says it, so the idea is not drawn twice.
 */
function NoteText({ t, note }: { t: Translator; note: InboxNoteLoad & { status: "ready" } }) {
  const idea = note.ideaStatement.trim();
  const body = note.bodyMarkdown.trim();
  const text = body !== "" && body !== idea;
  return (
    <div
      data-note-text=""
      lang={note.language ?? undefined}
      className="flex w-full min-w-0 flex-col gap-2 self-stretch font-normal [overflow-wrap:anywhere]"
    >
      {text && body.startsWith(idea) ? null : (
        <p className="m-0 font-reading text-sm text-foreground [text-wrap:pretty]">{idea}</p>
      )}
      {text ? (
        <div className="min-w-0 text-secondary-foreground">
          <MarkdownPreview markdown={note.bodyMarkdown} emptyLabel="" compact t={t} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Two notes a connection joins, side by side with the relation's glyph and word between them: each
 * card gives the note's title (which opens the note), all of what it says (its idea and its text,
 * never a cut) and where it sits. While the text is read, or when the read failed, the card shows
 * the preview the list already has; the title alone is never wrong.
 */
export function NotePair({
  t,
  objects,
  relationType,
  notes,
  onOpenObject,
  onRetryNote
}: {
  t: Translator;
  objects: readonly [InboxObject, InboxObject];
  relationType: string;
  notes: Readonly<Record<string, InboxNoteLoad>>;
  onOpenObject: (object: InboxObject) => void;
  onRetryNote: (noteId: string) => void;
}) {
  const addresses = objects.map((object) =>
    formatObjectAddress({ kind: object.kind, id: object.id })
  );
  const resolved = useResolved(addresses);
  const relation = relationTypeView(relationType);
  const card = (object: InboxObject, address: string) => {
    const name = objectName(t, object);
    const read = resolved.get(address);
    const place = read?.path?.at(-1)?.title ?? null;
    const note = notes[object.id];
    return (
      <article
        data-note-card={note?.status ?? "idle"}
        aria-busy={note?.status === "loading" || undefined}
        className={noteCardClass}
      >
        <button
          type="button"
          aria-label={t("inbox.detail.open", { values: { name } })}
          onClick={() => onOpenObject(object)}
          className={noteTitleClass}
        >
          <ObjectKindGlyph kind={object.kind} className="mt-0.5 shrink-0 text-object-note" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        </button>
        {note?.status === "ready" ? (
          <NoteText t={t} note={note} />
        ) : read?.preview ? (
          <Excerpt text={read.preview} />
        ) : note?.status === "loading" ? (
          <span className="grid w-full gap-1.5" aria-hidden="true">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-5/6" />
          </span>
        ) : null}
        {note?.status === "error" ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-normal text-secondary-foreground">
            {t("mapRelations.readout.note.failed")}
            <Button variant="secondary" size="sm" onClick={() => onRetryNote(object.id)}>
              {t("ui.retry")}
            </Button>
          </span>
        ) : null}
        {place ? (
          <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
            {place}
          </span>
        ) : null}
      </article>
    );
  };
  return (
    <div className="grid items-start gap-2 min-[1180px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      {card(objects[0], addresses[0]!)}
      <p
        className={cn(
          "m-0 inline-flex items-center gap-1.5 justify-self-center text-xs font-medium min-[1180px]:mt-3.5",
          stanceTextClass[relation.stance]
        )}
      >
        <StanceGlyph stance={relation.stance} size={14} />
        {t(relation.wordKey)}
      </p>
      {card(objects[1], addresses[1]!)}
    </div>
  );
}

/**
 * The written explanation with its `<note-ref id="…" />` tags as safe nodes: each of the two notes
 * reads as its quoted title, any other reference as inert words. A raw tag or an ID is never shown.
 */
function WhyText({
  t,
  text,
  objects
}: {
  t: Translator;
  text: string;
  objects: readonly [InboxObject, InboxObject];
}) {
  const [first, second] = objects;
  const quoted = (object: InboxObject) =>
    t("notePage.card.quoted", { values: { text: objectName(t, object) } });
  return (
    <>
      {noteRefSegments(text.trimStart(), { thisId: first.id, otherId: second.id }).map(
        (segment, index) =>
          typeof segment === "string" ? (
            <span key={index}>{segment}</span>
          ) : segment.ref === "unknown" ? (
            <span key={index}>{t("notePage.relations.otherNote")}</span>
          ) : (
            <strong key={index} className="font-semibold">
              {quoted(segment.ref === "this" ? first : second)}
            </strong>
          )
      )}
    </>
  );
}

/**
 * Why the AI connected the two notes: the explanation written when the connection is opened and
 * kept with it, shown as it is written, above the notes. `why` is undefined until the item has
 * stayed selected long enough to ask: the section holds its place with the writing line. On a
 * connection that is already withdrawn the writer's verdict is the item's own sentence, so the
 * section says nothing twice.
 */
export function WhySection({
  t,
  why,
  objects,
  withdrawn,
  now,
  onRetry
}: {
  t: Translator;
  why: InboxWhy | undefined;
  objects: readonly [InboxObject, InboxObject];
  /** The item is a withdrawn connection: its body already says the writer found no relation. */
  withdrawn: boolean;
  now: number;
  onRetry: () => void;
}) {
  const headingId = useId();
  if (withdrawn && why?.status === "vetoed") return null;
  const prose = "m-0 max-w-(--measure) font-reading text-sm text-foreground [text-wrap:pretty]";
  const quiet = "m-0 max-w-(--measure) text-sm text-secondary-foreground [text-wrap:pretty]";
  const writing = why === undefined || why.status === "writing";
  return (
    <section
      data-inbox-why={why?.status ?? "waiting"}
      aria-labelledby={headingId}
      aria-busy={writing || why?.status === "streaming" || undefined}
      // Room for the two sentences an explanation is, so the notes below barely move when it lands;
      // never shrunk by the detail's column (a set minimum would let its text run over the notes).
      className="flex min-h-24 shrink-0 flex-col gap-1"
    >
      <h3 id={headingId} className="text-xs font-semibold text-secondary-foreground">
        {t("inbox.why.title")}
      </h3>
      {writing ? (
        <p role="status" className={quiet}>
          {t("inbox.why.writing")}
        </p>
      ) : why.status === "streaming" ? (
        <p className={prose}>
          <WhyText t={t} text={why.text} objects={objects} />
        </p>
      ) : why.status === "ready" ? (
        <>
          <p className={prose}>
            <WhyText t={t} text={why.text} objects={objects} />
          </p>
          <p className="m-0 text-xs text-muted-foreground">
            {t("inbox.why.byline", {
              values: { when: writtenWhen(t, why.writtenAt, new Date(now)) }
            })}
          </p>
        </>
      ) : why.status === "failed" ? (
        <p role="alert" className={cn(quiet, "flex flex-wrap items-center gap-x-3 gap-y-1")}>
          {t(why.kind === "noModel" ? "inbox.why.noModel" : "inbox.why.failed")}
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("ui.retry")}
          </Button>
        </p>
      ) : (
        <p role="status" className={quiet}>
          {t(
            why.status === "vetoed"
              ? "inbox.why.unrelated"
              : why.status === "unexplained"
                ? "inbox.why.unexplained"
                : "inbox.why.unavailable"
          )}
        </p>
      )}
    </section>
  );
}
