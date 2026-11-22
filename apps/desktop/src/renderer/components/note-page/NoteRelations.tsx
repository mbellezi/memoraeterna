import {
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject
} from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Delete,
  Link2,
  RefreshCw,
  Sparkles,
  X
} from "lucide-react";
import {
  formatObjectAddress,
  routesToInbox,
  type NotePageEvidence,
  type NotePageRelation,
  type NotePageRelations,
  type ObjectResolved
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { useContextLink } from "../../workspace/context-dock";
import { connectionsDetail, suggestionVerdict } from "../../workspace/context-model";
import { PathLine, StanceLegend } from "../../workspace/context/context-parts";
import { useResolved } from "../../workspace/context/context-reads";
import { ObjectLink } from "../../workspace/ObjectLink";
import { relationTypeView } from "../../lib/relation-stance";
import { buildDialModel } from "../viz/dial/dial-model";
import { useNeighbourhood } from "../viz/dial/dial-reads";
import { graphState } from "../../workspace/context/graph-tab";
import { SmallDial, SmallDialSkeleton } from "../viz/dial/SmallDial";
import { SmallDialWindow } from "../viz/dial/SmallDialWindow";
import { LoadingState } from "../ui/skeleton";
import { ObjectKindGlyph } from "../ui/glyphs";
import { RelationStanceLabel } from "../relations/RelationStanceLabel";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { Kbd } from "../ui/kbd";
import { RelationEvidenceCard, type ExplanationState } from "./RelationEvidenceCard";
import {
  bandWordKey,
  cardContent,
  interpolateNodes,
  isLinkedOnly,
  relationConfidenceKey,
  relationSentence,
  relationStateKey,
  type RelationGroup,
  type ReviewDirection,
  type ReviewState
} from "./note-page-model";
import type { CardEvent } from "./relation-card-state";
import {
  drawsGraph,
  initialRelationsView,
  relationsViewForKey,
  relationsViewReducer,
  type RelationsView
} from "./relations-view";
import { connectionCountParts, suggestionWords } from "../../lib/connection-words";

const pill =
  "inline-flex h-5 items-center rounded-full border border-border px-2 text-xs font-medium text-secondary-foreground";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export interface RelationsMore {
  status: "idle" | "loading" | "error";
}

/**
 * The Note page's Graph tab (F6 T212, design §5.1 "Context-panel variant"): the small dial of the
 * note's connections, read from `objects.neighborhood` while the page is shown and again on each
 * revision. A read that fails turns the tab off (the list stays), as the ego graph did.
 */
export function NoteDial({
  t,
  noteId,
  revision,
  active,
  onOpenNote,
  onUnavailable,
  cornerSlot
}: {
  t: Translator;
  noteId: string;
  revision: number;
  active: boolean;
  onOpenNote: (noteId: string) => void;
  onUnavailable: () => void;
  /** The right end of the "Lista | Grafo" row: the full-window button is drawn there (FULLW I2). */
  cornerSlot?: HTMLElement | null | undefined;
}) {
  const { load } = useNeighbourhood(noteId, active, revision);
  const model = useMemo(
    () =>
      load.status === "ready" ? buildDialModel(load.answer, t("map.grafo.center.untitled")) : null,
    [load, t]
  );
  const failed = load.status === "error" || load.status === "missing";
  const unavailable = useRef(onUnavailable);
  useEffect(() => {
    unavailable.current = onUnavailable;
  });
  useEffect(() => {
    if (failed) unavailable.current();
  }, [failed]);
  if (!model && load.status !== "loading") return null;
  return (
    <div data-note-dial="">
      {/* The same full window as the context panel's; its button sits in the switch's own row (FULLW I2). */}
      <SmallDialWindow
        t={t}
        cornerSlot={cornerSlot}
        state={graphState(load, model)}
        load={load}
        scope={noteId}
        title={model?.focus.title ?? ""}
        onRetry={() => undefined}
        onOpenNote={onOpenNote}
      >
        {(corner) =>
          model ? (
            // No "Ver como lista" here: the Lista/Grafo toggle right above already says it (round 4).
            <SmallDial t={t} model={model} onOpenNote={onOpenNote} side corner={corner} />
          ) : (
            <LoadingState t={t}>
              <SmallDialSkeleton />
            </LoadingState>
          )
        }
      </SmallDialWindow>
    </div>
  );
}

/**
 * What the relation graph needs from the page (F3 D43): whether the page is shown, and a number
 * that grows each time the page read the note's relations again, so the graph reads its own answer
 * again then. Without it the section has no Graph tab.
 */
export interface RelationsGraph {
  active: boolean;
  revision: number;
}

const tab = cn(
  "inline-flex h-7 items-center rounded-md px-3 text-xs font-medium",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
);

/**
 * The List and Graph tabs of the Relations section. List is the default and the text alternative of
 * the graph; the roving tab stop and the arrow keys follow the tabs pattern.
 */
export function ViewTabs({
  t,
  id,
  view,
  graphUnavailable,
  onView,
  listTab,
  graphTab,
  cornerRef
}: {
  t: Translator;
  id: string;
  view: RelationsView;
  graphUnavailable: boolean;
  onView: (view: RelationsView) => void;
  listTab: RefObject<HTMLButtonElement | null>;
  graphTab: RefObject<HTMLButtonElement | null>;
  /** The element at the row's right end that the graph's full-window button is drawn in. */
  cornerRef?: (node: HTMLElement | null) => void;
}) {
  const choose = (next: RelationsView) => {
    if (next === "graph" && graphUnavailable) return;
    onView(next);
    (next === "list" ? listTab : graphTab).current?.focus();
  };
  const tabs: Array<{ view: RelationsView; label: MessageKey; ref: typeof listTab }> = [
    { view: "list", label: "notePage.graph.list", ref: listTab },
    { view: "graph", label: "notePage.graph.graph", ref: graphTab }
  ];
  return (
    <>
      {/* The switch's row: the graph's full-window button is at its right end, level with the switch. */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label={t("notePage.graph.tabs")}
          className="inline-flex w-fit gap-0.5 rounded-lg border border-border-strong p-0.5"
          onKeyDown={(event: KeyboardEvent) => {
            const next = relationsViewForKey(event.key);
            if (next === null) return;
            event.preventDefault();
            choose(next);
          }}
        >
          {tabs.map((entry) => {
            const selected = view === entry.view;
            const disabled = entry.view === "graph" && graphUnavailable;
            return (
              <button
                key={entry.view}
                ref={entry.ref}
                type="button"
                role="tab"
                id={`${id}-${entry.view}`}
                aria-selected={selected}
                aria-controls={`${id}-panel`}
                aria-disabled={disabled || undefined}
                tabIndex={selected ? 0 : -1}
                className={cn(
                  tab,
                  selected
                    ? "bg-accent-soft text-accent"
                    : "text-secondary-foreground hover:bg-soft hover:text-foreground"
                )}
                onClick={() => choose(entry.view)}
              >
                {t(entry.label)}
              </button>
            );
          })}
        </div>
        <span ref={cornerRef} className="ml-auto flex" data-note-dial-corner="" />
      </div>
      {graphUnavailable ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t("notePage.graph.unavailable")}
        </p>
      ) : null}
    </>
  );
}

