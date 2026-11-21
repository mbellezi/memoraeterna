import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import type { NotePageRelation } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { relationTypeView, stanceTextClass } from "../../lib/relation-stance";
import { StanceGlyph } from "../ui/glyphs";
import { Button } from "../ui/button";
import { NoteRefText } from "./NoteRefText";
import {
  bandWordKey,
  evidenceQuote,
  relationConfidenceKey,
  initialDirectionChoice,
  interpolateNodes,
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

export type { ExplanationState } from "./note-page-model";

function scrollContainerBottom(element: HTMLElement): number {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll")
      return parent.getBoundingClientRect().bottom;
  }
  return window.innerHeight;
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
  explanation,
  review,
  onRetryExplanation,
  onReview
}: {
  t: Translator;
  /** In a panel of the workspace: the row's confidence words and the steps said in words. */
  embedded?: boolean;
  thisId: string;
  relation: NotePageRelation;
  content: CardContent;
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
  const [above, setAbove] = useState(false);
  useLayoutEffect(() => {
    const card = ref.current;
    const row = card?.parentElement;
    if (!card || !row) return;
    setAbove(row.getBoundingClientRect().bottom + card.offsetHeight > scrollContainerBottom(row));
  }, []);
  const view = relationTypeView(relation.type);
  const word = t(view.wordKey);
  const sentence = relationSentence(relation);
  const strong = (text: string) => <strong className="font-semibold">{text}</strong>;
  // In a panel the other note is called by its title, as its row and every list call it; the
  // explanation below quotes it by the same name.
  const otherRef = {
    id: relation.other.id,
    name: embedded ? relation.other.title : relation.other.ideaStatement
  };
  const other = strong(t("notePage.card.quoted", { values: { text: otherRef.name } }));
  const subject = sentence.subject === "this" ? strong(t("notePage.card.thisNoteSubject")) : other;
  const object = sentence.object === "this" ? strong(t("notePage.card.thisNoteObject")) : other;
  const passages = [
    content.thisPassage ? { key: "this", ...content.thisPassage } : null,
    content.otherPassage
      ? {
          key: "other",
          sourceTitle: content.otherPassage.sourceTitle,
          chunkIndex: content.otherPassage.chunkIndex,
          excerpt: content.otherPassage.excerpt,
          language: content.otherPassage.language
        }
      : null
  ].filter((passage) => passage !== null);
  const writing = !content.explanation && explanation?.status === "writing";
  const streaming = !content.explanation && explanation?.status === "streaming";
  const bandKey = bandWordKey(relation);
  const confidence = relationConfidenceKey(relation);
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
      className={cn(
        "absolute right-0 left-26 z-10 flex max-w-120 flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-lg motion-scale-in",
        above ? "bottom-[calc(100%-0.5rem)]" : "top-[calc(100%-0.5rem)]"
      )}
    >
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-xs font-semibold",
            stanceTextClass[view.stance]
          )}
        >
          <StanceGlyph stance={view.stance} size={16} />
          {word}
        </span>
        <span className="text-xs text-muted-foreground">
          {t("notePage.card.betweenNotes")}
          {sentence.directionKey ? ` · ${t(sentence.directionKey)}` : null}
        </span>
        {embedded && confidence ? (
          // In a panel the card says the row's words ("confiança média"), never a second scale.
          <span className="text-xs text-muted-foreground">
            {" · "}
            <strong className="font-semibold text-secondary-foreground">{t(confidence)}</strong>
          </span>
        ) : !embedded && bandKey ? (
          <span className="text-xs text-muted-foreground">
            {" · "}
            {interpolateNodes(t("notePage.card.confidence"), {
              word: (
                <strong className="font-semibold text-secondary-foreground">{t(bandKey)}</strong>
              )
            })}
          </span>
        ) : null}
      </p>
      <p className="text-sm">
        {sentence.key === "notePage.card.undirected"
          ? interpolateNodes(t(sentence.key), {
              subject,
              object,
              // "estão ligadas: uma estende a outra", the row's own words (gate U2, sixth reading).
              word: t(view.linkedKey ?? sentence.wordKey)
            })
          : // One whole sentence per direction: "{title} depende desta nota", its last word never
            // alone on a line.
            interpolateNodes(
              t(
                sentence.subject === "other" && view.sentences.titleToThis
                  ? view.sentences.titleToThis
                  : view.sentences.thisToTitle
              ).replace(/ ([^\s{}]+)$/u, `${nbsp}$1`),
              { title: other }
            )}
      </p>
      {passages.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-2">
          {passages.map((passage) => (
            <div key={passage.key} className="flex flex-col gap-1 rounded-md bg-soft px-3 py-2">
              <span className="text-xs text-muted-foreground">
                {passage.chunkIndex === null
                  ? passage.sourceTitle
                  : t("notePage.card.passageLabel", {
                      values: { source: passage.sourceTitle, number: passage.chunkIndex + 1 }
                    })}
              </span>
              <p
                lang={passage.language ?? undefined}
                className="font-reading text-base whitespace-pre-line line-clamp-4"
              >
                {evidenceQuote(passage.excerpt)}
              </p>
            </div>
          ))}
        </div>
      ) : null}
      {content.explanation ? (
        <p className="font-reading text-base text-secondary-foreground">
          <NoteRefText text={content.explanation.text} thisId={thisId} other={otherRef} t={t} />
        </p>
      ) : writing ? (
        // Each state has a node of its own: a status region that is added with its text is
        // announced, one whose role comes and goes on a reused node is not.
        <p key="writing" role="status" aria-busy="true" className="text-sm text-muted-foreground">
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
          </div>
          <p id={scopeId} className="text-xs text-muted-foreground">
            {t("notePage.card.reviewScope")}
          </p>
          {review?.status === "failed" ? (
            <p role="alert" className="text-sm text-foreground">
              {t("notePage.card.reviewFailed")}
            </p>
          ) : null}
        </div>
      ) : null}
      {content.provenance.length > 0 ? (
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
          {content.provenance.map((line) =>
            embedded ? (
              // In a panel the step is said in words: nobody decided a suggestion (the Gardener
              // suggested it), and a model's ID is no chrome (it is the tooltip).
              <Fragment key={line.role}>
                <dt className="text-muted-foreground">
                  {t(
                    line.role === "decided" && relation.state === "suggested"
                      ? "notePage.card.suggested"
                      : roleKeys[line.role]
                  )}
                </dt>
                <dd className="min-w-0" title={line.actor.model}>
                  {t(actorKeys[line.actor.kind ?? "unknown"])}
                </dd>
              </Fragment>
            ) : (
              <Fragment key={line.role}>
                <dt className="text-muted-foreground">{t(roleKeys[line.role])}</dt>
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
              </Fragment>
            )
          )}
        </dl>
      ) : null}
    </div>
  );
}

const nbsp = String.fromCharCode(0xa0);
