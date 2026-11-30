import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Translator } from "@app/i18n";

import type {
  TopicsAtlas,
  TopicsAtlasNote,
  TopicsAtlasTopic
} from "../../../../../shared/ipc-topics-atlas";
import { useReducedMotion } from "../../../../components/viz/motion";
import { keyboardRing } from "../../../../lib/keyboard-ring";
import {
  levelOf,
  noteLevelPitch,
  pitchOf,
  type AtlasCell,
  type AtlasCells as Cells,
  type AtlasLevel,
  type CellEdge
} from "./atlas-cells";
import {
  landColour,
  mix,
  placeLabels,
  rgbToHex,
  type AtlasIndex,
  type AtlasInks,
  type LabelBox
} from "./atlas-model";
import type { AtlasLink } from "./atlas-scene";

/**
 * The Atlas laid flat (F7; the F6 preview's drawing, design record §5.4): one hexagonal cell per
 * note on a 2D canvas, the areas' and topics' borders, their names over it, and a map's moves (drag,
 * wheel, the keyboard). The scale has four steps; each names one level more.
 */

/** What the lens asks of either drawing: the flat cells or the relief. */
export interface AtlasViewport {
  /** Shows a territory, or the whole map for null. */
  flyTo(topic: TopicsAtlasTopic | null, animate: boolean): void;
  /** Shows a map point, `span` map units across. */
  flyToPoint(x: number, y: number, span: number, animate: boolean): void;
  zoomBy(factor: number): void;
  panBy(right: number, down: number): void;
}

export interface AtlasCellsHandle extends AtlasViewport {
  toLevel(level: AtlasLevel): void;
}

/** A name the selection pins on the map (shared with the relief's drawing). */
export interface CellPin {
  id: string;
  x: number;
  y: number;
  text: string;
  kind: "focus" | "related" | "here";
}