/**
 * Where focus goes once a row left its list (a verdict, a relation the writer withdrew): the row
 * that takes its place, else the heading of its group, so focus is never lost to the page.
 */
export interface RelationFocus {
  relationId: string | null;
  group: RelationGroup;
}

function MetaName({ t, label, name }: { t: Translator; label: MessageKey; name: string }) {
  return (
    <span>
      {interpolateNodes(`${t(label)} {name}`, {
        name: <strong className="font-semibold text-secondary-foreground">{name}</strong>
      })}
    </span>
  );
}

/** Binds every word of one or two letters to the word before it, so "a" or "de" never ends alone. */
const bindShortWords = (text: string): string => text.replace(/ (\p{L}{1,2})(?= |$)/gu, " $1");

/**
 * The stance as the wide sheet says it (design record 6.3): "supports this note" or "this note
 * extends", the direction a directed relation was given; a type that reads both ways ends on this
 * note ("está relacionada a esta nota"). Null when a directed relation was given no direction.
 * "esta nota" and a short last word are bound, so no word of one or two letters stands alone.
 */
export function stancePhrase(t: Translator, relation: NotePageRelation): string | null {
  const sentence = relationSentence(relation);
  if (sentence.key !== "notePage.card.sentence") return null;
  const view = relationTypeView(relation.type);
  if (sentence.subject === "other" || !view.directed)
    // One whole phrase per language ("depende desta nota", "é um exemplo desta nota"): no
    // preposition is joined to "esta nota" here (gate U2, sixth reading). Its last two words stay
    // together.
    return bindShortWords(t(view.sentences.onThis).replace(/ (\S+)$/u, `${nbsp}$1`));
  const verb = t(sentence.verbKey);
  const note = t("notePage.card.thisNoteObject").replaceAll(" ", " ");
  return bindShortWords(`${note} ${verb}`);
}

