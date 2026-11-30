import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react";
import { createPortal } from "react-dom";
import { Minus, Mountain, Plus, ScanSearch, Search, Square } from "lucide-react";
import type { ObjectNeighborhood, TopicPage } from "@app/domain";
import type { Translator } from "@app/i18n";

import type {
  TopicsAtlas,
  TopicsAtlasAnswer,
  TopicsAtlasNote,
  TopicsAtlasTopic
} from "../../../../../shared/ipc-topics-atlas";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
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
import { keyboardRing } from "../../../../lib/keyboard-ring";
import type { PanelLoadState } from "../../../PanelFrame";
import {
  buildIndex,
  buildWorld,
  hexToRgb,
  placeLabels,
  rgbToHex,
  type AtlasIndex,
  type AtlasInks,
  type AtlasWorld,
  type LabelBox
} from "./atlas-model";
import { AtlasCells, type AtlasCellsHandle, type AtlasViewport, type CellPin } from "./AtlasCells";
import { buildCells, type AtlasLevel } from "./atlas-cells";
import { CellsPanel, LibraryPanel, NotePanel, plural, TopicPanel, type Read } from "./atlas-panel";
import { createAtlasScene, type AtlasLink, type AtlasMode, type AtlasScene } from "./atlas-scene";
import {
  noteRelationRows,
  topicNeighbours,
  type AtlasSelection,
  type NoteRelationRow
} from "./atlas-selection";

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
  /** The same for a chosen note's relations (`objects.neighborhood`) and a chosen topic's page. */
  readNeighborhood?: (noteId: string) => Promise<ObjectNeighborhood | null>;
  readPage?: (topicId: string) => Promise<TopicPage | null>;
  /** The screens tool: the surface id, the mode the lens opens in and what is chosen at first. */
  frame?: { surface?: string; mode?: AtlasMode; selection?: AtlasSelection };
  /** The topic open beside the Map, if one is: the flat map says "you are here" on it. */
  currentTopicId?: string | null;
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
    ink: palette.topicInk.map(hexToRgb),
    stance: Object.fromEntries(
      Object.entries(palette.stance).map(([stance, colour]) => [stance, hexToRgb(colour)])
    ),
    quiet: hexToRgb(palette.labelMuted)
  };
}

/** The flat map's marks (design record §5.4): a new note's cell, an area's and a topic's border. */
function readMarks(element: Element, inks: AtlasInks) {
  const style = tokens(element);
  const token = (name: string, fallback: string) => {
    const value = style.getPropertyValue(name).trim().toLowerCase();
    return /^#[0-9a-f]{6}$/u.test(value) ? value : fallback;
  };
  return {
    fresh: token("--viz-seq-4", rgbToHex(inks.accent)),
    border: token("--text-secondary", rgbToHex(inks.quiet)),
    hairline: token("--border-strong", rgbToHex(inks.quiet)),
    halo: token("--surface-soft", rgbToHex(inks.canvas))
  };
}

const noLinks: readonly AtlasLink[] = [];
const noPins: readonly AtlasPin[] = [];
const noCellPins: readonly CellPin[] = [];

const labelBase = "absolute left-0 top-0 whitespace-nowrap text-xs text-foreground";
const areaLabel = `${labelBase} font-reading font-semibold uppercase tracking-widest`;
const topicLabel = `${labelBase} font-medium`;

