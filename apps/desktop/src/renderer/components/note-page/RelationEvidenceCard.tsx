import { Fragment, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import type { NotePageRelation } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { relationTypeView } from "../../lib/relation-stance";
import { useRelationDetailRead, type ReadRelationDetail } from "../../workspace/RelationCard";
import { EvidenceKeys, RelationEvidenceBody } from "../../workspace/RelationEvidenceBody";
import {
  evidenceOf,
  factsOfDetail,
  factsOfRow,
  mergeFacts,
  relationEnds
} from "../../workspace/relation-evidence";
import { Button } from "../ui/button";
import { NoteRefText } from "./NoteRefText";
import {
  initialDirectionChoice,
  offersReview,
  relationSentence,
  subjectOfDirectionChoice,
  type CardContent,
  type DirectionChoice,
  type ExplanationState,
  type ProvenanceLine,
  type ReviewDirection,
  type ReviewState
} from "./note-page-model";
import { placeRowCard, type RowCardPlace } from "./relation-card-place";

export type { ExplanationState } from "./note-page-model";

/** The scrolling box the row sits in: its edges in the viewport (the window when none scrolls). */
function scrollBox(element: HTMLElement): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") {
      const box = parent.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    }
  }
  return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
}

/** Whether the scrolling body has more to show below what is in view. */
function hasMoreBelow(body: HTMLElement): boolean {
  return body.scrollTop + body.clientHeight < body.scrollHeight - 1;
}

/** How the card is laid against its row: flush to it, never clipped, its height capped. */
function placementStyle(place: RowCardPlace | null): CSSProperties {
  if (place === null) return { top: "100%" };
  if (place.side === "below") return { top: "100%", maxHeight: place.maxHeight };
  if (place.side === "above") return { bottom: "100%", maxHeight: place.maxHeight };
  return { left: "100%", top: place.offset, width: place.width, maxHeight: place.maxHeight };
}

/**
 * While a verdict is saved the choices stay focusable and only stop answering: a disabled button
 * can lose the focus, and the card closes when focus leaves it.
 */
const savingStyle = "aria-disabled:cursor-not-allowed aria-disabled:opacity-45";

const roleKeys: Record<ProvenanceLine["role"], MessageKey> = {
  decided: "notePage.card.decided",
  typed: "notePage.card.typed",
  explained: "notePage.card.explained"
};

/** What the card says about the relation's state apart from the explanation (D42). */
function stateNoteKey(
  relation: Pick<NotePageRelation, "state" | "vetoSource">,
  explanation: ExplanationState | null
): MessageKey | null {
  // The writer's verdict a moment ago has its own live message.
  if (explanation?.status === "vetoed") return null;
  if (relation.state === "suggested") return "notePage.card.suggestedHint";
  if (relation.state === "kept") return "notePage.card.keptNote";
  if (relation.state === "withdrawn")
    return relation.vetoSource === "typer"
      ? "notePage.card.withdrawnTyper"
      : "notePage.card.withdrawnExplainer";
  return null;
}

const directionChoices: DirectionChoice[] = ["none", "thisToOther", "otherToThis"];

/** Where a step ran, in words (the model's ID is the tooltip). */
const actorKeys: Record<"local" | "remote" | "unknown", MessageKey> = {
  local: "notePage.card.actorLocal",
  remote: "notePage.card.actorRemote",
  unknown: "notePage.card.actorUnknown"
};

/**
 * The evidence of a relation, shown beside its row on hover or focus: what the relation says, how
 * confident the matcher was (a word, never a percentage), the two passages, the explanation
 * (written once the card stayed open, if none is stored, and shown as it is written) and who
 * decided, typed and explained it. When the writer finds the notes unrelated the card says so and
 * that the relation is hidden. A suggested or withdrawn relation offers Keep and Remove (F3 D15);
 * of a directed type it also offers the direction, none by default, which Keep records as the
 * owner's (decision 31b). It is non-modal (a group, never a dialog), holds no focus of its own and
 * never answers Cmd-W.
 */
