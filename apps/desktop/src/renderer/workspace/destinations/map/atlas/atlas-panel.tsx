import { useId, type ReactNode } from "react";
import { ChevronLeft, RefreshCw, X } from "lucide-react";
import type { TopicPage } from "@app/domain";
import type { Translator } from "@app/i18n";

import type { TopicsAtlasNote, TopicsAtlasTopic } from "../../../../../shared/ipc-topics-atlas";
import { relationKindTokenName } from "../../../../components/graph/graph-tokens";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { relationTypeView, type Stance } from "../../../../lib/relation-stance";
import { atlasLevels, type AtlasLevel } from "./atlas-cells";
import { landColour, rgbToHex, type AtlasIndex, type AtlasInks } from "./atlas-model";
import {
  stanceCounts,
  topicNeighbours,
  topicPath,
  topicStanceCounts,
  type NoteRelationRow
} from "./atlas-selection";

/**
 * The Atlas's panel (F7; the mockup's): the library in words while nothing is chosen, a chosen
 * topic (its size, its largest topics, its neighbours) or a chosen note (its relations, by kind).
 * Every row that names a topic or a note chooses it on the map.
 */

type Key = Parameters<Translator>[0];
const counted = {
  areas: ["map.atlas.areas", "map.atlas.areasOne"],
  topics: ["map.atlas.topics", "map.atlas.topicsOne"],
  notes: ["map.atlas.notes", "map.atlas.notesOne"],
  newNotes: ["map.atlas.newNotes", "map.atlas.newNotesOne"]
} as const satisfies Record<string, readonly [Key, Key]>;

export const plural = (t: Translator, what: keyof typeof counted, count: number) =>
  t(counted[what][count === 1 ? 1 : 0], { values: { count: count.toLocaleString() } });

const stanceWord: Record<Stance, Key> = {
  supports: "notePage.stance.supports",
  contradicts: "notePage.stance.contradicts",
  extends: "notePage.stance.extends",
  depends_on: "notePage.stance.depends_on",
  example_of: "notePage.stance.example_of",
  related: "notePage.stance.related"
};

const eyebrow = "m-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground";
const heading = "m-0 mt-1 font-reading text-lg font-semibold text-foreground [text-wrap:balance]";
const sub = "m-0 mt-3 text-xs font-semibold text-foreground";
const rowButton =
  "focus-ring flex w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-left text-sm text-foreground hover:bg-surface-hover";

/** A short line in a relation kind's colour: the mark the arcs on the map are drawn in. */
function KindLine({ stance }: { stance: Stance }) {
  return (
    <span
      aria-hidden="true"
      className="h-0.5 w-3.5 shrink-0 rounded-full"
      style={{ background: `var(${relationKindTokenName(stance)})` }}
    />
  );
}

