import { useState } from "react";
import { ArrowLeft, CornerDownLeft, Crosshair, Orbit } from "lucide-react";
import type { Translator } from "@app/i18n";

import { RelationStanceLabel } from "../../../../components/relations/RelationStanceLabel";
import { cn } from "../../../../lib/cn";
import { Button } from "../../../../components/ui/button";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import { LineSample } from "../../../../components/graph/LineSamples";
import {
  Readout,
  ReadoutList,
  ReadoutSection,
  formatCount,
  joinPhrases,
  kind as kindScale,
  kindWord,
  type ReadoutRow,
  type RelationKind
} from "../../../../components/viz";
import { relationPhrase } from "../../../../components/viz/dial/dial-model";
import { connectionCountWords, suggestionWords } from "../../../../lib/connection-words";
import {
  branchEdgeDescription,
  nodeGroupLabel,
  type BranchCursorItem,
  type BranchModel,
  type BranchNode
} from "./branch-model";
import type { BranchFilter } from "./RelationsCanvas";
import {
  NoteDetails,
  connectionDetail,
  createNotePageCache,
  noteDetailsConfig,
  readNotePage,
  useNoteDetails,
  type NotePageCache,
  type ReadNotePage
} from "./note-details";
import {
  kindTotals,
  noteConnections,
  rankedNotes,
  suggestedCount,
  topicSummary
} from "./branch-words";

/**
 * The Grafo's inspector readout (F6 D8; design §4.3): what pointing at, or choosing, a note, a
 * relation or a topic says, in the panel beside the drawing, never in a card floating over it. With
 * nothing to read it is the branch's overview: the numbers (decided connections and suggestions
 * apart, D1) and the kinds drawn, each kind a toggle that filters the picture and the table to it
 * (C1). The pointer writes it, a click or a key chooses; the live region speaks only on a choice
 * (the canvas announces it, A11).
 */

/** "5 conexões · 1 sugestão"; a kind with only suggestions says "1 sugestão", never "0 conexões · 1 sugestão" (C5). */
export function kindCountWords(t: Translator, decided: number, suggested: number): string {
  return decided === 0 && suggested > 0
    ? suggestionWords(t, suggested)
    : connectionCountWords(t, decided, suggested);
}

/**
 * A count phrase with the scope the Grafo's picture is drawn in ("7 sugestões neste ramo", "…
 * nesta fonte"): the same note says another number elsewhere, when that one counts more notes.
 */
export function inScope(t: Translator, model: BranchModel, counts: string): string {
  return t(
    model.scope.kind === "source"
      ? "mapRelations.readout.inSource"
      : "mapRelations.readout.inBranch",
    {
      values: { counts }
    }
  );
}

/** The notes the overview ranks: the most connected five, by connections drawn then by title (B5). */
export const topNotesCount = 5;
export function topNotes(
  model: BranchModel
): { node: BranchNode; decided: number; suggested: number }[] {
  return rankedNotes(model).slice(0, topNotesCount);
}

/** A kind's glyph in its hue: the relation hue is on glyphs and words, never on a fill. */
function KindGlyph({ stance, size = 14 }: { stance: RelationKind; size?: number }) {
  return (
    <span style={{ color: kindScale(stance).color }}>
      <StanceGlyph stance={stance} size={size} />
    </span>
  );
}

export interface BranchReadoutProps {
  t: Translator;
  model: BranchModel;
  /** What the pointer is over, or else what is chosen; null for the overview. */
  item: BranchCursorItem | null;
  /** The topic hovered or chosen (read when no note or relation is). */
  topic?: string | null;
  /** The kind rows' state: one kind, or the suggestions, shown alone. */
  filter?: BranchFilter | null;
  onFilter?: (filter: BranchFilter | null) => void;
  /** A row of the readout chose a relation or a note. */
  onSelect: (item: BranchCursorItem) => void;
  onSelectTopic?: (topicId: string) => void;
  onShowTopic?: (topicId: string) => void;
  /** The topic's notes view is open (R1): the button goes back to the topics instead of opening it. */
  drilled?: boolean;
  onBackToTopics?: () => void;
  onOpenNote: (noteId: string) => void;
  /** Centres the dial on a note (the host writes it into the address); absent when it cannot. */
  onCenter?: ((noteId: string) => void) | undefined;
  /** The note pointed at but not chosen: its page is read once the pointer rests. */
  pointed?: boolean;
  /** Reads a note's page (summary, text, connections' explanations); the app's by default. */
  readNote?: ReadNotePage;
}

