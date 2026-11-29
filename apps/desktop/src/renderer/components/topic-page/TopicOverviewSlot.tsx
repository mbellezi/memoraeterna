import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import { CircleAlert, CircleCheck, LoaderCircle, RefreshCw, Sparkles, X } from "lucide-react";
import type { TopicOverviewCitation, TopicOverviewState } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../ui/button";
import { ErrorState } from "../ui/error-state";
import { TopicOverviewController } from "./topic-overview-controller";
import {
  citationCardShift,
  citationLabel,
  citationAddress,
  overviewHint,
  overviewMessage,
  overviewView,
  paragraphSegments,
  relativeWhen,
  sourcesCitedLabel,
  supportView,
  unmarkedCitations,
  type OverviewView,
  type ReadyOverview,
  type SupportTone
} from "./topic-overview-model";
import type { TopicPageActions } from "./topic-page-model";

export interface TopicOverviewSlotProps {
  t: Translator;
  /** `subtopics`: whether the topic has any, so a failure promises only what is below. */
  topic: { id: string; title: string; subtopics: boolean };
  /** What the page read: no overview yet, one being written, one ready or a failure. */
  overview: TopicOverviewState;
  /** False while the host view is hidden: the slot loads nothing and holds nothing open. */
  active: boolean;
  actions: TopicPageActions;
}

/**
 * The lazy overview of the topic (T31), between the header and the map of content. Opening a page
 * whose topic has no overview writes one (the only AI call of a Topic page); a cached overview is
 * shown as read, with Update when the topic's notes changed since it was written. Citations open
 * at the exact passage.
 */
export function TopicOverviewSlot({ t, topic, overview, active, actions }: TopicOverviewSlotProps) {
  const [controller] = useState(
    () => new TopicOverviewController({ api: () => window.app.topics })
  );
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );

  useEffect(() => {
    controller.show(topic.id, overview, active);
  }, [controller, topic.id, overview, active]);

  useEffect(() => () => controller.dispose(), [controller]);

  const local = snapshot.local?.topicId === topic.id ? snapshot.local : null;
  return (
    <TopicOverviewSection
      t={t}
      view={overviewView(overview, local)}
      subtopics={topic.subtopics}
      now={snapshot.now}
      actions={actions}
      // Write is the person's own act: it writes under any autonomy, as Update does.
      onWrite={() => controller.write(true)}
      onUpdate={() => controller.write(true)}
      onCancel={() => controller.cancel()}
    />
  );
}

export interface TopicOverviewSectionProps {
  t: Translator;
  view: OverviewView;
  /** Whether subtopics are listed below; a failure's kept line names only what is there. */
  subtopics?: boolean;
  /** The time "written on open, 2 days ago" is counted from. */
  now: number;
  actions: TopicPageActions;
  onWrite: () => void;
  onUpdate: () => void;
  onCancel: () => void;
}

const toneClass: Record<SupportTone, string> = {
  success: "text-success",
  warning: "text-warning",
  neutral: "text-muted-foreground"
};

/** The overview section as its state reads: props in, callbacks out. */
export function TopicOverviewSection(props: TopicOverviewSectionProps) {
  const { t, view } = props;
  const headingId = useId();
  // Nothing to say (no overview service, an unknown topic) or the library root, whose overview
  // would be a summary of everything: the section stays out of the page.
  if (
    view.kind === "absent" &&
    !view.canWrite &&
    (view.reasonKey === null || view.reasonKey === "topics.overview.reasons.root")
  ) {
    return null;
  }
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={view.kind === "writing"}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 id={headingId} className="text-base font-semibold text-foreground">
          {t("topics.overview.title")}
        </h2>
        {view.kind === "ready" ? (
          <span className="text-xs text-muted-foreground">
            {overviewHint(t, view.overview.evidence)}
          </span>
        ) : null}
      </div>
      <OverviewBody {...props} />
    </section>
  );
}

