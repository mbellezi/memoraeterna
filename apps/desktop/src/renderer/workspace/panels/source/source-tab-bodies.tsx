import { useEffect, useState, type ReactNode } from "react";
import { ExternalLink, FileText } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { ObjectKindGlyph, objectKindTextClass, StanceGlyph } from "../../../components/ui/glyphs";
import { MarkdownPreview, markdownHasText } from "../../../components/reading/MarkdownEditor";
import { SourceRelationsList } from "../../../components/relations/SourceRelationsList";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { TagBadges } from "../../../components/ui/tag-input";
import { cn } from "../../../lib/cn";
import type { resolvePassage } from "../../../lib/object-navigation";
import { relationPairArrow, relationTypeView, stanceTextClass } from "../../../lib/relation-stance";
import { readReadingMode, writeReadingMode, type ReadingMode } from "./source-reading-mode";
import type { CitationOrigin } from "./citation-origin";
import { useFittedLines } from "../../destinations/fitted-lines";
import { fitOriginSentence } from "./origin-fit";
import { useSourceHistory } from "./source-details";
import { connectionCountWords } from "../../../lib/connection-words";
import { dateTime } from "../../../lib/date-format";
import { connectionsPageSize, currentDocuments, relationCounts } from "./source-panel-model";
import { metadataEntries, relationStateLabel, relationTypeKey } from "./source-parts";
import { languageName } from "./parts/WorkbenchMargin";

/** The opened earlier text's label (T243): "Texto de 20 nov, 14:02", the current one so marked. */
function versionLabel(t: Translator, detail: SourceDetail, documentId: string): string {
  const item = detail.history.find((entry) => entry.id === documentId);
  if (!item) return t("sourcePage.details.versionShownUndated");
  const date = dateTime(t.locale, new Date(item.createdAt), new Date());
  return t(
    item.isCurrent ? "sourcePage.details.versionShownCurrent" : "sourcePage.details.versionShown",
    {
      values: { date }
    }
  );
}

/**
 * The bodies of the Source panel's Connections, Content and Details tabs. They are the parts the
 * old Source page had, redrawn on the tokens: no graph (the Map owns it, D19), the cited passage
 * marked in the text, and the source edited where it is shown (D47: the page hosts the form).
 */

export const sectionHeading = "m-0 mb-2 text-sm font-semibold text-foreground";

export function Section({
  title,
  hint,
  headingId,
  children
}: {
  title: string;
  hint?: string;
  /** The heading's id, for a link that leads here ("Ver o texto anterior", T241 E3). */
  headingId?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="mb-8 min-w-0">
      {/* The heading takes the focus only by code (a link that leads here): no ring is drawn for it,
          nobody moved there with the keyboard, and a heading is no control (T243). */}
      <h3
        id={headingId}
        tabIndex={headingId ? -1 : undefined}
        className={cn(sectionHeading, headingId && "outline-none")}
      >
        {title}
      </h3>
      {hint ? (
        <p className="m-0 mb-3 text-xs leading-5 text-secondary-foreground [text-wrap:pretty]">
          {hint}
        </p>
      ) : null}
      {children}
    </section>
  );
}

/** A plain line for a part with nothing in it: what it is and when it fills, never a blank. */
export function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 max-w-(--measure) text-sm text-secondary-foreground [text-wrap:pretty]">
      {children}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Connections

