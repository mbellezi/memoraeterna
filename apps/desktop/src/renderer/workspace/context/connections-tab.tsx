import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Delete, Link2 } from "lucide-react";
import {
  formatObjectAddress,
  type NotePageRelation,
  type ObjectResolved,
  type TopicRelatedTopic
} from "@app/domain";
import type { Translator } from "@app/i18n";

import { refreshRelationLimit, relationSentence } from "../../components/note-page/note-page-model";
import { StanceGlyph } from "../../components/ui/glyphs";
import { Button } from "../../components/ui/button";
import { Kbd } from "../../components/ui/kbd";
import { cn } from "../../lib/cn";
import { connectionCountWords } from "../../lib/connection-words";
import { relationTypeView, stanceTextClass } from "../../lib/relation-stance";
import {
  connectionMeta,
  connectionPageSize,
  connectionsDetail,
  countText,
  groupConnections,
  groupHeadingKey,
  isShownSourceRelation,
  sourceConnectionRow,
  noteStripCount,
  suggestionRouting,
  suggestionVerdict,
  type ConnectionRow
} from "../context-model";
import type { PanelLoadState } from "../PanelFrame";
import { formatView } from "../route";
import {
  ContextEmpty,
  ContextFoot,
  ContextLink,
  ContextError,
  ContextFrame,
  ContextHeading,
  ContextLoading,
  ContextRow,
  GroupHeading,
  listState,
  ShowMore,
  StanceLegend,
  useReportedCount,
  useReportedState,
  type ContextTabProps
} from "./context-parts";
import { useContextRead, usePagedRead, useResolved, type Paged, type Read } from "./context-reads";
import { TopicShapeBlock } from "./topic-shape-block";

/** The Conexões tab (design record §5.6): how the focused object links to others, and who decided. */
export const tab = "connections";
export const surface = "context-connections";

const mapScope = (kind: "note" | "source" | "topic" | "entity" | "question", id: string) =>
  formatView({ view: "map", lens: "relations", scope: { kind, id } });

export function ConnectionsTab(props: ContextTabProps) {
  switch (props.kind) {
    case "note":
      return <NoteConnections {...props} />;
    case "source":
      return <SourceConnections {...props} />;
    case "topic":
      return <TopicConnections {...props} />;
    case "entity":
      return <EntityConnections {...props} />;
    case "question":
      return <QuestionConnections {...props} />;
  }
}
export { ConnectionsTab as Component };

// ---------------------------------------------------------------------------
// A note

/**
 * The question a suggestion's box asks, which the person answers with Keep or Remove: "Apoia esta
 * nota?" when the other note would be the subject (the row below it names that note), "Esta nota
 * apoia a nota abaixo?" when this note would be, and "Uma apoia a outra?" when the pair has no
 * direction: one whole question per type and language, in the words the note's own box uses ("uma
 * apoia a outra"; gate U2, the interactions' first reading: "Ligadas por exemplo?" read as "linked,
 * for example?"). A symmetric type reads the first way.
 */
function suggestionQuestion(t: Translator, row: ConnectionRow): string {
  const sentence = relationSentence({
    type: row.type,
    direction: row.direction,
    directionSource: row.directionSource
  });
  const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const { sentences, linkedQuestionKey } = relationTypeView(row.type);
  if (sentence.key === "notePage.card.undirected")
    return linkedQuestionKey
      ? t(linkedQuestionKey)
      : t("contextPanel.connections.question.linked", {
          values: { heading: t(groupHeadingKey(row.stance, "linked")) }
        });
  // Whole sentences per language ("Esta nota depende da nota abaixo?", "Depende desta nota?"): no
  // preposition is joined to a noun phrase here (gate U2, sixth reading).
  if (sentence.subject === "this" && sentences.thisToBelow)
    return t("contextPanel.connections.question.thisSubject", {
      values: { sentence: t(sentences.thisToBelow) }
    });
  return t("contextPanel.connections.question.otherSubject", {
    values: { phrase: upper(t(sentences.onThis)) }
  });
}

export interface ReviewState {
  id: string;
  status: "pending" | "failed";
}

