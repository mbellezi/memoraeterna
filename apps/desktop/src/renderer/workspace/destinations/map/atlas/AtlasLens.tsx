import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react";
import { createPortal } from "react-dom";
import { Minus, Mountain, Plus, RefreshCw, ScanSearch, Square, X } from "lucide-react";
import type { Translator } from "@app/i18n";

import type {
  TopicsAtlas,
  TopicsAtlasAnswer,
  TopicsAtlasNote,
  TopicsAtlasTopic
} from "../../../../../shared/ipc-topics-atlas";
import { Button } from "../../../../components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { readGraphPalette, type TokenStyleReader } from "../../../../components/graph/graph-tokens";
import {
  chartPhase,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  useFullWindow
} from "../../../../components/viz/full-window";
import { useReducedMotion } from "../../../../components/viz/motion";
import type { PanelLoadState } from "../../../PanelFrame";
import {
  buildIndex,
  buildWorld,
  hexToRgb,
  placeLabels,
  rgbToHex,
  landColour,
  type AtlasIndex,
  type AtlasInks,
  type AtlasWorld,
  type LabelBox
} from "./atlas-model";
import { createAtlasScene, type AtlasMode, type AtlasScene } from "./atlas-scene";

/**
 * The Map's "Atlas" lens (F7, the owner's request of 2026-11-30): the whole library as a land of
 * its areas, flat ("Plano") or with relief ("Relevo"). The tree decides where every territory is,
 * the notes' embeddings where each note sits inside its own topic, and the relief is how closely a
 * topic's notes speak of the same thing. The map is laid out anew on each opening
 * (`shared/ipc-topics-atlas.ts`); the panel beside it lists the areas in words, with their counts.
 */

export const surfaceId = "map-atlas";

export interface AtlasLensProps {
  t: Translator;
  active: boolean;
  onOpenTopic: (topicId: string) => void;
  onOpenNote: (noteId: string) => void;
  onState?: (state: PanelLoadState) => void;
  /** The screens tool and the tests: the read in place of `window.app.topics.atlas`. */
  read?: () => Promise<TopicsAtlasAnswer>;
  /** The screens tool: the surface id and the mode the lens opens in. */
  frame?: { surface?: string; mode?: AtlasMode };
}

type Load =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; webgl: boolean }
  | { status: "ready"; atlas: TopicsAtlas };

const modeKey = "memora.atlas.mode";

function storedMode(): AtlasMode {
  try {
    return window.localStorage.getItem(modeKey) === "flat" ? "flat" : "relief";
  } catch {
    return "relief";
  }
}

type Key = Parameters<Translator>[0];
const counted = {
  areas: ["map.atlas.areas", "map.atlas.areasOne"],
  topics: ["map.atlas.topics", "map.atlas.topicsOne"],
  notes: ["map.atlas.notes", "map.atlas.notesOne"],
  newNotes: ["map.atlas.newNotes", "map.atlas.newNotesOne"]
} as const satisfies Record<string, readonly [Key, Key]>;

const plural = (t: Translator, what: keyof typeof counted, count: number) =>
  t(counted[what][count === 1 ? 1 : 0], { values: { count: count.toLocaleString() } });

/** The display control in the Map's header row (as the Árvore's and the Ramo's). */
function HeaderSlot({ from, children }: { from: HTMLElement | null; children: ReactNode }) {
  const slot =
    from?.parentElement
      ?.closest("[data-surface]")
      ?.querySelector<HTMLElement>("[data-map-header-slot]") ?? null;
  if (slot) return createPortal(children, slot);
  return <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">{children}</div>;
}

/** The theme as a number that changes when the page's tokens may have (the scene re-reads them). */
function useThemeTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((value) => value + 1);
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"]
    });
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    media?.addEventListener("change", bump);
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", bump);
    };
  }, []);
  return tick;
}

/** A page that cannot resolve its tokens (a test's) draws in the fallback palette. */
const tokens: TokenStyleReader = (element) => {
  const style = getComputedStyle(element);
  return typeof style.getPropertyValue === "function" ? style : { getPropertyValue: () => "" };
};

function readInks(element: Element): AtlasInks {
  const palette = readGraphPalette(element, tokens);
  return {
    canvas: hexToRgb(palette.canvas),
    label: hexToRgb(palette.label),
    accent: hexToRgb(palette.accent),
    tint: palette.topic.map(hexToRgb),
    ink: palette.topicInk.map(hexToRgb)
  };
}

