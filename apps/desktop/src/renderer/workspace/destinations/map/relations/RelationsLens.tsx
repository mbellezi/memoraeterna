import { useTopicHues } from "../../../../components/graph/topic-hue-store";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";
import type { Translator } from "@app/i18n";
import { formatObjectAddress } from "@app/domain";

import type { RelationsBranchResult } from "../../../../../shared/ipc-relations-branch";
import { useAppEvent } from "../../../../lib/app-events";
import { useStableCallback } from "../../../../lib/stable-callback";
import { ObjectKindGlyph } from "../../../../components/ui/glyphs";
import { isWebGLAvailable } from "../../../../components/graph/webgl";
import type { LivingLayoutFactory } from "../../../../components/graph/living/contract";
import { Button } from "../../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../../../components/ui/dropdown-menu";
import { Skeleton } from "../../../../components/ui/skeleton";
import {
  ChartFrame,
  chartPhase,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  useFullWindow,
  type ChartState
} from "../../../../components/viz";
import type { PanelLoadState } from "../../../PanelFrame";
import { columnWidth } from "../../columns";
import { useViewportWidth } from "../../../use-workspace";
import { useAddSource } from "../../../workspace-bridge";
import {
  branchLevels,
  buildBranchModel,
  edgesTouching,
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
import {
  RelationsCanvas,
  type BranchFilter,
  type BranchLayoutFactory,
  type BranchView
} from "./RelationsCanvas";
import { branchConfig, branchTopicsFirstAbove } from "./branch-config";
import { BranchReadout } from "./BranchReadout";
import { BranchKey } from "./branch-key";
import { BranchViewBar } from "./branch-view-bar";
import { escapeStep, survivingPicture } from "./branch-state";
import { branchCutNotice, branchHeadline, branchKicker, branchStandfirst } from "./branch-words";
import {
  DepthControl,
  DisplayToggle,
  GroupLinks,
  OutsideTopics,
  ScopePicker,
  type ColourDepth,
  type RelationsDisplay
} from "./lens-controls";
import { RelationsTable, TableKeys, tableColumnsMinPx } from "./RelationsTable";
import { ReadoutScroll } from "../../../../components/viz/readout-scroll";
import { DialView, type DialState } from "../../../../components/viz/dial/Dial";
import {
  useElementWidth,
  useKnownNote,
  useNeighbourhood
} from "../../../../components/viz/dial/dial-reads";
import { useObjectChanged } from "../../../../lib/object-events";

export const surfaceId = "map-relations";

/**
 * The view each branch was last left on, for the session (A1): the person's choice outlives a
 * re-read, a lens switch and a Map reopened; a branch not yet chosen opens on its default.
 */
const viewChoices = new Map<string, BranchView>();

/** Forgets every choice (a screen that mounts the lens again starts as a person opening the Map does). */
export function forgetBranchViews(): void {
  viewChoices.clear();
}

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
  /** The elastic net a pulled note moves (the worker by default; a screen module settles it). */
  createElastic?: LivingLayoutFactory;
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
  // The full window is the dial's: with a table alone, an empty or failed read or another note it is
  // over, and the focus goes to the lens's own root (FULLW); a read again of the same note keeps it.
  const full = useFullWindow(
    chartPhase(load.status === "loading" ? "loading" : (state ?? ""), display !== "table"),
    noteId
  );
  // The dial's own Esc (13-40 neighbours: back to "Leitura"), asked of it before the layer closes.
  const dialEscape = useRef<(() => boolean) | null>(null);
  const dialRoot = useRef<HTMLDivElement>(null);
  return (
    <section
      data-surface={frame?.surface ?? surfaceId}
      data-state={state ?? undefined}
      aria-label={t("map.lens.relations")}
      // Bounded by its host like the branch scope: the dial's card and readout scroll inside it, with
      // the readouts' fade, never cut mid-line by the window's edge (FULLW).
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-4"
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
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={dialRoot}
        onEscape={() => dialEscape.current?.() === true}
        title={focus?.title || t("map.lens.relations")}
      >
        <div
          ref={dialRoot}
          tabIndex={-1}
          className="@container flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <ReadoutScroll
            label={t("map.lens.relations")}
            fade
            gutter="scrolling"
            className="min-w-0"
          >
            <DialView
              t={t}
              load={load}
              known={known}
              onRetry={retry}
              onOpenNote={full.leave(onOpenNote)}
              onCentre={onCenter ? full.leave(onCenter) : undefined}
              view={display === "table" ? "table" : "chart"}
              onViewChange={(next) => setDisplay(next === "table" ? "table" : "both")}
              onState={setState}
              escapeRef={dialEscape}
              fit={full.open}
              {...(full.corner ? { corner: <FullWindowButton t={t} {...full.button} /> } : {})}
              {...(frame?.dialSelection === undefined
                ? {}
                : { initialSelection: frame.dialSelection })}
            />
          </ReadoutScroll>
        </div>
      </FullWindow>
    </section>
  );
}