export function BranchReadout({
  t,
  model,
  item,
  topic = null,
  filter = null,
  onFilter,
  onSelect,
  onSelectTopic,
  onShowTopic,
  drilled = false,
  onBackToTopics,
  onOpenNote,
  onCenter,
  pointed = false,
  readNote = readNotePage
}: BranchReadoutProps) {
  // The pages read while this readout lives: moving between notes reads each once.
  const [cache] = useState(createNotePageCache);
  if (item?.type === "node") {
    const node = model.nodes.find((entry) => entry.id === item.id);
    if (node)
      return (
        <NoteReadout
          t={t}
          model={model}
          node={node}
          onSelect={onSelect}
          onOpenNote={onOpenNote}
          onCenter={onCenter}
          read={readNote}
          cache={cache}
          delayMs={pointed ? noteDetailsConfig.hoverDelayMs : 0}
        />
      );
  }
  if (item?.type === "edge") {
    const edge = model.edges.find((entry) => entry.id === item.id);
    if (edge) return <RelationReadout t={t} model={model} edgeId={edge.id} onSelect={onSelect} />;
  }
  if (topic !== null && topicSummary(model, topic))
    return (
      <TopicReadout
        t={t}
        model={model}
        topicId={topic}
        onSelectTopic={onSelectTopic}
        onShowTopic={onShowTopic}
        drilled={drilled}
        onBackToTopics={onBackToTopics}
      />
    );
  return <Overview t={t} model={model} filter={filter} onFilter={onFilter} onSelect={onSelect} />;
}

function Overview({
  t,
  model,
  filter,
  onFilter,
  onSelect
}: {
  t: Translator;
  model: BranchModel;
  filter: BranchFilter | null;
  onFilter: ((filter: BranchFilter | null) => void) | undefined;
  onSelect: (item: BranchCursorItem) => void;
}) {
  const suggestions = suggestedCount(model);
  const totals = kindTotals(model);
  const toggle = (next: BranchFilter) =>
    onFilter?.(filter?.type === next.type && filter.key === next.key ? null : next);
  // The most connected notes, each a way to the note (B5): nobody has to hunt the biggest dot.
  const ranked: ReadoutRow[] = topNotes(model).map(({ node, decided, suggested }) => ({
    id: `note:${node.id}`,
    title: node.title,
    // The number is the connections; the suggestions are said in the meta line, with their scope,
    // never in the same sum (D1): a row with none decided has no number here, so "7 sugestões"
    // is not said twice, once without its scope.
    ...(decided > 0 ? { trailing: formatCount(t.locale, decided) } : {}),
    meta: t("mapRelations.phrase.pair", {
      values: {
        // Said with its scope: the Ramo counts the whole library, this list only the branch's notes.
        first: inScope(t, model, kindCountWords(t, decided, suggested)),
        second: nodeGroupLabel(model, node, t)
      }
    })
  }));
  const topNotesTitle = t(
    model.scope.kind === "source"
      ? "mapRelations.readout.topNotesSource"
      : "mapRelations.readout.topNotes"
  );
  const selectedId =
    filter === null ? null : filter.type === "suggested" ? "suggested" : `kind:${filter.key}`;
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.overview")}
      title={model.scopeTitle}
      lines={[t("mapRelations.readout.pick")]}
      facts={[
        {
          id: "notes",
          label: t("mapRelations.readout.facts.notes"),
          value: formatCount(t.locale, model.nodes.length),
          // A branch the read drew in part says which number is the branch's and which is drawn.
          ...(model.capped
            ? {
                note: t("mapRelations.readout.facts.ofTotal", {
                  values: { total: formatCount(t.locale, model.totalNotes) }
                })
              }
            : {})
        },
        {
          id: "connections",
          label: t("mapRelations.readout.facts.connections"),
          value: formatCount(t.locale, model.edges.length - suggestions)
        },
        ...(suggestions > 0
          ? [
              {
                id: "suggestions",
                label: t("mapRelations.readout.facts.suggestions"),
                value: formatCount(t.locale, suggestions),
                // Beside "Conexões 0", what a suggestion is not yet (T233 V2 round 2).
                note: t("mapRelations.readout.facts.suggestionsNote")
              }
            ]
          : [])
      ]}
    >
      <KindChips
        t={t}
        totals={totals}
        suggestions={suggestions}
        selectedId={selectedId}
        onToggle={(id) =>
          toggle(
            id === "suggested"
              ? { type: "suggested", key: "suggested" }
              : { type: "kind", key: id.slice(5) }
          )
        }
      />
      {ranked.length > 0 ? (
        <ReadoutSection title={topNotesTitle}>
          <ReadoutList
            label={topNotesTitle}
            rows={ranked}
            selectedId={null}
            onSelect={(id) => onSelect({ type: "node", id: id.slice(5) })}
          />
        </ReadoutSection>
      ) : null}
    </Readout>
  );
}