const labelBase = "absolute left-0 top-0 whitespace-nowrap text-xs text-foreground";
const areaLabel = `${labelBase} font-reading font-semibold uppercase tracking-widest`;
const topicLabel = `${labelBase} font-medium`;

interface CanvasProps {
  t: Translator;
  atlas: TopicsAtlas;
  world: AtlasWorld;
  index: AtlasIndex;
  mode: AtlasMode;
  selected: TopicsAtlasTopic | null;
  sceneRef: RefObject<AtlasScene | null>;
  onHover: (hover: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
  onPick: (pick: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
  onOpenTopic: (topicId: string) => void;
  onFailed: () => void;
}

/** The drawing: the WebGL canvas, the names over it and the pointer's reading of it. */
function AtlasCanvas(props: CanvasProps) {
  const { atlas, world, index, mode, selected, sceneRef } = props;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const labelsRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const theme = useThemeTick();
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const modeAtBuild = useRef(mode);

  useEffect(() => {
    const host = hostRef.current;
    const layer = labelsRef.current;
    if (!host || !layer) return undefined;
    // A canvas of its own for every scene: a WebGL context is given up with its scene (a theme
    // change, a new read), and a canvas whose context was given up cannot draw again.
    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full touch-none";
    canvas.setAttribute("aria-hidden", "true");
    host.prepend(canvas);
    let scene: AtlasScene;
    try {
      scene = createAtlasScene({
        canvas,
        atlas,
        world,
        index,
        inks: readInks(canvas),
        mode: modeAtBuild.current,
        reducedMotion: reduced
      });
    } catch {
      canvas.remove();
      latest.current.onFailed();
      return undefined;
    }
    sceneRef.current = scene;

    // The names: each drawn once (its width read from the page's own fonts), placed again after
    // every frame the camera moved in. The halo is the page's ground, so a name reads on any land.
    const ground = rgbToHex(readInks(canvas).canvas);
    const halo = `0 0 2px ${ground}, 0 0 3px ${ground}, 0 0 5px ${ground}, 0 1px 6px ${ground}`;
    const elements = new Map<string, { element: HTMLSpanElement; width: number }>();
    const named = atlas.topics.filter((topic) => (topic.title ?? "").trim() !== "");
    const labelOf = (topic: TopicsAtlasTopic) => {
      let label = elements.get(topic.id);
      if (!label) {
        const element = document.createElement("span");
        element.textContent = topic.title ?? "";
        element.className = topic.depth === 1 ? areaLabel : topicLabel;
        element.style.textShadow = halo;
        element.style.visibility = "hidden";
        layer.appendChild(element);
        label = { element, width: element.offsetWidth + 4 };
        elements.set(topic.id, label);
      }
      return label;
    };
    const ordered = [...named].sort((a, b) => a.depth - b.depth || b.notes - a.notes);
    const place = () => {
      const { unitsPerPixel } = scene.view();
      const boxes: LabelBox[] = [];
      for (const topic of ordered) {
        const reach = (topic.reach * world.scale) / unitsPerPixel;
        // An area is always named; a deeper topic once its land can hold most of its name (a rough
        // width first, so a far topic costs no element).
        if (topic.depth > 1 && reach * 2.4 < (topic.title ?? "").length * 5) continue;
        const width = labelOf(topic).width;
        if (topic.depth > 1 && reach * 2.4 < width) continue;
        const at = scene.project(topic.anchor[0], topic.anchor[1]);
        if (!at) continue;
        boxes.push({ id: topic.id, x: at.x, y: at.y, width, height: 18 });
      }
      const shown = placeLabels(boxes, { width: canvas.clientWidth, height: canvas.clientHeight });
      const at = new Map(boxes.map((box) => [box.id, box]));
      for (const [id, label] of elements) {
        const box = shown.has(id) ? at.get(id) : undefined;
        label.element.style.visibility = box ? "visible" : "hidden";
        if (box)
          label.element.style.transform = `translate(${Math.round(box.x - (box.width - 4) / 2)}px, ${Math.round(box.y - 9)}px)`;
      }
    };
    scene.onView(place);
    // Widths read before the fonts arrived are read again with them.
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      for (const label of elements.values()) label.width = label.element.offsetWidth + 4;
      place();
    });

    const reading = (event: PointerEvent | MouseEvent) => {
      const bounds = canvas.getBoundingClientRect();
      const point = scene.pick(event.clientX - bounds.left, event.clientY - bounds.top);
      if (!point) return { topic: null, note: null, x: 0, y: 0 };
      const reach = (7 * scene.view().unitsPerPixel) / world.scale;
      return {
        topic: index.topicAt(point.x, point.y),
        note: index.noteNear(point.x, point.y, reach),
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top
      };
    };
    let hovered = "";
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) return;
      const read = reading(event);
      const key = `${read.topic?.id ?? ""}|${read.note?.id ?? ""}`;
      canvas.style.cursor = read.note || read.topic ? "pointer" : "grab";
      const tip = tipRef.current;
      if (tip) {
        const words = read.note?.title ?? read.topic?.title ?? "";
        tip.hidden = words === "";
        tip.textContent = words;
        tip.style.transform = `translate(${Math.round(read.x + 14)}px, ${Math.round(read.y + 14)}px)`;
      }
      if (key === hovered) return;
      hovered = key;
      latest.current.onHover({ topic: read.topic, note: read.note });
    };
    const onLeave = () => {
      hovered = "";
      if (tipRef.current) tipRef.current.hidden = true;
      latest.current.onHover({ topic: null, note: null });
    };
    // A click is a press and a release in one place: a drag moves the map and picks nothing.
    let down: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY };
      if (tipRef.current) tipRef.current.hidden = true;
    };
    const onUp = (event: PointerEvent) => {
      const from = down;
      down = null;
      if (!from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) return;
      const read = reading(event);
      latest.current.onPick({ topic: read.topic, note: read.note });
    };
    const onDouble = (event: MouseEvent) => {
      const read = reading(event);
      if (read.topic) latest.current.onOpenTopic(read.topic.id);
    };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("dblclick", onDouble);
    return () => {
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("dblclick", onDouble);
      sceneRef.current = null;
      scene.dispose();
      canvas.remove();
      layer.replaceChildren();
    };
  }, [atlas, world, index, reduced, theme, sceneRef]);

  useEffect(() => {
    if (modeAtBuild.current === mode) return;
    modeAtBuild.current = mode;
    sceneRef.current?.setMode(mode, true);
  }, [mode, sceneRef]);

  useEffect(() => {
    sceneRef.current?.outline(selected);
  }, [selected, sceneRef, atlas, theme]);

  return (
    <div
      className="focus-ring relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md"
      ref={hostRef}
      data-atlas-drawing=""
      data-full-window-first=""
      role="group"
      tabIndex={0}
      aria-label={props.t("map.atlas.chart.label")}
      onKeyDown={(event) => {
        // The arrows move the map, + and - zoom, 0 shows it whole (the pointer's moves, by key).
        const scene = sceneRef.current;
        if (!scene || event.metaKey || event.ctrlKey || event.altKey) return;
        const step = 0.18;
        if (event.key === "ArrowLeft") scene.panBy(-step, 0);
        else if (event.key === "ArrowRight") scene.panBy(step, 0);
        else if (event.key === "ArrowUp") scene.panBy(0, -step);
        else if (event.key === "ArrowDown") scene.panBy(0, step);
        else if (event.key === "+" || event.key === "=") scene.zoomBy(0.7);
        else if (event.key === "-") scene.zoomBy(1 / 0.7);
        else if (event.key === "0") scene.flyTo(null, true);
        else return;
        event.preventDefault();
      }}
    >
      <div
        ref={labelsRef}
        aria-hidden="true"
        className="atlas-labels pointer-events-none absolute inset-0 overflow-hidden"
      />
      <div
        ref={tipRef}
        hidden
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 max-w-64 rounded-sm border border-border bg-surface px-2 py-1 text-xs text-foreground shadow-sm"
      />
    </div>
  );
}