export function NoteConnectionsView({
  t,
  read,
  resolved,
  review,
  onOpen,
  onMore,
  onRetry,
  onReview,
  onTab,
  onLink,
  mapAddress
}: {
  t: Translator;
  read: Read<Paged<NotePageRelation>>;
  resolved: ReadonlyMap<string, ObjectResolved>;
  review: ReviewState | null;
  onOpen: ContextTabProps["onOpen"];
  onMore: () => void;
  onRetry: () => void;
  onReview: (row: ConnectionRow, verdict: "keep" | "remove") => void;
  onTab?: ContextTabProps["onTab"];
  /** Starts linking this note to another; absent, the empty tab does not offer it. */
  onLink?: () => void;
  mapAddress: string;
}) {
  const state = listState(read);
  const title = t("contextPanel.headings.connections.note.title");
  const description = t("contextPanel.headings.connections.note.description");
  return (
    <ContextFrame surface={surface} state={state}>
      {read.status === "loading" ? (
        <>
          <ContextHeading title={title} description={description} />
          <ContextLoading t={t} />
        </>
      ) : read.status === "error" ? (
        <>
          <ContextHeading title={title} description={description} />
          <ContextError
            t={t}
            message="contextPanel.errors.connections"
            kept="note"
            onRetry={onRetry}
          />
        </>
      ) : read.value.items.length === 0 ? (
        <>
          <ContextHeading title={title} description={description} />
          <ContextEmpty
            action={
              onLink ? (
                <Button variant="secondary" onClick={onLink}>
                  <Link2 aria-hidden="true" />
                  {t("contextPanel.connections.link")}
                </Button>
              ) : undefined
            }
          >
            {t("contextPanel.connections.empty.note")}
          </ContextEmpty>
          <StanceLegend t={t} />
        </>
      ) : (
        <NoteConnectionsList
          t={t}
          paged={read.value}
          resolved={resolved}
          review={review}
          onOpen={onOpen}
          onMore={onMore}
          onReview={onReview}
          onTab={onTab}
          mapAddress={mapAddress}
          title={title}
          description={description}
        />
      )}
    </ContextFrame>
  );
}

function NoteConnectionsList({
  t,
  paged,
  resolved,
  review,
  onOpen,
  onMore,
  onReview,
  onTab,
  mapAddress,
  title,
  description
}: {
  t: Translator;
  paged: Paged<NotePageRelation>;
  resolved: ReadonlyMap<string, ObjectResolved>;
  review: ReviewState | null;
  onOpen: ContextTabProps["onOpen"];
  onMore: () => void;
  onReview: (row: ConnectionRow, verdict: "keep" | "remove") => void;
  onTab?: ContextTabProps["onTab"];
  mapAddress: string;
  title: string;
  description: string;
}) {
  const { groups, suggestions } = groupConnections(paged.items);
  // The day of a verdict is read against the time the list renders; nothing ticks it (D16).
  const now = new Date();
  // Not every row is loaded yet: the total says how many connections there are in all.
  const detail = connectionsDetail(t, paged.items, paged);
  return (
    <>
      <ContextHeading title={title} description={description} detail={`${detail}.`} />
      {groups.map((group) => {
        return (
          <section key={group.key} className="mb-4" aria-label={t(group.headingKey)}>
            <GroupHeading
              count={group.rows.length}
              tone={stanceTextClass[group.stance]}
              glyph={<StanceGlyph stance={group.stance} size={16} />}
            >
              {t(group.headingKey)}
            </GroupHeading>
            {group.rows.map((row) => (
              <ContextRow
                key={row.id}
                t={t}
                object={{ address: row.address, kind: "note", title: row.title }}
                resolved={resolved.get(row.address)}
                meta={connectionMeta(t, row, now)}
                onOpen={onOpen}
              />
            ))}
          </section>
        );
      })}
      {suggestions.map((row) => (
        <SuggestionBox
          key={row.id}
          t={t}
          row={row}
          now={now}
          resolved={resolved.get(row.address)}
          review={review?.id === row.id ? review : null}
          onOpen={onOpen}
          onReview={onReview}
        />
      ))}
      <ShowMore t={t} paged={paged} onMore={onMore} />
      <ContextFoot
        items={[
          ...(onTab
            ? [
                <ContextLink key="graph" onClick={() => onTab("graph")}>
                  {t("contextPanel.connections.foot.graph")}
                </ContextLink>
              ]
            : []),
          <ContextLink key="map" onClick={() => onOpen(mapAddress)}>
            {t("contextPanel.connections.foot.map")}
          </ContextLink>
        ]}
      />
    </>
  );
}