export interface AtlasCellsProps {
  t: Translator;
  atlas: TopicsAtlas;
  index: AtlasIndex;
  cells: Cells;
  inks: AtlasInks;
  /** The colour of a new note's cell and of a border, read from the tokens by the lens. */
  marks: { fresh: string; border: string; hairline: string; halo: string };
  /** The lens is on its other drawing: nothing is drawn or measured. */
  hidden: boolean;
  selected: TopicsAtlasTopic | null;
  links: readonly AtlasLink[];
  pins: readonly CellPin[];
  handleRef: RefObject<AtlasCellsHandle | null>;
  onLevel: (level: AtlasLevel) => void;
  onPick: (pick: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
  onOpen: (pick: { topic: TopicsAtlasTopic | null; note: TopicsAtlasNote | null }) => void;
}

const labelBase = "absolute left-0 top-0 whitespace-nowrap text-xs";
const classes = {
  area: `${labelBase} font-reading font-semibold uppercase tracking-widest text-foreground`,
  topic: `${labelBase} font-medium text-foreground`,
  note: `${labelBase} text-foreground`,
  related: `${labelBase} font-medium text-foreground`,
  focus: `${labelBase} rounded-sm border border-accent bg-surface px-1.5 font-semibold text-foreground`,
  here: `${labelBase} rounded-sm border border-accent bg-surface px-1.5 font-medium text-accent`
} as const;
type LabelKind = keyof typeof classes;

const SQRT3 = Math.sqrt(3);
const padding = 28;

export function AtlasCells(props: AtlasCellsProps) {
  const { atlas, index, cells, inks, marks, hidden, selected, links, pins, handleRef } = props;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const labelsRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const redraw = useRef<(() => void) | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const layer = labelsRef.current;
    if (!host || !layer) return undefined;
    const canvas = document.createElement("canvas");
    // Out of the flow: the canvas takes its host's size and never gives it one.
    canvas.className = "absolute inset-0 block h-full w-full touch-none";
    canvas.setAttribute("aria-hidden", "true");
    host.prepend(canvas);
    const context = canvas.getContext("2d");
    if (!context) {
      canvas.remove();
      return undefined;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    // The view: `k` px per map unit, and the map point at the canvas's centre.
    let width = 0;
    let height = 0;
    const view = { k: 1, x: 0, y: 0 };
    let fitted = true;
    let frame = 0;
    let tween: { from: number; duration: number; step: (t: number) => void } | null = null;
    let level: AtlasLevel | null = null;
    let namesAll = false;
    let drawnLinks: readonly AtlasLink[] | null = null;
    let grownFrom: number | null = null;

    const [bx0, by0, bx1, by1] = cells.bounds;
    const fit = () => ({
      k: Math.max(
        1e-6,
        Math.min((width - 2 * padding) / (bx1 - bx0), (height - 2 * padding) / (by1 - by0))
      ),
      x: (bx0 + bx1) / 2,
      y: (by0 + by1) / 2
    });
    const pitch = (k = view.k) => SQRT3 * cells.size * k;
    const toScreen = (x: number, y: number): [number, number] => [
      width / 2 + (x - view.x) * view.k,
      height / 2 + (y - view.y) * view.k
    ];
    const toMap = (px: number, py: number): [number, number] => [
      view.x + (px - width / 2) / view.k,
      view.y + (py - height / 2) / view.k
    ];
    const clamp = () => {
      const least = fit().k;
      // No nearer than a cell four times the size that names its note.
      view.k = Math.min(Math.max(view.k, least), (4 * noteLevelPitch) / (SQRT3 * cells.size));
      view.x = Math.min(bx1, Math.max(bx0, view.x));
      view.y = Math.min(by1, Math.max(by0, view.y));
      fitted = Math.abs(view.k - least) < 1e-9;
    };

    // Colours: an area's land in its hue, its topics a step lighter or darker by their order.
    const order = new Map<string, number>();
    const seen = new Map<string | null, number>();
    for (const topic of atlas.topics) {
      const rank = seen.get(topic.parentId) ?? 0;
      order.set(topic.id, rank);
      seen.set(topic.parentId, rank + 1);
    }
    const second = (topicId: string) => {
      let at = index.byId.get(topicId);
      while (at && at.depth > 2 && at.parentId) at = index.byId.get(at.parentId);
      return at;
    };
    const fills = new Map<string, AtlasCell[]>();
    for (const cell of cells.cells) {
      const area = index.byId.get(cell.areaId);
      const topic = second(cell.topicId);
      const colour = rgbToHex(
        mix(
          landColour(inks, area?.hue ?? 0, topic?.depth ?? 1, order.get(topic?.id ?? "") ?? 0),
          inks.canvas,
          0.32
        )
      );
      const list = fills.get(colour);
      if (list) list.push(cell);
      else fills.set(colour, [cell]);
    }
    const fresh = cells.cells.filter((cell) => cell.isNew);
    const ground = rgbToHex(inks.canvas);
    const halo = `0 0 2px ${ground}, 0 0 3px ${ground}, 0 0 5px ${ground}`;

    const hexPath = (list: readonly AtlasCell[], share = 1) => {
      context.beginPath();
      const [x0, y0] = toMap(-pitch(), -pitch());
      const [x1, y1] = toMap(width + pitch(), height + pitch());
      for (const cell of list) {
        if (cell.x < x0 || cell.x > x1 || cell.y < y0 || cell.y > y1) continue;
        const [cx, cy] = toScreen(cell.x, cell.y);
        for (let k = 0; k < 6; k += 1) {
          const corner = cells.corners[k]!;
          const px = cx + corner[0] * view.k * share;
          const py = cy + corner[1] * view.k * share;
          if (k === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        }
        context.closePath();
      }
    };
    const edgePath = (edges: readonly CellEdge[]) => {
      context.beginPath();
      for (const edge of edges) {
        const [ax, ay] = toScreen(edge[0], edge[1]);
        const [bx, by] = toScreen(edge[2], edge[3]);
        context.moveTo(ax, ay);
        context.lineTo(bx, by);
      }
    };
    const stroke = (edges: readonly CellEdge[], colour: string, lineWidth: number) => {
      edgePath(edges);
      context.strokeStyle = colour;
      context.lineWidth = lineWidth;
      context.stroke();
    };

    // Names: each element made once, measured in the page's fonts, placed after every draw.
    const elements = new Map<string, { element: HTMLSpanElement; width: number }>();
    const labelOf = (id: string, text: string, kind: LabelKind) => {
      let label = elements.get(id);
      if (!label) {
        const element = document.createElement("span");
        element.textContent = text;
        element.className = classes[kind];
        if (kind !== "focus" && kind !== "here") element.style.textShadow = halo;
        element.style.visibility = "hidden";
        layer.appendChild(element);
        label = { element, width: element.offsetWidth + 4 };
        elements.set(id, label);
      }
      return label;
    };
    const ring = document.createElement("span");
    ring.className = "absolute left-0 top-0 size-3.5 rounded-full border-2 border-accent";
    ring.style.visibility = "hidden";
    layer.appendChild(ring);
    const named = atlas.topics
      .filter((topic) => (topic.title ?? "").trim() !== "" && cells.anchors.has(topic.id))
      .sort((a, b) => a.depth - b.depth || b.notes - a.notes);
    let pinKeys = new Set<string>();

    const placeNames = (now: AtlasLevel) => {
      const boxes: LabelBox[] = [];
      const add = (
        id: string,
        text: string,
        kind: LabelKind,
        x: number,
        y: number,
        side: boolean
      ) => {
        const [px, py] = toScreen(x, y);
        if (px < -40 || py < -20 || px > width + 40 || py > height + 20) return;
        const label = labelOf(id, text, kind);
        // A name beside a mark stands to its right; a territory's name is centred on it.
        const centre = side ? px + 12 + label.width / 2 : px;
        boxes.push({
          id,
          x: centre,
          y: py,
          width: label.width,
          height: kind === "note" ? 16 : 18,
          ...(side && kind === "note" ? { beside: { x: px, y: py, gap: 12 } } : {})
        });
      };
      // The selection's own names come first, then "you are here", then the territories.
      const wanted = latest.current.pins;
      const keys = new Set(wanted.map((pin) => `pin:${pin.kind}:${pin.id}`));
      for (const stale of pinKeys)
        if (!keys.has(stale)) {
          elements.get(stale)?.element.remove();
          elements.delete(stale);
        }
      pinKeys = keys;
      let focus: [number, number] | null = null;
      for (const pin of wanted) {
        add(`pin:${pin.kind}:${pin.id}`, pin.text, pin.kind, pin.x, pin.y, true);
        if (pin.kind === "focus") focus = toScreen(pin.x, pin.y);
      }
      const cellArea = ((3 * SQRT3) / 2) * cells.size ** 2;
      for (const topic of named) {
        // Deeper than a topic is named from the third step on.
        if (topic.depth > 2 && now < 3) continue;
        const anchor = cells.anchors.get(topic.id)!;
        const reach = Math.sqrt((anchor.cells * cellArea) / Math.PI) * view.k;
        if (topic.depth > 1 && reach * 2.2 < (topic.title ?? "").length * 5) continue;
        if (topic.depth > 1 && reach * 2.2 < labelOf(topic.id, topic.title ?? "", "topic").width)
          continue;
        add(
          topic.id,
          topic.title ?? "",
          topic.depth === 1 ? "area" : "topic",
          anchor.x,
          anchor.y,
          false
        );
      }
      if (now === 4 || namesAll) {
        const [x0, y0] = toMap(0, 0);
        const [x1, y1] = toMap(width, height);
        const inView = cells.cells.filter(
          (cell) => cell.x >= x0 && cell.x <= x1 && cell.y >= y0 && cell.y <= y1
        );
        // Titles only where the view holds few enough notes to read them.
        // (Shift held asks every note in view, whatever the step, as many as find a place.)
        if (namesAll ? true : inView.length <= 160)
          for (const cell of namesAll ? inView.slice(0, 900) : inView) {
            const note = index.notes.get(cell.noteId);
            if (
              !note ||
              pinKeys.has(`pin:focus:${note.id}`) ||
              pinKeys.has(`pin:related:${note.id}`)
            )
              continue;
            const title = note.title.length > 28 ? `${note.title.slice(0, 27)}…` : note.title;
            add(`note:${note.id}`, title, "note", cell.x, cell.y, true);
          }
      }
      const shown = placeLabels(boxes, { width, height }, namesAll ? 3 : 6);
      const asked = new Map(boxes.map((box) => [box.id, box]));
      for (const [id, label] of elements) {
        // The chosen note's own name is always drawn, whatever it covers.
        const box = shown.get(id) ?? (id.startsWith("pin:focus:") ? asked.get(id) : undefined);
        label.element.style.visibility = box ? "visible" : "hidden";
        if (box)
          label.element.style.transform = `translate(${Math.round(box.x - (box.width - 4) / 2)}px, ${Math.round(box.y - 9)}px)`;
      }
      ring.style.visibility = focus ? "visible" : "hidden";
      if (focus)
        ring.style.transform = `translate(${Math.round(focus[0] - 7)}px, ${Math.round(focus[1] - 7)}px)`;
    };

    const draw = (now: number) => {
      frame = 0;
      if (tween) {
        const t = tween.duration === 0 ? 1 : Math.min(1, (now - tween.from) / tween.duration);
        tween.step(t * t * (3 - 2 * t));
        if (t >= 1) tween = null;
        else request();
      }
      if (width === 0 || height === 0) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = ground;
      context.fillRect(0, 0, width, height);
      context.lineJoin = "round";
      context.lineCap = "round";
      // The land as one mass: a soft halo around its coast, under the cells.
      stroke(cells.coast, marks.halo, 12);
      const wide = pitch();
      for (const [colour, list] of fills) {
        hexPath(list);
        context.fillStyle = colour;
        context.fill();
        // One pixel of the sheet between cells, once a cell is wide enough to show it.
        if (wide >= 5) {
          context.strokeStyle = ground;
          context.lineWidth = wide >= 12 ? 1.5 : 1;
          context.stroke();
        }
      }
      // A note new this week: a smaller cell of the accent inside its own, so its land's colour
      // stays around it (a library that is all new is still a map of its areas).
      hexPath(fresh, wide >= 14 ? 0.42 : wide >= 7 ? 0.56 : 0.78);
      context.fillStyle = marks.fresh;
      context.fill();
      stroke(cells.topicBorders, marks.hairline, 1);
      stroke(cells.areaBorders, marks.border, 1.5);
      stroke(cells.coast, marks.border, 2);
      const chosen = latest.current.selected;
      if (chosen) stroke(cells.outlineOf(chosen.id), rgbToHex(inks.accent), 2.5);
      // The arcs of a new selection are drawn out from the chosen end, all together.
      const arcs = latest.current.links;
      if (arcs !== drawnLinks) {
        drawnLinks = arcs;
        grownFrom = reduced || arcs.length === 0 ? null : now;
      }
      const linear = grownFrom === null ? 1 : Math.min(1, (now - grownFrom) / 650);
      const grown = 1 - (1 - linear) ** 3;
      if (linear >= 1) grownFrom = null;
      else request();
      for (const link of arcs) {
        const [ax, ay] = toScreen(link.from[0], link.from[1]);
        const [bx, by] = toScreen(link.to[0], link.to[1]);
        // A gentle bow, so two relations between near notes do not lie on one line.
        const bend = 0.16;
        const cx = (ax + bx) / 2 + (by - ay) * bend;
        const cy = (ay + by) / 2 - (bx - ax) * bend;
        // The first `grown` of the curve: its control point and its end, by de Casteljau.
        const mx = ax + (cx - ax) * grown;
        const my = ay + (cy - ay) * grown;
        const ex = mx + (cx + (bx - cx) * grown - mx) * grown;
        const ey = my + (cy + (by - cy) * grown - my) * grown;
        context.beginPath();
        context.moveTo(ax, ay);
        context.quadraticCurveTo(mx, my, ex, ey);
        context.strokeStyle = rgbToHex(link.colour);
        context.lineWidth = 2;
        context.stroke();
      }
      const step = levelOf(wide, pitch(fit().k));
      if (step !== level) {
        level = step;
        latest.current.onLevel(step);
      }
      placeNames(step);
    };
    const request = () => {
      if (!frame && !latest.current.hidden) frame = requestAnimationFrame(draw);
    };
    redraw.current = request;
    const animate = (duration: number, step: (t: number) => void) => {
      tween = { from: performance.now(), duration: reduced ? 0 : duration, step };
      request();
    };
    const moveTo = (to: { k: number; x: number; y: number }, animated: boolean) => {
      const from = { ...view };
      animate(animated ? 450 : 0, (t) => {
        // The scale moves by ratio, so a zoom reads as even.
        view.k = from.k * (to.k / from.k) ** t;
        view.x = from.x + (to.x - from.x) * t;
        view.y = from.y + (to.y - from.y) * t;
        clamp();
      });
    };

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === 0 || h === 0) return;
      const first = width === 0;
      width = w;
      height = h;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      if (first || fitted) Object.assign(view, fit());
      clamp();
      request();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      for (const label of elements.values()) label.width = label.element.offsetWidth + 4;
      request();
    });

