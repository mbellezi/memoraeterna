import { useId, useState } from "react";
import { ChevronDown, LayoutPanelLeft, Table2 } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { connectionCountWords } from "../../../../lib/connection-words";
import { ObjectKindGlyph } from "../../../../components/ui/glyphs";
import { Button } from "../../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from "../../../../components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import type { BranchModel, BranchScope } from "./branch-model";
import { groupLinks, outsideTopics } from "./table-model";

/**
 * What surrounds the Grafo's canvas and table (design record 7.5): the display switch, the grouping
 * control, the lines between topic groups and the topics outside the branch.
 */

/**
 * Chooses another branch: what the lens does when the person picks one. It gets the scope and the
 * topic's name, so the branch chip names it at once.
 */
export type BranchChoose = (scope: BranchScope, title: string) => void;

export type RelationsDisplay = "both" | "table";

/** What Grafo draws: the dial around one note, or the branch graph of a topic or source. */
export type GrafoScope = "center" | "branch";

/**
 * "Centro: uma nota ▾" or "Ramo: … ▾" (design D-V5, F6 T212): the Grafo's scope picker. Each item
 * is offered only when there is a target for it: the centre needs a note (the one on screen, or the
 * note selected on the branch), the branch needs a topic (the centred note's own topic).
 */