/**
 * A suggested connection in its dashed box (design record §5.6): the sentence it would make true,
 * the other note with its place, who suggested it and what to do next, and Keep and Remove. The box
 * says "também na Caixa de entrada" when the Inbox holds it too (D33). Keep is `a` and Remove is
 * Backspace while focus is in the box (D34).
 */
function SuggestionBox({
  t,
  row,
  now,
  resolved,
  review,
  onOpen,
  onReview
}: {
  t: Translator;
  row: ConnectionRow;
  now: Date;
  resolved: ObjectResolved | undefined;
  review: ReviewState | null;
  onOpen: ContextTabProps["onOpen"];
  onReview: (row: ConnectionRow, verdict: "keep" | "remove") => void;
}) {
  const pending = review?.status === "pending";
  const title = resolved?.title || row.title;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    const verdict = suggestionVerdict(event);
    if (verdict === null || pending) return;
    event.preventDefault();
    onReview(row, verdict);
  };
  return (
    <section
      aria-label={t("contextPanel.connections.suggestionsLabel")}
      data-suggestion={row.id}
      onKeyDown={onKeyDown}
      className="mb-4 rounded-lg border border-dashed border-border-strong px-3 pt-2 pb-3"
    >
      {/* The kind's colour is on its glyph only; the question reads in the text colour (T233 round 3c). */}
      <h3 className="m-0 mb-1 flex items-start gap-2 text-sm font-semibold text-foreground">
        <span className={cn("mt-[3px] flex-none", stanceTextClass[row.stance])}>
          <StanceGlyph stance={row.stance} size={16} />
        </span>
        <span className="min-w-0 [text-wrap:pretty]">{suggestionQuestion(t, row)}</span>
      </h3>
      {/* "sugestão" leads the meta line: after the question it hung alone on a wrapped line. */}
      <ContextRow
        t={t}
        object={{ address: row.address, kind: "note", title: row.title }}
        resolved={resolved}
        meta={[
          t("contextPanel.connections.suggestionTag"),
          ...connectionMeta(t, row, now),
          t(suggestionRouting(row))
        ]}
        onOpen={onOpen}
      />
      {/* The small buttons keep Keep and Remove on one row in the 304 px overlay, even beside an
          always-shown scroll bar: a box that stacks them fits only two suggestions on screen. They
          read "Manter A" and "Remover ⌫" (design record 6.3), their keycaps the only marks: with a
          check and a cross as well the row was a pixel too wide in pt-BR and wrapped in some boxes
          and not others (gate U2, the interactions' first reading). The meta line above wraps. */}
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          aria-label={t("contextPanel.connections.actions.keepLabel", { values: { title } })}
          aria-keyshortcuts="a"
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={() => onReview(row, "keep")}
        >
          {t("contextPanel.connections.actions.keep")}
          <Kbd>A</Kbd>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("contextPanel.connections.actions.removeLabel", { values: { title } })}
          aria-keyshortcuts="Backspace"
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={() => onReview(row, "remove")}
        >
          {t("contextPanel.connections.actions.remove")}
          <Kbd aria-hidden="true">
            <Delete className="size-3.5" />
          </Kbd>
        </Button>
      </div>
      {review?.status === "failed" ? (
        <p role="status" className="m-0 mt-2 text-xs text-secondary-foreground">
          {t("contextPanel.connections.actions.failed")}
        </p>
      ) : null}
    </section>
  );
}

