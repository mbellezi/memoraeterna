import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ListTree } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";
import { formatObjectAddress } from "@app/domain";

import type { RelationsBranchResult } from "../../../../../shared/ipc-relations-branch";
import { useAppEvent } from "../../../../lib/app-events";
import { cn } from "../../../../lib/cn";
import { useStableCallback } from "../../../../lib/stable-callback";
import { relationTypeView, stanceTextClass } from "../../../../lib/relation-stance";
import { ObjectKindGlyph, StanceGlyph } from "../../../../components/ui/glyphs";
import { LineSample } from "../../../../components/graph/LineSamples";
import { isWebGLAvailable } from "../../../../components/graph/webgl";
import { Button } from "../../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../../../components/ui/dropdown-menu";
import { EmptyState } from "../../../../components/ui/empty-state";
import { ErrorState } from "../../../../components/ui/error-state";
import { LoadingState, Skeleton } from "../../../../components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import type { PanelLoadState } from "../../../PanelFrame";
import {
  branchLevels,
  buildBranchModel,
  hasConnections,
  topicLabel,
  type BranchCursorItem,
  type BranchModel,
  type BranchScope
} from "./branch-model";
import {
  LiveRereads,
  branchChoices,
  sameBranchRead,
  type BranchChoices,
  type BranchRead
} from "./branch-reads";
import { RelationsCanvas, type BranchLayoutFactory } from "./RelationsCanvas";
import { superNodeRatio } from "./branch-sigma";
import { BranchNotices, DisplayToggle, ScopePicker, type RelationsDisplay } from "./lens-controls";
import { RelationsAside, relationsBlockHeight } from "./RelationsTable";
import { MapEmpty } from "../shape/ShapeView";
import { DialView, type DialState } from "../../../../components/viz/dial/Dial";
import { useKnownNote, useNeighbourhood } from "../../../../components/viz/dial/dial-reads";
import { useObjectChanged } from "../../../../lib/object-events";

export const surfaceId = "map-relations";

type ColourDepth = 1 | 2 | 3;

/** The grouping levels the control offers, each with its words. */
const depthLevels = [
  [1, "mapRelations.depth.one"],
  [2, "mapRelations.depth.two"],
  [3, "mapRelations.depth.three"]
] as const satisfies readonly (readonly [ColourDepth, MessageKey])[];

type Load =
  | { status: "loading" }
  | { status: "error" }
  /** The scope topic or source is gone. */
  | { status: "missing" }
  /** The tree has no topic yet: there is no branch to draw. */
  | { status: "noTopics" }
  /** The answer on screen (asked for the scope `key`); the model is worded from it. */
  | { status: "ready"; read: BranchRead; key: string };

/** What the branch chip names while no answer is on screen: the last branch named for a scope. */
interface KnownScope {
  key: string;
  label: string;
  title: string;
}

/** The four states of a surface, as the frame names them. */
export function relationsState(load: Load, model: BranchModel | null): PanelLoadState {
  if (load.status === "loading") return "loading";
  if (load.status === "error") return "error";
  if (model && hasConnections(model)) return "success";
  return "empty";
}

/** How long a burst of pushed changes is let settle before the graph is read again in place. */
const refreshDelayMs = 1_000;
const defaultSensitivity = 1;

/** What Grafo is drawn for: a note (the dial, "Centro: uma nota"), or a branch's topic or source. */
export type LensScope = BranchScope | { kind: "note"; id: string };