/**
 * The six kinds as compact toggle chips under the three numbers (R5): glyph, word and the decided
 * count, `aria-pressed`, wrapping to two rows; a kind's suggestions are in the chip's title. A pressed
 * chip is always in view, and the kinds are not listed again below (one control, not two).
 */
function KindChips({
  t,
  totals,
  suggestions,
  selectedId,
  onToggle
}: {
  t: Translator;
  totals: ReturnType<typeof kindTotals>;
  suggestions: number;
  selectedId: string | null;
  onToggle: (id: string) => void;
}) {
  const chip = cn(
    "focus-ring inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-md border",
    "border-border bg-transparent px-2 text-xs text-secondary-foreground",
    "hover:bg-surface-hover hover:text-foreground aria-pressed:border-border-strong",
    "aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
  );
  return (
    <div
      role="group"
      aria-label={t("mapRelations.readout.byKind")}
      className="flex min-w-0 flex-wrap gap-1.5"
      data-branch-kind-chips=""
    >
      {totals.map((total) => {
        const id = `kind:${total.kind}`;
        const description = kindCountWords(t, total.decided, total.suggested);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selectedId === id}
            title={`${kindWord(t, total.kind, total.decided)}: ${description}`}
            className={chip}
            onClick={() => onToggle(id)}
          >
            <KindGlyph stance={total.kind} size={14} />
            <span>{kindWord(t, total.kind, total.decided)}</span>
            <span className="tabular-nums text-muted-foreground">
              {/* A kind with only suggestions says them in words: never a bare 0 (W8). */}
              {total.decided === 0 && total.suggested > 0
                ? suggestionWords(t, total.suggested)
                : formatCount(t.locale, total.decided)}
            </span>
          </button>
        );
      })}
      {suggestions > 0 ? (
        <button
          type="button"
          aria-pressed={selectedId === "suggested"}
          title={`${t("mapRelations.readout.suggestionsRow")}: ${t("mapRelations.readout.suggestionsMeta")}`}
          className={chip}
          onClick={() => onToggle("suggested")}
        >
          <span style={{ color: "var(--border-strong)" }}>
            <LineSample suggested />
          </span>
          <span>{t("mapRelations.readout.suggestionsRow")}</span>
          <span className="tabular-nums text-muted-foreground">
            {formatCount(t.locale, suggestions)}
          </span>
        </button>
      ) : null}
    </div>
  );
}