export function RelationEvidenceCard({
  t,
  embedded = false,
  thisId,
  relation,
  content,
  path = [],
  explanation,
  review,
  onRetryExplanation,
  onReview,
  readRelation
}: {
  t: Translator;
  /** In a panel of the workspace: the row's confidence words and the steps said in words. */
  embedded?: boolean;
  thisId: string;
  relation: NotePageRelation;
  content: CardContent;
  /** In a panel: the topics above the other note, root first (empty while they are read). */
  path?: readonly string[];
  /** Tests: the read of `objects.relationDetail` the card makes when it opens. */
  readRelation?: ReadRelationDetail;
  /**
   * Set while an explanation is written, after it failed or when there is none to write; absent
   * before the card asked for one (the dwell) and once one is shown.
   */
  explanation: ExplanationState | null;
  /** The owner's verdict being saved, or that could not be saved. */
  review: ReviewState | null;
  onRetryExplanation: () => void;
  onReview: (verdict: "keep" | "remove", direction?: ReviewDirection) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scopeId = useId();
  const directionName = useId();
  const directionHintId = useId();
  const [choice, setChoice] = useState<DirectionChoice>(() =>
    initialDirectionChoice(relation.direction)
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<RowCardPlace | null>(null);
  // The body scrolls and more lies below: a fade says so above the pinned bar.
  const [more, setMore] = useState(false);
  // Laid against its row, and again whenever the window resizes, the list scrolls or the card's own
  // content grows (an explanation arriving, the detail read): never clipped, never taller than
  // the window minus 120 px (it scrolls inside; Keep and Remove stay whole in the foot).
  useLayoutEffect(() => {
    const card = ref.current;
    const body = bodyRef.current;
    const row = card?.parentElement;
    if (!card || !body || !row) return undefined;
    const measure = () => {
      setMore(hasMoreBelow(body));
      const rect = row.getBoundingClientRect();
      const list = row.parentElement?.getBoundingClientRect();
      // Without a layout (a test DOM) there is nothing to measure: the card hangs under its row.
      if (!(window.innerHeight > 0) || (rect.height === 0 && rect.top === 0)) return;
      const natural =
        (body.firstElementChild?.getBoundingClientRect().height ?? 0) +
        32 +
        (footRef.current?.offsetHeight ?? 0) +
        2;
      const next = placeRowCard({
        row: rect,
        list: list ? { left: list.left, right: list.right } : null,
        box: scrollBox(row),
        natural,
        viewportHeight: window.innerHeight
      });
      setPlace((held) => (held && JSON.stringify(held) === JSON.stringify(next) ? held : next));
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    if (body.firstElementChild) observer?.observe(body.firstElementChild);
    window.addEventListener("resize", measure);
    let scroller: HTMLElement | null = null;
    for (let parent = row.parentElement; parent; parent = parent.parentElement) {
      const { overflowY } = getComputedStyle(parent);
      if (overflowY === "auto" || overflowY === "scroll") {
        scroller = parent;
        break;
      }
    }
    scroller?.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      scroller?.removeEventListener("scroll", measure);
    };
  }, []);
  const view = relationTypeView(relation.type);
  const word = t(view.wordKey);
  const sentence = relationSentence(relation);
  // In a panel the other note is called by its title, as its row and every list call it; the
  // explanation below quotes it by the same name.
  const otherRef = {
    id: relation.other.id,
    name: embedded ? relation.other.title : relation.other.ideaStatement
  };
  // One builder for the words, from the same fields as the link's card: what the row knows now,
  // and what `objects.relationDetail` adds once the card has read it (who decided and when, the
  // percentage, the explanation's writer and time, where it goes).
  // What the row says now: when it changes (kept, removed, a direction chosen) the detail is read again.
  const rowKey = [
    relation.state,
    relation.direction,
    relation.directionSource,
    relation.decidedBy?.model,
    relation.explanation?.text.length
  ].join("|");
  const read = useRelationDetailRead(
    relation.id,
    thisId,
    relation.other.id,
    true,
    rowKey,
    readRelation
  );
  const detail = read?.detail ?? null;
  const rowFacts = factsOfRow(t, relation, content, {
    title: otherRef.name,
    directionNote: sentence.directionKey ? t(sentence.directionKey) : null,
    place: path.length > 0 ? path : null
  });
  const ends = detail ? relationEnds(detail, relation.other.id) : null;
  const facts =
    detail && ends
      ? mergeFacts(factsOfDetail(detail, ends, otherRef.name), rowFacts, {
          stale: !read?.fresh
        })
      : rowFacts;
  const evidence = evidenceOf(t, facts, new Date());
  const writing = !content.explanation && explanation?.status === "writing";
  const streaming = !content.explanation && explanation?.status === "streaming";
  const stateNote = stateNoteKey(relation, explanation);
  const reviewing = review?.status === "pending";
  const reviewable = offersReview(relation, explanation);
  // A directed type states a direction only when the owner or the decider gave one: Keep may add it.
  // The server records it only on an automatic (banded) relation, so a legacy row, whose direction
  // is the one it was decided with, offers none: a choice the server drops must not be offered.
  const offersDirection = reviewable && view.directed && relation.band !== null;
  // Each direction is one whole sentence per language ("Esta nota é um exemplo da outra nota", "A
  // outra nota depende desta nota"): a preposition is never joined to a noun phrase here.
  const directionLabel = (option: DirectionChoice): string => {
    const key = option === "thisToOther" ? view.sentences.thisToOther : view.sentences.otherToThis;
    return option === "none" || !key ? t("notePage.card.direction.none") : t(key);
  };
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t("notePage.card.label", { values: { type: word } })}
      style={placementStyle(place)}
      className={cn(
        "absolute z-10 flex flex-col rounded-lg border border-border bg-surface shadow-lg motion-scale-in",
        // Below or above its row it spans the list's full width, so no row behind sticks out.
        place?.side === "margin" ? "" : "right-0 left-0"
      )}
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={bodyRef}
          className="min-h-0 flex-1 overflow-y-auto p-4"
          onScroll={(event) => setMore(hasMoreBelow(event.currentTarget))}
        >
          <div className="flex flex-col gap-3">
            <RelationEvidenceBody
              t={t}
              evidence={evidence}
              renderExplanation={(text) => (
                <NoteRefText text={text} thisId={thisId} other={otherRef} t={t} />
              )}
            />
            {!content.explanation && writing ? (
              // Each state has a node of its own: a status region that is added with its text is
              // announced, one whose role comes and goes on a reused node is not.
              <p
                key="writing"
                role="status"
                aria-busy="true"
                className="text-sm text-muted-foreground"
              >
                {t("notePage.card.writing")}
              </p>
            ) : streaming ? (
              // The text so far is a preview the validated text replaces: it is not announced piece by
              // piece, only marked busy.
              <p
                key="streaming"
                aria-busy="true"
                className="font-reading text-base text-secondary-foreground"
              >
                <NoteRefText text={explanation.text} thisId={thisId} other={otherRef} t={t} />
              </p>
            ) : explanation?.status === "vetoed" ? (
              <p key="vetoed" role="status" className="text-sm text-foreground">
                {t("notePage.card.unrelated")}
              </p>
            ) : explanation?.status === "unexplained" ? (
              // Neutral: the owner decided this relation (or it cannot be withdrawn), so the writer's
              // disagreement withdraws nothing.
              <p key="unexplained" className="text-sm text-muted-foreground">
                {t("notePage.card.unexplained")}
              </p>
            ) : explanation?.status === "unavailable" ? (
              <p key="unavailable" className="text-sm text-muted-foreground">
                {t("notePage.card.explainUnavailable")}
              </p>
            ) : explanation?.status === "failed" ? (
              <div role="alert" className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-foreground">
                  {t(
                    explanation.kind === "noModel"
                      ? "notePage.card.explainNoModel"
                      : "notePage.card.explainFailed"
                  )}
                </p>
                <Button type="button" onClick={onRetryExplanation}>
                  <RefreshCw aria-hidden="true" />
                  {t("shell.actions.retry")}
                </Button>
              </div>
            ) : null}
            {stateNote ? <p className="text-sm text-muted-foreground">{t(stateNote)}</p> : null}
            {content.provenance.length > 0 ? (
              <div className="grid gap-1.5 border-t border-border pt-2">
                {/* One caption ties the model names to the header's "Jardineiro": they are its tools. */}
                <p className="m-0 text-xs font-medium text-secondary-foreground">
                  {t("objectLink.relation.tools")}
                </p>
                <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                  {content.provenance.map((line) => (
                    <Fragment key={line.role}>
                      <dt className="text-muted-foreground">
                        {/* The verb agrees with the state, as the header's does: "Sugeriu" for a suggestion. */}
                        {t(
                          line.role === "decided" && relation.state === "suggested"
                            ? "notePage.card.suggested"
                            : roleKeys[line.role]
                        )}
                      </dt>
                      {embedded ? (
                        // In a panel a model's ID is no chrome (it is the tooltip): where it ran, in words.
                        <dd className="min-w-0" title={line.actor.model}>
                          {t(actorKeys[line.actor.kind ?? "unknown"])}
                        </dd>
                      ) : (
                        <dd className="min-w-0 truncate" title={line.actor.model}>
                          {line.actor.model}
                          {line.actor.kind ? (
                            <span className="text-muted-foreground">
                              {" · "}
                              {t(
                                line.actor.kind === "local"
                                  ? "notePage.card.kindLocal"
                                  : "notePage.card.kindRemote"
                              )}
                            </span>
                          ) : null}
                        </dd>
                      )}
                    </Fragment>
                  ))}
                </dl>
              </div>
            ) : null}
            {/* Only Manter and Remover and the keys hint are pinned: the direction choice and
                its help live here, the last block before the pinned bar. */}
            {reviewable ? (
              <div className="flex flex-col gap-2" aria-busy={reviewing || undefined}>
                {offersDirection ? (
                  <fieldset className="flex flex-col gap-1.5" aria-describedby={directionHintId}>
                    <legend className="mb-1 text-xs font-semibold text-secondary-foreground">
                      {t("notePage.card.direction.legend")}
                    </legend>
                    {directionChoices.map((option) => (
                      <label key={option} className="flex items-start gap-2 text-sm">
                        <input
                          type="radio"
                          name={directionName}
                          value={option}
                          checked={choice === option}
                          aria-disabled={reviewing || undefined}
                          className={cn(
                            "mt-1 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                            savingStyle
                          )}
                          onChange={() => {
                            if (!reviewing) setChoice(option);
                          }}
                        />
                        <span>{directionLabel(option)}</span>
                      </label>
                    ))}
                    <p id={directionHintId} className="text-xs text-muted-foreground">
                      {t("notePage.card.direction.hint")}
                    </p>
                  </fieldset>
                ) : null}
                <p id={scopeId} className="text-xs text-muted-foreground">
                  {t("notePage.card.reviewScope")}
                </p>
              </div>
            ) : null}
          </div>
        </div>
        {more ? (
          // The body scrolls: the usual fade above the pinned bar says more lies below.
          <div
            aria-hidden="true"
            data-scroll-cue=""
            className="pointer-events-none absolute inset-x-px bottom-0 h-8 bg-linear-to-t from-surface to-transparent"
          />
        ) : null}
      </div>
      <div ref={footRef} className="shrink-0 border-t border-border p-4">
        {reviewable ? (
          <div className="flex flex-col gap-2" aria-busy={reviewing || undefined}>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                aria-disabled={reviewing || undefined}
                className={savingStyle}
                aria-describedby={scopeId}
                onClick={() => {
                  if (reviewing) return;
                  if (offersDirection)
                    onReview("keep", {
                      choice,
                      subjectNoteId: subjectOfDirectionChoice(choice, {
                        thisId,
                        otherId: relation.other.id
                      })
                    });
                  else onReview("keep");
                }}
              >
                <Check aria-hidden="true" />
                {t("notePage.card.keep")}
              </Button>
              <Button
                type="button"
                aria-disabled={reviewing || undefined}
                className={savingStyle}
                aria-describedby={scopeId}
                onClick={() => {
                  if (!reviewing) onReview("remove");
                }}
              >
                <X aria-hidden="true" />
                {t("notePage.card.remove")}
              </Button>
              <div className="ml-auto">
                <EvidenceKeys t={t} peek={false} bare />
              </div>
            </div>
            {review?.status === "failed" ? (
              <p role="alert" className="text-sm text-foreground">
                {t("notePage.card.reviewFailed")}
              </p>
            ) : null}
          </div>
        ) : (
          <EvidenceKeys t={t} peek={false} bare />
        )}
      </div>
    </div>
  );
}
