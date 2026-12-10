import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { ChevronLeft, CircleHelp, Minus, Plus, Scan } from "lucide-react";
import type { Translator } from "@app/i18n";

import type {
  LivingForces,
  LivingLayoutFactory
} from "../../../../components/graph/living/contract";
// The area colours come from their own module, not the scene's index, so the lens's chunk never
// pulls three.js in before the canvas is asked for.
import {
  drawnInk,
  livingAreaColours,
  paletteIsDark
} from "../../../../components/graph/living/area-colours";
import { livingForceDefaults } from "../../../../components/graph/living/physics-config";
import { livingSceneConfig } from "../../../../components/graph/living/scene-config";
import {
  fallbackGraphPalette,
  readGraphPalette,
  watchGraphPalette,
  type GraphPalette
} from "../../../../components/graph/graph-tokens";
import type {
  LivingDisplay,
  LivingFilter,
  LivingGraph,
  LivingGraphCallbacks,
  LivingGraphFactory,
  LivingMode,
  LivingPinStore,
  LivingStatus
} from "../../../../components/graph/living/types";
import { watchHandKey } from "../../../../components/graph/hand-key";
import { isWebGLAvailable } from "../../../../components/graph/webgl";
import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { Skeleton } from "../../../../components/ui/skeleton";
import { useOmni } from "../../../../lib/use-omni";
import {
  chartPhase,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  useFullWindow
} from "../../../../components/viz/full-window";
import { VizAnnouncer, type VizAnnouncement } from "../../../../components/viz/announcer";
import { countPhrase, pluralize } from "../../../../components/viz/headline";
import { prefersReducedMotion } from "../../../../components/viz/motion";
import { relationPhrase } from "../../../../components/viz/dial/dial-model";
import { focusedByKeyboard, keyboardRing } from "../../../../lib/keyboard-ring";
import type { PanelLoadState } from "../../../PanelFrame";
import { useAddSource } from "../../../workspace-bridge";
import { createNotePageCache, readNotePage, type ReadNotePage } from "../relations/note-details";
import { kindOrder, kindWord } from "../../../../components/viz/scales";
import {
  CanvasControl,
  HoverCard,
  InsideChip,
  StatusChips,
  TeachStrip,
  type HoverPlace,
  type StatusChip
} from "./library-canvas";
import { libraryConfig, type LibraryForce } from "./library-config";
import {
  DisplayGroup,
  FiltersSection,
  PresetList,
  PresetsSection,
  livingFilterOf,
  minConnectionsWords,
  presetEntries,
  presetLabel
} from "./library-filters";
import {
  activeFilters,
  bridgeNotes,
  buildLibraryModel,
  connectionsOf,
  countLine,
  crossAreaLinks,
  filterConflicts,
  hitPlace,
  hubNotes,
  libraryHeadline,
  minConnectionsMax,
  noPlaceId,
  noteCounts,
  orphanNotes,
  pairNotes,
  recentNotes,
  restingFilters,
  searchHits,
  suggestedNotes,
  truncationWords,
  visibleNotes,
  type FilterId,
  type FilterState,
  type PresetKind,
  type SearchHit,
  type LibraryModel,
  type LibraryWords
} from "./library-model";
import {
  AreaKey,
  ArrangeGroup,
  ChosenNote,
  HowToReadLibrary,
  PanelSkeleton
} from "./library-panel";
import { SearchField, SearchResults, searchCountWords } from "./library-search";
import { createLibraryPinStore } from "./library-pins";
import { createDisplayStore, type DisplayStore } from "./library-display";
import { createTeachStore, type TeachStore } from "./library-teach";
import {
  readLibrary,
  useLibraryRead,
  useWheelSensitivity,
  type ReadLibrary
} from "./library-reads";

/**
 * The Grafo's whole-library views (F7, the owner's request of 2026-12-10): "Todos os ramos" (`flat`,
 * the library in the plane) and "Globo 3D" (`globe`, a ball of clusters). One lens and one scene for
 * both: the Map switches `mode` and the picture morphs, it is never built again. The card carries the
 * headline, the canvas (the living graph: notes the person can pull and leave in place) and a panel
 * that says the same library in words: search, the key of the areas, what is drawn, the forces, how
 * to read it, and a chosen note with its connections.
 */

export const surfaceId = "map-library";
/** The globe's own surface, for the screens tool and the frame's `data-surface`. */
export const globeSurfaceId = "map-globe";

/** The living graph's scene, loaded with three.js only when a whole-library view first opens. */
const loadScene = (): Promise<LivingGraphFactory> =>
  import("../../../../components/graph/living").then((module) => module.createLivingGraph);

export interface LibraryGraphLensProps {
  t: Translator;
  /** False while the Map, this tab or this scope is hidden: nothing loads and the scene rests. */
  active: boolean;
  mode: LivingMode;
  onOpenNote: (noteId: string) => void;
  onOpenTopic: (topicId: string) => void;
  /** Opens any object by its address (a source among the search's results). */
  onOpenObject?: (address: string) => void;
  /** Centres the Grafo's dial on a note (the host writes it into the address). */
  onCentreNote?: (noteId: string) => void;
  onState?: (state: PanelLoadState) => void;
  /** The screens tool and the tests: the read in place of `window.app.relations.library`. */
  read?: ReadLibrary;
  /** The scene in place of the living graph (a test's fake); the real one is loaded lazily. */
  createGraph?: LivingGraphFactory;
  /** The layout in place of the worker (the screens tool settles it at once). */
  createLayout?: LivingLayoutFactory;
  /** A chosen note's page (summary, text, the explanations of its relations); the app's by default. */
  readNote?: ReadNotePage;
  /** Where the pins are kept; the browser's storage by default. */
  pinStore?: LivingPinStore;
  /** Whether the first-time strip was put away; the browser's storage by default. */
  teachStore?: TeachStore;
  /** The "Exibição" group as the person left it; the browser's storage by default. */
  displayStore?: DisplayStore;
  /** The screens tool: the surface id, the note chosen and the query asked at first. */
  frame?: { surface?: string; selected?: string; query?: string };
}

/** What is chosen: a note by id, whether the camera flies to it, and whether the scene said it. */
interface Choice {
  id: string | null;
  fly: boolean;
  /** The scene chose it (a click): it already shows it, so it is not told again. */
  fromScene: boolean;
}

/** The keyboard's walk through the chosen note's neighbours. */
interface Walk {
  anchor: string;
  order: readonly number[];
  at: number;
}

const restingStatus: LivingStatus = { running: false, pinned: 0, inside: false, nearArea: null };

/** The note the pointer rests on, and where its card stands. */
interface Hover {
  node: number;
  place: HoverPlace;
}
const noAreas: ReadonlySet<string> = new Set();

/** The theme's graph palette now; the tokens' own fallbacks where the styles cannot be read. */
function paletteNow(): GraphPalette {
  try {
    return readGraphPalette(document.documentElement);
  } catch {
    return fallbackGraphPalette;
  }
}

/**
 * Each row of the key's colour as the canvas draws its notes (`livingAreaColours` on the theme's
 * tokens for the theme in use, then the ink the scene gives a dot, `drawnInk`: on paper darker than
 * the token), read again when the theme changes: the key's swatches always match the dots. The
 * ramos are the scene's areas in the same order; the row with no place last takes the neutral dot.
 */