function TopicReadout({
  t,
  model,
  topicId,
  onSelectTopic,
  onShowTopic,
  drilled,
  onBackToTopics
}: {
  t: Translator;
  model: BranchModel;
  topicId: string;
  onSelectTopic: ((topicId: string) => void) | undefined;
  onShowTopic: ((topicId: string) => void) | undefined;
  drilled: boolean;
  onBackToTopics: (() => void) | undefined;
}) {
  const summary = topicSummary(model, topicId)!;
  const links = summary.links.reduce(
    (sum, link) => ({
      decided: sum.decided + link.decided,
      suggested: sum.suggested + link.suggested
    }),
    { decided: 0, suggested: 0 }
  );
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.topic")}
      title={summary.title}
      facts={[
        {
          id: "notes",
          label: t("mapRelations.readout.facts.notes"),
          value: formatCount(t.locale, summary.notes)
        },
        {
          id: "inside",
          label: t("mapRelations.readout.facts.inside"),
          value: formatCount(t.locale, summary.inside.decided),
          ...(summary.inside.suggested > 0
            ? {
                note: t("mapRelations.phrase.plus", {
                  values: { words: suggestionWords(t, summary.inside.suggested) }
                })
              }
            : {})
        },
        {
          id: "links",
          label: t("mapRelations.readout.facts.links"),
          value: formatCount(t.locale, links.decided),
          ...(links.suggested > 0
            ? {
                note: t("mapRelations.phrase.plus", {
                  values: { words: suggestionWords(t, links.suggested) }
                })
              }
            : {})
        }
      ]}
      actions={
        drilled && onBackToTopics ? (
          <Button variant="secondary" onClick={onBackToTopics}>
            <ArrowLeft aria-hidden="true" />
            {t("mapRelations.drill.back")}
          </Button>
        ) : onShowTopic ? (
          <Button variant="secondary" onClick={() => onShowTopic(topicId)}>
            <Orbit aria-hidden="true" />
            {t("mapRelations.readout.showTopic")}
          </Button>
        ) : null
      }
    >
      {summary.links.length > 0 ? (
        <ReadoutSection
          title={t("mapRelations.readout.topicLinks")}
          count={formatCount(t.locale, summary.links.length)}
        >
          <ReadoutList
            label={t("mapRelations.readout.topicLinks")}
            {...(onSelectTopic ? { onSelect: onSelectTopic } : {})}
            rows={summary.links.map((link): ReadoutRow => ({
              id: link.id,
              title: link.title,
              // The connections are the number; the suggestions are said apart, never in its sum (D1).
              trailing:
                link.decided > 0
                  ? formatCount(t.locale, link.decided)
                  : suggestionWords(t, link.suggested),
              meta: joinPhrases(t.locale, [
                // A kind with no connection is not listed with a "0 <plural>" beside it.
                ...link.byKind
                  .filter((entry) => entry.decided > 0)
                  .map(
                    (entry) =>
                      `${formatCount(t.locale, entry.decided)} ${kindWord(t, entry.kind, entry.decided)}`
                  ),
                ...(link.decided > 0 && link.suggested > 0
                  ? [suggestionWords(t, link.suggested)]
                  : [])
              ])
            }))}
          />
        </ReadoutSection>
      ) : null}
    </Readout>
  );
}