function OverviewBody(props: TopicOverviewSectionProps) {
  const { t, view } = props;
  switch (view.kind) {
    case "absent":
      return (
        <div className="flex flex-wrap items-center gap-3">
          {view.reasonKey ? (
            <p className="text-sm text-muted-foreground">{overviewMessage(t, view.reasonKey)}</p>
          ) : null}
          {view.canWrite ? (
            <Button type="button" onClick={props.onWrite}>
              <Sparkles aria-hidden="true" />
              {t("topics.overview.write")}
            </Button>
          ) : null}
        </div>
      );
    case "writing":
      return (
        <div className="flex flex-col gap-3">
          <div role="status" className="flex flex-wrap items-center gap-3">
            <LoaderCircle
              className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden="true"
            />
            <p className="text-sm text-muted-foreground">{t("topics.overview.writing")}</p>
            <Button type="button" variant="ghost" onClick={props.onCancel}>
              <X aria-hidden="true" />
              {t("topics.overview.cancel")}
            </Button>
          </div>
          {view.previous ? (
            <div className="opacity-60">
              <Paragraphs {...props} overview={view.previous} />
            </div>
          ) : (
            <div aria-hidden="true" className="flex max-w-190 flex-col gap-2">
              <div className="h-4 rounded-md bg-soft" />
              <div className="h-4 w-11/12 rounded-md bg-soft" />
              <div className="h-4 w-3/4 rounded-md bg-soft" />
            </div>
          )}
        </div>
      );
    case "failed":
      // One sentence for what failed, one muted line for what is kept, one retry (design record
      // §5.12): the sentence never asks to retry, the button does.
      return (
        <ErrorState
          t={t}
          message={overviewMessage(t, view.messageKey)}
          kept={t(
            props.subtopics === false
              ? "topics.overview.errorKeptNotes"
              : "topics.overview.errorKept"
          )}
          retryLabel={t("shell.actions.retry")}
          onRetry={props.onWrite}
        />
      );
    case "ready":
      return <ReadyOverviewView {...props} overview={view.overview} noticeKey={view.noticeKey} />;
  }
}

function ReadyOverviewView(
  props: TopicOverviewSectionProps & { overview: ReadyOverview; noticeKey: string | null }
) {
  const { t, overview } = props;
  const support = supportView(t, overview.support);
  const SupportIcon = support.busy
    ? LoaderCircle
    : support.tone === "success"
      ? CircleCheck
      : CircleAlert;
  return (
    <div className="flex flex-col gap-3">
      {overview.stale ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-border-strong bg-soft px-3 py-2"
        >
          <CircleAlert className="size-4 text-warning" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm text-foreground">{t("topics.overview.stale")}</p>
          <Button type="button" onClick={props.onUpdate}>
            <RefreshCw aria-hidden="true" />
            {t("topics.overview.update")}
          </Button>
        </div>
      ) : null}
      {props.noticeKey ? (
        <p role="alert" className="text-sm text-danger">
          {overviewMessage(t, props.noticeKey)}
        </p>
      ) : null}
      <Paragraphs {...props} overview={overview} />
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Sparkles className="size-3" aria-hidden="true" />
          {overview.model}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {t("topics.overview.writtenOnOpen", {
            values: { when: relativeWhen(t, overview.writtenAt, new Date(props.now)) }
          })}
        </span>
        <span aria-hidden="true">·</span>
        <span>{sourcesCitedLabel(t, overview.citations)}</span>
        <span aria-hidden="true">·</span>
        <span role="status" className={`inline-flex items-center gap-1 ${toneClass[support.tone]}`}>
          <SupportIcon
            className={`size-3 ${support.busy ? "animate-spin motion-reduce:animate-none" : ""}`}
            aria-hidden="true"
          />
          {support.text}
        </span>
        {overview.stale ? null : (
          <Button type="button" variant="ghost" onClick={props.onUpdate}>
            <RefreshCw aria-hidden="true" />
            {t("topics.overview.update")}
          </Button>
        )}
      </p>
    </div>
  );
}