/**
 * The Grafo's branch scope (F5 D19, design record 7.5; F6 D8): the colour depth, the scope, the
 * display and the branch picker, then one card with the finding about the branch (kicker, headline),
 * the canvas and its key, beside the readout of what the pointer is over or what was chosen, with the
 * table of the same connections and the lists around it. Bounded by its host like the Árvore and
 * the Ramo: the card and the readout scroll inside it, the page never. The lens loads only while
 * shown; a pushed change to the notes or the tree reads the branch again in place once the burst
 * settles.
 */
function BranchLens({
  t,
  active,
  scope,
  onOpenNote: openNoteBeyond,
  onShowTree: showTreeBeyond,
  onScopeChange,
  onCenter: centerBeyond,
  onState,
  createLayout,
  createElastic,
  frame
}: RelationsLensProps & { scope: BranchScope | null }) {
  const [chosen, setChosen] = useState<BranchScope | null>(null);
  const [depth, setDepth] = useState<ColourDepth>(1);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<BranchCursorItem | null>(frame?.selected ?? null);
  // What the pointer is over: the readout writes it, the drawing never floats a card (D8).
  const [hovered, setHovered] = useState<BranchCursorItem | null>(null);
  // One kind of relation, or the suggestions, shown alone (C1); the topic chosen or under the pointer (A2).
  const [filter, setFilter] = useState<BranchFilter | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  const [hoveredTopic, setHoveredTopic] = useState<string | null>(null);
  const [showRequest, setShowRequest] = useState<{ topic: string; nonce: number } | null>(null);
  // The lens's own root: where the focus goes when what opened the full window is gone (W2d).
  const hostRef = useRef<HTMLDivElement>(null);
  const [returnFocus, setReturnFocus] = useState<{ topic: string; nonce: number } | null>(null);
  const [, setViewVersion] = useState(0);
  const [display, setDisplay] = useState<RelationsDisplay>(frame?.display ?? "both");
  const [webgl] = useState(() => isWebGLAvailable());
  const [unavailable, setUnavailable] = useState(false);
  const [known, setKnown] = useState<KnownScope | null>(null);
  const viewportWidth = useViewportWidth();
  const sensitivity = useWheelSensitivity(active);
  const scopeKey = scope ? `${scope.kind}:${scope.id}` : "";
  // Nothing chosen on the picture outlives the picture: a scope change clears all of it (V2).
  const clearPicture = () => {
    setSelected(null);
    setHovered(null);
    setFilter(null);
    setTopic(null);
    setHoveredTopic(null);
  };
  // Another "Open in Map" is another branch: the branch picked here gives way to it.
  const [seenScope, setSeenScope] = useState(scopeKey);
  if (seenScope !== scopeKey) {
    setSeenScope(scopeKey);
    setChosen(null);
    clearPicture();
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

  // The answer on screen, for a read that starts while it is still the one wanted.
  // (Set before the read below runs: effects run in their order.)
  const shownReady = useRef(false);
  useEffect(() => {
    shownReady.current = load.status === "ready";
  });
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    // A pushed change, or the lens shown again (the Map back from a spine or another destination),
    // reads the branch on screen in place: the picture stays until an answer differs.
    const quiet =
      (silent.current || shownReady.current) && lastOk.current === `${wantedKey}|${depth}`;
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
  // Its groups take each topic's hue from the one hue map (finding 1), re-read on `hueVersion`.
  const hueVersion = useTopicHues();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hue map is read through the store
    [load, t, hueVersion]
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

  // A model read again keeps the choices it still holds and drops the rest (V2): a note, a kind or a
  // topic that is not in the new answer is not on screen as a selection, a filter or a drill-down.
  const [seenModel, setSeenModel] = useState(model);
  if (model !== seenModel) {
    setSeenModel(model);
    if (model) {
      const state = { selected, hovered, filter, topic, hoveredTopic };
      const kept = survivingPicture(state, model);
      if (kept !== state) {
        setSelected(kept.selected);
        setHovered(kept.hovered);
        setFilter(kept.filter as BranchFilter | null);
        setTopic(kept.topic);
        setHoveredTopic(kept.hoveredTopic);
      }
    }
  }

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
  // stays, so the control does not flicker. Null before any answer: the control waits.
  const readLevels =
    load.status === "ready"
      ? branchLevels(load.read.answer.topics, load.read.target.kind === "topic" ? 0 : 1)
      : null;
  const [offeredLevels, setOfferedLevels] = useState<number | null>(null);
  if (readLevels !== null && readLevels !== offeredLevels) setOfferedLevels(readLevels);

  const state = relationsState(load, model);
  useEffect(() => {
    onState?.(state);
  }, [onState, state]);

  const pick = (next: BranchScope, title: string) => {
    clearPicture();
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
  // The full window is the canvas's: without a canvas (a table alone, no WebGL, a lens put away) it
  // is over, and stays over when the canvas comes back (V6).
  // (the chart's liveness is judged below, once the state of the frame is known)
  // With no branch on screen (a failure, a gone scope, no topics) or nothing connected in it, the
  // depth has nothing to colour or group: the control rests instead of promising a change.
  const depthRests =
    load.status === "error" ||
    load.status === "missing" ||
    load.status === "noTopics" ||
    (model !== null && !hasConnections(model));
  const chooseItem = (item: BranchCursorItem | null) => {
    setSelected(item);
    if (item === null) setHovered(null);
  };

  // The finding, the key and the states are the card's; the readout is the panel's.
  const ready = model !== null && hasConnections(model);
  const frameState: ChartState =
    load.status === "loading"
      ? { status: "loading" }
      : load.status === "error"
        ? {
            status: "error",
            message: t(
              canvasShown ? "mapRelations.error.message" : "mapRelationsTable.errorMessage"
            ),
            kept: t("mapRelations.error.kept"),
            onRetry: () => setAttempt((value) => value + 1)
          }
        : load.status === "noTopics"
          ? {
              status: "empty",
              headline: t("mapRelations.empty.noTopics"),
              body: t("mapRelations.empty.noTopicsBody"),
              action: <AddSourceButton t={t} />
            }
          : load.status === "missing"
            ? {
                status: "empty",
                headline: t("mapRelations.empty.missing"),
                body: t("mapRelations.empty.missingBody"),
                action: <TreeButton t={t} onClick={showTreeBeyond} />
              }
            : ready
              ? { status: "ready" }
              : {
                  status: "empty",
                  headline: t("mapRelations.empty.headline"),
                  body: t("mapRelations.empty.body"),
                  action: <TreeButton t={t} onClick={showTreeBeyond} />
                };
  const style = {
    // At 960 the side panel keeps 288 px so the card keeps its drawing (the Ramo's rule).
    "--map-inspector-w": `${viewportWidth < 1180 ? 288 : columnWidth("mapInspector", viewportWidth)}px`
  } as CSSProperties;

  // The two views of one branch (A1): topics first for a branch above the typed threshold, notes
  // otherwise; the person's choice is kept per branch for the session.
  const hasTopics = model !== null && model.groups.length >= 2;
  const view: BranchView = !hasTopics
    ? "notes"
    : (viewChoices.get(wantedKey) ??
      (model.nodes.length > branchTopicsFirstAbove ? "topics" : "notes"));
  const setView = (next: BranchView) => {
    viewChoices.set(wantedKey, next);
    setViewVersion((value) => value + 1);
    setHovered(null);
    setHoveredTopic(null);
  };
  /** The topic's notes view is open (R1): one topic chosen, in the notes view of a branch with topics. */
  const drilled =
    hasTopics &&
    view === "notes" &&
    topic !== null &&
    model!.groups.some((group) => group.id === topic);
  const [twinsShown, setTwinsShown] = useState(false);
  // How many of the bands print a count in this frame, as the canvas reports (the key says it).
  const [bandCounts, setBandCounts] = useState<{ printed: number; total: number } | null>(null);
  // The full window is the chart's: with no chart on screen (a table alone, no WebGL, a lens put away,
  // an empty or failed branch, another scope) it is over, and stays over when the chart comes back;
  // the focus goes to the lens root then (W2d). A branch read again in place keeps it open.
  const full = useFullWindow(chartPhase(frameState.status, canvasShown && active), scopeKey);
  // Going anywhere else closes the full window first, so the page that opens keeps the focus (W3).
  const onOpenNote = full.leave(openNoteBeyond);
  const onCenter = centerBeyond ? full.leave(centerBeyond) : undefined;
  const [frameRef, frameWidth] = useElementWidth<HTMLDivElement>();
  // The table stacks by the room it has, not only by the window's width: a side panel open at 1440
  // leaves it too narrow for four columns (the window alone said 1440 and kept them).
  const [tableRef, tableWidth] = useElementWidth<HTMLDivElement>();
  const tableStacked = viewportWidth < 1180 || (tableWidth > 0 && tableWidth < tableColumnsMinPx);
  // In the full window the layout answers to the layer's size: the readout stays beside the card from
  // the lens's two-column width (48 rem), under a disclosure, closed at first, below it.
  const readoutFolds = full.open && frameWidth > 0 && frameWidth < 768;

  // Where the focus went when the way back to the topics took the focused button away (W1): the
  // canvas has the topic cursor; with no canvas (a table alone) the Tópicos switch, else the root.
  useEffect(() => {
    const root = hostRef.current;
    if (!returnFocus || !root) return;
    // Always: a button that stayed where the focus was may now mean something else (the readout's
    // "back" becomes "show the notes"), so the focus is moved, not left.
    const target =
      root.querySelector<HTMLElement>('[role="application"]') ??
      root.querySelector<HTMLElement>("[data-branch-view-switch] button") ??
      root;
    target.focus();
  }, [returnFocus]);
  // The table twin follows the kind filter: the connections of that kind, or the suggestions; in one
  // topic's notes view it lists the connections that touch that topic, and says so (V8c).
  const drillGroupId = drilled ? topic : null;
  const tableModel = useMemo(() => {
    if (!model) return model;
    const edges = (drillGroupId === null ? model.edges : edgesTouching(model, drillGroupId)).filter(
      (edge) =>
        filter === null ||
        (filter.type === "suggested" ? edge.suggested : edge.stance === filter.key)
    );
    return edges.length === model.edges.length ? model : { ...model, edges };
  }, [model, filter, drillGroupId]);
  const drillTitle = drillGroupId
    ? model?.groups.find((group) => group.id === drillGroupId)?.legendLabel
    : undefined;
  const tableNote = drillTitle ? (
    <p className="m-0 text-xs text-muted-foreground" data-branch-table-drill="">
      {t("mapRelations.table.drill", { values: { topic: drillTitle } })}
    </p>
  ) : null;
  /** Out of the drill-down: back to the topics, the topic still chosen. */
  // Going back leaves the chip and the readout's button behind (they exist only while drilled): the
  // focus goes to the topics' canvas, its cursor on the topic that was open (W1).
  const backToTopics = () => {
    setView("topics");
    setReturnFocus((previous) => ({ topic: topic ?? "", nonce: (previous?.nonce ?? 0) + 1 }));
  };
  const showTopicNotes = (id: string) => {
    setTopic(id);
    setSelected(null);
    setView("notes");
    setShowRequest((previous) => ({ topic: id, nonce: (previous?.nonce ?? 0) + 1 }));
  };
  const table =
    model && tableModel ? (
      <div ref={tableRef} className="grid min-w-0 gap-3">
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
        {tableNote}
        <RelationsTable
          t={t}
          model={tableModel}
          selected={selected}
          onSelect={chooseItem}
          onOpenNote={onOpenNote}
          wide
          stacked={tableStacked}
        />
        <TableKeys t={t} />
      </div>
    ) : null;

  const chart = model ? (
    <RelationsCanvas
      t={t}
      model={model}
      wheelZoomSensitivity={sensitivity}
      onOpenNote={onOpenNote}
      onCentreNote={onCenter}
      onUnavailable={() => setUnavailable(true)}
      selected={selected}
      onSelect={chooseItem}
      onInspect={setHovered}
      view={view}
      onViewChange={setView}
      filter={filter}
      topic={topic}
      onSelectTopic={setTopic}
      onInspectTopic={setHoveredTopic}
      onShowTopic={showTopicNotes}
      returnFocus={returnFocus}
      onTwinsShown={setTwinsShown}
      onBandCounts={setBandCounts}
      showTopicRequest={showRequest}
      refitOn={full.open}
      {...(createLayout ? { createLayout } : {})}
      {...(createElastic ? { createElastic } : {})}
      // Stacked it has a height of its own; beside the readout (or over a disclosure, in the full
      // window) it takes what the card leaves.
      className={
        readoutFolds
          ? "h-auto min-h-0 flex-1"
          : "h-[clamp(20rem,52vh,34rem)] flex-1 @3xl:h-auto @3xl:min-h-0"
      }
    />
  ) : null;

  const hasAside = frameState.status === "ready" || frameState.status === "loading";
  const readItem = view === "notes" ? (hovered ?? selected) : null;
  const noteRead =
    readItem?.type === "node" && model?.nodes.some((node) => node.id === readItem.id) === true;
  const [readoutOpen, setReadoutOpen] = useState(false);
  const readout =
    model && ready && tableModel ? (
      <ReadoutScroll label={t("mapRelations.readout.lists")} fade gutter="scrolling">
        <BranchReadout
          t={t}
          model={model}
          item={view === "notes" ? (hovered ?? selected) : null}
          pointed={view === "notes" && hovered !== null}
          topic={view === "topics" ? (hoveredTopic ?? topic) : topic}
          filter={filter}
          onFilter={setFilter}
          onSelect={chooseItem}
          onSelectTopic={setTopic}
          onShowTopic={showTopicNotes}
          drilled={drilled}
          onBackToTopics={backToTopics}
          onOpenNote={onOpenNote}
          onCenter={onCenter}
        />
        {/* With a note read above, the table of the same connections says nothing more: its room goes
            to the note's summary and text (the owner's request of 2026-12-03). A topic, a
            connection or the overview keeps it. */}
        {canvasShown && !noteRead ? (
          <section aria-label={t("mapRelationsTable.title")} className="grid min-w-0 gap-2">
            <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
              {t("mapRelationsTable.title")}
            </h3>
            {tableNote}
            <RelationsTable
              t={t}
              model={tableModel}
              selected={selected}
              onSelect={chooseItem}
              onOpenNote={onOpenNote}
              stacked
            />
            <TableKeys t={t} />
          </section>
        ) : null}
        <GroupLinks t={t} model={model} />
        <OutsideTopics t={t} model={model} onChoose={pick} />
      </ReadoutScroll>
    ) : (
      <div className="grid content-start gap-3" aria-hidden="true">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="mt-4 h-48 w-full rounded-lg" />
      </div>
    );
  const headline =
    frameState.status === "ready" && model
      ? branchHeadline(t, model)
      : frameState.status === "loading"
        ? ""
        : (model?.scopeTitle ?? pending?.title ?? "");
  // The cut read says so right under the headline (D2); otherwise what a dashed line is.
  const standfirst =
    frameState.status === "ready" && model
      ? (branchCutNotice(t, model) ?? branchStandfirst(t, model))
      : undefined;
  // The one Esc of the Grafo (V7): it undoes one thing, from a chip, the canvas or a table row, and
  // is never swallowed when there is nothing to undo, so the full window around closes on it.
  /** Undoes one thing and says whether it did (V7): the full window's Esc asks the same (W2a). */
  const escapeOnce = (): boolean => {
    const step = escapeStep({ selected, hovered, filter, topic, hoveredTopic, drilled });
    if (step === null) return false;
    if (step === "selection") {
      setSelected(null);
      setHovered(null);
    } else if (step === "filter") setFilter(null);
    else if (step === "drill") backToTopics();
    else {
      setTopic(null);
      setHoveredTopic(null);
    }
    return true;
  };
  const onEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // A menu or a dialog opened from the lens is its own to close.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (!escapeOnce()) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const host = (
    <div
      ref={hostRef}
      tabIndex={-1}
      onKeyDown={onEscape}
      className={`relative grid min-h-0 min-w-0 flex-1 gap-6 overflow-y-auto ${
        readoutFolds ? "" : "@3xl:overflow-visible"
      } ${hasAside && !readoutFolds ? "@3xl:grid-cols-[minmax(0,1fr)_var(--map-inspector-w)]" : ""} ${
        readoutFolds ? "grid-rows-[minmax(0,1fr)_auto]" : "@3xl:grid-rows-[minmax(0,1fr)]"
      }`}
      data-branch-host=""
    >
      <div
        // The Árvore's card, class for class: one sheet for the lenses (round 3b).
        className={`relative min-w-0 rounded-lg border border-border p-5 @3xl:min-h-0 ${
          readoutFolds ? "min-h-0" : ""
        } ${canvasShown ? "@3xl:overflow-hidden" : "@3xl:overflow-y-auto"} ${
          // An empty or failed branch has no drawing to give the card its height: it hugs its words.
          frameState.status === "empty" || frameState.status === "error" ? "@3xl:self-start" : ""
        } ${full.corner ? "[&_header]:pr-10" : ""}`}
      >
        {full.corner ? (
          <div className={fullWindowCorner}>
            <FullWindowButton t={t} {...full.button} />
          </div>
        ) : null}
        <ChartFrame
          t={t}
          label={t("map.lens.relations")}
          kicker={model ? branchKicker(t, model) : t("map.lens.relations")}
          // The Tópicos/Notas switch on the card's header row, out of the plot (T233 round 5).
          {...(model && canvasShown && hasTopics
            ? {
                kickerAside: (
                  <BranchViewBar
                    t={t}
                    model={model}
                    view={view}
                    onViewChange={setView}
                    topic={topic}
                    onBackToTopics={backToTopics}
                  />
                )
              }
            : {})}
          headline={headline}
          {...(standfirst ? { standfirst } : {})}
          state={frameState}
          chart={chart}
          table={table}
          twin="table"
          view={canvasShown ? "chart" : "table"}
          onViewChange={(next) => setDisplay(next === "table" ? "table" : "both")}
          switchLink={false}
          howToRead={
            model && canvasShown ? (
              <BranchKey
                t={t}
                model={model}
                folds={viewportWidth < 1200}
                view={view}
                emphasised={selected !== null || hovered !== null || filter !== null}
                twins={twinsShown}
                bundled={model.edges.length > branchConfig.glyphsAtRestMax && hasTopics}
                bandPairs={bandCounts?.total ?? 0}
                bandsPrinted={bandCounts?.printed ?? 0}
                drilled={drilled}
                drillTopic={drilled ? topic : null}
                lines={filter}
              />
            ) : undefined
          }
          skeleton={<RelationsSkeleton />}
          className="h-full gap-3"
        />
      </div>
      {hasAside ? (
        <aside
          aria-label={t("mapRelations.readout.label")}
          className={`flex min-h-0 min-w-0 flex-col border-t border-border pt-5 ${
            readoutFolds ? "" : "@3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-5"
          }`}
        >
          {readoutFolds ? (
            <div className="grid min-w-0 gap-2">
              <button
                type="button"
                aria-expanded={readoutOpen}
                onClick={() => setReadoutOpen((open) => !open)}
                className="focus-ring inline-flex min-h-6 w-fit items-center gap-1 rounded-sm text-xs font-semibold text-secondary-foreground hover:underline"
              >
                {t("mapRelations.readout.label")}
                {readoutOpen ? (
                  <ChevronDown aria-hidden="true" className="size-3.5" />
                ) : (
                  <ChevronRight aria-hidden="true" className="size-3.5" />
                )}
              </button>
              {readoutOpen ? readout : null}
            </div>
          ) : (
            readout
          )}
        </aside>
      ) : null}
    </div>
  );
  return (
    <section
      data-surface={frame?.surface ?? surfaceId}
      data-state={state}
      aria-label={t("map.lens.relations")}
      // Bounded by its host: the card and the readout scroll inside, the page never.
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <div
        className={`flex flex-wrap items-center justify-end gap-x-3 gap-y-2 ${
          // With no topic there is nothing to group, show or pick: the controls wait for a tree.
          load.status === "noTopics" ? "hidden" : ""
        }`}
      >
        <DepthControl
          t={t}
          levels={offeredLevels}
          value={depth}
          onChange={(next) => {
            clearPicture();
            setDepth(next);
          }}
          canvas={canvasShown}
          rests={depthRests}
        />
        <ScopePicker
          t={t}
          value="branch"
          branchLabel={modelLabel ?? pending?.label ?? null}
          onCenter={selected?.type === "node" && onCenter ? () => onCenter(selected.id) : undefined}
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
      <FullWindow
        t={t}
        {...full.layer}
        onEscape={escapeOnce}
        fallbackFocus={hostRef}
        title={headline || t("map.lens.relations")}
        className="@container"
      >
        <div
          ref={frameRef}
          className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
          style={style}
          data-branch-frame=""
        >
          {host}
        </div>
      </FullWindow>
    </section>
  );
}

/** "Adicionar uma fonte": with no topic there is no branch, and the way to one is the first source. */
function AddSourceButton({ t }: { t: Translator }) {
  const addSource = useAddSource();
  return (
    <Button type="button" variant="primary" disabled={!addSource} onClick={addSource ?? undefined}>
      {t("map.states.emptyAdd")}
    </Button>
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

/**
 * Loading keeps the layout (F6 L37): the canvas's own frame, bordered on the card's ground, with
 * soft bars where the dots and the lines will be, in the height the drawing takes.
 */
function RelationsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid h-[clamp(20rem,52vh,34rem)] content-start gap-3 overflow-hidden rounded-lg border border-border p-4"
    >
      <Skeleton className="h-4 w-2/5" />
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-2/3" />
    </div>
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