function useAreaColours(model: LibraryModel | null): readonly string[] {
  const [palette, setPalette] = useState<GraphPalette>(() => paletteNow());
  useEffect(() => {
    try {
      return watchGraphPalette(document.documentElement, setPalette);
    } catch {
      return undefined;
    }
  }, []);
  return useMemo(() => {
    if (!model) return [];
    const dark = paletteIsDark(palette);
    return livingAreaColours(
      palette,
      model.areas.map((area) => ({ hue: area.hue ?? -1 })),
      dark ? "dark" : "light"
    ).map((colour) => drawnInk(colour, palette, dark));
  }, [palette, model]);
}

function editable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/** The ⌘F of the platform (Ctrl+F elsewhere), with no other modifier. */
function isFindKey(event: KeyboardEvent): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === "f"
  );
}

/** "/" by its physical key or its character (ABNT2 and US-International), with no modifier. */
function isSlashKey(event: KeyboardEvent): boolean {
  return (
    !event.nativeEvent.isComposing &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    (event.code === "Slash" || event.key === "/")
  );
}

/**
 * The empty library's picture: a few notes and the lines between them, in the marks the lens draws
 * (dots, a connection, a dashed suggestion), in the interface's inks.
 */
function EmptyPicture() {
  return (
    <svg
      width="160"
      height="88"
      viewBox="0 0 160 88"
      focusable="false"
      aria-hidden="true"
      data-library-empty-picture=""
    >
      <g stroke="var(--border-strong)" strokeWidth="1.5" fill="none">
        <path d="M30 56 L70 30 L112 46" />
        <path d="M70 30 L80 72" />
        <path d="M112 46 L138 22" strokeDasharray="4 4" />
      </g>
      <g fill="var(--text-secondary)">
        <circle cx="30" cy="56" r="5" />
        <circle cx="70" cy="30" r="8" />
        <circle cx="112" cy="46" r="6" />
        <circle cx="80" cy="72" r="4" />
      </g>
      <circle cx="138" cy="22" r="5" fill="none" stroke="var(--text-secondary)" strokeWidth="1.5" />
    </svg>
  );
}

/** A one-line way back in the panel ("Resultados (23)"). */
function BackLink({ label, name, onClick }: { label: string; name: string; onClick: () => void }) {
  return (
    <div className="-ml-2 -mb-2 flex min-w-0">
      <Button variant="ghost" size="sm" data-library-back={name} onClick={onClick}>
        <ChevronLeft aria-hidden="true" />
        {label}
      </Button>
    </div>
  );
}

/** The card while the library is read: its headline, its canvas and its panel as shapes. */
function LensSkeleton({ t }: { t: Translator }) {
  return (
    <div
      className="grid min-h-0 min-w-0 flex-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_22rem] @3xl:grid-rows-[minmax(0,1fr)]"
      role="status"
      aria-busy="true"
      aria-label={t("mapLibrary.loading")}
      data-library-skeleton=""
    >
      <div className="flex min-h-[22rem] min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-4 @3xl:min-h-0">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-3/5" />
        {/* The canvas's own ground, as the picture will be: nothing flashes when it arrives. */}
        <div className="min-h-0 flex-1 rounded-md bg-background" />
      </div>
      <div className="min-h-0 min-w-0 rounded-lg border border-border bg-surface p-4">
        <PanelSkeleton />
      </div>
    </div>
  );
}

