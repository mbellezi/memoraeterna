import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from "react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { connectionCountWords } from "../../../../lib/connection-words";
import { RelationStanceLabel } from "../../../../components/relations/RelationStanceLabel";
import { graphTopicTokenName } from "../../../../components/graph/graph-tokens";
import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import type { BranchCursorItem, BranchModel } from "./branch-model";
import {
  buildRelationRows,
  moveRow,
  revealWithin,
  selectionFromRow,
  tabStopRow,
  tableSync,
  tablePageSize,
  visibleRowCount,
  type RelationRow,
  type RowNote
} from "./table-model";

/** The lens with the table alone ("Só tabela"), as the screens tool names it. */
export const tableSurfaceId = "map-relations-table";

/**
 * Column widths (FU-13): the connection column is about 104 px, the rest is split evenly between
 * De and Para (and, in the wide table, the topic column keeps its own 12 rem).
 */
export const connectionColumnPx = 104;

const head = "px-3 py-2 text-left text-xs font-semibold text-secondary-foreground";

/** Idle, connected to the selected note, or the selected relation: one class each, never stacked. */
function rowClass(state: "idle" | "connected" | "selected"): string {
  if (state === "selected") return "bg-surface-selected [box-shadow:inset_2px_0_0_0_var(--accent)]";
  if (state === "connected") return "bg-soft [box-shadow:inset_2px_0_0_0_var(--border-strong)]";
  return "hover:bg-soft";
}

export interface RelationsTableProps {
  t: Translator;
  model: BranchModel;
  /** What the canvas has selected (a relation, or a note whose relations the table marks). */
  selected: BranchCursorItem | null;
  onSelect: (item: BranchCursorItem | null) => void;
  onOpenNote: (noteId: string) => void;
  /**
   * The table is the card's content ("Só tabela"): wide, with a topic column of its own, and it
   * scrolls with the card. Beside the drawing it is narrow, in its own box, and each note's topic
   * stands under its title.
   */
  wide?: boolean;
  /**
   * The room is too narrow for De and Para to take a column each (under 1180 px of window, in the
   * panel beside the drawing or in the card): the connection keeps its 104 px and the two notes
   * stand one over the other in the rest, each with its word (De, Para) and its topic, so no title
   * is broken inside a word.
   */
  stacked?: boolean;
}

/**
 * "Mesmas conexões em tabela" (design record 7.5): De, Conexão, Para (and Tópico when wide), one row
 * per relation the canvas draws, wrapping instead of truncating. De and Para read as the subject
 * and the object when a direction was given (F6 ND17). The selected row is the relation
 * highlighted on the canvas and the other way round: a click or an arrow selects, a note chosen on
 * the canvas marks its rows. One tab stop; arrows, Home, End and the page keys move, Enter opens
 * the first note beside the Map and Shift-Enter the second, Escape clears the choice.
 */