const nbsp = String.fromCharCode(0xa0);

function RelationRow({
  t,
  thisId,
  thisPrimary,
  relation,
  open,
  explanation,
  review,
  onCardEvent,
  onOpenNote,
  onRetryExplanation,
  onReview,
  embedded,
  path
}: {
  t: Translator;
  thisId: string;
  thisPrimary: NotePageEvidence | null;
  relation: NotePageRelation;
  embedded: boolean;
  /** In a panel: the topics above the other note, root first (empty while they are read). */
  path: readonly string[];
  open: boolean;
  explanation: ExplanationState | null;
  review: ReviewState | null;
  onCardEvent: (event: CardEvent) => void;
  onOpenNote: (noteId: string) => void;
  onRetryExplanation: (relationId: string) => void;
  onReview: (relationId: string, verdict: "keep" | "remove", direction?: ReviewDirection) => void;
}) {
  const { other } = relation;
  const id = relation.id;
  const button = useRef<HTMLButtonElement>(null);
  const leaves = (event: FocusEvent<HTMLLIElement>) =>
    !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget));
  const stateKey = relationStateKey(relation.state);
  // A suggested relation says so; its confidence is in the card. A row with no state chip (an
  // applied one) says its band, so the list always tells how sure the matcher was (D42).
  const bandKey = stateKey ? null : bandWordKey(relation);
  // In a panel the row says what the context panel's Connections list says, in the same words: the
  // Gardener and a confidence word. A suggestion always has a word ("unknown" with no probability);
  // an applied relation has one only when a decider calibrated a probability.
  const panelConfidence = embedded ? relationConfidenceKey(relation) : null;
  // In a panel a suggestion is drawn as one: a dashed outline, and its two answers on the row.
  const suggestion = embedded && relation.state === "suggested";
  const reviewing = review?.status === "pending";
  return (
    <li
      className={cn(
        "relative",
        suggestion && "my-1 rounded-md border border-dashed border-border-strong"
      )}
      data-relation-id={id}
      onPointerEnter={() => onCardEvent({ type: "pointerEnter", id })}
      onPointerLeave={() => onCardEvent({ type: "pointerLeave", id })}
      onFocus={() => onCardEvent({ type: "focusIn", id })}
      onBlur={(event) => {
        if (leaves(event)) onCardEvent({ type: "focusOut", id });
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (suggestion && event.key !== "Escape") {
          const target = event.target as HTMLElement;
          if (target.closest("input, textarea, select, [contenteditable='true']")) return;
          const verdict = suggestionVerdict(event);
          if (verdict === null || reviewing) return;
          event.preventDefault();
          onReview(id, verdict);
          return;
        }
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        // The card closes, and a control inside it goes with it: focus stays on the row.
        if (event.target !== button.current) button.current?.focus();
        onCardEvent({ type: "escape" });
      }}
    >
      {/* Resting on the row (pointer or keyboard focus) hangs the relation's own card beside it,
          the same body the row's evidence card draws; the row stays one button, and activating it
          opens the other note as it always did. While the row's own card is open, this one is not. */}
      <ObjectLink
        asChild
        t={t}
        address={`${noteAddress(other.id)}#relation=${id}`}
        relationFrom={thisId}
        preview={!open}
      >
        <button
          ref={button}
          type="button"
          data-relation-button={id}
          className={cn(
            "flex w-full flex-wrap gap-x-3 gap-y-1 rounded-md p-3 text-left text-foreground hover:bg-surface-hover",
            open && "bg-surface-hover"
          )}
          onClick={() => onOpenNote(other.id)}
        >
          <span
            className={cn(
              "flex-none",
              // In a panel narrower than the wide sheet the row stacks: the stance's phrase reads on
              // one caption line above the note ("está relacionada a esta nota" broke after "está"
              // in a 104 px column at 960, gate U2 fifth reading); the wide sheet keeps its columns.
              embedded ? "basis-full @min-[760px]:basis-44 @min-[760px]:pt-1" : "basis-26 pt-1"
            )}
          >
            <RelationStanceLabel
              type={relation.type}
              t={t}
              linked={isLinkedOnly(relation)}
              phrase={embedded ? stancePhrase(t, relation) : null}
            />
          </span>
          <span className="flex min-w-0 flex-1 basis-80 flex-col gap-1.5">
            <span className="flex gap-2">
              <ObjectKindGlyph kind="note" className="mt-1.5 text-object-note" />
              <span className="sr-only">{t("objects.kinds.note")}: </span>
              <span
                lang={other.language ?? undefined}
                className="font-reading text-reading leading-6 text-pretty"
              >
                {/* In a panel a note is called by its title, as every list and its own page call it. */}
                {embedded ? other.title : other.ideaStatement}
              </span>
            </span>
            {embedded ? (
              // Where the other note sits (design record 6.3, 10.1), as the context panel's row says
              // it: the topic glyph and its crumbs. A part of a source is not where a note goes.
              <PathLine titles={path} label={t("contextPanel.locate.label")} />
            ) : null}
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {embedded ? null : <span className="max-w-full truncate">{other.sourceTitle}</span>}
              {other.authorship === "edited" ? (
                <span className={pill}>{t("notePage.badge.yours")}</span>
              ) : null}
              {other.superseded ? <span>{t("notePage.relations.superseded")}</span> : null}
              {suggestion ? (
                // The context panel's words for the same suggestion (design record 5.6, 6.3):
                // "sugestão · Jardineiro · confiança média · também na Caixa de entrada" (gate U2,
                // sixth reading: the body said "Sugerida" in a pill and other words).
                <span>
                  {[
                    t("contextPanel.connections.suggestionTag"),
                    t("contextPanel.connections.meta.gardener")
                  ].join(" · ")}
                  {panelConfidence ? (
                    <>
                      {" · "}
                      <strong className="font-semibold text-secondary-foreground">
                        {t(panelConfidence)}
                      </strong>
                    </>
                  ) : null}
                  {" · "}
                  {t(
                    routesToInbox({ stance: relation.type, probability: relation.probability })
                      ? "contextPanel.connections.meta.alsoInInbox"
                      : "contextPanel.connections.meta.decideWhenever"
                  )}
                </span>
              ) : null}
              {stateKey && !suggestion ? (
                <span className={cn(pill, relation.state === "suggested" && "border-accent")}>
                  {t(stateKey)}
                </span>
              ) : null}
              {relation.state === "suggested" && !suggestion ? (
                <span>
                  {t(
                    routesToInbox({ stance: relation.type, probability: relation.probability })
                      ? "explore.note.alsoInInbox"
                      : "explore.note.gardenerSuggestion"
                  )}
                </span>
              ) : null}
              {panelConfidence && !suggestion ? (
                <span>
                  {t("contextPanel.connections.meta.gardener")} ·{" "}
                  <strong className="font-semibold text-secondary-foreground">
                    {t(panelConfidence)}
                  </strong>
                </span>
              ) : null}
              {!embedded && bandKey ? (
                <span>
                  {interpolateNodes(t("notePage.card.confidence"), {
                    word: (
                      <strong className="font-semibold text-secondary-foreground">
                        {t(bandKey)}
                      </strong>
                    )
                  })}
                </span>
              ) : null}
              {relation.decidedBy && !embedded ? (
                <span className="inline-flex items-center gap-1">
                  <Check className="size-3" aria-hidden="true" />
                  <MetaName
                    t={t}
                    label="notePage.relations.decided"
                    name={relation.decidedBy.model}
                  />
                </span>
              ) : null}
              {embedded && relation.explainedBy?.kind === "local" ? (
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="size-3" aria-hidden="true" />
                  {t("explore.note.explainedLocally")}
                </span>
              ) : relation.explanation?.writtenBy ? (
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="size-3" aria-hidden="true" />
                  <MetaName
                    t={t}
                    label="notePage.relations.explained"
                    name={relation.explanation.writtenBy}
                  />
                </span>
              ) : null}
            </span>
          </span>
        </button>
      </ObjectLink>
      {suggestion ? (
        // The context panel's controls for a suggestion (design record 6.3: "Manter A" and
        // "Remover ⌫"), and its keys while focus is in the row (D34).
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={t("contextPanel.connections.actions.keepLabel", {
              values: { title: other.title }
            })}
            aria-keyshortcuts="a"
            aria-disabled={reviewing || undefined}
            onClick={() => {
              if (!reviewing) onReview(id, "keep");
            }}
          >
            <Check aria-hidden="true" />
            {t("contextPanel.connections.actions.keep")}
            <Kbd>A</Kbd>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("contextPanel.connections.actions.removeLabel", {
              values: { title: other.title }
            })}
            aria-keyshortcuts="Backspace"
            aria-disabled={reviewing || undefined}
            onClick={() => {
              if (!reviewing) onReview(id, "remove");
            }}
          >
            <X aria-hidden="true" />
            {t("contextPanel.connections.actions.remove")}
            <Kbd aria-hidden="true">
              <Delete className="size-3.5" />
            </Kbd>
          </Button>
          {review?.status === "failed" ? (
            <span role="alert" className="text-xs text-danger">
              {t("notePage.card.reviewFailed")}
            </span>
          ) : null}
        </div>
      ) : null}
      {open ? (
        <RelationEvidenceCard
          t={t}
          embedded={embedded}
          thisId={thisId}
          relation={relation}
          content={cardContent(relation, thisPrimary)}
          explanation={explanation}
          review={review}
          onRetryExplanation={() => onRetryExplanation(id)}
          onReview={(verdict, direction) => onReview(id, verdict, direction)}
        />
      ) : null}
    </li>
  );
}