    handleRef.current = {
      flyTo(topic, animated) {
        if (!topic) return moveTo(fit(), animated);
        const outline = cells.outlineOf(topic.id);
        if (outline.length === 0) return;
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const edge of outline) {
          x0 = Math.min(x0, edge[0], edge[2]);
          x1 = Math.max(x1, edge[0], edge[2]);
          y0 = Math.min(y0, edge[1], edge[3]);
          y1 = Math.max(y1, edge[1], edge[3]);
        }
        const k = Math.min((width * 0.6) / (x1 - x0), (height * 0.6) / (y1 - y0));
        moveTo({ k: Math.max(view.k, k), x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, animated);
      },
      flyToPoint(x, y, span, animated) {
        moveTo({ k: Math.max(view.k, Math.min(width, height) / span), x, y }, animated);
      },
      zoomBy(factor) {
        moveTo({ ...view, k: view.k / factor }, true);
      },
      panBy(right, down) {
        moveTo(
          { ...view, x: view.x + (right * height) / view.k, y: view.y + (down * height) / view.k },
          true
        );
      },
      toLevel(next) {
        const target = pitchOf(next, pitch(fit().k)) / (SQRT3 * cells.size);
        moveTo(next === 1 ? fit() : { ...view, k: target * 1.02 }, true);
      }
    };