export interface RelationsLensProps {
  t: Translator;
  /** False while the Map or this tab is hidden: nothing loads and nothing listens. */
  active: boolean;
  /**
   * The note, topic or source the Map was opened for: a note centres the dial on it (F6 T212); a
   * topic or source draws its branch; none picks the largest area of the tree.
   */
  scope: LensScope | null;
  /** Centres the dial on a note: the host writes the note scope into the address. */
  onCenter?: ((noteId: string) => void) | undefined;
  onOpenNote: (noteId: string) => void;
  /** Shows the Map's Tree tab. */
  onShowTree: () => void;
  /**
   * A branch was picked (the chip's menu, "Fora do ramo"): the host writes it into the address, so
   * a note that opens beside the Map does not lose it. `chosen` stays only as the optimistic value.
   */
  onScopeChange?: ((scope: BranchScope) => void) | undefined;
  onState?: (state: PanelLoadState) => void;
  /** The canvas's layout engine (the worker by default). */
  createLayout?: BranchLayoutFactory;
  /** What the screens tool names this frame, and how it opens (a screen module's business). */
  frame?: {
    surface: string;
    display?: RelationsDisplay;
    selected?: BranchCursorItem | null;
    /** The dial's opening selection (a screen's 13-40 selected capture). */
    dialSelection?: string | null;
  };
}

/** The read of the largest area, the Grafo's branch when the Map was opened without one. */
async function largestArea(): Promise<BranchScope | null> {
  const tree = await window.app.topics.tree({ parentId: null, limit: 100 });
  const area = [...(tree?.nodes ?? [])].sort((a, b) => b.items - a.items)[0];
  return area ? { kind: "topic", id: area.id } : null;
}

async function sourceTitle(scope: BranchScope): Promise<string | null> {
  if (scope.kind !== "source") return null;
  const address = formatObjectAddress({ kind: "source", id: scope.id });
  try {
    const answer = await window.app.objects.resolveMany({ addresses: [address] });
    return answer.items[address]?.title ?? null;
  } catch {
    return null;
  }
}

/**
 * The Map's Grafo tab: the dial around a note ("Centro: uma nota", F6 T212) when the scope is a
 * note, else the branch graph.
 */
export function RelationsLens(props: RelationsLensProps) {
  const { scope } = props;
  return scope?.kind === "note" ? (
    <CenterLens {...props} noteId={scope.id} />
  ) : (
    <BranchLens {...props} scope={scope} />
  );
}

/**
 * "Centro: uma nota" (F6 T212, D-V5): the scope picker and the display switch, then the dial of the
 * note and its readout. "Ramo: …" in the picker shows the note's own topic as a branch.
 */
function CenterLens({
  t,
  active,
  noteId,
  onOpenNote,
  onScopeChange,
  onCenter,
  onState,
  frame
}: RelationsLensProps & { noteId: string }) {
  const [display, setDisplay] = useState<RelationsDisplay>(frame?.display ?? "both");
  const [revision, setRevision] = useState(0);
  // Null until the dial reports: its loading state waits for the skeleton's delay.
  const [state, setState] = useState<DialState | null>(null);
  useObjectChanged(
    [formatObjectAddress({ kind: "note", id: noteId })],
    () => setRevision((value) => value + 1),
    active
  );
  const { load, retry } = useNeighbourhood(noteId, active, revision);
  // The note's own heading when only its neighbourhood failed (T212 round 4).
  const known = useKnownNote(noteId, active && load.status === "error");
  useEffect(() => {
    if (state !== null) onState?.(state);
  }, [onState, state]);
  const focus =
    load.status === "ready"
      ? load.answer.nodes.find((node) => node.id === load.answer.focus)
      : undefined;
  const place = focus?.place ?? null;
  return (
    <section
      data-surface={frame?.surface ?? surfaceId}
      data-state={state ?? undefined}
      aria-label={t("map.lens.relations")}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ScopePicker
          t={t}
          value="center"
          branchLabel={
            place
              ? t("mapRelations.scope.label", {
                  values: { title: place.topicTitle ?? t("mapRelations.untitledTopic") }
                })
              : null
          }
          onBranch={
            place && onScopeChange
              ? () => onScopeChange({ kind: "topic", id: place.topicId })
              : undefined
          }
        />
        <DisplayToggle
          t={t}
          value={display}
          onChange={setDisplay}
          disabled={state === null || state === "loading"}
        />
      </div>
      <DialView
        t={t}
        load={load}
        known={known}
        onRetry={retry}
        onOpenNote={onOpenNote}
        onCentre={(id) => onCenter?.(id)}
        view={display === "table" ? "table" : "chart"}
        onViewChange={(next) => setDisplay(next === "table" ? "table" : "both")}
        onState={setState}
        {...(frame?.dialSelection === undefined ? {} : { initialSelection: frame.dialSelection })}
      />
    </section>
  );
}