function NoteReadout({
  t,
  model,
  node,
  onSelect,
  onOpenNote,
  onCenter,
  read,
  cache,
  delayMs
}: {
  t: Translator;
  model: BranchModel;
  node: BranchNode;
  onSelect: (item: BranchCursorItem) => void;
  onOpenNote: (noteId: string) => void;
  onCenter: ((noteId: string) => void) | undefined;
  read: ReadNotePage;
  cache: NotePageCache;
  delayMs: number;
}) {
  const connections = noteConnections(model, node.id);
  const suggested = connections.filter((entry) => entry.edge.suggested).length;
  const { state, retry } = useNoteDetails(node.id, read, cache, delayMs);
  // The page's relations by id: a branch edge is the same relation row (the review acts on its id).
  const relations =
    state.status === "ready"
      ? new Map(state.page.relations.items.map((relation) => [relation.id, relation]))
      : null;
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.note")}
      title={node.title}
      path={[nodeGroupLabel(model, node, t)]}
      lines={[connectionCountWords(t, connections.length - suggested, suggested)]}
      actions={
        <>
          <Button variant="secondary" onClick={() => onOpenNote(node.id)}>
            {t("map.grafo.center.readout.open")}
            <CornerDownLeft aria-hidden="true" />
          </Button>
          {onCenter ? (
            <Button variant="secondary" onClick={() => onCenter(node.id)}>
              <Crosshair aria-hidden="true" />
              {t("map.grafo.center.readout.centre")}
            </Button>
          ) : null}
        </>
      }
    >
      <NoteDetails t={t} state={state} onRetry={retry} />
      <ReadoutSection
        title={t("mapRelations.readout.connectionsOf")}
        count={formatCount(t.locale, connections.length)}
      >
        <ReadoutList
          label={t("mapRelations.readout.connectionsOf")}
          selectedId={null}
          onSelect={(id) => onSelect({ type: "edge", id })}
          rows={connections.map(({ edge, other, direction, kind }): ReadoutRow => {
            const phrase = relationPhrase(t, kind, direction);
            // The page's words for the relation once read: the state with the confidence of a
            // suggestion or "mantida por você", and the explanation; the branch's own before that.
            const detail = connectionDetail(t, relations?.get(edge.id), node.id);
            const state = detail
              ? detail.state
              : edge.suggested
                ? t("mapRelationsTable.suggested")
                : null;
            return {
              id: edge.id,
              title: other.title,
              lead: <KindGlyph stance={kind} size={14} />,
              // The state is a caption under the sentence with the direction, like the others.
              meta: state
                ? t("mapRelations.phrase.pair", { values: { first: phrase, second: state } })
                : phrase,
              ...(detail?.explanation ? { detail: detail.explanation } : {})
            };
          })}
        />
      </ReadoutSection>
    </Readout>
  );
}

function RelationReadout({
  t,
  model,
  edgeId,
  onSelect
}: {
  t: Translator;
  model: BranchModel;
  edgeId: string;
  onSelect: (item: BranchCursorItem) => void;
}) {
  const edge = model.edges.find((entry) => entry.id === edgeId)!;
  const notes = new Map(model.nodes.map((node) => [node.id, node]));
  const titleOf = (id: string) => notes.get(id)?.title ?? "";
  const row = (id: string, word: string | undefined): ReadoutRow => {
    const node = notes.get(id);
    return {
      id,
      title: titleOf(id),
      ...(node ? { meta: nodeGroupLabel(model, node, t) } : {}),
      ...(word ? { trailing: word } : {})
    };
  };
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.relation")}
      lines={[]}
    >
      <div className="grid min-w-0 gap-2">
        <RelationStanceLabel
          type={edge.type}
          t={t}
          size={14}
          linked={edge.direction === "unknown"}
        />
        <p className="m-0 text-sm leading-snug text-foreground [overflow-wrap:break-word]">
          {sentenceOf(t, model, edge.id)}
        </p>
      </div>
      <ReadoutSection title={t("mapRelations.readout.notesOf")}>
        <ReadoutList
          label={t("mapRelations.readout.notesOf")}
          selectedId={null}
          onSelect={(id) => onSelect({ type: "node", id })}
          rows={[
            row(edge.from, edge.directed ? t("mapRelationsTable.from") : undefined),
            row(edge.to, edge.directed ? t("mapRelationsTable.to") : undefined)
          ]}
        />
      </ReadoutSection>
    </Readout>
  );
}

function sentenceOf(t: Translator, model: BranchModel, edgeId: string): string {
  const notes = new Map(model.nodes.map((node) => [node.id, node.title]));
  const edge = model.edges.find((entry) => entry.id === edgeId);
  return edge ? branchEdgeDescription(edge, (id) => notes.get(id) ?? "", t) : "";
}