export function ConnectionsTab({
  t,
  detail,
  relationId,
  onOpen,
  relationsEpoch
}: {
  t: Translator;
  detail: SourceDetail;
  relationId: string | undefined;
  onOpen: (address: string) => void;
  /** Moves when promoted source relations may have appeared; the list reads again in place. */
  relationsEpoch: number;
}) {
  const { applied, suggested } = relationCounts(detail.relations);
  // A long list pages as the Notes tab does; a relation the address names is always on the page.
  const anchored = detail.relations.findIndex((relation) => relation.id === relationId);
  const [shown, setShown] = useState(Math.max(connectionsPageSize, anchored + 1));
  const total = detail.relations.length;
  return (
    <>
      <Section
        title={t("sourcePage.connections.notes")}
        {...(total > 0 ? { hint: connectionCountWords(t, applied, suggested) } : {})}
      >
        {total === 0 ? (
          <Quiet>{t("sourcePage.connections.notesEmpty")}</Quiet>
        ) : (
          <ol className="m-0 list-none p-0">
            {detail.relations.slice(0, shown).map((relation) => {
              const view = relationTypeView(relation.relationType);
              const state = relationStateLabel(relation, t);
              const explanation = relation.explanation.startsWith("knowledge.")
                ? t(relation.explanation as MessageKey)
                : relation.explanation;
              return (
                <li key={relation.id} className="border-t border-border py-3 first:border-t-0">
                  <p className="m-0 text-sm leading-5 font-medium text-foreground [text-wrap:pretty]">
                    <button
                      type="button"
                      data-quick-look={`memora://note/${relation.sourceAtomicNoteId}`}
                      onClick={() => onOpen(`memora://note/${relation.sourceAtomicNoteId}`)}
                      className="rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {relation.sourceTitle}
                    </button>{" "}
                    <span aria-hidden="true" className="text-muted-foreground">
                      {relationPairArrow(relation.direction)}
                    </span>{" "}
                    <button
                      type="button"
                      data-quick-look={`memora://note/${relation.targetAtomicNoteId}`}
                      onClick={() => onOpen(`memora://note/${relation.targetAtomicNoteId}`)}
                      className="rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {relation.targetTitle}
                    </button>
                  </p>
                  <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 text-xs leading-5 text-secondary-foreground">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5",
                        stanceTextClass[view.stance]
                      )}
                    >
                      <StanceGlyph stance={view.stance} size={14} />
                      <span className="font-medium">
                        {t(relationTypeKey(relation.relationType))}
                      </span>
                    </span>
                    {state ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{state}</span>
                      </>
                    ) : null}
                  </p>
                  {explanation ? (
                    <p className="m-0 mt-1 max-w-(--measure) text-xs leading-5 text-secondary-foreground [text-wrap:pretty]">
                      {explanation}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
        {total > shown ? (
          <Button
            variant="link"
            className="mt-2 -ml-3"
            onClick={() => setShown((count) => count + connectionsPageSize)}
          >
            {t("sourcePage.notes.showMore", {
              values: { count: Math.min(connectionsPageSize, total - shown) }
            })}
          </Button>
        ) : null}
      </Section>
      <Section title={t("sourcePage.connections.sources")}>
        <SourceRelationsList
          sourceItemId={detail.id}
          {...(relationId ? { relationId } : {})}
          refreshToken={relationsEpoch}
          t={t}
          onOpenNote={(_sourceItemId, noteId) => onOpen(`memora://note/${noteId}`)}
        />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Content

/**
 * Scrolls the cited passage of `chunkId` into place, at once: it lands by its start, below the
 * sticky ribbon (its `scroll-margin-top`), so a passage longer than the panel never opens on its
 * middle; a passage that opens a section lands with its heading, so no half-hidden heading sits
 * under the ribbon above it. With `focus`, the passage takes focus (for a screen reader). False
 * when the passage is not drawn.
 */
export function landOnCitation(chunkId: string, focus: boolean): boolean {
  const target =
    document.getElementById("cited-passage") ?? document.getElementById(`passage-chunk-${chunkId}`);
  if (!target) return false;
  const heading = target.previousElementSibling;
  const landing =
    heading instanceof HTMLElement && /^H[1-6]$/u.test(heading.tagName) ? heading : target;
  if (landing !== target) landing.style.scrollMarginTop = getComputedStyle(target).scrollMarginTop;
  landing.scrollIntoView({ behavior: "auto", block: "start" });
  if (focus) target.focus({ preventScroll: true });
  return true;
}

/** What tells the landing the person has taken the scroll over. */
const takeOverEvents = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * The cited passage is landed on once the reader is drawn, and again when the fonts finish loading
 * or an image of the reader loads, until the person scrolls: the landing never depends on what
 * loaded first (gate U2, fifth reading: in light the passage landed about 100 px lower than in
 * dark, the previous line on the ribbon's hairline; an animated landing was overtaken by the text
 * above it settling). The landing is instant, so there is no motion to reduce.
 */
export function useScrollToCitation(chunkId: string | null, token: string) {
  useEffect(() => {
    if (!chunkId) return undefined;
    let live = true;
    let takenOver = false;
    let focused = false;
    const land = () => {
      if (!live || takenOver) return;
      if (landOnCitation(chunkId, !focused)) focused = true;
    };
    const takeOver = () => {
      takenOver = true;
    };
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) land();
    };
    const frame = window.requestAnimationFrame(land);
    for (const kind of takeOverEvents)
      window.addEventListener(kind, takeOver, { capture: true, passive: true });
    document.addEventListener("load", onLoad, true);
    void document.fonts?.ready.then(land);
    return () => {
      live = false;
      window.cancelAnimationFrame(frame);
      for (const kind of takeOverEvents) window.removeEventListener(kind, takeOver, true);
      document.removeEventListener("load", onLoad, true);
    };
  }, [chunkId, token]);
}

/** The longest stretch of a Question the landing's banner quotes before it ends on "…". */
const quotedQuestionLength = 64;

/**
 * A Question as the banner quotes it: whole when short, else cut after its last whole word that
 * fits, with "…" (the person's own text; the full text is on hover).
 */
export function quotedQuestion(text: string, limit = quotedQuestionLength): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  const head = (space > limit / 2 ? cut.slice(0, space) : flat.slice(0, limit)).replace(
    /[\s,;:.!?–—-]+$/u,
    ""
  );
  return `${head}…`;
}

/**
 * The origin of a landing as a band of its own, above the ruled passage and outside its accent rule
 * (eighth reading: inside the rule the banner read as part of the source's text): a soft ground, the
 * question's glyph in its hue, the sentence ("Aberto pela citação 1 de “…”") at the small size and the
 * way back ("Voltar à resposta ⌘[") as a secondary button. The reader draws it above its cited
 * passage and the passage list's card draws it in the card: one component and one rule. The Question
 * is the person's own text: it is fitted to the room in at most two lines and, when it does not fit,
 * cut after a whole word with "…" and its closing quote kept (`fitOriginSentence`); its full text is
 * the tooltip and the screen reader's. From 480 px the way back sits beside the sentence, below that
 * under it. The journeys read `data-landing`, `data-citation-number` and `data-back-to-answer` (J6).
 */
export function OriginBand({
  t,
  origin,
  onBack
}: {
  t: Translator;
  origin: CitationOrigin;
  onBack?: (() => void) | undefined;
}) {
  const sentenceOf = (question: string) =>
    origin.number !== null
      ? t("objects.citation.openedBy", { values: { number: origin.number, question } })
      : t("objects.citation.openedByQuestion", { values: { question } });
  const full = sentenceOf(origin.question.replace(/\s+/gu, " ").trim());
  const { box, lines } = useFittedLines(full, (measure, width) =>
    // A pixel of slack: a box laid out to the sentence's width can round a fraction below its measure.
    fitOriginSentence(sentenceOf, origin.question, measure, width - 1, 2)
  );
  return (
    // The band is its own container: the way back goes under the sentence below 480 px.
    <div className="@container mb-3 font-sans">
      <div
        data-landing="citation"
        data-origin-band=""
        data-citation-number={origin.number ?? undefined}
        className="flex flex-col items-start gap-2 rounded-lg bg-soft px-3 py-2 @[30rem]:flex-row @[30rem]:items-center @[30rem]:gap-3"
      >
        <span className="flex w-full min-w-0 items-start gap-3 @[30rem]:w-auto @[30rem]:flex-1">
          <ObjectKindGlyph
            kind="question"
            size={16}
            className={cn("mt-0.5 flex-none", objectKindTextClass.question)}
          />
          <span
            ref={box}
            className="min-w-0 flex-1 text-sm text-foreground"
            title={origin.question}
          >
            {lines === null ? (
              <span className="line-clamp-2">{full}</span>
            ) : (
              <>
                <span aria-hidden="true">
                  {lines.map((line, at) => (
                    <span key={at} className="block">
                      {line}
                    </span>
                  ))}
                </span>
                <span className="sr-only">{full}</span>
              </>
            )}
          </span>
        </span>
        {onBack ? (
          <Button
            variant="secondary"
            size="sm"
            data-back-to-answer=""
            className="shrink-0"
            onClick={onBack}
          >
            {t("objects.citation.backToAnswer")}
            <Kbd>⌘[</Kbd>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ContentTab({
  t,
  detail,
  cited,
  asked,
  origin = null,
  onBack
}: {
  t: Translator;
  detail: SourceDetail;
  /** What the address's passage resolved to; null when it named none. */
  cited: ReturnType<typeof resolvePassage> | null;
  /** The address named a passage (found or not). */
  asked: string | null;
  /** The Question whose citation landed here, when one did. */
  origin?: CitationOrigin | null;
  /** Back for this panel: from a citation's landing, back to the answer. */
  onBack?: (() => void) | undefined;
}) {
  const chunkId = cited?.status === "found" ? cited.chunkId : null;
  useScrollToCitation(chunkId, asked ?? "");
  // One choice for the tab, kept on this device. A citation's passage is marked in the rendered text
  // only, so landing on one (a new cited passage) turns the reading on; the person can turn it off
  // again after, and that choice is the one kept.
  const [mode, setMode] = useState<ReadingMode>(readReadingMode);
  const [landedOn, setLandedOn] = useState<string | null>(null);
  if (chunkId !== landedOn) {
    setLandedOn(chunkId);
    if (chunkId) setMode("rendered");
  }
  const chooseMode = (next: ReadingMode) => {
    setMode(next);
    writeReadingMode(next);
  };
  const originals = detail.assets.filter((asset) => asset.role !== "cover");
  // The page reads the current text only; a citation into the text an edit replaced (still in use
  // until the update finishes) shows that text too, under a line that says which version it is.
  const current = currentDocuments(detail);
  const readable = detail.documents.filter(
    (document) =>
      current.includes(document) || (cited?.status === "found" && cited.documentId === document.id)
  );
  return (
    <>
      {cited?.status === "found" && !origin ? (
        <p
          role="status"
          data-landing="passage"
          className="m-0 mb-5 flex flex-wrap items-baseline gap-x-2 rounded-lg bg-surface-selected px-3 py-2 text-sm text-foreground"
        >
          {t("objects.citation.showing")}
          <span className="text-secondary-foreground">
            {t("library.chunk", { values: { index: cited.chunkIndex + 1 } })}
            {cited.page ? ` · ${t("sourcePage.notes.page", { values: { page: cited.page } })}` : ""}
          </span>
        </p>
      ) : cited?.status === "missing" ? (
        <p
          role="status"
          className="m-0 mb-5 rounded-lg bg-soft px-3 py-2 text-sm text-secondary-foreground [text-wrap:pretty]"
        >
          {t("objects.citation.unavailable")}
        </p>
      ) : null}
      {readable.length === 0 ? <Quiet>{t("sourcePage.reader.empty")}</Quiet> : null}
      {readable.length > 0 ? (
        <div className="mb-4 flex" data-reading-mode={mode}>
          <Button
            type="button"
            variant="chip"
            size="sm"
            aria-pressed={mode === "rendered"}
            onClick={() => chooseMode(mode === "rendered" ? "markdown" : "rendered")}
          >
            {t("sourcePage.reader.readingMode")}
          </Button>
        </div>
      ) : null}
      {readable.map((document) => {
        const range =
          cited?.status === "found" && cited.documentId === document.id ? cited.range : null;
        return (
          <div key={document.id} className="mb-8 min-w-0 max-w-(--measure)">
            {current.includes(document) ? null : (
              <p
                data-version="previous"
                className="m-0 mb-3 text-sm text-secondary-foreground [text-wrap:pretty]"
              >
                {t("sourcePage.reader.previousVersion")}
              </p>
            )}
            {mode === "markdown" && document.canonicalMarkdown.trim() ? (
              // The text as stored, read-only and selectable; editing stays in "Editar texto".
              <pre
                role="region"
                aria-label={t("sourcePage.reader.rawText")}
                data-reading="markdown"
                className="m-0 font-mono text-sm leading-6 whitespace-pre-wrap text-foreground select-text [overflow-wrap:anywhere]"
              >
                {document.canonicalMarkdown}
              </pre>
            ) : (
              <div className="font-reading text-reading text-foreground [text-wrap:pretty]">
                <MarkdownPreview
                  t={t}
                  markdown={document.canonicalMarkdown}
                  emptyLabel={t("markdown.emptyPreview")}
                  highlight={
                    range && cited?.status === "found"
                      ? {
                          ...range,
                          id: "cited-passage",
                          // A landing from a Question says so in a band above the ruled passage; any
                          // other landing keeps the quiet caption inside the rule.
                          ...(origin
                            ? { band: <OriginBand t={t} origin={origin} onBack={onBack} /> }
                            : {}),
                          label: origin
                            ? undefined
                            : [
                                t("objects.citation.cited"),
                                ...(cited.page
                                  ? [t("sourcePage.notes.page", { values: { page: cited.page } })]
                                  : [])
                              ].join(" · ")
                        }
                      : undefined
                  }
                />
              </div>
            )}
            {document.chunks.length > 0 ? (
              <details
                className="mt-6 rounded-lg border border-border"
                open={cited?.status === "found" && range === null}
              >
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                  {t("sourcePage.reader.passages", { values: { count: document.chunks.length } })}
                </summary>
                <ol className="m-0 grid list-none gap-2 p-3">
                  {document.chunks.map((chunk) => (
                    <li
                      key={chunk.id}
                      id={`passage-chunk-${chunk.id}`}
                      tabIndex={-1}
                      aria-current={chunk.id === chunkId ? "true" : undefined}
                      className={cn(
                        "scroll-mt-14 scroll-mb-6 rounded-md border p-3 text-sm outline-none",
                        chunk.id === chunkId ? "border-accent bg-surface-selected" : "border-border"
                      )}
                    >
                      <p className="m-0 mb-1 text-xs text-muted-foreground">
                        {t("library.chunk", { values: { index: chunk.chunkIndex + 1 } })}
                        {chunk.page
                          ? ` · ${t("sourcePage.notes.page", { values: { page: chunk.page } })}`
                          : ""}
                        {chunk.id === chunkId && !origin ? ` · ${t("objects.citation.cited")}` : ""}
                      </p>
                      {chunk.id === chunkId && origin ? (
                        <OriginBand t={t} origin={origin} onBack={onBack} />
                      ) : null}
                      {/* A passage is Markdown like the text it comes from: never shown raw, at
                          the list's size. One that holds only markup says so, never "empty". */}
                      {markdownHasText(chunk.content) ? (
                        <MarkdownPreview
                          compact
                          t={t}
                          markdown={chunk.content}
                          emptyLabel={t("sourcePage.reader.noText")}
                        />
                      ) : (
                        <p className="m-0 text-sm text-muted-foreground italic">
                          {t("sourcePage.reader.noText")}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            ) : detail.metadata.summaryStale === true ? (
              // A text saved without an update has no passages of its own yet: the count is never a
              // bare 0 (T241, MNOTES).
              <p
                data-passages-pending=""
                className="m-0 mt-6 text-sm text-secondary-foreground [text-wrap:pretty]"
              >
                {t("sourcePage.reader.passagesPending")}
              </p>
            ) : null}
            {document.assets.length > 0 ? (
              <ul className="m-0 mt-4 grid list-none gap-1 p-0">
                {document.assets.map((asset) => (
                  <li key={asset.id}>
                    <FileButton
                      name={asset.originalFileName}
                      openLabel={t("library.openFile")}
                      id={asset.id}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
      {originals.length > 0 &&
      detail.documents.every((document) => document.assets.length === 0) ? (
        <ul className="m-0 grid list-none gap-1 p-0">
          {originals.map((asset) => (
            <li key={asset.id}>
              <FileButton
                name={asset.originalFileName}
                openLabel={t("library.openFile")}
                id={asset.id}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** A stored file, opened by the main process: the renderer holds an id, never a path. */
function FileButton({ name, openLabel, id }: { name: string; openLabel: string; id: string }) {
  return (
    <button
      type="button"
      onClick={() => void window.app.knowledge.openAsset(id)}
      className="inline-flex max-w-full items-center gap-2 rounded-sm text-sm text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <FileText aria-hidden="true" className="size-4 flex-none" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
      <span className="sr-only">{openLabel}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Details

/**
 * "Detalhes" (D47, frames 8d and 8f): the bar with "Editar fonte" (the page draws it, with its key
 * and its run guard), the source's record on the same label-left grid the form in place uses, its
 * files, its earlier versions and the raw metadata.
 */
export function DetailsTab({
  t,
  detail,
  bar,
  earlierId,
  openVersion
}: {
  t: Translator;
  detail: SourceDetail;
  /** "Editar fonte" and what it says beside it. */
  bar: ReactNode;
  /** The id of "Versões anteriores", where "Ver o texto anterior" leads (T241 E3). */
  earlierId?: string;
  /**
   * An earlier text to open on arrival (T243): the version a previous note cites. `asked` counts
   * the requests, so each one reads it again.
   */
  openVersion?: { id: string; asked: number };
}) {
  const history = useSourceHistory(detail.id);
  const { open: openHistory } = history;
  const versionId = openVersion?.id;
  const versionAsked = openVersion?.asked;
  useEffect(() => {
    if (versionId) openHistory(versionId);
    // `openHistory` is a new function on each render: the request is the id and its count.
  }, [versionId, versionAsked]); // eslint-disable-line react-hooks/exhaustive-deps
  const entries = metadataEntries(detail.metadata);
  const originals = detail.assets.filter((asset) => asset.role !== "cover");
  return (
    <>
      {/* The row keeps the bar's gap under it whether "Abrir original" sits beside the bar or wraps
          under it (S6): the row owns the margin, not the bar. */}
      <div className="mb-5 flex flex-wrap items-start gap-x-4 gap-y-2 [&>[data-edit-bar]]:mb-0">
        {bar}
        {detail.sourceUri ? (
          <a
            href={detail.sourceUri}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1.5 rounded-sm text-sm text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            {t("library.openOriginal")}
          </a>
        ) : null}
      </div>
      <div className="mb-8 min-w-0">
        <dl className="m-0 grid max-w-(--measure) grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] gap-x-6 gap-y-2.5">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-sm text-secondary-foreground">
                {t(`sourcePage.fields.${key}` as MessageKey)}
              </dt>
              <dd className="m-0 min-w-0 text-sm text-foreground [overflow-wrap:anywhere] whitespace-pre-wrap">
                {key === "tags" ? (
                  <span className="flex flex-wrap gap-1.5">
                    <TagBadges tags={value.split(/[,\n]/)} t={t} />
                  </span>
                ) : key === "language" ? (
                  languageName(value, t.locale)
                ) : (
                  value
                )}
              </dd>
            </div>
          ))}
          {entries.some(([key]) => key === "language") ? null : (
            <div className="contents">
              <dt className="text-sm text-secondary-foreground">
                {t("sourcePage.fields.language")}
              </dt>
              <dd className="m-0 min-w-0 text-sm text-foreground">
                {languageName(detail.language, t.locale)}
              </dd>
            </div>
          )}
        </dl>
      </div>
      {originals.length > 0 ? (
        <Section title={t("library.sections.originals")}>
          <ul className="m-0 grid list-none gap-1 p-0">
            {originals.map((asset) => (
              <li key={asset.id}>
                <FileButton
                  name={asset.originalFileName}
                  openLabel={t("library.openFile")}
                  id={asset.id}
                />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {detail.history.length > 1 ? (
        <Section
          title={t("sourcePage.details.earlier")}
          hint={t("sourcePage.historyHint")}
          headingId={earlierId}
        >
          {/* A6: each row's box starts at the section's edge, so the version on screen (its soft
              well) sits inside the list's column, never left of it. */}
          <ol className="m-0 grid list-none justify-items-start gap-1 p-0">
            {detail.history.map((item) => (
              <li key={item.id}>
                <Button
                  variant="ghost"
                  disabled={history.loading}
                  aria-current={history.historical?.documentId === item.id ? "true" : undefined}
                  // T243: the version on screen is marked in the list too, not only by its label.
                  className="aria-[current=true]:bg-soft aria-[current=true]:font-medium aria-[current=true]:text-foreground"
                  data-version-row={item.id}
                  onClick={() => history.open(item.id)}
                >
                  {dateTime(t.locale, new Date(item.createdAt), new Date())}
                  {item.isCurrent ? ` · ${t("sourcePage.current")}` : ""}
                </Button>
              </li>
            ))}
          </ol>
          {history.error ? (
            <p role="alert" className="m-0 mt-2 text-xs text-secondary-foreground">
              {t("sourcePage.errors.earlier")}
            </p>
          ) : null}
          {history.historical ? (
            <>
              {/* T243: the text on screen says which version it is, by its date. */}
              <p data-version-shown="" className="m-0 mt-3 text-sm font-medium text-foreground">
                {versionLabel(t, detail, history.historical.documentId)}
              </p>
              <div className="mt-1.5 max-h-96 max-w-(--measure) overflow-auto rounded-lg border border-border p-4 font-reading text-sm">
                <MarkdownPreview
                  markdown={history.historical.markdown}
                  emptyLabel={t("markdown.emptyPreview")}
                />
              </div>
            </>
          ) : null}
        </Section>
      ) : null}
      <details className="mb-8 max-w-(--measure)">
        <summary className="cursor-pointer text-sm font-medium text-secondary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {t("library.detail.rawMetadata")}
        </summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-border bg-soft p-3 text-xs whitespace-pre-wrap text-secondary-foreground">
          {JSON.stringify(detail.metadata, null, 2)}
        </pre>
      </details>
    </>
  );
}