interface CanvasProps {
  t: Translator;
  atlas: TopicsAtlas;
  world: AtlasWorld;
  index: AtlasIndex;
  mode: AtlasMode;
  /** The lens is on this drawing (the flat map is the other). */
  shown: boolean;
  /** The territory outlined: the chosen topic, or the chosen note's own. */
  selected: TopicsAtlasTopic | null;
  /** The arcs of the selection and the names it pins on the map. */
  links: readonly AtlasLink[];
  pins: readonly AtlasPin[];
  sceneRef: RefObject<AtlasScene | null>;
  onPick: (pick: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
  onOpen: (pick: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
  onFailed: () => void;
}

/** A name the selection pins on the map: the chosen note's, and its related notes'. */
export interface AtlasPin {
  id: string;
  x: number;
  y: number;
  text: string;
  kind: "focus" | "related";
}

const pinBase = "absolute left-0 top-0 whitespace-nowrap text-xs";
const focusPin = `${pinBase} rounded-sm border border-accent bg-surface px-1.5 font-semibold text-foreground`;
const relatedPin = `${pinBase} font-medium text-foreground`;
const focusRing = "absolute left-0 top-0 size-3.5 rounded-full border-2 border-accent";

/** The drawing: the WebGL canvas, the names over it and the pointer's reading of it. */
function AtlasCanvas(props: CanvasProps) {
  const { atlas, world, index, mode, selected, links, pins, sceneRef } = props;
  const replace = useRef<(() => void) | null>(null);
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
    canvas.className = "absolute inset-0 block h-full w-full touch-none";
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
    // The selection's own names: the chosen note in a chip beside its ring, then its related
    // notes. They are placed before the territories' names and are rebuilt when they change.
    const pinLayer = document.createElement("div");
    layer.appendChild(pinLayer);
    let pinned: { pin: AtlasPin; element: HTMLSpanElement; width: number }[] = [];
    let pinnedFor: readonly AtlasPin[] | null = null;
    const ring = document.createElement("span");
    ring.className = focusRing;
    // The notes' own names, drawn while Shift is held.
    const noteLayer = document.createElement("div");
    layer.appendChild(noteLayer);
    const noteNames = new Map<string, { element: HTMLSpanElement; width: number }>();
    let namesAll = false;
    const place = () => {
      const { unitsPerPixel } = scene.view();
      const boxes: LabelBox[] = [];
      const wanted = latest.current.pins;
      if (wanted !== pinnedFor) {
        pinnedFor = wanted;
        pinLayer.replaceChildren();
        pinned = wanted.map((pin) => {
          const element = document.createElement("span");
          element.textContent = pin.text;
          element.className = pin.kind === "focus" ? focusPin : relatedPin;
          if (pin.kind === "related") element.style.textShadow = halo;
          element.style.visibility = "hidden";
          pinLayer.appendChild(element);
          return { pin, element, width: element.offsetWidth + 4 };
        });
        if (wanted.some((pin) => pin.kind === "focus")) pinLayer.appendChild(ring);
      }
      const pinAt = new Map<string, { x: number; y: number }>();
      for (const { pin, width } of pinned) {
        const at = scene.project(pin.x, pin.y);
        if (!at) continue;
        pinAt.set(pin.id, at);
        // The name stands to the right of its dot.
        boxes.push({ id: `pin:${pin.id}`, x: at.x + 12 + width / 2, y: at.y, width, height: 18 });
      }
      // Shift held: every note on screen is asked a name, after the selection's own and before
      // the territories' (as many as find a place).
      const noteBoxes: LabelBox[] = [];
      if (namesAll) {
        let asked = 0;
        for (const note of atlas.notes) {
          if (pinAt.has(note.id)) continue;
          const at = scene.project(note.x, note.y);
          if (
            !at ||
            at.x < 0 ||
            at.y < 0 ||
            at.x > canvas.clientWidth ||
            at.y > canvas.clientHeight
          )
            continue;
          let label = noteNames.get(note.id);
          if (!label) {
            const element = document.createElement("span");
            element.textContent =
              note.title.length > 28 ? `${note.title.slice(0, 27)}…` : note.title;
            element.className = relatedPin;
            element.style.textShadow = halo;
            element.style.visibility = "hidden";
            noteLayer.appendChild(element);
            label = { element, width: element.offsetWidth + 4 };
            noteNames.set(note.id, label);
          }
          noteBoxes.push({
            id: `note:${note.id}`,
            x: at.x + 10 + label.width / 2,
            y: at.y,
            width: label.width,
            height: 16,
            beside: { x: at.x, y: at.y, gap: 10 }
          });
          asked += 1;
          // A crowded view is asked the first of its notes only: the rest would find no place.
          if (asked >= 900) break;
        }
      }
      const deeper: LabelBox[] = [];
      for (const topic of ordered) {
        const reach = (topic.reach * world.scale) / unitsPerPixel;
        // An area is always named; a deeper topic once its land can hold most of its name (a rough
        // width first, so a far topic costs no element).
        if (topic.depth > 1 && reach * 2.4 < (topic.title ?? "").length * 5) continue;
        const width = labelOf(topic).width;
        if (topic.depth > 1 && reach * 2.4 < width) continue;
        const at = scene.project(topic.anchor[0], topic.anchor[1]);
        if (!at) continue;
        (topic.depth === 1 ? boxes : deeper).push({
          id: topic.id,
          x: at.x,
          y: at.y,
          width,
          height: 18
        });
      }
      // The selection's names, the areas', then (Shift held) every note's, then the topics'.
      const shown = placeLabels(
        [...boxes, ...noteBoxes, ...deeper],
        { width: canvas.clientWidth, height: canvas.clientHeight },
        namesAll ? 3 : 6
      );
      for (const [id, label] of elements) {
        const box = shown.get(id);
        label.element.style.visibility = box ? "visible" : "hidden";
        if (box)
          label.element.style.transform = `translate(${Math.round(box.x - (box.width - 4) / 2)}px, ${Math.round(box.y - 9)}px)`;
      }
      for (const [id, label] of noteNames) {
        const box = namesAll ? shown.get(`note:${id}`) : undefined;
        label.element.style.visibility = box ? "visible" : "hidden";
        if (box)
          label.element.style.transform = `translate(${Math.round(box.x - (box.width - 4) / 2)}px, ${Math.round(box.y - 9)}px)`;
      }
      for (const { pin, element } of pinned) {
        const box = shown.get(`pin:${pin.id}`);
        // The chosen note's own name is always drawn, whatever it covers.
        const point = pinAt.get(pin.id);
        const drawn = box ?? (pin.kind === "focus" && point ? { x: point.x + 12, width: 4 } : null);
        element.style.visibility = drawn && point ? "visible" : "hidden";
        if (drawn && point)
          element.style.transform = `translate(${Math.round(box ? box.x - (box.width - 4) / 2 : drawn.x)}px, ${Math.round(point.y - 9)}px)`;
        if (pin.kind === "focus") {
          ring.style.visibility = point ? "visible" : "hidden";
          if (point)
            ring.style.transform = `translate(${Math.round(point.x - 7)}px, ${Math.round(point.y - 7)}px)`;
        }
      }
    };
    replace.current = place;
    scene.onView(place);
    // Widths read before the fonts arrived are read again with them.
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      for (const label of elements.values()) label.width = label.element.offsetWidth + 4;
      place();
    });