export function AtlasLens({
  t,
  active,
  onOpenTopic,
  onOpenNote,
  onState,
  read,
  frame
}: AtlasLensProps) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const fallback = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<AtlasScene | null>(null);
  // The read's answer, kept with the attempt it answers: a new attempt is "loading" until its own.
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ attempt: number; load: Load } | null>(null);
  const load: Load = answer?.attempt === attempt ? answer.load : { status: "loading" };
  const pending = load.status === "loading";
  const [mode, setMode] = useState<AtlasMode>(() => frame?.mode ?? storedMode());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hover, setHover] = useState<{
    topic: TopicsAtlasTopic | null;
    note: TopicsAtlasNote | null;
  }>({ topic: null, note: null });
  const reduced = useReducedMotion();

  // A hidden lens reads nothing; shown again it keeps the map it has.
  useEffect(() => {
    if (!active || !pending) return undefined;
    let live = true;
    (read ?? (() => window.app.topics.atlas()))()
      .then((atlas) => {
        if (live)
          setAnswer({ attempt, load: atlas ? { status: "ready", atlas } : { status: "empty" } });
      })
      .catch(() => {
        if (live) setAnswer({ attempt, load: { status: "error", webgl: false } });
      });
    return () => {
      live = false;
    };
  }, [active, pending, attempt, read]);

  const panelState: PanelLoadState =
    load.status === "ready" ? "success" : load.status === "loading" ? "loading" : load.status;
  useEffect(() => {
    onState?.(panelState);
  }, [onState, panelState]);

  const atlas = load.status === "ready" ? load.atlas : null;
  const world = useMemo(() => (atlas ? buildWorld(atlas) : null), [atlas]);
  const index = useMemo(() => (atlas ? buildIndex(atlas) : null), [atlas]);
  const selected = (selectedId && index?.byId.get(selectedId)) || null;
  const full = useFullWindow(chartPhase(load.status === "ready" ? "ready" : load.status));

  const choose = useCallback(
    (topic: TopicsAtlasTopic | null) => {
      setSelectedId(topic?.id ?? null);
      sceneRef.current?.flyTo(topic, !reduced);
    },
    [reduced]
  );
  const changeMode = (next: string) => {
    if (next !== "flat" && next !== "relief") return;
    setMode(next);
    try {
      window.localStorage.setItem(modeKey, next);
    } catch {
      // The choice is a convenience of this device: without storage it lasts the visit.
    }
  };
  const failed = useCallback(
    () => setAnswer({ attempt, load: { status: "error", webgl: true } }),
    [attempt]
  );
  const openTopic = full.leave(onOpenTopic);
  const openNote = full.leave(onOpenNote);

  const totals = useMemo(() => {
    if (!atlas || !index) return null;
    return {
      notes: atlas.notes.length,
      fresh: atlas.notes.filter((note) => note.isNew).length,
      areas: index.areas.length,
      topics: atlas.topics.length - index.areas.length
    };
  }, [atlas, index]);
  const inks = useMemo(() => (root && atlas ? readInks(root) : null), [root, atlas]);
  const shown = hover.topic ?? selected;
  const path = useMemo(() => {
    if (!shown || !index) return [];
    const list: TopicsAtlasTopic[] = [];
    for (let at: TopicsAtlasTopic | undefined = shown; at;)
      at = (list.unshift(at), at.parentId ? index.byId.get(at.parentId) : undefined);
    return list;
  }, [shown, index]);

  return (
    <section
      ref={setRoot}
      data-surface={frame?.surface ?? surfaceId}
      data-state={panelState}
      aria-label={t("map.lens.atlas")}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <HeaderSlot from={root}>
        <ToggleGroup
          label={t("map.atlas.mode.label")}
          value={mode}
          disabled={load.status !== "ready"}
          onValueChange={changeMode}
        >
          <ToggleGroupItem value="flat">
            <Square aria-hidden="true" />
            {t("map.atlas.mode.flat")}
          </ToggleGroupItem>
          <ToggleGroupItem value="relief">
            <Mountain aria-hidden="true" />
            {t("map.atlas.mode.relief")}
          </ToggleGroupItem>
        </ToggleGroup>
      </HeaderSlot>
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={fallback}
        title={t("map.atlas.chart.label")}
        className="@container"
        onEscape={() => (selectedId ? (choose(null), true) : false)}
      >
        <div
          ref={fallback}
          tabIndex={-1}
          className="grid min-h-0 min-w-0 flex-1 gap-4 outline-none @3xl:grid-cols-[minmax(0,1fr)_17rem]"
        >
          <div className="relative flex min-h-[22rem] min-w-0 flex-col rounded-lg border border-border bg-surface p-2">
            {full.corner ? (
              <div className={fullWindowCorner}>
                <FullWindowButton t={t} {...full.button} />
              </div>
            ) : null}
            {atlas && world && index ? (
              <>
                <AtlasCanvas
                  t={t}
                  atlas={atlas}
                  world={world}
                  index={index}
                  mode={mode}
                  selected={selected}
                  sceneRef={sceneRef}
                  onHover={setHover}
                  onPick={(pick) => (pick.note ? openNote(pick.note.id) : choose(pick.topic))}
                  onOpenTopic={openTopic}
                  onFailed={failed}
                />
                <div className="absolute bottom-3 left-3 flex flex-col gap-1">
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.zoomIn")}
                    title={t("map.atlas.zoomIn")}
                    onClick={() => sceneRef.current?.zoomBy(0.7)}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.zoomOut")}
                    title={t("map.atlas.zoomOut")}
                    onClick={() => sceneRef.current?.zoomBy(1 / 0.7)}
                  >
                    <Minus aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.whole")}
                    title={t("map.atlas.whole")}
                    onClick={() => choose(null)}
                  >
                    <ScanSearch aria-hidden="true" />
                  </Button>
                </div>
              </>
            ) : (
              <div
                role={load.status === "error" ? "alert" : "status"}
                className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
              >
                {load.status === "loading" ? (
                  <p className="m-0 text-sm text-muted-foreground">{t("map.atlas.loading")}</p>
                ) : load.status === "empty" ? (
                  <>
                    <h2 className="m-0 font-reading text-lg font-semibold text-foreground">
                      {t("map.atlas.empty.title")}
                    </h2>
                    <p className="m-0 text-sm text-muted-foreground">{t("map.atlas.empty.body")}</p>
                  </>
                ) : (
                  <>
                    <h2 className="m-0 font-reading text-lg font-semibold text-foreground">
                      {t("map.atlas.error.title")}
                    </h2>
                    {load.status === "error" && load.webgl ? (
                      <p className="m-0 text-sm text-muted-foreground">
                        {t("map.atlas.error.webgl")}
                      </p>
                    ) : null}
                    <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
                      {t("map.atlas.error.retry")}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
          {atlas && index && totals ? (
            <aside className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface p-4">
              <div>
                <p className="m-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("map.atlas.library")}
                </p>
                <p className="m-0 mt-1 font-reading text-lg font-semibold text-foreground">
                  {plural(t, "areas", totals.areas)}
                  {totals.topics > 0 ? `, ${plural(t, "topics", totals.topics)}` : ""}
                </p>
                <p className="m-0 text-sm text-muted-foreground">
                  {plural(t, "notes", totals.notes)}
                  {totals.fresh > 0 ? ` · ${plural(t, "newNotes", totals.fresh)}` : ""}
                </p>
              </div>
              <div
                aria-live="polite"
                className="min-h-[4.5rem] rounded-md border border-border p-2 text-sm"
              >
                {shown ? (
                  <>
                    <p className="m-0 text-xs text-muted-foreground">
                      {path
                        .slice(0, -1)
                        .map((topic) => topic.title ?? "")
                        .join(" › ")}
                    </p>
                    <p className="m-0 font-semibold text-foreground">{shown.title}</p>
                    <p className="m-0 text-xs text-muted-foreground">
                      {plural(t, "notes", shown.notes)}
                      {shown.newNotes > 0 ? ` · ${plural(t, "newNotes", shown.newNotes)}` : ""}
                    </p>
                    {selected && selected.id === shown.id ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openTopic(selected.id)}
                        >
                          {t("map.atlas.openTopic")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("map.atlas.clear")}
                          title={t("map.atlas.clear")}
                          onClick={() => choose(null)}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="m-0 text-xs text-muted-foreground">{t("map.atlas.hint")}</p>
                )}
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
                      <button
                        type="button"
                        aria-pressed={selectedId === area.id}
                        onClick={() => choose(selectedId === area.id ? null : area)}
                        className="focus-ring flex w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-left text-sm text-foreground hover:bg-surface-hover aria-pressed:bg-surface-hover"
                      >
                        <span
                          aria-hidden="true"
                          className="size-2.5 shrink-0 rounded-full"
                          style={
                            inks
                              ? { background: rgbToHex(landColour(inks, area.hue, 1, 0)) }
                              : undefined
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
              <p className="m-0 border-t border-border pt-3 text-xs text-muted-foreground">
                {t("map.atlas.legend")}
              </p>
              <p className="m-0 text-xs text-muted-foreground">{t("map.atlas.changes")}</p>
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => setAttempt((value) => value + 1)}
              >
                <RefreshCw aria-hidden="true" />
                {t("map.atlas.refresh")}
              </Button>
            </aside>
          ) : null}
        </div>
      </FullWindow>
    </section>
  );
}