function NoteConnections(props: ContextTabProps) {
  const { t, id, address, active, onOpen, onTab, onLink, onState, onCount } = props;
  const paged = usePagedRead<NotePageRelation, number>({
    key: `note:${id}`,
    active,
    follow: [address],
    first: async (app, wanted) => {
      const page = await app.notes.relations({
        noteId: id,
        group: "shown",
        offset: 0,
        limit: refreshRelationLimit(wanted)
      });
      return {
        items: page.items,
        total: page.total,
        suggested: page.suggested ?? null,
        next: page.items.length > 0 && page.items.length < page.total ? page.items.length : null
      };
    },
    next: async (app, offset) => {
      const page = await app.notes.relations({
        noteId: id,
        group: "shown",
        offset,
        limit: connectionPageSize
      });
      return {
        items: page.items,
        total: page.total,
        next:
          page.items.length > 0 && offset + page.items.length < page.total
            ? offset + page.items.length
            : null
      };
    },
    keyOf: (relation) => relation.id
  });
  const items = paged.read.status === "ready" ? paged.read.value.items : [];
  const resolved = useResolved(
    items.map((relation) => formatObjectAddress({ kind: "note", id: relation.other.id })),
    { active, path: true }
  );
  const [review, setReview] = useState<ReviewState | null>(null);
  const onReview = (row: ConnectionRow, verdict: "keep" | "remove") => {
    if (review?.status === "pending") return;
    setReview({ id: row.id, status: "pending" });
    const request =
      typeof window === "undefined"
        ? Promise.reject(new Error("window.app is not available"))
        : window.app.relations.review({ relationId: row.id, verdict });
    request
      .then(() => {
        setReview(null);
        paged.reread();
      })
      .catch(() => setReview({ id: row.id, status: "failed" }));
  };

  const state = listState(paged.read);
  useReportedState(state, onState);
  useReportedCount(
    paged.read.status === "ready" ? noteStripCount(t, paged.read.value) : null,
    onCount
  );
  return (
    <NoteConnectionsView
      t={t}
      read={paged.read}
      resolved={resolved}
      review={review}
      onOpen={onOpen}
      onMore={paged.loadMore}
      onRetry={paged.retry}
      onReview={onReview}
      {...(onTab ? { onTab } : {})}
      {...(onLink ? { onLink: () => onLink(address) } : {})}
      mapAddress={mapScope("note", id)}
    />
  );
}

// ---------------------------------------------------------------------------
// The other kinds

/** One row of a list of other objects: the object, and the words of its meta line. */
export interface OtherConnection {
  key: string;
  address: string;
  kind: "source" | "topic" | "entity";
  title: string;
  meta: string[];
}

/** The list for a kind with no stance groups: one heading, the rows, then the foot. */
function OtherConnectionsView({
  t,
  kind,
  read,
  rows,
  resolved,
  groupKey,
  onOpen,
  onRetry,
  mapAddress,
  state,
  partial = false,
  detail,
  lead
}: {
  t: Translator;
  kind: ContextTabProps["kind"];
  /** A block under the heading, before the rows (a topic's shape, T213). */
  lead?: ReactNode;
  read: Read<unknown>;
  rows: readonly OtherConnection[];
  resolved: ReadonlyMap<string, ObjectResolved>;
  groupKey:
    | "contextPanel.connections.groupsOther.sources"
    | "contextPanel.connections.groupsOther.topics"
    | "contextPanel.connections.groupsOther.entities";
  onOpen: ContextTabProps["onOpen"];
  onRetry: () => void;
  mapAddress: string;
  state: PanelLoadState;
  /** More pages follow: the rows shown are not the whole count, so no total is stated. */
  partial?: boolean;
  /** What the heading counts, when the rows are not themselves connections (a topic's topics). */
  detail?: string;
}) {
  const heading = (
    <ContextHeading
      title={t(`contextPanel.headings.connections.${kind}.title`)}
      description={t(`contextPanel.headings.connections.${kind}.description`)}
      {...(state === "success" && !partial
        ? { detail: `${detail ?? countText(t, "connections", rows.length)}.` }
        : {})}
    />
  );
  return (
    <ContextFrame surface={surface} state={state}>
      {heading}
      {lead}
      {read.status === "loading" ? (
        <ContextLoading t={t} />
      ) : read.status === "error" ? (
        <ContextError
          t={t}
          message="contextPanel.errors.connections"
          kept={kind}
          onRetry={onRetry}
        />
      ) : rows.length === 0 ? (
        <ContextEmpty>{t(`contextPanel.connections.empty.${kind}`)}</ContextEmpty>
      ) : (
        <>
          <section className="mb-4" aria-label={t(groupKey)}>
            <GroupHeading count={rows.length}>{t(groupKey)}</GroupHeading>
            {rows.map((row) => (
              <ContextRow
                key={row.key}
                t={t}
                object={{ address: row.address, kind: row.kind, title: row.title }}
                resolved={resolved.get(row.address)}
                path={row.kind !== "entity"}
                meta={row.meta}
                onOpen={onOpen}
              />
            ))}
          </section>
          <ContextFoot
            items={[
              <ContextLink key="map" onClick={() => onOpen(mapAddress)}>
                {t("contextPanel.connections.foot.map")}
              </ContextLink>
            ]}
          />
        </>
      )}
    </ContextFrame>
  );
}