function Paragraphs(props: TopicOverviewSectionProps & { overview: ReadyOverview }) {
  const { t, overview, actions } = props;
  const unsupported = new Set(overview.support.unsupported);
  const byNumber = new Map(overview.citations.map((citation) => [citation.n, citation]));
  return (
    <div lang={overview.language} className="flex max-w-(--measure) flex-col gap-3">
      {overview.paragraphs.map((paragraph, index) => (
        <p key={index} className="font-reading text-base leading-7 text-foreground">
          {paragraphSegments(paragraph.text, overview.citations).map((segment, at, all) =>
            segment.kind === "text" ? (
              // A numeral sits tight to its word: the space the writer left before it is dropped.
              <span key={at}>
                {all[at + 1]?.kind === "citation" ? segment.text.trimEnd() : segment.text}
              </span>
            ) : (
              <Citations
                key={at}
                t={t}
                numbers={segment.numbers}
                byNumber={byNumber}
                actions={actions}
              />
            )
          )}
          {unmarkedCitations(paragraph, overview.citations).length > 0 ? (
            <>
              {" "}
              <Citations
                t={t}
                numbers={unmarkedCitations(paragraph, overview.citations)}
                byNumber={byNumber}
                actions={actions}
              />
            </>
          ) : null}
          {unsupported.has(index) ? (
            <span
              className="ml-1 inline-flex items-center align-middle text-warning"
              title={t("topics.overview.support.unsupported")}
            >
              <CircleAlert className="size-3.5" aria-hidden="true" />
              <span className="sr-only">{t("topics.overview.support.unsupported")}</span>
            </span>
          ) : null}
        </p>
      ))}
    </div>
  );
}

function Citations({
  t,
  numbers,
  byNumber,
  actions
}: {
  t: Translator;
  numbers: readonly number[];
  byNumber: ReadonlyMap<number, TopicOverviewCitation>;
  actions: TopicPageActions;
}) {
  return (
    <sup className="inline-flex gap-px font-sans">
      {numbers.map((n) => {
        const citation = byNumber.get(n);
        return citation ? (
          <CitationMarker key={n} t={t} citation={citation} actions={actions} />
        ) : null;
      })}
    </sup>
  );
}

/**
 * One citation: the marker opens the passage; hovering or focusing it shows the source and the
 * excerpt in a non-modal card that closes with Escape and never traps focus.
 */
function CitationMarker({
  t,
  citation,
  actions
}: {
  t: Translator;
  citation: TopicOverviewCitation;
  actions: TopicPageActions;
}) {
  const [open, setOpen] = useState(false);
  const cardId = useId();
  // The card opens to the right of its marker and moves left as far as it must to stay inside the
  // panel that clips it and the window (F7 finding 9).
  const cardRef = useRef<HTMLSpanElement | null>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!open || !card) {
      setShift(0);
      return;
    }
    const box = card.getBoundingClientRect();
    const area = { left: 0, right: window.innerWidth };
    for (let at = card.parentElement; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      // The inside of the clipping box, its scroll bar left out (it covered the card's edge).
      const clip = at.getBoundingClientRect();
      const inside = clip.left + at.clientLeft;
      area.left = Math.max(area.left, inside);
      area.right = Math.min(area.right, inside + at.clientWidth);
      break;
    }
    // A closed card left the shift at 0, so the card is measured where it opens by itself.
    setShift(citationCardShift(box, area, 16));
  }, [open]);
  const address = citationAddress(citation);
  const openPassage = () => {
    if (address) actions.openAddress(address);
  };
  const onBlur = (event: FocusEvent<HTMLSpanElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    setOpen(false);
  };
  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className="rounded-sm px-px [font-size:inherit] font-semibold text-accent hover:bg-soft hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={citationLabel(t, citation)}
        aria-describedby={open ? cardId : undefined}
        onClick={openPassage}
      >
        {citation.n}
      </button>
      {open ? (
        <span
          id={cardId}
          ref={cardRef}
          style={shift === 0 ? undefined : { transform: `translateX(${shift}px)` }}
          className={[
            "absolute left-0 top-full z-20 mt-1 flex w-80 max-w-[80vw] flex-col gap-2 rounded-lg",
            "border border-border-strong bg-surface p-3 text-left text-sm font-normal leading-5",
            "text-foreground shadow-lg"
          ].join(" ")}
        >
          <span className="font-semibold [overflow-wrap:anywhere]">
            {citation.sourceTitle || t("topics.overview.citation.unknownSource")}
          </span>
          <span className="line-clamp-6 font-reading text-secondary-foreground [overflow-wrap:anywhere]">
            {citation.excerpt}
          </span>
          {citation.available ? null : (
            <span className="text-xs text-muted-foreground">
              {t("topics.overview.citation.unavailable")}
            </span>
          )}
          {address ? (
            <span>
              <Button type="button" variant="link" onClick={openPassage}>
                {t("topics.overview.citation.open")}
              </Button>
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