interface ListProps {
  embedded: boolean;
  /** In a panel: the other notes read with their paths, by address. */
  paths: ReadonlyMap<string, ObjectResolved>;
  t: Translator;
  thisId: string;
  thisPrimary: NotePageEvidence | null;
  openCard: string | null;
  explanations: Readonly<Record<string, ExplanationState>>;
  reviews: Readonly<Record<string, ReviewState>>;
  onCardEvent: (event: CardEvent) => void;
  onOpenNote: (noteId: string) => void;
  onRetryExplanation: (relationId: string) => void;
  onReview: (relationId: string, verdict: "keep" | "remove", direction?: ReviewDirection) => void;
}

const noteAddress = (id: string) => formatObjectAddress({ kind: "note", id });

const pathTitles = (t: Translator, resolved: ObjectResolved | undefined): string[] =>
  (resolved?.path ?? []).map((ref) => ref.title || t("panelFrame.ribbon.untitled"));

function RelationList({
  relations,
  id,
  ...props
}: ListProps & { relations: NotePageRelations; id?: string }) {
  return (
    <ul id={id} className="-mx-3">
      {relations.items.map((relation) => (
        <RelationRow
          key={relation.id}
          t={props.t}
          embedded={props.embedded}
          thisId={props.thisId}
          thisPrimary={props.thisPrimary}
          relation={relation}
          path={pathTitles(props.t, props.paths.get(noteAddress(relation.other.id)))}
          open={props.openCard === relation.id}
          explanation={props.explanations[relation.id] ?? null}
          review={props.reviews[relation.id] ?? null}
          onCardEvent={props.onCardEvent}
          onOpenNote={props.onOpenNote}
          onRetryExplanation={props.onRetryExplanation}
          onReview={props.onReview}
        />
      ))}
    </ul>
  );
}