export function RelationsTable({
  t,
  model,
  selected,
  onSelect,
  onOpenNote,
  wide = false,
  stacked = false
}: RelationsTableProps) {
  const rows = useMemo(() => buildRelationRows(model, t), [model, t]);
  const sync = useMemo(() => tableSync(rows, selected), [rows, selected]);
  const [limit, setLimit] = useState(tablePageSize);
  const shown = visibleRowCount(rows, sync.selectedRowId, limit);
  const box = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLTableRowElement>());
  const reveal = (node: HTMLTableRowElement | undefined) => {
    if (!node || !box.current) return;
    revealWithin(box.current, node, box.current.querySelector("thead")?.offsetHeight ?? 0);
  };
  const pendingFocus = useRef<string | null>(null);
  const tabStop = tabStopRow(rows.slice(0, shown), sync.selectedRowId);

  // A key that moved past the page grows it; the focus lands on the new row once it is drawn.
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    const node = nodes.current.get(id);
    if (!node) return;
    pendingFocus.current = null;
    node.focus({ preventScroll: true });
    reveal(node);
  });

  // A choice made on the canvas is brought into view in the table's own box only: neither the
  // focus nor the page's scroll leaves the canvas.
  useEffect(() => {
    if (sync.revealRowId === null) return;
    reveal(nodes.current.get(sync.revealRowId));
  }, [sync.revealRowId]);

  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row-id]");
    if (!row || event.target !== row) return;
    const id = row.dataset.rowId!;
    const at = rows.findIndex((entry) => entry.id === id);
    if (event.key === "Escape" && selected) {
      event.preventDefault();
      event.stopPropagation();
      onSelect(null);
      return;
    }
    if (event.key === "Enter") {
      const entry = rows[at];
      if (!entry) return;
      event.preventDefault();
      onOpenNote(event.shiftKey ? entry.second.id : entry.first.id);
      return;
    }
    const next = moveRow(rows.length, at, event.key);
    if (next === null) return;
    event.preventDefault();
    const target = rows[next];
    if (!target) return;
    if (next >= shown) setLimit(Math.ceil((next + 1) / tablePageSize) * tablePageSize);
    pendingFocus.current = target.id;
    onSelect({ type: "edge", id: target.id });
  };

  // The topic column needs room for De and Para as well: a stacked table has none, its topics stand
  // under the titles.
  const topicColumn = wide && !stacked;
  const count = rows.length;
  // Connections and suggestions are said apart, never as one sum (gate U2, `connection-words`).
  const suggested = rows.filter((row) => row.suggested).length;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        ref={box}
        className={cn(
          "rounded-lg border border-border",
          // Beside the drawing the table keeps its own box; wide, it scrolls with its card.
          wide ? "overflow-x-auto" : "max-h-80 overflow-auto overscroll-contain"
        )}
      >
        <table role="grid" className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">{t("mapRelationsTable.caption")}</caption>
          <colgroup>
            {stacked ? (
              <>
                <col style={{ width: `${connectionColumnPx}px` }} />
                <col />
              </>
            ) : (
              <>
                <col />
                <col style={{ width: `${connectionColumnPx}px` }} />
                <col />
                {topicColumn ? <col style={{ width: "12rem" }} /> : null}
              </>
            )}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-soft">
            <tr>
              {stacked ? (
                <>
                  <th scope="col" className={head}>
                    {t("mapRelationsTable.link")}
                  </th>
                  <th scope="col" className={head}>
                    {`${t("mapRelationsTable.from")} ${t("mapRelationsTable.groups.and")} ${t("mapRelationsTable.to")}`}
                  </th>
                </>
              ) : (
                <>
                  <th scope="col" className={head}>
                    {t("mapRelationsTable.from")}
                  </th>
                  <th scope="col" className={head}>
                    {t("mapRelationsTable.link")}
                  </th>
                  <th scope="col" className={head}>
                    {t("mapRelationsTable.to")}
                  </th>
                </>
              )}
              {topicColumn ? (
                <th scope="col" className={head}>
                  {t("mapRelationsTable.topic")}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody onKeyDown={onKeyDown}>
            {rows.slice(0, shown).map((row, index) => (
              <TableRow
                key={row.id}
                t={t}
                row={row}
                wide={topicColumn}
                stacked={stacked}
                state={
                  row.id === sync.selectedRowId
                    ? "selected"
                    : sync.connectedRowIds.has(row.id)
                      ? "connected"
                      : "idle"
                }
                tabbable={index === tabStop}
                register={(node) => {
                  if (node) nodes.current.set(row.id, node);
                  else nodes.current.delete(row.id);
                }}
                onClick={() => onSelect(selectionFromRow(row.id, selected))}
                onOpen={onOpenNote}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-secondary-foreground">
        <span className="tabular-nums">
          {connectionCountWords(t, count - suggested, suggested)}
        </span>
        {count > shown ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setLimit((current) => current + tablePageSize)}
          >
            {t("mapRelationsTable.more", { values: { count: count - shown } })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A topic's name with the colour of its dots: a swatch, never the colour alone. */
function TopicTag({ note }: { note: RowNote }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1.5 text-xs text-secondary-foreground">
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 translate-y-px rounded-full",
          note.colourIndex === null && "bg-secondary-foreground"
        )}
        style={
          note.colourIndex === null
            ? undefined
            : { background: `var(${graphTopicTokenName(note.colourIndex)})` }
        }
      />
      <span className="min-w-0 [overflow-wrap:break-word]">{note.topic}</span>
    </span>
  );
}

function TableRow({
  t,
  row,
  wide,
  stacked,
  state,
  tabbable,
  register,
  onClick,
  onOpen
}: {
  t: Translator;
  row: RelationRow;
  wide: boolean;
  stacked: boolean;
  state: "idle" | "connected" | "selected";
  tabbable: boolean;
  register: (node: HTMLTableRowElement | null) => void;
  onClick: () => void;
  onOpen: (noteId: string) => void;
}) {
  return (
    <tr
      ref={register}
      data-row-id={row.id}
      {...(row.suggested ? { "data-suggested": "" } : {})}
      aria-label={row.sentence}
      aria-selected={state === "selected"}
      tabIndex={tabbable ? 0 : -1}
      onClick={onClick}
      className={cn(
        "cursor-pointer border-t border-border align-top outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent",
        rowClass(state)
      )}
    >
      {stacked ? null : (
        <NoteCell note={row.first} topic={!wide} onOpen={() => onOpen(row.first.id)} />
      )}
      <td className="px-3 py-2 align-top">
        <span className="flex flex-col items-start gap-0.5">
          <RelationStanceLabel type={row.stance} t={t} size={12} className="font-semibold" />
          {/* The state and the missing direction are words of their own, under the kind. */}
          {row.suggested ? (
            <span className="text-xs font-normal text-muted-foreground">
              {t("mapRelationsTable.suggested")}
            </span>
          ) : null}
          {row.unknownDirection ? (
            <span className="text-xs font-normal text-muted-foreground">
              {t("map.grafo.center.meta.noDirection")}
            </span>
          ) : null}
        </span>
      </td>
      {stacked ? (
        <td className="px-3 py-2 align-top">
          <div className="grid gap-2">
            <StackedNote
              word={t("mapRelationsTable.from")}
              note={row.first}
              onOpen={() => onOpen(row.first.id)}
            />
            <StackedNote
              word={t("mapRelationsTable.to")}
              note={row.second}
              onOpen={() => onOpen(row.second.id)}
            />
          </div>
        </td>
      ) : (
        <NoteCell note={row.second} topic={!wide} onOpen={() => onOpen(row.second.id)} />
      )}
      {wide ? (
        <td className="px-3 py-2 align-top">
          <div className="grid gap-0.5">
            <TopicTag note={row.first} />
            {row.second.topic !== row.first.topic ? <TopicTag note={row.second} /> : null}
          </div>
        </td>
      ) : null}
    </tr>
  );
}

/** One of the two notes of a stacked row: its word (De, Para), its title and its topic. */
function StackedNote({
  word,
  note,
  onOpen
}: {
  word: string;
  note: RowNote;
  onOpen: () => void;
}): ReactNode {
  return (
    <div
      className="grid grid-cols-[2rem_minmax(0,1fr)] items-baseline gap-x-1"
      onDoubleClick={onOpen}
    >
      <span className="text-xs text-muted-foreground">{word}</span>
      <span className="min-w-0">
        <span className="block leading-snug text-foreground [overflow-wrap:break-word] [text-wrap:pretty]">
          {note.title}
        </span>
        <span className="mt-0.5 block">
          <TopicTag note={note} />
        </span>
      </span>
    </div>
  );
}

/** A note's title wraps at word boundaries; a double click opens it beside the Map. */
function NoteCell({
  note,
  topic,
  onOpen
}: {
  note: RowNote;
  /** The topic stands under the title (the narrow table has no column for it). */
  topic: boolean;
  onOpen: () => void;
}): ReactNode {
  return (
    <td className="px-3 py-2 align-top" onDoubleClick={onOpen}>
      <span className="block leading-snug text-foreground break-words [text-wrap:pretty]">
        {note.title}
      </span>
      {topic ? (
        <span className="mt-0.5 block">
          <TopicTag note={note} />
        </span>
      ) : null}
    </td>
  );
}

/** What the table's keys do: each key and its words are one unit, so a wrap never splits one. */
export function TableKeys({ t }: { t: Translator }) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className="inline-flex items-center gap-0.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
        </span>
        {t("mapRelationsTable.keyMove")}
      </span>
      <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <Kbd>↵</Kbd>
        {t("mapRelationsTable.keyOpen")}
      </span>
      <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className="inline-flex items-center gap-0.5">
          <Kbd>⇧</Kbd>
          <Kbd>↵</Kbd>
        </span>
        {t("mapRelationsTable.keyOpenSecond")}
      </span>
    </p>
  );
}