    const reading = (event: PointerEvent | MouseEvent) => {
      const bounds = canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      // A note is read where its dot is drawn, with a few px of grace around it; the territory is
      // the land under the pointer.
      const dot = scene.noteAt(x, y, 6);
      const point = scene.pick(x, y);
      return {
        topic: point ? index.topicAt(point.x, point.y) : null,
        note: dot === null ? null : (atlas.notes[dot] ?? null),
        x,
        y
      };
    };
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) return;
      const read = reading(event);
      canvas.style.cursor = read.note || read.topic ? "pointer" : "grab";
      // What the pointer is on, for a test to read: a note's dot, a territory, or the sea.
      host.dataset.atlasHover = read.note ? "note" : read.topic ? "topic" : "";
      const tip = tipRef.current;
      if (tip) {
        const words = read.note?.title ?? read.topic?.title ?? "";
        tip.hidden = words === "";
        tip.textContent = words;
        tip.style.transform = `translate(${Math.round(read.x + 14)}px, ${Math.round(read.y + 14)}px)`;
      }
    };
    const onLeave = () => {
      host.dataset.atlasHover = "";
      if (tipRef.current) tipRef.current.hidden = true;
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
      latest.current.onOpen({ topic: read.topic, note: read.note });
    };
    const onShift = (event: KeyboardEvent) => {
      if (event.key !== "Shift" || host.clientWidth === 0) return;
      const held = event.type === "keydown";
      if (held === namesAll) return;
      namesAll = held;
      place();
    };
    const onWindowBlur = () => {
      if (!namesAll) return;
      namesAll = false;
      place();
    };
    window.addEventListener("keydown", onShift);
    window.addEventListener("keyup", onShift);
    window.addEventListener("blur", onWindowBlur);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("dblclick", onDouble);
    return () => {
      window.removeEventListener("keydown", onShift);
      window.removeEventListener("keyup", onShift);
      window.removeEventListener("blur", onWindowBlur);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("dblclick", onDouble);
      sceneRef.current = null;
      replace.current = null;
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

  useEffect(() => {
    sceneRef.current?.links(links, true);
    replace.current?.();
  }, [links, pins, sceneRef, atlas, theme]);

  return (
    <div
      className="focus-ring-keys relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md"
      ref={hostRef}
      onFocus={keyboardRing.onFocus}
      onBlur={keyboardRing.onBlur}
      onPointerDown={keyboardRing.onPointerDown}
      data-atlas-drawing=""
      {...(props.shown ? { "data-full-window-first": "" } : {})}
      role="group"
      tabIndex={0}
      aria-label={props.t("map.atlas.chart.label")}
      onKeyDown={(event) => {
        // The arrows move the map, + and - zoom, 0 shows it whole (the pointer's moves, by key).
        keyboardRing.onKeyDown(event);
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

/** An answer kept with the question it answers: another question is "loading" until its own. */
function useKeyed<T>(key: string | null, ask: (() => Promise<T>) | null): Read<T> | null {
  const [got, setGot] = useState<{ key: string; read: Read<T> } | null>(null);
  const pending = key !== null && got?.key !== key;
  useEffect(() => {
    if (key === null || !pending || !ask) return undefined;
    let live = true;
    ask()
      .then((value) => {
        if (live) setGot({ key, read: { status: "ready", value } });
      })
      .catch(() => {
        if (live) setGot({ key, read: { status: "error" } });
      });
    return () => {
      live = false;
    };
  }, [key, pending, ask]);
  if (key === null) return null;
  return got?.key === key ? got.read : { status: "loading" };
}

export function AtlasLens({
  t,
  active,
  onOpenTopic,
  onOpenNote,
  onState,
  read,
  readNeighborhood,
  readPage,
  frame,
  currentTopicId = null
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
  const [selection, setSelection] = useState<AtlasSelection | null>(frame?.selection ?? null);
  const [query, setQuery] = useState("");
  const reduced = useReducedMotion();
  const searchId = useId();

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
  const full = useFullWindow(chartPhase(load.status === "ready" ? "ready" : load.status));

  // What is chosen, as the map knows it: a selection the map no longer holds is none.
  const chosenNote = (selection?.kind === "note" && index?.notes.get(selection.id)) || null;
  const chosenTopic = (selection?.kind === "topic" && index?.byId.get(selection.id)) || null;
  const outlined = chosenTopic ?? (chosenNote && index?.byId.get(chosenNote.topicId)) ?? null;

  // The chosen note's relations and the chosen topic's page: read once per choice.
  const noteId = chosenNote?.id ?? null;
  const topicId = chosenTopic?.id ?? null;
  const askNeighborhood = useMemo(
    () =>
      noteId === null
        ? null
        : () =>
            readNeighborhood
              ? readNeighborhood(noteId)
              : window.app.objects.neighborhood({ objectId: noteId, depth: 1 }),
    [noteId, readNeighborhood]
  );
  const askPage = useMemo(
    () =>
      topicId === null
        ? null
        : () => (readPage ? readPage(topicId) : window.app.topics.page({ id: topicId })),
    [topicId, readPage]
  );
  const neighborhood = useKeyed(noteId, askNeighborhood);
  const page = useKeyed(topicId, askPage);
  const relations = useMemo((): Read<NoteRelationRow[]> | null => {
    if (!neighborhood || !index) return null;
    if (neighborhood.status !== "ready") return neighborhood;
    return {
      status: "ready",
      value: neighborhood.value ? noteRelationRows(neighborhood.value, index) : []
    };
  }, [neighborhood, index]);

  // The tokens are read again when the theme changes: both drawings and the panel's swatches follow.
  const theme = useThemeTick();
  const inks = useMemo(
    () => (root && atlas ? readInks(root) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [root, atlas, theme]
  );
  const marks = useMemo(() => (root && inks ? readMarks(root, inks) : null), [root, inks]);
  const cells = useMemo(() => (atlas && index ? buildCells(atlas, index) : null), [atlas, index]);
  const flat = mode === "flat";
  const { links, pins } = useMemo((): { links: AtlasLink[]; pins: CellPin[] } => {
    if (!index || !inks || !cells) return { links: [], pins: [] };
    // Where a note and a topic are on the drawing in view: a cell on the flat map, a place on the relief.
    const noteAt = (note: TopicsAtlasNote): readonly [number, number] => {
      const cell = flat ? cells.byNote.get(note.id) : undefined;
      return cell ? [cell.x, cell.y] : [note.x, note.y];
    };
    const topicAt = (topic: TopicsAtlasTopic): readonly [number, number] => {
      const anchor = flat ? cells.anchors.get(topic.id) : undefined;
      return anchor ? [anchor.x, anchor.y] : topic.anchor;
    };
    const here = (flat && currentTopicId && index.byId.get(currentTopicId)) || null;
    const herePins: CellPin[] = here
      ? [
          {
            id: here.id,
            x: topicAt(here)[0],
            y: topicAt(here)[1],
            text: t("map.atlas.here"),
            kind: "here"
          }
        ]
      : [];
    if (chosenNote) {
      const rows = relations?.status === "ready" ? relations.value : [];
      const shown = rows.flatMap((row) => {
        const other = index.notes.get(row.noteId);
        return other ? [{ row, other }] : [];
      });
      const [x, y] = noteAt(chosenNote);
      return {
        links: shown.map(({ row, other }) => ({
          from: [x, y] as const,
          to: noteAt(other),
          colour: inks.stance[row.stance] ?? inks.quiet
        })),
        pins: [
          { id: chosenNote.id, x, y, text: chosenNote.title, kind: "focus" },
          ...shown.map(({ other }): CellPin => ({
            id: other.id,
            x: noteAt(other)[0],
            y: noteAt(other)[1],
            text: other.title,
            kind: "related"
          })),
          ...herePins
        ]
      };
    }
    if (chosenTopic && page?.status === "ready" && page.value) {
      // A topic's arcs carry no kind: they are the selection's own colour, and each neighbour is named.
      const neighbours = topicNeighbours(page.value, index);
      return {
        links: neighbours.map((neighbour) => ({
          from: topicAt(chosenTopic),
          to: topicAt(neighbour.topic),
          colour: inks.accent
        })),
        pins: [
          ...neighbours.map(({ topic }): CellPin => ({
            id: topic.id,
            x: topicAt(topic)[0],
            y: topicAt(topic)[1],
            text: topic.title ?? "",
            kind: "related"
          })),
          ...herePins
        ]
      };
    }
    return { links: [], pins: herePins };
  }, [index, inks, cells, flat, currentTopicId, t, chosenNote, chosenTopic, relations, page]);
  // The relief pins no "you are here": its own names are the selection's.
  const reliefPins = useMemo(
    () => pins.filter((pin): pin is AtlasPin => pin.kind !== "here"),
    [pins]
  );

  const cellsHandle = useRef<AtlasCellsHandle | null>(null);
  const viewport = useCallback(
    (): AtlasViewport | null => (flat ? cellsHandle.current : sceneRef.current),
    [flat]
  );
  const [level, setLevel] = useState<AtlasLevel>(1);
  // A drawing is built the first time its mode is shown, and then kept with its own view.
  const [built, setBuilt] = useState({ flat, relief: !flat });
  if (!built[mode]) setBuilt({ ...built, [mode]: true });
  const chooseTopic = useCallback(
    (topic: TopicsAtlasTopic) => {
      setSelection({ kind: "topic", id: topic.id });
      viewport()?.flyTo(topic, !reduced);
    },
    [reduced, viewport]
  );
  const chooseNote = useCallback(
    (id: string) => {
      const note = index?.notes.get(id);
      if (!note || !atlas) return;
      setSelection({ kind: "note", id });
      // Near enough to read the notes around it: a third of the map across.
      const cell = flat ? cells?.byNote.get(id) : undefined;
      viewport()?.flyToPoint(cell?.x ?? note.x, cell?.y ?? note.y, atlas.frame[2] * 0.34, !reduced);
    },
    [index, atlas, cells, flat, reduced, viewport]
  );
  const clear = useCallback(() => {
    setSelection(null);
    viewport()?.flyTo(null, !reduced);
  }, [reduced, viewport]);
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
  // The search: a topic's name typed whole (or picked from the list) chooses it.
  const named = useMemo(
    () => (atlas ? atlas.topics.filter((topic) => (topic.title ?? "").trim() !== "") : []),
    [atlas]
  );
  const search = (value: string) => {
    setQuery(value);
    const wanted = value.trim().toLocaleLowerCase();
    if (wanted === "") return;
    const found = named.find((topic) => (topic.title ?? "").toLocaleLowerCase() === wanted);
    if (found) {
      chooseTopic(found);
      setQuery("");
    }
  };

  const pick = (picked: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) =>
    picked.note
      ? chooseNote(picked.note.id)
      : picked.topic
        ? chooseTopic(picked.topic)
        : setSelection(null);
  const open = (picked: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) =>
    picked.note ? openNote(picked.note.id) : picked.topic ? openTopic(picked.topic.id) : undefined;
  // The headline names the area that grew most this week; a week with no arrival says the size.
  const headline = useMemo(() => {
    if (!index || !totals) return "";
    const grew = [...index.areas].sort((a, b) => b.newNotes - a.newNotes)[0];
    if (grew && grew.newNotes > 0 && totals.fresh > grew.newNotes)
      return t("map.atlas.headline.grew", {
        values: {
          area: grew.title ?? "",
          count: grew.newNotes.toLocaleString(),
          total: totals.fresh.toLocaleString()
        }
      });
    return t("map.atlas.headline.plain", {
      values: { notes: plural(t, "notes", totals.notes), areas: plural(t, "areas", totals.areas) }
    });
  }, [index, totals, t]);

  return (
    <section
      ref={setRoot}
      data-surface={frame?.surface ?? surfaceId}
      data-state={panelState}
      aria-label={t("map.lens.atlas")}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <HeaderSlot from={root}>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <div className="relative w-56">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              list={searchId}
              value={query}
              disabled={load.status !== "ready"}
              aria-label={t("map.atlas.search.label")}
              placeholder={t("map.atlas.search.placeholder")}
              className="pl-8"
              onChange={(event) => search(event.target.value)}
            />
            <datalist id={searchId}>
              {named.map((topic) => (
                <option key={topic.id} value={topic.title ?? ""} />
              ))}
            </datalist>
          </div>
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
        </div>
      </HeaderSlot>
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={fallback}
        title={t("map.atlas.chart.label")}
        className="@container"
        onEscape={() => (selection ? (clear(), true) : false)}
      >
        <div
          ref={fallback}
          tabIndex={-1}
          className="grid min-h-0 min-w-0 flex-1 gap-4 outline-none @3xl:grid-cols-[minmax(0,1fr)_18rem]"
        >
          <div className="relative flex min-h-[22rem] min-w-0 flex-col rounded-lg border border-border bg-surface p-2">
            {full.corner ? (
              <div className={fullWindowCorner}>
                <FullWindowButton t={t} {...full.button} />
              </div>
            ) : null}
            {atlas && world && index && cells && inks && marks && totals ? (
              <>
                <header className="px-2 pb-2 pt-1 pr-12">
                  <p className="m-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t(flat ? "map.atlas.kicker.cells" : "map.atlas.kicker.relief", {
                      values: {
                        notes: plural(t, "notes", totals.notes),
                        areas: plural(t, "areas", totals.areas)
                      }
                    })}
                  </p>
                  <h2 className="m-0 mt-1 font-reading text-lg font-semibold text-foreground [text-wrap:balance]">
                    {headline}
                  </h2>
                </header>
                {built.relief ? (
                  <div
                    hidden={flat}
                    className={flat ? undefined : "flex min-h-0 min-w-0 flex-1 flex-col"}
                  >
                    <AtlasCanvas
                      t={t}
                      atlas={atlas}
                      world={world}
                      index={index}
                      mode="relief"
                      shown={!flat}
                      selected={outlined}
                      links={flat ? noLinks : links}
                      pins={flat ? noPins : reliefPins}
                      sceneRef={sceneRef}
                      onPick={pick}
                      onOpen={open}
                      onFailed={failed}
                    />
                  </div>
                ) : null}
                {built.flat ? (
                  <div
                    hidden={!flat}
                    className={flat ? "flex min-h-0 min-w-0 flex-1 flex-col" : undefined}
                  >
                    <AtlasCells
                      t={t}
                      atlas={atlas}
                      index={index}
                      cells={cells}
                      inks={inks}
                      marks={marks}
                      hidden={!flat}
                      selected={outlined}
                      links={flat ? links : noLinks}
                      pins={flat ? pins : noCellPins}
                      handleRef={cellsHandle}
                      onLevel={setLevel}
                      onPick={pick}
                      onOpen={open}
                    />
                  </div>
                ) : null}
                <div className="absolute bottom-3 left-3 flex flex-col gap-1">
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.zoomIn")}
                    title={t("map.atlas.zoomIn")}
                    onClick={() => viewport()?.zoomBy(0.7)}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.zoomOut")}
                    title={t("map.atlas.zoomOut")}
                    onClick={() => viewport()?.zoomBy(1 / 0.7)}
                  >
                    <Minus aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("map.atlas.whole")}
                    title={t("map.atlas.whole")}
                    onClick={() => viewport()?.flyTo(null, !reduced)}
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
            <aside
              aria-live="polite"
              className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface p-4"
            >
              {chosenNote && relations ? (
                <NotePanel
                  t={t}
                  index={index}
                  note={chosenNote}
                  relations={relations}
                  onNote={chooseNote}
                  onTopic={chooseTopic}
                  onOpen={() => openNote(chosenNote.id)}
                  onClear={clear}
                />
              ) : chosenTopic && page ? (
                <TopicPanel
                  t={t}
                  index={index}
                  inks={inks}
                  topic={chosenTopic}
                  page={page}
                  onNote={chooseNote}
                  onTopic={chooseTopic}
                  onOpen={() => openTopic(chosenTopic.id)}
                  onClear={clear}
                />
              ) : flat ? (
                <CellsPanel
                  t={t}
                  index={index}
                  inks={inks}
                  marks={marks}
                  totals={totals}
                  level={level}
                  onLevel={(next) => cellsHandle.current?.toLevel(next)}
                  onTopic={chooseTopic}
                  onRefresh={() => setAttempt((value) => value + 1)}
                />
              ) : (
                <LibraryPanel
                  t={t}
                  index={index}
                  inks={inks}
                  totals={totals}
                  onTopic={chooseTopic}
                  onRefresh={() => setAttempt((value) => value + 1)}
                />
              )}
            </aside>
          ) : null}
        </div>
      </FullWindow>
    </section>
  );
}