/**
 * The stance summary of the note's relations (design record 5.6, 6.3): one chip per stance with the
 * count of its connections, and the suggestions in a chip of their own (a suggestion is no
 * connection until it is kept), while the context panel beside the page lists each one. It counts
 * the rows read so far and says when there are more.
 */
function RelationSummary({ t, relations }: { t: Translator; relations: NotePageRelations }) {
  const counts = new Map<string, { type: string; order: number; count: number }>();
  let suggestions = 0;
  for (const relation of relations.items) {
    if (relation.state === "suggested") {
      suggestions += 1;
      continue;
    }
    const view = relationTypeView(relation.type);
    const entry = counts.get(view.stance) ?? { type: relation.type, order: view.order, count: 0 };
    entry.count += 1;
    counts.set(view.stance, entry);
  }
  const more = relations.total - relations.items.length;
  const chip =
    "inline-flex h-7 items-center gap-2 rounded-full border border-border bg-surface px-2.5 text-xs";
  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {counts.size === 0 && more <= 0 ? (
          // No connection yet, only suggestions: the summary still says "0 conexões" beside them,
          // as the full list's heading does (a suggestion is no connection until it is kept).
          <li className={cn(chip, "text-secondary-foreground")}>
            {connectionCountParts(t, 0, 0)[0]}
          </li>
        ) : null}
        {[...counts.values()]
          .sort((a, b) => a.order - b.order)
          .map((entry) => (
            <li key={entry.type} className={chip}>
              <RelationStanceLabel type={entry.type} t={t} />
              <span className="font-semibold tabular-nums text-foreground">{entry.count}</span>
            </li>
          ))}
        {suggestions > 0 ? (
          <li className={cn(chip, "border-dashed border-border-strong text-secondary-foreground")}>
            {suggestionWords(t, suggestions)}
          </li>
        ) : null}
        {more > 0 ? (
          <li className={cn(chip, "text-secondary-foreground")}>
            {t("explore.note.moreRelations", { values: { count: more } })}
          </li>
        ) : null}
      </ul>
      <p className="m-0 text-xs text-muted-foreground">{t("explore.note.summaryHint")}</p>
    </div>
  );
}