function SourceConnections(props: ContextTabProps) {
  const { t, id, address, active, onOpen, onState, onCount } = props;
  const paged = usePagedRead<ReturnType<typeof sourceConnectionRow>, number>({
    key: `source:${id}`,
    active,
    follow: [address],
    first: async (app, wanted) => {
      const limit = Math.min(Math.max(wanted, connectionPageSize), 100);
      const page = await app.knowledge.listSourceRelations({ sourceItemId: id, offset: 0, limit });
      // The offset counts what the read returned, shown or not.
      const items = page.relations
        .filter((relation) => isShownSourceRelation(relation, id))
        .map((relation) => sourceConnectionRow(relation, id));
      return { items, total: null, next: page.hasMore ? page.relations.length : null };
    },
    next: async (app, offset) => {
      const page = await app.knowledge.listSourceRelations({
        sourceItemId: id,
        offset,
        limit: connectionPageSize
      });
      const items = page.relations
        .filter((relation) => isShownSourceRelation(relation, id))
        .map((relation) => sourceConnectionRow(relation, id));
      return { items, total: null, next: page.hasMore ? offset + page.relations.length : null };
    },
    keyOf: (row) => row.id
  });
  const items = paged.read.status === "ready" ? paged.read.value.items : [];
  const resolved = useResolved(
    items.map((row) => row.address),
    { active, path: true }
  );
  const rows: OtherConnection[] = items.map((row) => ({
    key: row.id,
    address: row.address,
    kind: "source",
    title: row.title,
    meta: [
      t(relationTypeView(row.type).wordKey),
      t(
        row.state === "kept"
          ? "contextPanel.connections.meta.byYou"
          : row.state === "suggested"
            ? "contextPanel.connections.meta.gardenerSuggested"
            : "contextPanel.connections.meta.gardener"
      )
    ]
  }));
  const state = listState(paged.read);
  useReportedState(state, onState);
  // The number is known only once every page is read: the removed relations are left out here.
  useReportedCount(
    paged.read.status === "ready" && !paged.read.value.hasMore ? items.length : null,
    onCount
  );
  return (
    <>
      <OtherConnectionsView
        t={t}
        kind="source"
        partial={paged.read.status === "ready" && paged.read.value.hasMore}
        read={paged.read}
        rows={rows}
        resolved={resolved}
        groupKey="contextPanel.connections.groupsOther.sources"
        onOpen={onOpen}
        onRetry={paged.retry}
        mapAddress={mapScope("source", id)}
        state={state}
      />
      {paged.read.status === "ready" ? (
        <ShowMore t={t} paged={paged.read.value} onMore={paged.loadMore} />
      ) : null}
    </>
  );
}

/**
 * A topic's Conexões: its neighbouring topics, each with its connections and suggestions apart in
 * the app's one wording. The rows are topics, not connections, so the heading and the strip count
 * the connections they carry: the heading says the sums in the same words, the strip the
 * connections' sum (gate U2 b review, 4). The heading's sum is said with its scope, "com outros
 * tópicos" (T233 round 4).
 */
export function topicConnections(
  t: Translator,
  related: readonly Pick<TopicRelatedTopic, "id" | "title" | "relationCount" | "suggestedCount">[]
): { rows: OtherConnection[]; detail: string; count: number } {
  const rows: OtherConnection[] = related.map((topic) => ({
    key: topic.id,
    address: formatObjectAddress({ kind: "topic", id: topic.id }),
    kind: "topic",
    title: topic.title ?? "",
    meta: [connectionCountWords(t, topic.relationCount, topic.suggestedCount)]
  }));
  const count = related.reduce((sum, topic) => sum + topic.relationCount, 0);
  const suggestions = related.reduce((sum, topic) => sum + topic.suggestedCount, 0);
  // Said where the number is: these are the relations with OTHER topics, not the branch's all (the
  // Grafo's 93 are every relation among the branch's notes; the topic's own are inside it).
  return {
    rows,
    detail: t("contextPanel.connections.withOtherTopics", {
      values: { counts: connectionCountWords(t, count, suggestions) }
    }),
    count
  };
}