export function ScopePicker({
  t,
  value,
  branchLabel,
  onCenter,
  onBranch,
  disabled = false
}: {
  t: Translator;
  value: GrafoScope;
  /** "Ramo: Medida de savings": the branch the other item would show; null while unknown. */
  branchLabel: string | null;
  /** Centres on a note; absent when there is no note to centre on. */
  onCenter?: (() => void) | undefined;
  /** Shows the branch; absent when there is no branch to show. */
  onBranch?: (() => void) | undefined;
  disabled?: boolean;
}) {
  const centre = t("map.grafo.center.scope.center");
  // The branch picker beside it names the branch; this one names only what the Grafo shows (F1).
  const label = value === "center" ? centre : t("mapRelations.scope.current");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          className="max-w-[min(18rem,100%)]"
          aria-label={`${label}. ${t("map.grafo.center.scope.menu")}`}
          disabled={disabled}
          data-grafo-scope={value}
        >
          <span className="min-w-0 truncate">{label}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-80">
        <DropdownMenuLabel>{t("map.grafo.center.scope.menu")}</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={!onCenter}
          // Already centred, the item says what it shows; only a branch without a note to centre
          // on sends the person to a note.
          description={
            onCenter || value === "center"
              ? t("map.grafo.center.scope.centerHint")
              : t("map.grafo.center.scope.centerNone")
          }
          {...(onCenter ? { onSelect: onCenter } : {})}
        >
          {centre}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!onBranch}
          description={t("map.grafo.center.scope.branchHint")}
          {...(onBranch ? { onSelect: onBranch } : {})}
        >
          {branchLabel ?? t("mapRelations.scope.menu")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Gráfico e tabela | Só tabela": the same switch as the Árvore's, so the two tabs read alike. */
export function DisplayToggle({
  t,
  value,
  onChange,
  disabled = false
}: {
  t: Translator;
  value: RelationsDisplay;
  onChange: (value: RelationsDisplay) => void;
  /** While the branch loads the switch stays, still, so the header does not move. */
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      label={t("map.display.label")}
      value={value}
      onValueChange={onChange}
      disabled={disabled}
    >
      <ToggleGroupItem value="both">
        <LayoutPanelLeft aria-hidden="true" />
        {t("map.display.both")}
      </ToggleGroupItem>
      <ToggleGroupItem value="table">
        <Table2 aria-hidden="true" />
        {t("map.display.table")}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The grouping levels the control can offer, each with its words. */
export type ColourDepth = 1 | 2 | 3;

const depthLevels = [
  [1, "mapRelations.depth.one"],
  [2, "mapRelations.depth.two"],
  [3, "mapRelations.depth.three"]
] as const satisfies readonly (readonly [ColourDepth, MessageKey])[];

/**
 * "Agrupar por 1º | 2º | 3º nível": which level of subtopics groups the dots and colours each group
 * (with the canvas), or groups the topics of the list (without it). It offers only the levels the
 * branch has (F6 FU-13): a one-level tree has nothing to group, so the control is not drawn at all
 * and a two-level tree has no "3º nível" to promise. `levels` is null until a branch is read: the
 * control waits. With nothing to group (a failed or empty read) it rests.
 */
export function DepthControl({
  t,
  levels,
  value,
  onChange,
  canvas,
  rests
}: {
  t: Translator;
  /** How many levels the branch on screen has; null before any answer. */
  levels: number | null;
  value: ColourDepth;
  onChange: (value: ColourDepth) => void;
  /** The canvas colours the groups; without it the same control groups the table's topics. */
  canvas: boolean;
  /** A branch with nothing to colour or group: the control rests instead of promising a change. */
  rests: boolean;
}) {
  const helpId = useId();
  // Nothing to group (levels unknown, one level, or a branch with nothing connected): no control.
  if (levels === null || levels < 2 || rests) return null;
  const labelKey = canvas ? "mapRelations.depth.label" : "mapRelationsTable.groupBy";
  const helpKey = canvas ? "mapRelations.depth.help" : "mapRelationsTable.groupByHelp";
  const offered = depthLevels.filter(([level]) => level <= levels);
  return (
    <div className="flex items-center gap-2">
      {/* Radix's roving focus skips a disabled level, so a title is met by the pointer only: this
          description reaches the keyboard and a screen reader. */}
      <span id={helpId} className="sr-only">
        {t(helpKey)}
      </span>
      <span className="text-xs text-secondary-foreground" aria-hidden="true">
        {t(labelKey)}
      </span>
      <ToggleGroup
        label={t(labelKey)}
        aria-describedby={helpId}
        title={t(helpKey)}
        disabled={rests}
        value={String(Math.min(value, levels)) as "1" | "2" | "3"}
        onValueChange={(next) => onChange(Number(next) as ColourDepth)}
      >
        {offered.map(([level, key]) => (
          <ToggleGroupItem key={level} value={String(level)}>
            {t(key)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

const groupLinksShown = 6;

/** A topic's name stays whole on one line while it fits: it moves to the next line, never splits. */
const topicNameClass = "inline-block max-w-full align-bottom";

/**
 * "Entre os tópicos": the lines the canvas draws from far away, one per pair of topic groups, as a
 * list. Only a branch whose canvas has that view (`superNodeRatio`) has the list.
 */
export function GroupLinks({ t, model }: { t: Translator; model: BranchModel }) {
  const [all, setAll] = useState(false);
  if (model.groups.length < 2) return null;
  const links = groupLinks(model);
  if (links.length === 0) return null;
  const shown = all ? links : links.slice(0, groupLinksShown);
  return (
    <section
      aria-label={t("mapRelationsTable.groups.title")}
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 className="m-0 text-sm font-semibold text-foreground">
        {t("mapRelationsTable.groups.title")}
      </h3>
      <p className="m-0 text-xs text-secondary-foreground">{t("mapRelationsTable.groups.body")}</p>
      <ul className="m-0 grid list-none gap-0 p-0">
        {shown.map((link) => (
          <li
            key={link.key}
            className="flex min-w-0 items-baseline justify-between gap-3 border-t border-border px-1 py-1.5 text-sm"
          >
            <span className="min-w-0">
              <span className={topicNameClass}>{link.first}</span>{" "}
              <span className={topicNameClass}>
                <span aria-hidden="true" className="pr-1.5 text-muted-foreground">
                  ↔
                </span>
                <span className="sr-only">{t("mapRelationsTable.groups.and")}</span>
                {link.second}
              </span>
            </span>
            <span className="shrink-0 text-xs tabular-nums text-secondary-foreground">
              {connectionCountWords(t, link.weight - link.suggested, link.suggested)}
            </span>
          </li>
        ))}
      </ul>
      {links.length > groupLinksShown ? (
        <div>
          <Button type="button" variant="secondary" onClick={() => setAll((value) => !value)}>
            {all
              ? t("mapRelationsTable.groups.fewer")
              : t("mapRelationsTable.groups.all", { values: { count: links.length } })}
          </Button>
        </div>
      ) : null}
      {model.superEdgesCapped ? (
        <p className="m-0 text-xs text-muted-foreground">{t("mapRelationsTable.groups.capped")}</p>
      ) : null}
    </section>
  );
}

/** A topic outside the branch: its title wraps at word boundaries, so a keyboard user reads it whole. */
const outsideTopicClass = cn(
  "flex w-full min-w-0 items-baseline gap-2 rounded-md border border-transparent bg-soft",
  "px-3 py-1.5 text-left text-sm text-foreground outline-offset-[-2px]",
  "hover:border-border-strong focus-visible:outline-2 focus-visible:outline-accent"
);

/**
 * "Fora do ramo": the topics the drawn notes connect to that the branch does not hold, most
 * connected first, each a way to see that topic's own branch. The read caps the list; at its cap it
 * says so, since the read does not mark it truncated.
 */
export function OutsideTopics({
  t,
  model,
  onChoose
}: {
  t: Translator;
  model: BranchModel;
  onChoose: BranchChoose;
}) {
  const topics = outsideTopics(model);
  if (topics.length === 0) return null;
  return (
    <section
      aria-label={t("mapRelationsTable.outside.title")}
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 className="m-0 text-sm font-semibold text-foreground">
        {t("mapRelationsTable.outside.title")}
      </h3>
      <p className="m-0 text-xs text-secondary-foreground">{t("mapRelationsTable.outside.body")}</p>
      <ul className="m-0 grid list-none gap-1 p-0">
        {topics.map((topic) => (
          <li key={topic.topicId} className="min-w-0">
            <button
              type="button"
              title={t("mapRelationsTable.outside.action", { values: { title: topic.title } })}
              onClick={() => onChoose({ kind: "topic", id: topic.topicId }, topic.title)}
              className={outsideTopicClass}
            >
              <ObjectKindGlyph kind="topic" className="shrink-0 self-center text-object-topic" />
              <span className="min-w-0 flex-1 break-words leading-snug [text-wrap:pretty]">
                {topic.title}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-secondary-foreground">
                {connectionCountWords(
                  t,
                  topic.edgeCount - topic.suggestedCount,
                  topic.suggestedCount
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {model.outsideCapped ? (
        <p className="m-0 text-xs text-muted-foreground">
          {t("mapRelationsTable.outside.capped", { values: { count: topics.length } })}
        </p>
      ) : null}
    </section>
  );
}