function KindLegend({
  t,
  counts
}: {
  t: Translator;
  counts: readonly { stance: Stance; count: number }[];
}) {
  return (
    <ul className="m-0 mt-1 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0 text-xs">
      {counts.map(({ stance, count }) => (
        <li
          key={stance}
          className={`flex items-center gap-2 ${count === 0 ? "text-muted-foreground" : "text-foreground"}`}
        >
          <KindLine stance={stance} />
          <span className="min-w-0 flex-1 truncate">{t(stanceWord[stance])}</span>
          <span className="tabular-nums">{count.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}

/** A name, its number and a bar of its share of the largest. */
function BarRow({
  name,
  count,
  share,
  colour,
  onClick
}: {
  name: string;
  count: number;
  share: number;
  colour: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onClick} className={`${rowButton} flex-wrap`}>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {count.toLocaleString()}
        </span>
        <span aria-hidden="true" className="h-1 w-full rounded-full bg-surface-hover">
          <span
            className="block h-1 rounded-full"
            style={{ width: `${Math.max(2, Math.round(share * 100))}%`, background: colour }}
          />
        </span>
      </button>
    </li>
  );
}

function PanelTop({ t, onClear }: { t: Translator; onClear: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <Button variant="link" size="sm" onClick={onClear}>
        <ChevronLeft aria-hidden="true" />
        {t("map.atlas.library")}
      </Button>
      <Button
        variant="ghost"
        size="iconSm"
        aria-label={t("map.atlas.clear")}
        title={t("map.atlas.clear")}
        onClick={onClear}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

function Crumbs({
  t,
  path,
  last,
  onTopic
}: {
  t: Translator;
  path: readonly TopicsAtlasTopic[];
  /** Whether the last topic of the path is a link too (a note's own topic). */
  last: boolean;
  onTopic: (topic: TopicsAtlasTopic) => void;
}) {
  if (path.length === 0) return null;
  return (
    <nav aria-label={t("map.atlas.path")} className="mt-1 flex flex-wrap items-center gap-x-1">
      {path.map((topic, at) => {
        const linked = last || at < path.length - 1;
        return (
          <span key={topic.id} className="flex items-center gap-x-1 text-xs text-muted-foreground">
            {at > 0 ? <span aria-hidden="true">›</span> : null}
            {linked ? (
              <button
                type="button"
                onClick={() => onTopic(topic)}
                className="focus-ring cursor-pointer rounded-sm hover:text-foreground hover:underline"
              >
                {topic.title}
              </button>
            ) : (
              <span>{topic.title}</span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export function LibraryPanel({
  t,
  index,
  inks,
  totals,
  onTopic,
  onRefresh
}: {
  t: Translator;
  index: AtlasIndex;
  inks: AtlasInks | null;
  totals: { notes: number; fresh: number; areas: number; topics: number };
  onTopic: (topic: TopicsAtlasTopic) => void;
  onRefresh: () => void;
}) {
  const howId = useId();
  return (
    <>
      <div>
        <p className={eyebrow}>{t("map.atlas.library")}</p>
        <h2 className={heading}>
          {plural(t, "areas", totals.areas)}
          {totals.topics > 0 ? `, ${plural(t, "topics", totals.topics)}` : ""}
        </h2>
        <p className="m-0 text-sm text-muted-foreground">
          {plural(t, "notes", totals.notes)}
          {totals.fresh > 0 ? (
            <>
              {" · "}
              <span className="text-accent">{plural(t, "newNotes", totals.fresh)}</span>
            </>
          ) : null}
        </p>
      </div>
      <ul
        aria-label={t("map.atlas.areasList")}
        data-atlas-areas=""
        className="m-0 flex list-none flex-col p-0"
      >
        {[...index.areas]
          .sort((a, b) => b.notes - a.notes)
          .map((area) => (
            <li key={area.id}>
              <button type="button" onClick={() => onTopic(area)} className={rowButton}>
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full"
                  style={
                    inks ? { background: rgbToHex(landColour(inks, area.hue, 1, 0)) } : undefined
                  }
                />
                <span className="min-w-0 flex-1 truncate">{area.title}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {area.notes.toLocaleString()}
                </span>
              </button>
            </li>
          ))}
      </ul>
      {/* "Como ler" of the relief (the owner's request of 2026-12-03): the legend line, and what the
          height is, folded (relief.ts: within-topic semantic density). */}
      <section
        aria-labelledby={howId}
        data-atlas-how-to-read=""
        className="grid gap-1 border-t border-border pt-3"
      >
        <h3 id={howId} className="m-0 text-xs font-semibold text-foreground">
          {t("map.atlas.key.title")}
        </h3>
        <p className="m-0 text-xs text-muted-foreground">{t("map.atlas.legend")}</p>
        <Disclosure
          summary={t("map.atlas.height.title")}
          data-atlas-height=""
          className="text-xs"
          contentClassName="grid gap-1 text-xs text-muted-foreground"
        >
          <p className="m-0">{t("map.atlas.height.how")}</p>
          <p className="m-0">{t("map.atlas.height.read")}</p>
        </Disclosure>
      </section>
      <p className="m-0 text-xs text-muted-foreground">
        {t("map.atlas.hint")} {t("map.atlas.hintNames")}
      </p>
      <p className="m-0 text-xs text-muted-foreground">{t("map.atlas.changes")}</p>
      <Button variant="ghost" size="sm" className="self-start" onClick={onRefresh}>
        <RefreshCw aria-hidden="true" />
        {t("map.atlas.refresh")}
      </Button>
    </>
  );
}

/** A read that is on its way, failed, or here. */
export type Read<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

function Waiting({ t, read }: { t: Translator; read: Read<unknown> }): ReactNode {
  if (read.status === "loading")
    return <p className="m-0 mt-2 text-xs text-muted-foreground">{t("map.atlas.reading")}</p>;
  if (read.status === "error")
    return <p className="m-0 mt-2 text-xs text-muted-foreground">{t("map.atlas.readFailed")}</p>;
  return null;
}

export function NotePanel({
  t,
  index,
  note,
  relations,
  onNote,
  onTopic,
  onOpen,
  onClear
}: {
  t: Translator;
  index: AtlasIndex;
  note: TopicsAtlasNote;
  relations: Read<NoteRelationRow[]>;
  onNote: (noteId: string) => void;
  onTopic: (topic: TopicsAtlasTopic) => void;
  onOpen: () => void;
  onClear: () => void;
}) {
  const topic = index.byId.get(note.topicId);
  const rows = relations.status === "ready" ? relations.value : [];
  return (
    <>
      <PanelTop t={t} onClear={onClear} />
      <div>
        <p className={`${eyebrow} flex items-center gap-2`}>
          {t("map.atlas.note.kind")}
          {note.isNew ? (
            <span className="rounded-full border border-accent px-1.5 text-xs font-medium normal-case tracking-normal text-accent">
              {t("map.atlas.note.fresh")}
            </span>
          ) : null}
        </p>
        <h2 className={heading}>{note.title}</h2>
        {topic ? <Crumbs t={t} path={topicPath(index, topic)} last onTopic={onTopic} /> : null}
      </div>
      <Button variant="secondary" size="sm" className="self-start" onClick={onOpen}>
        {t("map.atlas.openNote")}
      </Button>
      <div>
        <h3 className={sub}>
          {relations.status === "ready"
            ? t("map.atlas.note.relations", { values: { count: rows.length.toLocaleString() } })
            : t("map.atlas.note.relationsTitle")}
        </h3>
        <Waiting t={t} read={relations} />
        {relations.status === "ready" && rows.length === 0 ? (
          <p className="m-0 mt-2 text-xs text-muted-foreground">{t("map.atlas.note.none")}</p>
        ) : null}
        <ul data-atlas-relations="" className="m-0 mt-1 flex list-none flex-col p-0">
          {rows.slice(0, 12).map((row) => (
            <li key={row.id}>
              <button
                type="button"
                disabled={!row.onMap}
                title={row.onMap ? row.title : t("map.atlas.note.offMap")}
                onClick={() => onNote(row.noteId)}
                className={`${rowButton} disabled:cursor-default disabled:hover:bg-transparent`}
              >
                <KindLine stance={row.stance} />
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t(relationTypeView(row.type).wordKey)}
                  {row.arrow === "in" ? " ←" : row.arrow === "out" ? " →" : ""}
                </span>
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {rows.length > 0 ? (
        <div>
          <h3 className={sub}>{t("map.atlas.note.kinds")}</h3>
          <KindLegend t={t} counts={stanceCounts(rows)} />
          <p className="m-0 mt-3 text-xs text-muted-foreground">{t("map.atlas.note.foot")}</p>
        </div>
      ) : null}
    </>
  );
}

export function TopicPanel({
  t,
  index,
  inks,
  topic,
  page,
  onNote,
  onTopic,
  onOpen,
  onClear
}: {
  t: Translator;
  index: AtlasIndex;
  inks: AtlasInks | null;
  topic: TopicsAtlasTopic;
  page: Read<TopicPage | null>;
  onNote: (noteId: string) => void;
  onTopic: (topic: TopicsAtlasTopic) => void;
  onOpen: () => void;
  onClear: () => void;
}) {
  const children = [...(index.children.get(topic.id) ?? [])].sort((a, b) => b.notes - a.notes);
  const area = index.byId.get(topic.areaId) ?? topic;
  const land = inks ? rgbToHex(landColour(inks, area.hue, 1, 0)) : "currentColor";
  const read = page.status === "ready" ? page.value : null;
  const neighbours = read ? topicNeighbours(read, index).slice(0, 4) : [];
  const central = read
    ? read.centralNotes.filter((note) => index.notes.has(note.id)).slice(0, 5)
    : [];
  const level: Key =
    topic.depth === 1
      ? "map.atlas.topic.area"
      : topic.depth === 2
        ? "map.atlas.topic.topic"
        : "map.atlas.topic.subtopic";
  const below: Key = topic.depth === 1 ? "map.atlas.topic.topics" : "map.atlas.topic.subtopics";
  const stat = "rounded-md border border-border p-2";
  return (
    <>
      <PanelTop t={t} onClear={onClear} />
      <div>
        <p className={eyebrow}>{t(level)}</p>
        <h2 className={heading}>{topic.title}</h2>
        <Crumbs t={t} path={topicPath(index, topic)} last={false} onTopic={onTopic} />
      </div>
      <dl className="m-0 grid grid-cols-3 gap-2">
        <div className={stat}>
          <dt className="text-xs text-muted-foreground">{t("map.atlas.topic.notes")}</dt>
          <dd className="m-0 text-base font-semibold tabular-nums text-foreground">
            {topic.notes.toLocaleString()}
          </dd>
        </div>
        <div className={stat}>
          <dt className="text-xs text-muted-foreground">{t("map.atlas.topic.fresh")}</dt>
          <dd className="m-0 text-base font-semibold tabular-nums text-accent">
            {topic.newNotes.toLocaleString()}
          </dd>
        </div>
        <div className={stat}>
          <dt className="text-xs text-muted-foreground">{t(below)}</dt>
          <dd className="m-0 text-base font-semibold tabular-nums text-foreground">
            {children.length.toLocaleString()}
          </dd>
        </div>
      </dl>
      <Button variant="secondary" size="sm" className="self-start" onClick={onOpen}>
        {t("map.atlas.openTopic")}
      </Button>
      {children.length > 0 ? (
        <div>
          <h3 className={sub}>
            {t(
              topic.depth === 1
                ? "map.atlas.topic.largestTopics"
                : "map.atlas.topic.largestSubtopics"
            )}
          </h3>
          <ul className="m-0 mt-1 flex list-none flex-col p-0">
            {children.slice(0, 5).map((child) => (
              <BarRow
                key={child.id}
                name={child.title ?? ""}
                count={child.notes}
                share={child.notes / Math.max(1, children[0]!.notes)}
                colour={land}
                onClick={() => onTopic(child)}
              />
            ))}
          </ul>
        </div>
      ) : central.length > 0 ? (
        <div>
          <h3 className={sub}>{t("map.atlas.topic.centralNotes")}</h3>
          <ul className="m-0 mt-1 flex list-none flex-col p-0">
            {central.map((note) => (
              <li key={note.id}>
                <button type="button" onClick={() => onNote(note.id)} className={rowButton}>
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: land }}
                  />
                  <span className="min-w-0 flex-1 truncate">{note.title}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {note.relationCount.toLocaleString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <h3 className={sub}>{t("map.atlas.topic.relations")}</h3>
        <Waiting t={t} read={page} />
        {read ? (
          <>
            <KindLegend t={t} counts={topicStanceCounts(read)} />
            {neighbours.length > 0 ? (
              <ul data-atlas-neighbours="" className="m-0 mt-2 flex list-none flex-col p-0">
                {neighbours.map((neighbour) => (
                  <BarRow
                    key={neighbour.topic.id}
                    name={neighbour.topic.title ?? ""}
                    count={neighbour.count}
                    share={neighbour.count / Math.max(1, neighbours[0]!.count)}
                    colour="var(--text-secondary)"
                    onClick={() => onTopic(neighbour.topic)}
                  />
                ))}
              </ul>
            ) : (
              <p className="m-0 mt-2 text-xs text-muted-foreground">{t("map.atlas.topic.alone")}</p>
            )}
            <p className="m-0 mt-3 text-xs text-muted-foreground">{t("map.atlas.topic.foot")}</p>
          </>
        ) : null}
      </div>
    </>
  );
}

const levelName: Record<AtlasLevel, Key> = {
  1: "map.atlas.scale.areas",
  2: "map.atlas.scale.topics",
  3: "map.atlas.scale.subtopics",
  4: "map.atlas.scale.notes"
};
const levelSays: Record<AtlasLevel, Key> = {
  1: "map.atlas.scale.areasSays",
  2: "map.atlas.scale.topicsSays",
  3: "map.atlas.scale.subtopicsSays",
  4: "map.atlas.scale.notesSays"
};

/** A hexagon as the map draws a cell, for the key. */
function CellSwatch({ colour, inside }: { colour: string; inside?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14" className="size-3.5 shrink-0">
      <path d="M7 0.6 12.5 3.8v6.4L7 13.4 1.5 10.2V3.8Z" fill={colour} />
      {inside ? <path d="M7 3.4 10.1 5.2v3.6L7 10.6 3.9 8.8V5.2Z" fill={inside} /> : null}
    </svg>
  );
}

/**
 * The flat map's panel while nothing is chosen (the F6 preview's, design record §5.4): the whole
 * library in a line, the scale's four steps, how to read the map, and the areas as a table with
 * what they hold and what arrived this week.
 */
export function CellsPanel({
  t,
  index,
  inks,
  marks,
  totals,
  level,
  onLevel,
  onTopic,
  onRefresh
}: {
  t: Translator;
  index: AtlasIndex;
  inks: AtlasInks | null;
  marks: { fresh: string; border: string; hairline: string } | null;
  totals: { notes: number; fresh: number; areas: number; topics: number };
  level: AtlasLevel;
  onLevel: (level: AtlasLevel) => void;
  onTopic: (topic: TopicsAtlasTopic) => void;
  onRefresh: () => void;
}) {
  const areas = [...index.areas].sort((a, b) => b.notes - a.notes);
  const most = Math.max(1, areas[0]?.notes ?? 1);
  const land = inks ? rgbToHex(landColour(inks, areas[0]?.hue ?? 0, 1, 0)) : "currentColor";
  return (
    <>
      <div>
        <p className={eyebrow}>{t("map.lens.atlas")}</p>
        <h2 className={heading}>{t("map.atlas.whole2")}</h2>
        <p className="m-0 text-sm text-muted-foreground">
          {[
            plural(t, "notes", totals.notes),
            plural(t, "areas", totals.areas),
            ...(totals.topics > 0 ? [plural(t, "topics", totals.topics)] : [])
          ].join(" · ")}
        </p>
      </div>
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="m-0 text-xs font-semibold text-foreground">
            {t("map.atlas.scale.title")}
          </h3>
          <span className="text-xs text-muted-foreground">{t("map.atlas.scale.hint")}</span>
        </div>
        <ol data-atlas-scale="" className="m-0 mt-1 flex list-none flex-col p-0">
          {atlasLevels.map((step) => (
            <li key={step}>
              <button
                type="button"
                aria-current={step === level ? "step" : undefined}
                onClick={() => onLevel(step)}
                className={`${rowButton} aria-[current=step]:bg-surface-hover aria-[current=step]:font-semibold`}
              >
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border-strong text-xs tabular-nums">
                  {step}
                </span>
                <span className="shrink-0">{t(levelName[step])}</span>
                <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
                  {t(levelSays[step])}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h3 className="m-0 text-xs font-semibold text-foreground">{t("map.atlas.key.title")}</h3>
        <ul className="m-0 mt-1 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0 text-xs text-muted-foreground">
          <li className="flex items-center gap-2">
            <CellSwatch colour={land} />
            {t("map.atlas.key.cell")}
          </li>
          <li className="flex items-center gap-2">
            <CellSwatch colour={land} inside={marks?.fresh ?? "currentColor"} />
            {t("map.atlas.key.fresh")}
          </li>
          <li className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-0.5 w-3.5 shrink-0"
              style={{ background: marks?.border ?? "currentColor" }}
            />
            {t("map.atlas.key.area")}
          </li>
          <li className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-px w-3.5 shrink-0"
              style={{ background: marks?.hairline ?? "currentColor" }}
            />
            {t("map.atlas.key.topic")}
          </li>
        </ul>
        <p className="m-0 mt-2 text-xs text-muted-foreground">{t("map.atlas.key.copy")}</p>
      </div>
      <table data-atlas-areas="" className="w-full table-fixed border-t border-border pt-2 text-sm">
        <colgroup>
          <col />
          <col className="w-9" />
          <col className="w-10" />
          <col className="w-10" />
        </colgroup>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col" className="py-1 text-left font-medium">
              {t("map.atlas.areasList")}
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              {t("map.atlas.topic.notes")}
            </th>
            <th scope="col" aria-hidden="true" />
            <th scope="col" className="py-1 text-right font-medium">
              {t("map.atlas.table.fresh")}
            </th>
          </tr>
        </thead>
        <tbody>
          {areas.map((area) => (
            <tr key={area.id}>
              <th scope="row" className="py-0.5 text-left font-normal">
                <button
                  type="button"
                  onClick={() => onTopic(area)}
                  className="focus-ring block w-full cursor-pointer truncate rounded-sm text-left text-foreground hover:underline"
                >
                  {area.title}
                </button>
              </th>
              <td className="py-0.5 pl-2 text-right tabular-nums text-muted-foreground">
                {area.notes.toLocaleString()}
              </td>
              <td aria-hidden="true" className="px-2">
                <span
                  className="block h-1 rounded-full"
                  style={{
                    width: `${Math.max(4, Math.round((area.notes / most) * 100))}%`,
                    background: inks ? rgbToHex(landColour(inks, area.hue, 1, 0)) : "currentColor"
                  }}
                />
              </td>
              <td className="py-0.5 text-right tabular-nums text-muted-foreground">
                {area.newNotes > 0 ? `+${area.newNotes.toLocaleString()}` : "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="m-0 text-xs text-muted-foreground">
        {t("map.atlas.hintFlat")} {t("map.atlas.hintNames")}
      </p>
      <p className="m-0 text-xs text-muted-foreground">{t("map.atlas.changes")}</p>
      <Button variant="ghost" size="sm" className="self-start" onClick={onRefresh}>
        <RefreshCw aria-hidden="true" />
        {t("map.atlas.refresh")}
      </Button>
    </>
  );
}