/**
 * The Grafo's branch scope (F5 D19, design record 7.5): the description, the colour depth and the
 * branch picker, then the canvas with its legend. The lens loads only while shown; a pushed change
 * to the notes or the tree reads the branch again in place once the burst settles.
 */
function BranchLens({
  t,
  active,
  scope,
  onOpenNote,
  onShowTree,
  onScopeChange,
  onCenter,
  onState,
  createLayout,
  frame
}: RelationsLensProps & { scope: BranchScope | null }) {
  const [chosen, setChosen] = useState<BranchScope | null>(null);
  const [depth, setDepth] = useState<ColourDepth>(1);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<BranchCursorItem | null>(frame?.selected ?? null);
  const [display, setDisplay] = useState<RelationsDisplay>(frame?.display ?? "both");
  const [webgl] = useState(() => isWebGLAvailable());
  const [unavailable, setUnavailable] = useState(false);
  const [known, setKnown] = useState<KnownScope | null>(null);
  const helpId = useId();
  const sensitivity = useWheelSensitivity(active);
  const scopeKey = scope ? `${scope.kind}:${scope.id}` : "";
  // Another "Open in Map" is another branch: the branch picked here gives way to it.
  const [seenScope, setSeenScope] = useState(scopeKey);
  if (seenScope !== scopeKey) {
    setSeenScope(scopeKey);
    setChosen(null);
  }
  const wanted = chosen ?? scope;
  const wantedKey = wanted ? `${wanted.kind}:${wanted.id}` : "";
  const loadKey = `${wantedKey}|${depth}|${attempt}`;
  const lastOk = useRef<string | null>(null);
  const silent = useRef(false);
  // A pushed change reads the branch again once the burst settles, and never before a first answer.
  const reread = useStableCallback(() => {
    silent.current = true;
    setAttempt((value) => value + 1);
  });
  const rereads = useMemo(() => new LiveRereads(reread, refreshDelayMs), [reread]);
  useEffect(() => () => rereads.dispose(), [rereads]);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const quiet = silent.current && lastOk.current === `${wantedKey}|${depth}`;
    silent.current = false;
    if (!quiet) setLoad({ status: "loading" });
    void (async () => {
      try {
        const target = wanted ?? (await largestArea());
        if (!live) return;
        if (!target) {
          setLoad({ status: "noTopics" });
          return;
        }
        const [answer, title] = await Promise.all([
          window.app.relations.branch({
            scope: target.kind === "topic" ? { topicId: target.id } : { sourceId: target.id },
            colourDepth: depth
          }),
          sourceTitle(target)
        ]);
        if (!live) return;
        if (!answer) {
          setLoad({ status: "missing" });
          return;
        }
        lastOk.current = `${wantedKey}|${depth}`;
        const read: BranchRead = {
          target,
          depth,
          answer: answer as RelationsBranchResult,
          sourceTitle: title
        };
        // An answer equal to the one on screen keeps it: nothing is built or drawn again.
        setLoad((previous) =>
          previous.status === "ready" &&
          previous.key === wantedKey &&
          sameBranchRead(previous.read, read)
            ? previous
            : { status: "ready", read, key: wantedKey }
        );
        rereads.answer();
      } catch {
        if (!live) return;
        // A read in place that fails keeps what is on screen; a first read says so.
        if (!quiet) setLoad({ status: "error" });
      }
    })();
    return () => {
      live = false;
    };
    // `wanted` is keyed by `wantedKey`; `rereads` lives as long as the lens; `t` words the model below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, loadKey]);

  // The model is worded in the interface's language: a new language words the same answer again.
  const model = useMemo(
    () =>
      load.status === "ready"
        ? buildBranchModel(load.read.answer, {
            scope: load.read.target,
            colourDepth: load.read.depth,
            sourceTitle: load.read.sourceTitle,
            t
          })
        : null,
    [load, t]
  );

  // Pushed changes to notes, relations or the tree read the branch again in place.
  const refresh = () => rereads.push();
  useAppEvent("tree.changed", refresh, active);
  useAppEvent(
    "object.changed",
    (event) => {
      const kinds =
        "refs" in event ? event.refs.map((ref) => ref.kind) : (event.kinds as readonly string[]);
      if (kinds.some((kind) => kind === "note" || kind === "topic")) refresh();
    },
    active
  );

  // The chip keeps naming the branch while it is read again (another depth, a retry), so the
  // header does not change width when the answer arrives.
  const modelLabel = model ? scopeLabel(t, model) : null;
  const modelKey = load.status === "ready" ? load.key : null;
  if (
    model &&
    modelLabel !== null &&
    modelKey === wantedKey &&
    (known?.key !== modelKey || known.label !== modelLabel)
  ) {
    setKnown({ key: modelKey, label: modelLabel, title: model.scopeTitle });
  }
  const pending = known?.key === wantedKey ? known : null;

  // The levels the branch on screen has; while another branch is read the last answer's count
  // stays, so the control does not flicker. Before any answer every level is offered.
  const readLevels =
    load.status === "ready"
      ? branchLevels(load.read.answer.topics, load.read.target.kind === "topic" ? 0 : 1)
      : null;
  const [offeredLevels, setOfferedLevels] = useState(3);
  if (readLevels !== null && readLevels !== offeredLevels) setOfferedLevels(readLevels);

  const state = relationsState(load, model);
  useEffect(() => {
    onState?.(state);
  }, [onState, state]);

  const pick = (next: BranchScope, title: string) => {
    setSelected(null);
    setChosen(next);
    onScopeChange?.(next);
    setKnown({
      key: `${next.kind}:${next.id}`,
      label: t("mapRelations.scope.label", { values: { title } }),
      title
    });
  };

  // "Só tabela" and a window that cannot draw WebGL read the same table, alone.
  const canvasShown = display === "both" && webgl && !unavailable;
  // Without the canvas nothing is coloured: the same control groups the topics of the list.
  const depthLabelKey = canvasShown ? "mapRelations.depth.label" : "mapRelationsTable.groupBy";
  const depthHelpKey = canvasShown ? "mapRelations.depth.help" : "mapRelationsTable.groupByHelp";
  // With no branch on screen (a failure, a gone scope, no topics) or nothing connected in it, the
  // depth has nothing to colour or group: the control rests instead of promising a change.
  const depthRests =
    load.status === "error" ||
    load.status === "missing" ||
    load.status === "noTopics" ||
    (model !== null && !hasConnections(model));
  const aside = model ? (
    <RelationsAside
      t={t}
      model={model}
      selected={selected}
      onSelect={setSelected}
      onOpenNote={onOpenNote}
      onChoose={pick}
      alone={!canvasShown}
    />
  ) : null;

  return (
    <section
      data-surface={frame?.surface ?? surfaceId}
      data-state={state}
      aria-label={t("map.lens.relations")}
      className="flex min-w-0 flex-col gap-3"
    >
      {/* The group's description: what the levels do and, when the branch is shallower than the
          control, why the deeper ones are off. Radix's roving focus skips a disabled level, so its
          own title is met by the pointer only; this reaches the keyboard and a screen reader. */}
      <span id={helpId} className="sr-only">
        {t(depthHelpKey)}
        {offeredLevels < depthLevels.length ? `. ${t("mapRelations.depth.offHelp")}` : null}
      </span>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="m-0 text-sm text-secondary-foreground">{t("mapRelations.description")}</p>
        {/* With no topic there is nothing to group, show or pick: the controls wait for a tree. */}
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-2",
            load.status === "noTopics" && "hidden"
          )}
        >
          <div className="flex items-center gap-2">
            <span className="text-xs text-secondary-foreground" aria-hidden="true">
              {t(depthLabelKey)}
            </span>
            <ToggleGroup
              label={t(depthLabelKey)}
              aria-describedby={helpId}
              title={
                offeredLevels < depthLevels.length
                  ? `${t(depthHelpKey)}. ${t("mapRelations.depth.offHelp")}`
                  : t(depthHelpKey)
              }
              disabled={depthRests}
              // A level deeper than the branch would colour as its deepest does: it reads as that.
              value={String(Math.min(depth, offeredLevels)) as "1" | "2" | "3"}
              onValueChange={(value) => {
                setSelected(null);
                setDepth(Number(value) as ColourDepth);
              }}
            >
              {depthLevels.map(([level, key]) => {
                const deeper = level > offeredLevels;
                return (
                  <ToggleGroupItem
                    key={level}
                    value={String(level)}
                    disabled={deeper || undefined}
                    title={deeper ? t("mapRelations.depth.notThatDeep") : undefined}
                  >
                    {t(key)}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </div>
          <ScopePicker
            t={t}
            value="branch"
            branchLabel={modelLabel ?? pending?.label ?? null}
            onCenter={
              selected?.type === "node" && onCenter ? () => onCenter(selected.id) : undefined
            }
          />
          {/* In every state, so the controls keep one layout and the mode stays readable. */}
          <DisplayToggle
            t={t}
            value={display}
            onChange={setDisplay}
            disabled={load.status === "loading"}
          />
          <BranchPicker
            t={t}
            model={model}
            label={modelLabel ?? pending?.label ?? null}
            title={model?.scopeTitle ?? pending?.title ?? null}
            loading={load.status === "loading"}
            noTopics={load.status === "noTopics"}
            wanted={wanted}
            active={active}
            onPick={pick}
          />
        </div>
      </div>
      {load.status === "loading" ? (
        <RelationsSkeleton t={t} tableOnly={display === "table"} />
      ) : null}
      {load.status === "error" ? (
        <ErrorState
          t={t}
          message={t(canvasShown ? "mapRelations.error.message" : "mapRelationsTable.errorMessage")}
          kept={t("mapRelations.error.kept")}
          retryLabel={t("shell.actions.retry")}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      ) : null}
      {load.status === "noTopics" ? (
        <MapEmpty
          t={t}
          headline={t("mapRelations.empty.noTopics")}
          body={t("mapRelations.empty.noTopicsBody")}
        />
      ) : null}
      {load.status === "missing" ? (
        <EmptyState
          headline={t("mapRelations.empty.missing")}
          className="max-w-xl"
          action={<TreeButton t={t} onClick={onShowTree} />}
        >
          {t("mapRelations.empty.missingBody")}
        </EmptyState>
      ) : null}
      {model && !hasConnections(model) ? (
        <EmptyState
          headline={t("mapRelations.empty.headline")}
          className="max-w-xl"
          action={<TreeButton t={t} onClick={onShowTree} />}
        >
          {t("mapRelations.empty.body")}
        </EmptyState>
      ) : null}
      {model && hasConnections(model) ? (
        <>
          <BranchNotices t={t} model={model} />
          {canvasShown ? (
            <div className="grid min-w-0 gap-4 min-[1180px]:grid-cols-[minmax(0,1fr)_26rem]">
              <div className="flex min-w-0 flex-col gap-3">
                <RelationsCanvas
                  t={t}
                  model={model}
                  wheelZoomSensitivity={sensitivity}
                  onOpenNote={onOpenNote}
                  onUnavailable={() => setUnavailable(true)}
                  selected={selected}
                  onSelect={setSelected}
                  {...(createLayout ? { createLayout } : {})}
                  className={relationsBlockHeight}
                />
                <RelationsLegend t={t} model={model} />
              </div>
              {aside}
            </div>
          ) : (
            <div className="grid min-w-0 gap-3">
              {webgl && !unavailable ? null : (
                // Not a failure of the person's data: a quiet note, and the table that carries the same.
                <div className="grid max-w-4xl gap-1 rounded-lg border border-border bg-surface p-4 text-sm">
                  <p className="m-0 font-semibold text-foreground">
                    {t("mapRelations.failure.unavailable")}
                  </p>
                  <p className="m-0 text-secondary-foreground">
                    {t("mapRelations.failure.unavailableBody")}
                  </p>
                </div>
              )}
              {aside}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

function TreeButton({ t, onClick }: { t: Translator; onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" onClick={onClick}>
      <ListTree aria-hidden="true" />
      {t("mapRelations.empty.tree")}
    </Button>
  );
}

/** Loading keeps the layout: the canvas's block and the legend's two lines. */
function RelationsSkeleton({ t, tableOnly }: { t: Translator; tableOnly: boolean }) {
  return (
    <LoadingState
      t={t}
      delayMs={0}
      className={cn(
        !tableOnly && "min-[1180px]:grid-cols-[minmax(0,1fr)_26rem] min-[1180px]:gap-4"
      )}
    >
      {tableOnly ? null : (
        <div className="grid min-w-0 gap-3">
          <Skeleton className={cn(relationsBlockHeight, "rounded-lg")} />
          <div className="grid max-w-(--measure) gap-2">
            <Skeleton className="w-4/5" />
            <Skeleton className="w-3/5" />
          </div>
        </div>
      )}
      <div className={cn("grid min-w-0 content-start gap-3", tableOnly && "max-w-4xl")}>
        <Skeleton className="w-2/5" />
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
      </div>
    </LoadingState>
  );
}

/**
 * The legend (design record 7.5): each topic colour with its name, each line with its stance glyph
 * and word, the dashed suggestion, and what a line's thickness says zoomed out. Colour is never
 * the only signal: every dot has its name beside it.
 */
export function RelationsLegend({ t, model }: { t: Translator; model: BranchModel }) {
  return (
    <section
      aria-label={t("mapRelations.legend.label")}
      className="grid min-w-0 gap-1.5 text-xs text-secondary-foreground"
    >
      <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0">
        <li className="font-semibold text-foreground">{t("mapRelations.legend.topics")}</li>
        {model.groups.map((group) => (
          <li key={group.id} className="inline-flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full"
              style={{ background: `var(--graph-topic-${(group.colourIndex % 12) + 1})` }}
            />
            {group.legendLabel}
          </li>
        ))}
        {model.unplaced > 0 ? (
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full bg-secondary-foreground"
            />
            {t("mapRelations.legend.unplaced")}
          </li>
        ) : null}
      </ul>
      <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0">
        <li className="font-semibold text-foreground">{t("mapRelations.legend.lines")}</li>
        {model.stances.map((stance) => (
          <li
            key={stance}
            className={cn("inline-flex items-center gap-1.5", stanceTextClass[stance])}
          >
            <StanceGlyph stance={stance} size={12} />
            <span className="text-secondary-foreground">
              {/* The legend names the stance, as every connection legend does. */}
              {t(relationTypeView(stance).wordKey)}
            </span>
          </li>
        ))}
        {model.hasSuggestions ? (
          <li className="inline-flex items-center gap-1.5">
            <LineSample suggested />
            {t("mapRelations.legend.suggested")}
          </li>
        ) : null}
      </ul>
      {superNodeRatio(model) !== null ? (
        <p className="m-0">{t("mapRelations.legend.thickness")}</p>
      ) : null}
    </section>
  );
}

/** Reads `graphWheelZoomSensitivity` once shown, and again when the app settings change. */
function useWheelSensitivity(active: boolean): number {
  const [value, setValue] = useState(defaultSensitivity);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    window.app.settings
      .getApp()
      .then((settings) => {
        if (live) setValue(settings.graphWheelZoomSensitivity);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [active, request]);
  useAppEvent(
    "settings.changed",
    (event) => {
      if (event.stores.includes("app")) setRequest((count) => count + 1);
    },
    active
  );
  return value;
}

/** "Ramo: Fermentação" or "Fonte: …": the branch the model is drawn for. */
function scopeLabel(t: Translator, model: BranchModel): string {
  return t(
    model.scope.kind === "source" ? "mapRelations.scope.source" : "mapRelations.scope.label",
    { values: { title: model.scopeTitle } }
  );
}

/**
 * "Ramo: Fermentação ▾": the branch on screen, and the branches next to it (above, beside, inside)
 * and the areas of the tree. The neighbours are read only when the menu opens.
 */
function BranchPicker({
  t,
  model,
  label,
  title,
  loading,
  noTopics,
  wanted,
  active,
  onPick
}: {
  t: Translator;
  model: BranchModel | null;
  /** The branch's name; null while it is not known yet. */
  label: string | null;
  title: string | null;
  /** The first read is under way: the chip waits, with a shimmering bar for the name. */
  loading: boolean;
  /** The tree has no topic: there is no branch to choose. */
  noTopics: boolean;
  wanted: BranchScope | null;
  active: boolean;
  onPick: (scope: BranchScope, title: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<BranchChoices | null>(null);
  const parentId = model?.parentId ?? null;
  const scopeId = model?.scope.id ?? wanted?.id ?? null;
  useEffect(() => {
    if (!open || !active) return undefined;
    let live = true;
    void (async () => {
      try {
        const [siblings, areas] = await Promise.all([
          parentId ? window.app.topics.tree({ parentId, limit: 100 }) : Promise.resolve(null),
          window.app.topics.tree({ parentId: null, limit: 100 })
        ]);
        if (!live) return;
        const named = (node: { id: string; title: string | null }) => ({
          id: node.id,
          title: topicLabel(t, node.title ?? "")
        });
        setChoices(branchChoices(siblings, areas, scopeId, parentId, named));
      } catch {
        if (live) setChoices({ above: null, beside: [], areas: [] });
      }
    })();
    return () => {
      live = false;
    };
  }, [open, active, parentId, scopeId, t]);

  const menu = t("mapRelations.scope.menu");
  const inside = model?.children;
  const sections = useMemo(
    () =>
      [
        {
          key: "above",
          label: t("mapRelations.scope.above"),
          items: choices?.above ? [choices.above] : []
        },
        { key: "inside", label: t("mapRelations.scope.inside"), items: inside ?? [] },
        { key: "beside", label: t("mapRelations.scope.beside"), items: choices?.beside ?? [] },
        { key: "areas", label: t("mapRelations.scope.areas"), items: choices?.areas ?? [] }
      ].filter((section) => section.items.length > 0),
    [choices, inside, t]
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          className="max-w-[min(22rem,100%)]"
          aria-label={label ? `${label}. ${menu}` : menu}
          // A failed or empty read leaves the menu open: choosing another branch is a way out.
          disabled={loading || noTopics}
        >
          <ObjectKindGlyph kind="topic" className="shrink-0 text-object-topic" />
          {label ? (
            <span className="min-w-0 truncate" title={title ?? undefined}>
              {label}
            </span>
          ) : loading ? (
            <Skeleton className="w-28" />
          ) : (
            // No name is known and the read did not give one: the chip says what it is for.
            <span className="min-w-0 truncate">{menu}</span>
          )}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        {sections.length === 0 ? <DropdownMenuLabel>{menu}</DropdownMenuLabel> : null}
        {sections.map((section, index) => (
          <div key={section.key}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{section.label}</DropdownMenuLabel>
            {section.items.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onSelect={() => onPick({ kind: "topic", id: item.id }, item.title)}
              >
                {item.title}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