export function LibraryGraphLens({
  t,
  active,
  mode,
  onOpenNote,
  onOpenTopic,
  onOpenObject,
  onCentreNote,
  onState,
  read,
  createGraph,
  createLayout,
  readNote,
  pinStore,
  teachStore,
  displayStore,
  frame
}: LibraryGraphLensProps) {
  const { load, retry } = useLibraryRead(active, read ?? readLibrary);
  const sensitivity = useWheelSensitivity(active);
  const words = useMemo(
    (): LibraryWords => ({
      unnamedTopic: t("topics.unnamed"),
      untitledNote: t("inbox.detail.unnamed"),
      noPlace: t("mapLibrary.areas.noPlace")
    }),
    [t]
  );
  const answer = load.status === "ready" ? load.answer : null;
  const model = useMemo(() => (answer ? buildLibraryModel(answer, words) : null), [answer, words]);
  const areaColours = useAreaColours(model);
  const latestModel = useRef(model);
  useLayoutEffect(() => {
    latestModel.current = model;
  });
  // The scene's collaborators are taken once: a parent that passes new ones builds nothing again.
  const [pins] = useState(() => pinStore ?? createLibraryPinStore());
  const [teaching] = useState(() => teachStore ?? createTeachStore());
  const [teach, setTeach] = useState(() => !teaching.read());
  // The strip's step: the gestures first, then the ramos and Esc.
  const [teachStep, setTeachStep] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [factories] = useState(() => ({ createGraph, createLayout }));
  const pages = useMemo(() => createNotePageCache(), []);
  const addSource = useAddSource();

  const [choice, setChoice] = useState<Choice>({
    id: frame?.selected ?? null,
    fly: true,
    fromScene: false
  });
  const [walk, setWalk] = useState<Walk | null>(null);
  const [focusedArea, setFocusedArea] = useState<string | null>(null);
  // A pair of ramos whose bridges are held up: the ramo in focus and the other one (topic ids).
  const [pair, setPair] = useState<{ from: string; to: string } | null>(null);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [preset, setPreset] = useState<PresetKind | null>(null);
  // The preset's list in the panel's body (it closes, the preset stays on).
  const [presetOpen, setPresetOpen] = useState(false);
  const [days, setDays] = useState<number>(libraryConfig.recentDays[0]);
  // "Novas" counts back from when the lens opened, or from when the period was last chosen.
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState(frame?.query ?? "");
  const [only, setOnly] = useState(false);
  // The sections shown while a query stands ("Voltar aos filtros"); its results come back on a link.
  const [resultsAside, setResultsAside] = useState(false);
  // A topic's or a source's result pointed at: its notes are held up.
  const [point, setPoint] = useState<SearchHit | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  // A pin let go from the panel draws the panel again before the scene reports its count.
  const [, setPinTick] = useState(0);
  // A button held on the canvas (a drag, a pan, an orbit): no card while it lasts.
  const pressed = useRef(false);
  const [filters, setFilters] = useState<FilterState>(restingFilters);
  // The ramos taken out of the picture, by topic id (the group with no place by its own id).
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(noAreas);
  // "Exibição" opens as the person left it, and what they change is kept as they change it.
  const [displays] = useState(() => displayStore ?? createDisplayStore());
  const [display, setDisplay] = useState<LivingDisplay>(() => displays.read());
  const leaveDisplay = useCallback(
    (next: LivingDisplay) => {
      displays.write(next);
      setDisplay(next);
    },
    [displays]
  );
  const [forces, setForces] = useState<Record<LivingMode, LivingForces>>(() => ({
    flat: { ...livingForceDefaults.flat },
    globe: { ...livingForceDefaults.globe }
  }));
  const [status, setStatus] = useState<LivingStatus>(restingStatus);
  const [failure, setFailure] = useState<"context" | "layout" | null>(null);
  const [webgl, setWebgl] = useState(
    () => factories.createGraph !== undefined || isWebGLAvailable()
  );
  const [sceneAttempt, setSceneAttempt] = useState(0);
  const [announcement, setAnnouncement] = useState<VizAnnouncement | null>(null);
  const announceSeq = useRef(0);
  const announce = useCallback((text: string) => {
    announceSeq.current += 1;
    setAnnouncement({ id: `${announceSeq.current}`, text });
  }, []);
  // A choice in words for the live region (the title and its connections; never an id).
  const announceChoice = useCallback(
    (node: number | null) => {
      const current = latestModel.current;
      if (!current) return;
      if (node === null) {
        announce(t("mapLibrary.announce.cleared"));
        return;
      }
      const counts = noteCounts(current, node);
      announce(
        t("mapLibrary.announce.chosen", {
          values: {
            title: current.data.nodes[node]!.label,
            counts: countLine(t, counts.connections, counts.suggestions)
          }
        })
      );
    },
    [announce, t]
  );

  // What is chosen, as this model knows it: a note or an area the library no longer holds is none.
  const chosen = model && choice.id !== null ? (model.byId.get(choice.id) ?? null) : null;
  const areaIndex = useMemo(() => {
    if (!model || focusedArea === null) return null;
    const at = model.areas.findIndex((area) => (area.topicId ?? noPlaceId) === focusedArea);
    return at < 0 ? null : at;
  }, [model, focusedArea]);
  // The scene's area in focus: the row with no place is no area of the scene (its notes have no
  // cluster), so its focus is a spotlight on exactly those notes (`spot` below).
  const sceneArea =
    model && areaIndex !== null && model.areas[areaIndex]!.topicId !== null ? areaIndex : null;
  const noPlaceFocused = model !== null && areaIndex !== null && sceneArea === null;
  const rows = useMemo(
    () => (model && chosen !== null ? connectionsOf(model, chosen) : []),
    [model, chosen]
  );
  const links = useMemo(
    () => (model && areaIndex !== null ? crossAreaLinks(model, areaIndex) : []),
    [model, areaIndex]
  );
  // The pair holds only while its ramo is the one in focus.
  const pairIndex = useMemo(() => {
    if (!model || !pair || pair.from !== focusedArea) return null;
    const at = model.areas.findIndex((area) => (area.topicId ?? noPlaceId) === pair.to);
    return at < 0 ? null : at;
  }, [model, pair, focusedArea]);
  const pairSet = useMemo(
    (): ReadonlySet<number> | null =>
      model && areaIndex !== null && pairIndex !== null
        ? new Set(pairNotes(model, areaIndex, pairIndex))
        : null,
    [model, areaIndex, pairIndex]
  );
  const bridges = useMemo(
    () => (model ? bridgeNotes(model, libraryConfig.bridgeMinAreas) : []),
    [model]
  );
  const orphans = useMemo(() => (model ? orphanNotes(model) : []), [model]);
  const hubs = useMemo(() => (model ? hubNotes(model, libraryConfig.hubCount) : []), [model]);
  const suggestedRows = useMemo(() => (model ? suggestedNotes(model) : []), [model]);
  const hasDates = useMemo(
    () => (model ? model.created.some((time) => time !== null) : false),
    [model]
  );
  const recent = useMemo(
    () => (model && hasDates ? recentNotes(model, now, days) : []),
    [model, hasDates, now, days]
  );
  const presetLists = useMemo(
    () => ({ bridges, hubs, orphans, suggested: suggestedRows, recent }),
    [bridges, hubs, orphans, suggestedRows, recent]
  );
  const presetSet = useMemo((): ReadonlySet<number> | null => {
    if (preset === null) return null;
    if (preset === "orphans") return new Set(orphans);
    return new Set(presetLists[preset].map((row) => row.node));
  }, [preset, orphans, presetLists]);

  // The search: the app's engine, one request in flight; its notes drawn are held up in the picture.
  const trimmed = query.trim();
  const omni = useOmni(
    trimmed === ""
      ? null
      : {
          query: trimmed,
          mode: "full",
          kinds: ["note", "topic", "source"],
          limit: libraryConfig.searchLimit
        },
    { enabled: active, retain: true }
  );
  const searching = trimmed !== "";
  const hits = useMemo(
    () => (model && searching ? searchHits(model, omni.items) : []),
    [model, searching, omni.items]
  );
  const resultSet = useMemo((): ReadonlySet<number> | null => {
    if (!searching || omni.answered === null) return null;
    return new Set(hits.flatMap((hit) => (hit.node === null ? [] : [hit.node])));
  }, [searching, omni.answered, hits]);

  // What narrows the picture: the ramos hidden, the least connections, "Só os resultados".
  const hiddenAreas = useMemo(() => {
    const set = new Set<number>();
    if (!model) return set;
    for (const area of model.areas)
      if (hiddenIds.has(area.topicId ?? noPlaceId)) set.add(area.index);
    return set;
  }, [model, hiddenIds]);
  const onlySet = useMemo((): ReadonlySet<number> | null => {
    if (!only || resultSet === null) return null;
    // The results, and the chosen note with its ring.
    const kept = new Set(resultSet);
    if (chosen !== null) {
      kept.add(chosen);
      for (const row of rows) kept.add(row.other);
    }
    return kept;
  }, [only, resultSet, chosen, rows]);
  const visible = useMemo(
    () =>
      model
        ? visibleNotes(model, {
            minConnections: filters.minConnections,
            hiddenAreas,
            only: onlySet
          })
        : null,
    [model, filters.minConnections, hiddenAreas, onlySet]
  );
  const filter = useMemo(() => livingFilterOf(filters, visible), [filters, visible]);
  const conflicts = useMemo(
    () => (model ? filterConflicts(model, filters, visible, preset) : null),
    [model, filters, visible, preset]
  );
  const activeIds: readonly FilterId[] = conflicts
    ? activeFilters(filters, hiddenAreas.size, preset, conflicts)
    : [];

  // What the scene holds up: a result pointed at, the results, the preset, the notes with no place
  // in focus (a ramo in focus is the scene's `focusArea`, never a spotlight).
  const unplacedSet = useMemo(
    (): ReadonlySet<number> | null => (model && noPlaceFocused ? new Set(model.unplaced) : null),
    [model, noPlaceFocused]
  );
  const spot = useMemo((): ReadonlySet<number> | null => {
    if (point !== null && point.notes.length > 0) return new Set(point.notes);
    if (pairSet !== null) return pairSet;
    if (resultSet !== null && !only) return resultSet;
    return presetSet ?? unplacedSet;
  }, [point, pairSet, resultSet, only, presetSet, unplacedSet]);
  // A search's results and a pair's bridges are brought into the middle of the picture when they
  // arrive (`spotlight`'s `frame`), once each: a result pointed at and left, or a note chosen and
  // cleared, frames nothing again.
  const framing = spot !== null && (spot === resultSet || spot === pairSet);

  const sceneFailure = failure ?? (webgl ? null : "context");
  const insideShown = mode === "globe" && status.inside && !sceneFailure;
  const teachShown = teach && !sceneFailure;
  const panelState: PanelLoadState =
    load.status === "ready" ? "success" : load.status === "loading" ? "loading" : load.status;
  useEffect(() => {
    onState?.(panelState);
  }, [onState, panelState]);

  const full = useFullWindow(chartPhase(load.status === "ready" ? "ready" : load.status));
  const openNote = full.leave(onOpenNote);
  const openTopic = full.leave(onOpenTopic);
  const openObject = onOpenObject ? full.leave(onOpenObject) : undefined;
  const centre = onCentreNote ? full.leave(onCentreNote) : undefined;

  // The scene: built for each new picture, told every change after, given back on unmount.
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The canvas's frame, which also holds what lies over the canvas (the strip, the "inside" chip).
  const frameRef = useRef<HTMLDivElement | null>(null);
  // The bands last reserved in the scene, so a band is sent only when it changes.
  const sentBands = useRef<{ top: number; bottom: number } | null>(null);
  const graphRef = useRef<LivingGraph | null>(null);
  // The scene as state too, for what the panel asks it while drawing (whether a note is pinned).
  const [scene, setScene] = useState<LivingGraph | null>(null);
  const data = model?.data ?? null;
  const latest = useRef({
    model,
    mode,
    forces,
    filter,
    sensitivity,
    active,
    chosen,
    choice,
    sceneArea,
    depth,
    spot,
    framing,
    display,
    words,
    onOpen: openNote,
    onCentre: centre,
    announceChoice
  });
  useLayoutEffect(() => {
    latest.current = {
      model,
      mode,
      forces,
      filter,
      sensitivity,
      active,
      chosen,
      choice,
      sceneArea,
      depth,
      spot,
      framing,
      display,
      words,
      onOpen: openNote,
      onCentre: centre,
      announceChoice
    };
  });
  // The last set the camera was asked to frame: a set is framed once.
  const framed = useRef<ReadonlySet<number> | null>(null);
  /** Hands the scene its spotlight, framing a search's results or a pair's bridges the first time. */
  const sendSpot = useCallback(
    (graph: LivingGraph, spot: ReadonlySet<number> | null, framing: boolean) => {
      if (framing && spot !== null && framed.current !== spot) {
        framed.current = spot;
        graph.spotlight(spot, { frame: true });
      } else graph.spotlight(spot);
    },
    []
  );
  // What the scene was last told, so a change is sent once and nothing is sent twice.
  const told = useRef<{
    mode?: LivingMode;
    forces?: LivingForces;
    filter?: LivingFilter;
    sensitivity?: number;
    active?: boolean;
    choice?: Choice;
    area?: number | null;
    depth?: 1 | 2;
    spot?: ReadonlySet<number> | null;
    display?: LivingDisplay;
  }>({});

  const callbacks = useMemo((): LivingGraphCallbacks => {
    const nodeId = (node: number) => latest.current.model?.data.nodes[node]?.id ?? null;
    return {
      onSelect: (node) => {
        const id = node === null ? null : nodeId(node);
        setWalk(null);
        if (id === null) setDepth(1);
        setChoice({ id, fly: false, fromScene: true });
        latest.current.announceChoice(id === null ? null : node);
      },
      onHover: (node, at) => {
        // No card while a note or the picture is being dragged.
        if (node === null || at === null || pressed.current) {
          setHover(null);
          return;
        }
        const box = containerRef.current;
        setHover({
          node,
          place: {
            kind: "near",
            x: at.x,
            y: at.y,
            width: box?.clientWidth ?? 0,
            height: box?.clientHeight ?? 0
          }
        });
      },
      onOpen: (node) => {
        const id = nodeId(node);
        if (id) latest.current.onOpen(id);
      },
      onContext: (node) => {
        const id = nodeId(node);
        if (id) latest.current.onCentre?.(id);
      },
      onHoverArea: () => undefined,
      onSelectArea: (area) => {
        const row = latest.current.model?.areas[area];
        if (!row) return;
        const id = row.topicId ?? noPlaceId;
        setFocusedArea((current) => (current === id ? null : id));
      },
      onStatus: (next) =>
        setStatus((current) =>
          current.running === next.running &&
          current.pinned === next.pinned &&
          current.inside === next.inside &&
          current.nearArea === next.nearArea
            ? current
            : next
        ),
      onFailure: (reason) => setFailure(reason)
    };
  }, []);

  /**
   * Reserves in the scene the bands that lie over the canvas, measured on the real elements: the
   * "inside" chip at the top, the first-time strip at the foot. With neither, the scene's own
   * defaults; the sides stay the scene's (its corner controls' column). Sent only on a change.
   */
  const measureBands = useCallback(() => {
    const box = frameRef.current;
    const graph = graphRef.current;
    if (!box || !graph?.setInsets) return;
    const frame = box.getBoundingClientRect();
    const gap = libraryConfig.bandGapPx;
    const base = livingSceneConfig.camera.insets;
    const inside = box.querySelector("[data-library-inside]");
    const strip = box.querySelector("[data-library-teach]");
    const top = inside
      ? Math.max(base.top, Math.ceil(inside.getBoundingClientRect().bottom - frame.top + gap))
      : base.top;
    const bottom = strip
      ? Math.max(base.bottom, Math.ceil(frame.bottom - strip.getBoundingClientRect().top + gap))
      : base.bottom;
    const last = sentBands.current;
    if (last && last.top === top && last.bottom === bottom) return;
    sentBands.current = { top, bottom };
    graph.setInsets({ top, bottom });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !data || !webgl) return undefined;
    let live = true;
    let graph: LivingGraph | null = null;
    const build = (factory: LivingGraphFactory) => {
      if (!live) return;
      const now = latest.current;
      try {
        graph = factory({
          container,
          data,
          mode: now.mode,
          forces: now.forces[now.mode],
          filter: now.filter,
          display: now.display,
          wheelZoomSensitivity: now.sensitivity,
          words: { unnamed: now.words.unnamedTopic },
          callbacks,
          pinStore: pins,
          // The lens's own card says what the hovered note is: the scene does not name it twice.
          hostHoverCard: true,
          ...(factories.createLayout ? { createLayout: factories.createLayout } : {})
        });
      } catch {
        setFailure("context");
        return;
      }
      graphRef.current = graph;
      setScene(graph);
      told.current = {
        mode: now.mode,
        forces: now.forces[now.mode],
        filter: now.filter,
        sensitivity: now.sensitivity,
        display: now.display
      };
      graph.setActive(now.active);
      told.current.active = now.active;
      if (now.sceneArea !== null) graph.focusArea(now.sceneArea);
      told.current.area = now.sceneArea;
      if (now.spot !== null) sendSpot(graph, now.spot, now.framing);
      told.current.spot = now.spot;
      if (now.depth !== 1) graph.setDepth(now.depth);
      told.current.depth = now.depth;
      if (now.chosen !== null) graph.select(now.chosen, { fly: now.choice.fly });
      told.current.choice = now.choice;
      sentBands.current = null;
      measureBands();
    };
    if (factories.createGraph) build(factories.createGraph);
    else
      loadScene().then(build, () => {
        if (live) setFailure("context");
      });
    return () => {
      live = false;
      graphRef.current = null;
      setScene(null);
      told.current = {};
      sentBands.current = null;
      graph?.dispose();
    };
  }, [data, webgl, sceneAttempt, factories, pins, callbacks, measureBands, sendSpot]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.active === active) return;
    told.current.active = active;
    graph.setActive(active);
  }, [active]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.mode === mode) return;
    told.current.mode = mode;
    graph.setMode(mode);
    told.current.forces = forces[mode];
    graph.setForces(forces[mode]);
    // The other mode's forces are its own: the picture takes them as it morphs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const modeForces = forces[mode];
  useEffect(() => {
    if (told.current.forces === modeForces) return undefined;
    // A slider's drag is handed over once the hand rests.
    const timer = setTimeout(() => {
      const graph = graphRef.current;
      if (!graph || told.current.forces === modeForces) return;
      told.current.forces = modeForces;
      graph.setForces(modeForces);
    }, libraryConfig.forcesDebounceMs);
    return () => clearTimeout(timer);
  }, [modeForces]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.filter === filter) return;
    told.current.filter = filter;
    graph.setFilter(filter);
  }, [filter]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.sensitivity === sensitivity) return;
    told.current.sensitivity = sensitivity;
    graph.setWheelZoomSensitivity(sensitivity);
  }, [sensitivity]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.choice === choice) return;
    told.current.choice = choice;
    // A choice the scene made itself is already on screen.
    if (choice.fromScene) return;
    graph.select(chosen, { fly: choice.fly });
    // `chosen` is `choice` read through the model: the choice is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.area === sceneArea) return;
    told.current.area = sceneArea;
    graph.focusArea(sceneArea);
  }, [sceneArea]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.display === display) return;
    told.current.display = display;
    graph.setDisplay(display);
  }, [display]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.depth === depth) return;
    told.current.depth = depth;
    graph.setDepth(depth);
  }, [depth]);

  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || told.current.spot === spot) return;
    told.current.spot = spot;
    sendSpot(graph, spot, framing);
    // `framing` is read with the spot it belongs to: the spot is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot, sendSpot]);

  // A band over the canvas came, went or changed its height (its words, the ramo near the eye, a
  // narrower frame wrapping the strip): the scene keeps the picture out of it.
  const nearAreaIndex = status.nearArea;
  useLayoutEffect(() => {
    measureBands();
  }, [measureBands, scene, teachShown, insideShown, nearAreaIndex, t]);
  useEffect(() => {
    const box = frameRef.current;
    if (!scene || !box || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => measureBands());
    observer.observe(box);
    for (const band of box.querySelectorAll("[data-library-inside], [data-library-teach]"))
      observer.observe(band);
    return () => observer.disconnect();
  }, [measureBands, scene, teachShown, insideShown]);

  // A button let go anywhere ends the press the canvas saw begin.
  useEffect(() => {
    const release = () => {
      pressed.current = false;
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  // Shift held names every note there is room for, as on the branch scope; a lone Shift draws no ring.
  useEffect(() => {
    if (!active) return undefined;
    let held = false;
    const set = (next: boolean) => {
      if (held === next) return;
      held = next;
      graphRef.current?.nameAll(next);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Shift" || editable(event.target)) return;
      if (containerRef.current?.clientWidth === 0) return;
      set(event.type === "keydown");
    };
    const onBlur = () => set(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      set(false);
    };
  }, [active, data]);

  // Space held is the hand: every press moves the view and touches no note (`hand-key.ts`).
  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return undefined;
    return watchHandKey(container, (held) => graphRef.current?.setHand(held));
  }, [active, data]);

  const chooseNode = useCallback(
    (node: number | null, fly: boolean) => {
      const id = node === null ? null : (latest.current.model?.data.nodes[node]?.id ?? null);
      setWalk(null);
      if (id === null) setDepth(1);
      setChoice({ id, fly, fromScene: false });
      announceChoice(node);
    },
    [announceChoice]
  );
  const focusArea = (area: number | null) => {
    if (!model) return;
    setFocusedArea(area === null ? null : (model.areas[area]!.topicId ?? noPlaceId));
    const row = area === null ? null : model.areas[area]!;
    announce(
      row
        ? t("mapLibrary.announce.area", {
            values: { area: row.title, notes: countPhrase(t, "notes", row.notes) }
          })
        : t("mapLibrary.announce.areaCleared")
    );
  };

  const choosePreset = (kind: PresetKind | null) => {
    setPreset(kind);
    setPresetOpen(kind !== null);
    if (kind === null) {
      announce(t("mapLibrary.announce.spotlightCleared"));
      return;
    }
    announce(
      t("mapLibrary.announce.spotlight", {
        values: {
          title: presetLabel(t, kind),
          count: countPhrase(
            t,
            "notes",
            kind === "orphans" ? orphans.length : presetLists[kind].length
          )
        }
      })
    );
  };
  const clearSearch = () => {
    setQuery("");
    setOnly(false);
    setPoint(null);
    setResultsAside(false);
  };
  const hideArea = (area: number, hide: boolean) => {
    if (!model) return;
    const id = model.areas[area]!.topicId ?? noPlaceId;
    setHiddenIds((current) => {
      const next = new Set(current);
      if (hide) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const clearFilters = () => {
    setFilters(restingFilters);
    setHiddenIds(noAreas);
    choosePreset(null);
  };
  const dismissTeach = () => {
    setTeach(false);
    setTeachStep(0);
    teaching.write(true);
  };
  const focusSearch = () => {
    searchRef.current?.focus();
    searchRef.current?.select();
  };

  /**
   * Undoes one thing and says whether it did, the one on top first: the card, the strip, the chosen
   * note (over the results or a preset's list, the list comes back), the query, the preset, the ramo
   * in focus.
   */
  const escapeOnce = (): boolean => {
    if (hover !== null || walk !== null) {
      setHover(null);
      setWalk(null);
      return true;
    }
    if (teach) {
      dismissTeach();
      return true;
    }
    if (choice.id !== null) {
      chooseNode(null, false);
      return true;
    }
    if (searching) {
      clearSearch();
      return true;
    }
    if (preset !== null) {
      choosePreset(null);
      return true;
    }
    if (pairIndex !== null) {
      setPair(null);
      return true;
    }
    if (focusedArea !== null) {
      focusArea(null);
      return true;
    }
    return false;
  };
  const onHostKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    // "/" and ⌘F go to the search: "/" never while typing, ⌘F from anywhere in the lens.
    if (isFindKey(event) || (isSlashKey(event) && !editable(event.target))) {
      event.preventDefault();
      focusSearch();
      return;
    }
    if (event.key !== "Escape") return;
    if (!escapeOnce()) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // The keyboard on the canvas: with a note chosen, the arrows walk its neighbours (nearest first),
  // Space chooses the one stood on, Enter opens it (or the chosen note).
  const onCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    keyboardRing.onKeyDown(event);
    if (event.target !== event.currentTarget || !model) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Home") {
      event.preventDefault();
      graphRef.current?.fit();
      return;
    }
    // + and - step the zoom, as the corner's buttons do (= and _ are the same keys unshifted/shifted).
    if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_") {
      event.preventDefault();
      const step = libraryConfig.zoomStep;
      graphRef.current?.zoom(event.key === "+" || event.key === "=" ? step : 1 / step);
      return;
    }
    if (chosen === null) return;
    const anchor = model.data.nodes[chosen]!.id;
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    const current = walk?.anchor === anchor ? walk : null;
    if (step !== 0) {
      const order =
        current?.order ?? graphRef.current?.neighbours(chosen) ?? rows.map((row) => row.other);
      if (order.length === 0) return;
      event.preventDefault();
      const at = current
        ? (current.at + step + order.length) % order.length
        : step > 0
          ? 0
          : order.length - 1;
      setWalk({ anchor, order, at });
      const other = order[at]!;
      const row = rows.find((entry) => entry.other === other);
      announce(
        t("mapLibrary.announce.walk", {
          values: {
            title: model.data.nodes[other]!.label,
            phrase: row ? relationPhrase(t, row.kind, row.direction) : "",
            position: at + 1,
            total: order.length
          }
        })
      );
      return;
    }
    const stoodOn = current ? current.order[current.at] : undefined;
    // Space is also the hand while it is held (`watchHandKey`): the two do not meet, as the hand
    // acts on presses of the pointer only.
    if (event.key === " " && stoodOn !== undefined) {
      event.preventDefault();
      chooseNode(stoodOn, true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      openNote(model.data.nodes[stoodOn ?? chosen]!.id);
    }
  };
  const stoodOnRow =
    walk && chosen !== null && model && walk.anchor === model.data.nodes[chosen]!.id
      ? (rows.find((row) => row.other === walk.order[walk.at])?.id ?? null)
      : null;

  const walkNode =
    walk && chosen !== null && model && walk.anchor === model.data.nodes[chosen]!.id
      ? (walk.order[walk.at] ?? null)
      : null;

  const setForce = (force: LibraryForce, value: number) =>
    setForces((current) => ({ ...current, [mode]: { ...current[mode], [force]: value } }));
  const resetForces = () =>
    setForces((current) => ({ ...current, [mode]: { ...livingForceDefaults[mode] } }));
  const retryScene = () => {
    setFailure(null);
    setWebgl(factories.createGraph !== undefined || isWebGLAvailable());
    setSceneAttempt((value) => value + 1);
  };

  // The panel's own scroller: an opened group is brought into view inside it, never by the page.
  const panelRef = useRef<HTMLElement | null>(null);
  const reveal = useCallback((group: HTMLElement) => {
    const panel = panelRef.current;
    const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
    if (!panel || panel.scrollHeight <= panel.clientHeight) {
      // The panel does not scroll (a narrow window stacks it under the canvas): the page does.
      group.scrollIntoView?.({ block: "nearest", behavior });
      return;
    }
    const box = panel.getBoundingClientRect();
    const it = group.getBoundingClientRect();
    const air = libraryConfig.revealAirPx;
    const below = it.bottom + air - box.bottom;
    // Never past the group's own line: a group taller than the panel shows from its top.
    const by = Math.min(below, it.top - air - box.top);
    if (by <= 0) return;
    panel.scrollTo({ top: panel.scrollTop + by, behavior });
  }, []);
  const focusFirstResult = () => {
    const row = panelRef.current?.querySelector<HTMLElement>(
      "[data-library-results-list] [data-library-hit]:not(:disabled)"
    );
    row?.focus();
    return row != null;
  };

  const hintId = `${useId()}-hint`;
  const fallback = useRef<HTMLDivElement | null>(null);
  const headline = model ? libraryHeadline(t, model) : "";
  const truncation = model ? truncationWords(t, model) : null;
  const focusedRow = model && areaIndex !== null ? model.areas[areaIndex]! : null;
  const chips: StatusChip[] = [];
  if (status.pinned > 0)
    chips.push({
      id: "pinned",
      words: pluralize(
        t,
        { one: "mapLibrary.status.pinnedOne", other: "mapLibrary.status.pinnedOther" },
        status.pinned
      ),
      action: {
        label: t("mapLibrary.status.unpin"),
        name: t("mapLibrary.status.unpinLabel")
      }
    });
  if (focusedRow) {
    const words = t("mapLibrary.status.focus", { values: { area: focusedRow.title } });
    chips.push({
      id: "focus",
      words,
      action: {
        label: t("mapLibrary.status.unfocus"),
        name: `${t("mapLibrary.status.unfocus")}: ${focusedRow.title}`
      }
    });
  }
  const clearChip = (id: string, words: string): StatusChip => ({
    id,
    words,
    action: {
      label: t("mapLibrary.status.clear"),
      name: `${t("mapLibrary.status.clear")}: ${words}`
    }
  });
  if (focusedRow && pairIndex !== null && model)
    chips.push(
      clearChip(
        "pair",
        t("mapLibrary.status.pair", {
          values: { first: focusedRow.title, second: model.areas[pairIndex]!.title }
        })
      )
    );
  const drawnFound = resultSet?.size ?? 0;
  if (searching && resultSet !== null)
    chips.push(
      clearChip(
        "search",
        t("mapLibrary.status.search", {
          values: { query: trimmed, count: searchCountWords(t, hits.length, drawnFound) }
        })
      )
    );
  if (searching && only) chips.push(clearChip("only", t("mapLibrary.search.only")));
  /** A filter's chip, by its id: what it says, and its undo. */
  const filterChip = (id: FilterId): StatusChip | null => {
    switch (id) {
      case "preset":
        return preset === null
          ? null
          : clearChip(
              id,
              t("mapLibrary.status.preset", { values: { name: presetLabel(t, preset) } })
            );
      case "hiddenAreas":
        return {
          id,
          words: pluralize(
            t,
            {
              one: "mapLibrary.status.hiddenAreasOne",
              other: "mapLibrary.status.hiddenAreasOther"
            },
            hiddenAreas.size
          ),
          action: { label: t("mapLibrary.areas.showAll") }
        };
      case "kinds": {
        if (!model || filters.kinds === null) return null;
        const hidden = kindOrder.filter(
          (kind) => model.counts.kinds.has(kind) && !filters.kinds!.has(kind)
        );
        return clearChip(
          id,
          t("mapLibrary.status.kindsHidden", {
            values: { kinds: hidden.map((kind) => kindWord(t, kind, 2)).join(", ") }
          })
        );
      }
      case "suggested":
        return clearChip(id, t("mapLibrary.status.noSuggestions"));
      case "crossAreas":
        return clearChip(id, t("mapLibrary.filters.crossAreas"));
      case "minConnections":
        return clearChip(
          id,
          t("mapLibrary.status.minConnections", {
            values: { count: minConnectionsWords(t, filters.minConnections) }
          })
        );
      case "orphans":
        return clearChip(id, t("mapLibrary.status.noOrphans"));
    }
  };
  for (const id of activeIds) {
    const each = filterChip(id);
    if (each) chips.push(each);
  }
  /** A chip's undo, by its id. */
  const runChip = (id: string) => {
    if (id === "pinned") graphRef.current?.unpinAll();
    else if (id === "focus") focusArea(null);
    else if (id === "pair") setPair(null);
    else if (id === "search") clearSearch();
    else if (id === "only") setOnly(false);
    else if (id === "preset") choosePreset(null);
    else if (id === "hiddenAreas") setHiddenIds(noAreas);
    else if (id === "kinds") setFilters((current) => ({ ...current, kinds: null }));
    else if (id === "suggested") setFilters((current) => ({ ...current, suggested: true }));
    else if (id === "crossAreas") setFilters((current) => ({ ...current, crossAreas: false }));
    else if (id === "orphans") setFilters((current) => ({ ...current, orphans: true }));
    else if (id === "minConnections") setFilters((current) => ({ ...current, minConnections: 0 }));
  };
  if (truncation) chips.push({ id: "truncated", words: truncation });
  const nearArea =
    model && status.nearArea !== null ? (model.areas[status.nearArea]?.title ?? null) : null;
  const chosenPinned = chosen !== null && scene !== null && scene.isPinned(chosen);
  const surface = frame?.surface ?? (mode === "globe" ? globeSurfaceId : surfaceId);
  const title = t(mode === "globe" ? "map.lens.scope.globe" : "map.lens.scope.web");

  let body: ReactNode;
  if (load.status === "loading") body = <LensSkeleton t={t} />;
  else if (load.status === "error")
    body = (
      <div className="flex min-h-[22rem] min-w-0 flex-1 items-center justify-center rounded-lg border border-border bg-surface p-6">
        <ErrorState
          t={t}
          message={t("mapLibrary.error.title")}
          kept={t("mapLibrary.error.kept")}
          onRetry={retry}
        />
      </div>
    );
  else if (load.status === "empty" || !model)
    body = (
      <div
        className="flex min-h-[22rem] min-w-0 flex-1 items-center justify-center rounded-lg border border-border bg-surface p-6"
        data-library-empty=""
      >
        {/* Centred as one column: the picture, the serif headline, the words and the action. */}
        <div className="flex max-w-xl flex-col items-center gap-3 rounded-lg border-[1.5px] border-dashed border-border-strong p-8 text-center text-secondary-foreground">
          <EmptyPicture />
          <p className="m-0 font-reading text-2xl font-semibold text-foreground [text-wrap:balance]">
            {t("mapLibrary.empty.title")}
          </p>
          <p className="m-0 max-w-(--measure) text-sm [text-wrap:pretty]">
            {t("mapLibrary.empty.body")}
          </p>
          <div className="pt-1">
            <Button variant="primary" disabled={!addSource} onClick={addSource ?? undefined}>
              {t("map.states.emptyAdd")}
            </Button>
          </div>
        </div>
      </div>
    );
  else {
    const hoverShown = hover !== null && hover.node < model.data.nodes.length ? hover : null;
    const dockedNode = hoverShown === null && walkNode !== null ? walkNode : null;
    body = (
      <div
        ref={fallback}
        tabIndex={-1}
        onKeyDown={onHostKey}
        className="grid min-h-0 min-w-0 flex-1 gap-4 overflow-y-auto outline-none @3xl:grid-cols-[minmax(0,1fr)_22rem] @3xl:grid-rows-[minmax(0,1fr)] @3xl:overflow-visible"
        data-library-host=""
      >
        <div className="relative flex min-h-[26rem] min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-4 @3xl:min-h-0">
          {full.corner ? (
            <div className={fullWindowCorner}>
              <FullWindowButton t={t} {...full.button} />
            </div>
          ) : null}
          <header className="grid min-w-0 gap-1 pr-10">
            {/* In the Map the scope switch above names the view; the full window has no switch. */}
            {full.open ? (
              <p className="m-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t(mode === "globe" ? "mapLibrary.kicker.globe" : "mapLibrary.kicker.flat")}
              </p>
            ) : null}
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <h2 className="m-0 font-reading text-lg font-semibold text-foreground [text-wrap:balance]">
                {headline}
              </h2>
              {/* The layout at work: said beside the headline, so no band comes and goes under the canvas. */}
              {status.running ? (
                <span
                  role="status"
                  className="text-xs text-muted-foreground"
                  data-library-running=""
                >
                  {t("mapLibrary.status.running")}
                </span>
              ) : null}
            </div>
          </header>
          <div
            ref={frameRef}
            className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md"
          >
            <div
              ref={containerRef}
              className="focus-ring-keys-inset absolute inset-0"
              data-full-window-first=""
              data-library-canvas=""
              role="application"
              aria-label={t("mapLibrary.chart.label", { values: { title, counts: headline } })}
              aria-describedby={hintId}
              aria-keyshortcuts="/ Home + - Space"
              tabIndex={0}
              onKeyDown={onCanvasKey}
              onPointerDown={(event) => {
                keyboardRing.onPointerDown(event);
                pressed.current = true;
                setHover(null);
              }}
              onWheel={() => setHover(null)}
              onFocus={(event) => {
                keyboardRing.onFocus(event);
                if (!focusedByKeyboard()) setWalk(null);
              }}
              onBlur={keyboardRing.onBlur}
            />
            <p id={hintId} className="sr-only">
              {t("mapLibrary.chart.hint")}
            </p>
            {hoverShown && !sceneFailure ? (
              <HoverCard
                t={t}
                model={model}
                colours={areaColours}
                node={hoverShown.node}
                place={hoverShown.place}
              />
            ) : null}
            {insideShown || (dockedNode !== null && !sceneFailure) ? (
              <div className="pointer-events-none absolute left-2 top-2 z-10 flex max-w-[calc(100%-4rem)] flex-col items-start gap-2">
                {insideShown ? (
                  <InsideChip t={t} area={nearArea} onOut={() => graphRef.current?.fit()} />
                ) : null}
                {dockedNode !== null ? (
                  <HoverCard
                    t={t}
                    model={model}
                    colours={areaColours}
                    node={dockedNode}
                    place={{ kind: "docked" }}
                  />
                ) : null}
              </div>
            ) : null}
            {sceneFailure ? null : (
              <div className="absolute right-2 top-2 z-10 flex flex-col gap-1">
                <CanvasControl
                  label={t("mapLibrary.controls.fit")}
                  shortcut="Home"
                  data-library-fit=""
                  onClick={() => graphRef.current?.fit()}
                >
                  <Scan aria-hidden="true" />
                </CanvasControl>
                <CanvasControl
                  label={t("mapRelations.controls.zoomIn")}
                  shortcut="+"
                  data-library-zoom-in=""
                  onClick={() => graphRef.current?.zoom(libraryConfig.zoomStep)}
                >
                  <Plus aria-hidden="true" />
                </CanvasControl>
                <CanvasControl
                  label={t("mapRelations.controls.zoomOut")}
                  shortcut="-"
                  data-library-zoom-out=""
                  onClick={() => graphRef.current?.zoom(1 / libraryConfig.zoomStep)}
                >
                  <Minus aria-hidden="true" />
                </CanvasControl>
                <CanvasControl
                  label={t("mapLibrary.teach.reopen")}
                  pressed={teach}
                  data-library-teach-open=""
                  onClick={() => {
                    setTeachStep(0);
                    setTeach((shown) => !shown);
                  }}
                >
                  <CircleHelp aria-hidden="true" />
                </CanvasControl>
              </div>
            )}
            {teachShown ? (
              <TeachStrip
                t={t}
                globe={mode === "globe"}
                step={teachStep}
                onNext={() => setTeachStep((at) => Math.min(at + 1, libraryConfig.teachSteps - 1))}
                onDismiss={dismissTeach}
              />
            ) : null}
            {sceneFailure ? (
              <div
                className="absolute inset-0 grid place-content-center bg-surface p-6"
                data-library-failure={sceneFailure}
              >
                <ErrorState
                  t={t}
                  message={t(
                    sceneFailure === "context"
                      ? "mapLibrary.failure.context"
                      : "mapLibrary.failure.layout"
                  )}
                  kept={t("mapLibrary.failure.kept")}
                  retryLabel={t("mapLibrary.failure.retry")}
                  onRetry={retryScene}
                />
              </div>
            ) : null}
          </div>
          <StatusChips t={t} chips={chips} onAction={runChip} />
        </div>
        <aside
          ref={panelRef}
          aria-label={t("mapLibrary.panel.label")}
          className="relative flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface p-4"
          data-library-panel=""
        >
          <SearchField
            t={t}
            value={query}
            busy={searching && omni.status === "loading"}
            inputRef={searchRef}
            onChange={(value) => {
              setQuery(value);
              setPoint(null);
              setResultsAside(false);
              if (value.trim() !== "" && choice.id !== null) chooseNode(null, false);
            }}
            onClear={clearSearch}
            onEnter={() => {
              const first = hits.find((hit) => hit.node !== null);
              if (first?.node != null) chooseNode(first.node, true);
            }}
            onArrowDown={() => chosen === null && !resultsAside && focusFirstResult()}
          />
          {chosen !== null ? (
            <>
              {searching && !resultsAside ? (
                <BackLink
                  label={t("mapLibrary.search.backToResults", {
                    values: { count: hits.length }
                  })}
                  name="results"
                  onClick={() => chooseNode(null, false)}
                />
              ) : null}
              <ChosenNote
                t={t}
                model={model}
                colours={areaColours}
                node={chosen}
                rows={rows}
                cursor={stoodOnRow}
                depth={depth}
                pinned={chosenPinned}
                readNote={readNote ?? readNotePage}
                cache={pages}
                onChoose={(node) => chooseNode(node, true)}
                onOpen={(node) => openNote(model.data.nodes[node]!.id)}
                onOpenNote={() => openNote(model.data.nodes[chosen]!.id)}
                onOpenTopic={openTopic}
                onCentre={centre ? () => centre(model.data.nodes[chosen]!.id) : undefined}
                onUnpin={() => {
                  graphRef.current?.unpin(chosen);
                  setPinTick((tick) => tick + 1);
                }}
                onDepth={setDepth}
                onClear={() => chooseNode(null, false)}
                onReveal={reveal}
              />
            </>
          ) : searching && !resultsAside ? (
            <SearchResults
              t={t}
              model={model}
              colours={areaColours}
              query={trimmed}
              status={
                omni.status === "error" ? "error" : omni.status === "ready" ? "ready" : "loading"
              }
              hits={hits}
              drawn={drawnFound}
              hitPlace={(node) =>
                hitPlace(model, node, { visible, hiddenAreas, orphans: filters.orphans })
              }
              degraded={omni.degraded}
              only={only}
              onOnly={setOnly}
              onChooseNote={(node) => chooseNode(node, true)}
              onOpenNote={openNote}
              onPoint={setPoint}
              onTopic={(hit) => {
                if (hit.area !== null && hit.area !== areaIndex) focusArea(hit.area);
              }}
              onOpenAddress={openObject}
              onRetry={omni.retry}
              onBack={() => {
                setPoint(null);
                setResultsAside(true);
              }}
              onField={() => searchRef.current?.focus()}
              onClear={() => {
                clearSearch();
                searchRef.current?.focus();
              }}
            />
          ) : preset !== null && presetOpen ? (
            <PresetList
              key={preset}
              t={t}
              model={model}
              colours={areaColours}
              kind={preset}
              entries={presetEntries(t, model, preset, presetLists)}
              days={days}
              onDays={(next) => {
                setDays(next);
                setNow(Date.now());
              }}
              onChoose={(node) => chooseNode(node, true)}
              onBack={() => setPresetOpen(false)}
            />
          ) : (
            <>
              {searching ? (
                <BackLink
                  label={t("mapLibrary.search.backToResults", {
                    values: { count: hits.length }
                  })}
                  name="results"
                  onClick={() => setResultsAside(false)}
                />
              ) : null}
              {model.data.edges.length === 0 ? (
                <p
                  className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]"
                  data-library-no-connections=""
                >
                  {t("mapLibrary.empty.noConnections")}
                </p>
              ) : null}
              <PresetsSection
                t={t}
                counts={{
                  bridges: bridges.length,
                  hubs: hubs.length,
                  orphans: orphans.length,
                  suggested: suggestedRows.length,
                  recent: hasDates ? recent.length : null
                }}
                preset={preset}
                conflicts={conflicts!}
                onPreset={choosePreset}
                onShowList={() => setPresetOpen(true)}
              />
              <AreaKey
                t={t}
                model={model}
                colours={areaColours}
                focused={areaIndex}
                hidden={hiddenAreas}
                links={links}
                pair={pairIndex}
                onHint={(area) =>
                  graphRef.current?.hintArea(
                    area !== null && model.areas[area]!.topicId !== null ? area : null
                  )
                }
                onFocus={focusArea}
                onHide={hideArea}
                onShowAll={() => setHiddenIds(noAreas)}
                onPair={(area) => {
                  if (area === null || focusedArea === null) {
                    setPair(null);
                    return;
                  }
                  const other = model.areas[area]!;
                  setPair({ from: focusedArea, to: other.topicId ?? noPlaceId });
                  announce(
                    t("mapLibrary.status.pair", {
                      values: { first: model.areas[areaIndex!]!.title, second: other.title }
                    })
                  );
                }}
              />
              <FiltersSection
                t={t}
                model={model}
                filter={filters}
                onFilter={setFilters}
                minMax={minConnectionsMax(model, libraryConfig.minConnectionsCap)}
                active={activeIds.length}
                conflicts={conflicts!}
                onClearAll={clearFilters}
              />
              <div className="grid min-w-0 pl-2" data-library-folds="">
                <DisplayGroup t={t} display={display} onDisplay={leaveDisplay} onReveal={reveal} />
                <ArrangeGroup
                  t={t}
                  forces={modeForces}
                  defaults={livingForceDefaults[mode]}
                  onForce={setForce}
                  onReset={resetForces}
                  onReheat={() => graphRef.current?.reheat()}
                  onReveal={reveal}
                />
                <HowToReadLibrary
                  t={t}
                  globe={mode === "globe"}
                  kinds={kindOrder.filter((kind) => model.counts.kinds.has(kind))}
                  onReveal={reveal}
                />
              </div>
            </>
          )}
        </aside>
      </div>
    );
  }

  return (
    <section
      data-surface={surface}
      data-state={panelState}
      aria-label={title}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={fallback}
        title={headline ? `${title} · ${headline}` : title}
        className="@container"
        onEscape={escapeOnce}
      >
        {/* Its own container: in the full window the layout answers to the layer's width. */}
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>
      </FullWindow>
      <VizAnnouncer announcement={announcement} />
    </section>
  );
}