function TopicConnections(props: ContextTabProps) {
  const { t, id, address, active, onOpen, onState, onCount } = props;
  const { read, retry } = useContextRead({
    key: `topic:${id}`,
    active,
    follow: [address],
    load: (app) => app.topics.page({ id })
  });
  const related = read.status === "ready" && read.value ? read.value.relatedTopics : [];
  const empty: Read<{ items: unknown[] }> =
    read.status === "ready" ? { status: "ready", value: { items: related } } : read;
  const { rows, detail, count } = topicConnections(t, related);
  const resolved = useResolved(
    rows.map((row) => row.address),
    { active, path: true }
  );
  const state = listState(empty);
  useReportedState(state, onState);
  useReportedCount(read.status === "ready" ? count : null, onCount);
  return (
    <OtherConnectionsView
      t={t}
      kind="topic"
      detail={detail}
      read={read.status === "ready" && read.value === null ? { status: "error" } : read}
      rows={rows}
      resolved={resolved}
      groupKey="contextPanel.connections.groupsOther.topics"
      onOpen={onOpen}
      onRetry={retry}
      mapAddress={mapScope("topic", id)}
      state={read.status === "ready" && read.value === null ? "error" : state}
      lead={
        <TopicShapeBlock
          t={t}
          id={id}
          active={active}
          address={address}
          treeAddress={formatView({ view: "map", lens: "shape", scope: { kind: "topic", id } })}
          onOpen={onOpen}
          // The path runs root first, the topic last: an area sits right under the root.
          {...(read.status === "ready" && read.value
            ? {
                level: read.value.path.length <= 2 ? ("area" as const) : ("topic" as const),
                // The loading rows are as many as will load (round 5).
                childCount: Math.max(1, read.value.counts.subtopics)
              }
            : {})}
        />
      }
    />
  );
}

function EntityConnections(props: ContextTabProps) {
  const { t, id, address, active, onOpen, onState, onCount } = props;
  const { read, retry } = useContextRead({
    key: `entity:${id}`,
    active,
    follow: [address],
    load: (app) => app.entities.page({ id })
  });
  const co = read.status === "ready" && read.value ? (read.value.coMentioned ?? []) : [];
  const rows: OtherConnection[] = co.map((entity) => ({
    key: entity.id,
    address: formatObjectAddress({ kind: "entity", id: entity.id }),
    kind: "entity",
    title: entity.canonicalName,
    meta: [
      t("contextPanel.connections.meta.inCommon", {
        values: { notes: countText(t, "notes", entity.sharedNotes) }
      })
    ]
  }));
  const failed = read.status === "ready" && read.value === null;
  const asList: Read<{ items: unknown[] }> =
    read.status === "ready" ? { status: "ready", value: { items: co } } : read;
  const state = failed ? "error" : listState(asList);
  useReportedState(state, onState);
  useReportedCount(read.status === "ready" ? rows.length : null, onCount);
  return (
    <OtherConnectionsView
      t={t}
      kind="entity"
      read={failed ? { status: "error" } : read}
      rows={rows}
      resolved={new Map()}
      groupKey="contextPanel.connections.groupsOther.entities"
      onOpen={onOpen}
      onRetry={retry}
      mapAddress={mapScope("entity", id)}
      state={state}
    />
  );
}

/** A question has no connections of its own: what it cites is under Evidence. */
function QuestionConnections(props: ContextTabProps) {
  const { t, onState, onCount } = props;
  useReportedState("empty", onState);
  useReportedCount(null, onCount);
  return (
    <ContextFrame surface={surface} state="empty">
      <ContextHeading
        title={t("contextPanel.headings.connections.question.title")}
        description={t("contextPanel.headings.connections.question.description")}
      />
      <ContextEmpty>{t("contextPanel.connections.empty.question")}</ContextEmpty>
    </ContextFrame>
  );
}