    // The pointer: a drag moves the map, the wheel zooms about the pointer, a click chooses.
    const reading = (event: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const [x, y] = toMap(px, py);
      const cell = cells.cellAt(x, y);
      const note = cell && level === 4 ? (index.notes.get(cell.noteId) ?? null) : null;
      let topic = cell ? (index.byId.get(cell.topicId) ?? null) : null;
      // A step names a level: the first chooses areas, the second topics, then the note's own.
      const depth = level === 1 ? 1 : level === 2 ? 2 : Infinity;
      while (topic && topic.depth > depth && topic.parentId)
        topic = index.byId.get(topic.parentId) ?? null;
      return { note, topic, px, py };
    };
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const onDown = (event: PointerEvent) => {
      drag = { x: event.clientX, y: event.clientY, moved: false };
      canvas.setPointerCapture(event.pointerId);
      if (tipRef.current) tipRef.current.hidden = true;
    };
    const onMove = (event: PointerEvent) => {
      if (drag) {
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) <= 4) return;
        drag = { x: event.clientX, y: event.clientY, moved: true };
        tween = null;
        view.x -= dx / view.k;
        view.y -= dy / view.k;
        clamp();
        canvas.style.cursor = "grabbing";
        request();
        return;
      }
      const read = reading(event);
      canvas.style.cursor = read.note || read.topic ? "pointer" : "grab";
      const tip = tipRef.current;
      if (tip) {
        const words = read.note?.title ?? read.topic?.title ?? "";
        tip.hidden = words === "";
        tip.textContent = words;
        tip.style.transform = `translate(${Math.round(read.px + 14)}px, ${Math.round(read.py + 14)}px)`;
      }
    };
    const onUp = (event: PointerEvent) => {
      const was = drag;
      drag = null;
      canvas.style.cursor = "grab";
      if (!was || was.moved) return;
      const read = reading(event);
      latest.current.onPick({ topic: read.topic, note: read.note });
    };
    const onLeave = () => {
      if (tipRef.current) tipRef.current.hidden = true;
    };
    const onDouble = (event: MouseEvent) => {
      const read = reading(event);
      latest.current.onOpen({ topic: read.topic, note: read.note });
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const [mx, my] = toMap(px, py);
      tween = null;
      view.k *= Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022));
      clamp();
      // The map point under the pointer stays under it.
      view.x = mx - (px - width / 2) / view.k;
      view.y = my - (py - height / 2) / view.k;
      clamp();
      request();
    };
    const onShift = (event: KeyboardEvent) => {
      if (event.key !== "Shift" || latest.current.hidden) return;
      const held = event.type === "keydown";
      if (held === namesAll) return;
      namesAll = held;
      request();
    };
    const onWindowBlur = () => {
      if (!namesAll) return;
      namesAll = false;
      request();
    };
    window.addEventListener("keydown", onShift);
    window.addEventListener("keyup", onShift);
    window.addEventListener("blur", onWindowBlur);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("dblclick", onDouble);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("keydown", onShift);
      window.removeEventListener("keyup", onShift);
      window.removeEventListener("blur", onWindowBlur);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("dblclick", onDouble);
      canvas.removeEventListener("wheel", onWheel);
      handleRef.current = null;
      redraw.current = null;
      canvas.remove();
      layer.replaceChildren();
    };
  }, [atlas, index, cells, inks, marks, reduced, handleRef]);

  // What changes without a new map: the selection, its arcs and names, and being shown again.
  useEffect(() => {
    redraw.current?.();
  }, [selected, links, pins, hidden]);

  return (
    <div
      ref={hostRef}
      className="focus-ring-keys relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md"
      onFocus={keyboardRing.onFocus}
      onBlur={keyboardRing.onBlur}
      onPointerDown={keyboardRing.onPointerDown}
      data-atlas-cells=""
      {...(hidden ? {} : { "data-full-window-first": "" })}
      role="group"
      tabIndex={0}
      aria-label={props.t("map.atlas.chart.label")}
      onKeyDown={(event) => {
        // The arrows move the map; + and - change the scale's step; 0 shows the whole map.
        keyboardRing.onKeyDown(event);
        const view = handleRef.current;
        if (!view || event.metaKey || event.ctrlKey || event.altKey) return;
        const step = 0.18;
        if (event.key === "ArrowLeft") view.panBy(-step, 0);
        else if (event.key === "ArrowRight") view.panBy(step, 0);
        else if (event.key === "ArrowUp") view.panBy(0, -step);
        else if (event.key === "ArrowDown") view.panBy(0, step);
        else if (event.key === "+" || event.key === "=") view.zoomBy(0.7);
        else if (event.key === "-") view.zoomBy(1 / 0.7);
        else if (event.key === "0") view.flyTo(null, true);
        else return;
        event.preventDefault();
      }}
    >
      <div
        ref={labelsRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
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