/** "Show N more" under a list that has more rows than it holds, and a retry when they failed. */
function ShowMore({
  t,
  relations,
  more,
  onShowMore
}: {
  t: Translator;
  relations: NotePageRelations;
  more: RelationsMore;
  onShowMore: () => void;
}) {
  const remaining = relations.total - relations.items.length;
  if (remaining <= 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        disabled={more.status === "loading"}
        aria-busy={more.status === "loading" || undefined}
        onClick={onShowMore}
      >
        {t("notePage.relations.showMore", { values: { count: Math.min(20, remaining) } })}
      </Button>
      {more.status === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-foreground">{t("notePage.relations.moreFailed")}</p>
          <Button type="button" onClick={onShowMore}>
            <RefreshCw aria-hidden="true" />
            {t("shell.actions.retry")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The note's relations to other notes, each with its evidence card, and further pages: the shown
 * ones (applied, suggested or kept), the ones an automatic check withdrew (the owner keeps or
 * removes each, F3 D15) and, apart, the ones to an earlier version of a note (R29).
 */
export function NoteRelations({
  t,
  thisId,
  thisPrimary,
  relations,
  withdrawn,
  earlierVersions,
  openCard,
  explanations,
  reviews,
  more,
  withdrawnOpen,
  focusRequest,
  graph,
  view: listView = "full",
  embedded = false,
  onCardEvent,
  onOpenNote,
  onRetryExplanation,
  onReview,
  onToggleWithdrawn,
  onFocusHandled,
  onShowMore
}: {
  t: Translator;
  thisId: string;
  thisPrimary: NotePageEvidence | null;
  relations: NotePageRelations;
  withdrawn: NotePageRelations;
  earlierVersions: NotePageRelations;
  openCard: string | null;
  explanations: Readonly<Record<string, ExplanationState>>;
  reviews: Readonly<Record<string, ReviewState>>;
  more: Readonly<Record<RelationGroup, RelationsMore>>;
  /** Whether the withdrawn relations are listed (they are behind "Show" until the owner asks). */
  withdrawnOpen: boolean;
  focusRequest: RelationFocus | null;
  /** The relation graph's inputs; absent, the section is the list alone. */
  graph?: RelationsGraph | undefined;
  /** The full list, or the stance summary while the context panel lists the relations. */
  view?: "full" | "summary";
  /** In a panel: "Connections", directional phrases, no Graph tab (the context panel draws it). */
  embedded?: boolean;
  onCardEvent: (event: CardEvent) => void;
  onOpenNote: (noteId: string) => void;
  onRetryExplanation: (relationId: string) => void;
  onReview: (relationId: string, verdict: "keep" | "remove", direction?: ReviewDirection) => void;
  onToggleWithdrawn: () => void;
  onFocusHandled: () => void;
  onShowMore: (group: RelationGroup) => void;
}) {
  const headingId = useId();
  const tabsId = useId();
  const [{ view, graphUnavailable }, dispatchView] = useReducer(
    relationsViewReducer,
    initialRelationsView
  );
  const listTab = useRef<HTMLButtonElement>(null);
  const graphTab = useRef<HTMLButtonElement>(null);
  // The element in the switch's row that holds the graph's full-window button (FULLW I2).
  const [cornerSlot, setCornerSlot] = useState<HTMLElement | null>(null);
  const withdrawnId = useId();
  const withdrawnListId = useId();
  const earlierId = useId();
  const section = useRef<HTMLElement>(null);
  const shownHeading = useRef<HTMLHeadingElement>(null);
  const withdrawnHeading = useRef<HTMLHeadingElement>(null);
  const earlierHeading = useRef<HTMLHeadingElement>(null);
  const empty = relations.total === 0 && withdrawn.total === 0 && earlierVersions.total === 0;
  // "Ligar a outra nota" (design record 6.3): in a panel, the action the context panel offers too.
  const link = useContextLink();
  const linkAction =
    embedded && link ? () => link(formatObjectAddress({ kind: "note", id: thisId })) : null;
  // The Graph tab draws the shown relations: with none there is nothing to choose between.
  const summary = listView === "summary" && relations.total > 0;
  const tabs = graph !== undefined && relations.total > 0 && !summary && !embedded;
  const drawing = drawsGraph({ tabs, state: { view, graphUnavailable } });
  // In a panel each row says where the other note sits; the summary and the graph draw no rows.
  const rows = embedded && !summary && !drawing;
  const paths = useResolved(
    rows
      ? [...relations.items, ...withdrawn.items, ...earlierVersions.items].map((relation) =>
          noteAddress(relation.other.id)
        )
      : [],
    { active: rows, path: true }
  );
  const list: ListProps = {
    embedded,
    paths,
    t,
    thisId,
    thisPrimary,
    openCard,
    explanations,
    reviews,
    onCardEvent,
    onOpenNote,
    onRetryExplanation,
    onReview
  };

  // Focus goes to the row that took the place of one that left, else to the heading of its group
  // (the main one when that group is gone): a control that unmounts never leaves focus nowhere.
  useEffect(() => {
    if (!focusRequest) return;
    const byGroup = {
      shown: shownHeading.current,
      withdrawn: withdrawnHeading.current,
      earlier: earlierHeading.current
    };
    const row = focusRequest.relationId
      ? section.current?.querySelector<HTMLElement>(
          `[data-relation-button="${CSS.escape(focusRequest.relationId)}"]`
        )
      : null;
    // A row that takes the focus does not open its card: nobody chose it, and its explanation is
    // written for a card that stays open.
    if (row && focusRequest.relationId && focusRequest.relationId !== openCard)
      onCardEvent({ type: "park", id: focusRequest.relationId });
    (row ?? byGroup[focusRequest.group] ?? shownHeading.current)?.focus();
    onFocusHandled();
    // The request is the only thing that runs this: lists and callbacks are read as they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, relations, withdrawn, earlierVersions]);

  return (
    <section
      ref={section}
      aria-labelledby={headingId}
      // Its rows reach into the margin a link's card hangs in: the card runs clear of them.
      data-occupies-margin=""
      className={cn(
        "flex flex-col gap-2",
        // The rows keep the prose's measure folded, and the text column's width on the wide sheet.
        embedded && "max-w-(--measure) @min-[760px]:max-w-[600px]"
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2
          id={headingId}
          ref={shownHeading}
          tabIndex={-1}
          // In a panel, Conexões is a section of the page as Evidência is: one heading size for
          // both (NoteEvidence's quiet form, gate U2, 11-17).
          className={cn(embedded ? "text-sm font-semibold" : "text-lg font-semibold", focusRing)}
        >
          {t(embedded ? "explore.note.connections" : "notePage.relations.title")}
        </h2>
        {/* Docked, the summary's chips are the count (design record 5.6) and the context panel
            beside says it in words: the heading says it no third time (gate U2, 11-17). */}
        {relations.total > 0 && !summary ? (
          <span className="text-sm text-muted-foreground tabular-nums">
            {embedded
              ? // The context panel's own count: connections and suggestions apart.
                connectionsDetail(t, relations.items, {
                  hasMore: relations.items.length < relations.total,
                  total: relations.total,
                  suggested: relations.suggested ?? null
                })
              : relations.total}
          </span>
        ) : null}
        {relations.items.length > 0 && !drawing && !summary ? (
          <span className="text-xs text-muted-foreground">{t("notePage.relations.hint")}</span>
        ) : null}
        {linkAction && !empty ? (
          <Button type="button" variant="link" className="-my-1 ml-auto" onClick={linkAction}>
            <Link2 aria-hidden="true" />
            {t("contextPanel.connections.link")}
          </Button>
        ) : null}
      </div>
      {tabs ? (
        <ViewTabs
          t={t}
          id={tabsId}
          view={view}
          graphUnavailable={graphUnavailable}
          onView={(next) => dispatchView({ type: "choose", view: next })}
          listTab={listTab}
          graphTab={graphTab}
          cornerRef={setCornerSlot}
        />
      ) : null}
      {empty && embedded && listView === "summary" ? (
        // Docked, the context panel beside it already teaches the empty Conexões and offers the
        // link (design record 5.6: never twice side by side): the body only points there.
        <p className="m-0 text-sm text-muted-foreground">{t("explore.note.summaryEmpty")}</p>
      ) : empty && embedded ? (
        // Empty that teaches (design record 5.6, 5.12): what will fill it, the one next step, and
        // the six stances a connection can take.
        <div className="flex flex-col">
          <EmptyState
            action={
              linkAction ? (
                <Button type="button" variant="secondary" onClick={linkAction}>
                  <Link2 aria-hidden="true" />
                  {t("contextPanel.connections.link")}
                </Button>
              ) : undefined
            }
          >
            {t("contextPanel.connections.empty.note")}
          </EmptyState>
          <StanceLegend t={t} />
        </div>
      ) : empty ? (
        <p className="text-sm text-muted-foreground">{t("notePage.relations.empty")}</p>
      ) : null}
      <div
        {...(tabs
          ? {
              role: "tabpanel",
              id: `${tabsId}-panel`,
              "aria-labelledby": `${tabsId}-${drawing ? "graph" : "list"}`
            }
          : {})}
        className="flex flex-col gap-2"
      >
        {summary ? (
          <RelationSummary t={t} relations={relations} />
        ) : drawing && graph ? (
          <NoteDial
            key={thisId}
            t={t}
            noteId={thisId}
            revision={graph.revision}
            active={graph.active}
            onOpenNote={onOpenNote}
            onUnavailable={() => dispatchView({ type: "unavailable" })}
            cornerSlot={cornerSlot}
          />
        ) : (
          <>
            {relations.items.length > 0 ? <RelationList relations={relations} {...list} /> : null}
            <ShowMore
              t={t}
              relations={relations}
              more={more.shown}
              onShowMore={() => onShowMore("shown")}
            />
          </>
        )}
      </div>
      {withdrawn.total > 0 ? (
        <div className="mt-2 flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3
              id={withdrawnId}
              ref={withdrawnHeading}
              tabIndex={-1}
              className={cn("text-sm font-semibold", focusRing)}
            >
              {withdrawn.total === 1
                ? t("notePage.relations.withdrawnOne")
                : t("notePage.relations.withdrawn", { values: { count: withdrawn.total } })}
            </h3>
            <Button
              type="button"
              variant="secondary"
              aria-expanded={withdrawnOpen}
              aria-controls={withdrawnOpen ? withdrawnListId : undefined}
              onClick={onToggleWithdrawn}
            >
              {withdrawnOpen ? (
                <ChevronDown aria-hidden="true" />
              ) : (
                <ChevronRight aria-hidden="true" />
              )}
              {t(
                withdrawnOpen
                  ? "notePage.relations.hideWithdrawn"
                  : "notePage.relations.showWithdrawn"
              )}
            </Button>
          </div>
          {withdrawnOpen ? (
            <>
              <p className="text-xs text-muted-foreground">
                {t("notePage.relations.withdrawnHint")}
              </p>
              <RelationList relations={withdrawn} id={withdrawnListId} {...list} />
              <ShowMore
                t={t}
                relations={withdrawn}
                more={more.withdrawn}
                onShowMore={() => onShowMore("withdrawn")}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {earlierVersions.total > 0 ? (
        <div
          role="group"
          aria-labelledby={earlierId}
          className="mt-2 flex flex-col gap-2 border-t border-border pt-3"
        >
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h3
              id={earlierId}
              ref={earlierHeading}
              tabIndex={-1}
              className={cn("text-sm font-semibold", focusRing)}
            >
              {t("notePage.relations.earlierTitle")}
            </h3>
            <span className="text-sm text-muted-foreground tabular-nums">
              {earlierVersions.total}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{t("notePage.relations.earlierHint")}</p>
          <RelationList relations={earlierVersions} {...list} />
          <ShowMore
            t={t}
            relations={earlierVersions}
            more={more.earlier}
            onShowMore={() => onShowMore("earlier")}
          />
        </div>
      ) : null}
    </section>
  );
}
