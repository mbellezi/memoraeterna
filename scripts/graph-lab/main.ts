import "@fontsource-variable/inter/wght.css";
import "../../apps/desktop/src/renderer/tokens.css";

import type {
  LivingData,
  LivingDisplay,
  LivingFilter,
  LivingMode,
  LivingPinStore
} from "../../apps/desktop/src/renderer/components/graph/living";
import { watchHandKey } from "../../apps/desktop/src/renderer/components/graph/hand-key";
import { createWorkerLayout } from "../../apps/desktop/src/renderer/components/graph/living/client";
import { livingForceDefaults } from "../../apps/desktop/src/renderer/components/graph/living/physics-config";
import {
  createLivingScene,
  type LivingProbe
} from "../../apps/desktop/src/renderer/components/graph/living/scene";
import { createSettledLayout } from "../../apps/desktop/src/renderer/components/graph/living/settled-layout";
import { buildLibraryModel } from "../../apps/desktop/src/renderer/workspace/destinations/map/library/library-model";
import ownerLibrary from "../../apps/desktop/src/renderer/workspace/destinations/map/library/__fixtures__/library-tiny.json";
import { fixtureShapes, makeFixture, type FixtureName } from "./fixtures";

/**
 * The living graph's lab: the scene alone, full window, over a generated library. Everything is
 * settable by the URL (`?fixture=medium&mode=globe&theme=dark&select=hub&focus=2&zoom=0.4&layout=settled&strip=0`)
 * and drivable through `window.__lab`, which `shot.mjs` uses.
 */

const query = new URLSearchParams(location.search);
const fixtureName = query.get("fixture") ?? "tiny";
let mode = (query.get("mode") === "globe" ? "globe" : "flat") as LivingMode;
const theme = query.get("theme") === "light" ? "light" : "dark";
document.documentElement.className = theme;

// `owner`: the lens's fixture shaped like the owner's library (74 notes, many relations across ramos),
// read through the lens's own model, as the app draws it.
const data: LivingData =
  fixtureName === "owner"
    ? buildLibraryModel(ownerLibrary as Parameters<typeof buildLibraryModel>[0], {
        unnamedTopic: "Sem nome",
        untitledNote: "Sem título",
        noPlace: "Sem lugar"
      }).data
    : makeFixture(fixtureName in fixtureShapes ? (fixtureName as FixtureName) : "tiny");
const stage = document.getElementById("stage")!;
const strip = document.getElementById("strip")!;
strip.hidden = query.get("strip") === "0";

const pins: Record<LivingMode, Record<string, readonly [number, number, number]>> = {
  flat: {},
  globe: {}
};
const pinStore: LivingPinStore = {
  read: (forMode) => pins[forMode],
  write: (forMode, next) => {
    pins[forMode] = { ...next };
  }
};
let filter: LivingFilter = {
  kinds: null,
  suggested: true,
  orphans: true,
  crossAreas: false,
  visible: null
};
let display: LivingDisplay = { names: 1, noteSize: 0.7, relationStrength: 2, arrows: true };
const events: string[] = [];
const log = (line: string) => {
  events.push(line);
  if (events.length > 200) events.shift();
};

const graph = createLivingScene({
  container: stage,
  data,
  mode,
  forces: livingForceDefaults[mode],
  filter,
  display,
  wheelZoomSensitivity: 1,
  words: { unnamed: "Sem nome" },
  pinStore,
  hostHoverCard: query.get("hovercard") === "1",
  createLayout: query.get("layout") === "settled" ? createSettledLayout : createWorkerLayout,
  callbacks: {
    onSelect: (node) => {
      log(`select ${node}`);
      graph.select(node);
    },
    onHover: (node, at) =>
      log(`hover ${node}${at ? ` ${Math.round(at.x)},${Math.round(at.y)}` : ""}`),
    onOpen: (node) => log(`open ${node}`),
    onContext: (node) => log(`context ${node}`),
    onHoverArea: (area) => {
      log(`hover-area ${area}`);
      graph.hintArea(area);
    },
    onSelectArea: (area) => {
      log(`select-area ${area}`);
      graph.focusArea(area);
    },
    onStatus: (status) => log(`status ${JSON.stringify(status)}`),
    onFailure: (reason) => log(`failure ${reason}`)
  }
});
const probe: LivingProbe = graph.probe;

const setMode = (next: LivingMode) => {
  mode = next;
  graph.setMode(next);
  graph.setForces(livingForceDefaults[next]);
};

const waitRest = (timeout = 60_000) =>
  new Promise<boolean>((resolve) => {
    const started = performance.now();
    let calm = 0;
    const check = () => {
      calm = probe.atRest() ? calm + 1 : 0;
      // Several calm frames in a row: the names' fades are done too.
      if (calm >= 20) return resolve(true);
      if (performance.now() - started > timeout) return resolve(false);
      requestAnimationFrame(check);
    };
    check();
  });

const hubOf = (area: number | null = null) => {
  let best = -1;
  data.nodes.forEach((node, index) => {
    if (area !== null && data.clusters[node.cluster]?.area !== area) return;
    if (best < 0 || node.degree > data.nodes[best]!.degree) best = index;
  });
  return best;
};

// A note chosen in the URL is chosen at once, before the first layout frame, as a lens does on open.
const chosen = query.get("select");
if (chosen !== null)
  graph.select(chosen === "hub" ? probe.hub() : Number(chosen), { fly: query.get("fly") === "1" });

const ready = waitRest().then(() => {
  probe.nudge();
  fitted = probe.info().distance;
  const focus = query.get("focus");
  if (focus !== null) graph.focusArea(Number(focus));
  const zoom = query.get("zoom");
  if (zoom !== null) probe.zoomTo(Number(zoom), 0);
  return true;
});

/** A search's worth of notes: `count` of them spread over the library (every k-th by index). */
const spread = (count: number) => {
  const step = Math.max(1, Math.floor(data.nodes.length / count));
  const set = new Set<number>();
  for (let i = Math.floor(step / 2); i < data.nodes.length && set.size < count; i += step)
    set.add(i);
  return set;
};
/** A search inside one ramo: its `count` best-connected notes. */
const inArea = (area: number, count: number) =>
  new Set(
    data.nodes
      .map((node, index) => ({ index, node }))
      .filter(({ node }) => data.clusters[node.cluster]?.area === area)
      .sort((p, q) => q.node.degree - p.node.degree)
      .slice(0, count)
      .map(({ index }) => index)
  );
/** Every note but those of one ramo. */
const withoutArea = (area: number) =>
  new Set(
    data.nodes.flatMap((node, index) => (data.clusters[node.cluster]?.area === area ? [] : [index]))
  );
const atLeastDegree = (minimum: number) =>
  new Set(data.nodes.flatMap((node, index) => (node.degree >= minimum ? [index] : [])));

/**
 * The owner's acceptance check (2026-12-10): whenever notes are in the frame some are drawn above
 * the luminance floor, and at a middle or near zoom with 20 or more notes in the frame at least one
 * is named. Returns the reading and whether it passes.
 */
const check = () => {
  const info = probe.info();
  const zoomedIn = info.distance <= fitted * 0.75 || info.inside < 1;
  const visible = info.inFrame === 0 || info.visible > 0;
  const named = !zoomedIn || info.inFrame < 20 || info.noteNames > 0;
  return { ...info, zoomedIn, pass: visible && named };
};
let fitted = probe.info().distance;

Object.assign(window, {
  __lab: {
    check,
    /** Where the drawn notes lie on screen: their mean and their box (CSS px). */
    spread() {
      let sx = 0;
      let sy = 0;
      let count = 0;
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (let i = 0; i < data.nodes.length; i += 1) {
        const at = probe.screenOf(i);
        if (!at) continue;
        sx += at.x;
        sy += at.y;
        count += 1;
        box.x0 = Math.min(box.x0, at.x);
        box.y0 = Math.min(box.y0, at.y);
        box.x1 = Math.max(box.x1, at.x);
        box.y1 = Math.max(box.y1, at.y);
      }
      return { mean: { x: sx / count, y: sy / count }, box, count };
    },
    markFit() {
      fitted = probe.info().distance;
    },
    spotlight(count: number | null, frame = false) {
      graph.spotlight(count === null ? null : spread(count), { frame });
    },
    spotlightArea(area: number, count: number, frame = false) {
      graph.spotlight(inArea(area, count), { frame });
    },
    /** The bridges between two ramos (their notes with a relation to the other), as the lens's pair. */
    spotlightPair(a: number, b: number, frame = true) {
      const areaOf = (index: number) => data.clusters[data.nodes[index]!.cluster]?.area ?? -1;
      const set = new Set<number>();
      for (const edge of data.edges) {
        const pair = [areaOf(edge.a), areaOf(edge.b)].sort().join();
        if (pair !== [a, b].sort().join()) continue;
        set.add(edge.a);
        set.add(edge.b);
      }
      graph.spotlight(set, { frame });
    },
    hideArea(area: number | null) {
      filter = { ...filter, visible: area === null ? null : withoutArea(area) };
      graph.setFilter(filter);
    },
    setInsets(insets: { top?: number; right?: number; bottom?: number; left?: number }) {
      graph.setInsets?.(insets);
    },
    visibleDegree(minimum: number | null) {
      filter = { ...filter, visible: minimum === null ? null : atLeastDegree(minimum) };
      graph.setFilter(filter);
    },
    setDisplay(next: Partial<LivingDisplay>) {
      display = { ...display, ...next };
      graph.setDisplay(display);
    },
    graph,
    probe,
    data,
    events,
    ready,
    waitRest,
    hubOf,
    setMode,
    setTheme(next: "dark" | "light") {
      document.documentElement.className = next;
    },
    setFilter(next: Partial<LivingFilter>) {
      filter = { ...filter, ...next };
      graph.setFilter(filter);
    }
  }
});

// The control strip.
const control = (html: string) => {
  const span = document.createElement("span");
  span.innerHTML = html;
  strip.append(span);
  return span.firstElementChild as HTMLElement;
};
const fixtureSelect = control(
  `<select aria-label="Fixture">${[...Object.keys(fixtureShapes), "owner"]
    .map((name) => `<option ${name === fixtureName ? "selected" : ""}>${name}</option>`)
    .join("")}</select>`
) as HTMLSelectElement;
fixtureSelect.onchange = () => {
  query.set("fixture", fixtureSelect.value);
  location.search = query.toString();
};
const modeButton = control(
  `<button type="button">${mode === "flat" ? "Globo 3D" : "Plano"}</button>`
);
modeButton.onclick = () => {
  setMode(mode === "flat" ? "globe" : "flat");
  modeButton.textContent = mode === "flat" ? "Globo 3D" : "Plano";
};
const themeButton = control(`<button type="button">Tema</button>`);
themeButton.onclick = () => {
  document.documentElement.className =
    document.documentElement.className === "dark" ? "light" : "dark";
};
control(`<button type="button">Hub</button>`).onclick = () =>
  graph.select(probe.hub(), { fly: true });
control(`<button type="button">Limpar</button>`).onclick = () => {
  graph.select(null);
  graph.focusArea(null);
};
const areaSelect = control(
  `<select aria-label="Ramo"><option value="">Ramo…</option>${data.areas
    .map((area, index) => `<option value="${index}">${area.label}</option>`)
    .join("")}</select>`
) as HTMLSelectElement;
areaSelect.onchange = () =>
  graph.focusArea(areaSelect.value === "" ? null : Number(areaSelect.value));
const toggle = (label: string, key: "suggested" | "orphans") => {
  const input = control(`<label><input type="checkbox" checked /> ${label}</label>`).querySelector(
    "input"
  )!;
  input.onchange = () => {
    filter = { ...filter, [key]: input.checked };
    graph.setFilter(filter);
  };
};
toggle("Sugestões", "suggested");
toggle("Sem conexões", "orphans");
const check2 = (label: string, on: (value: boolean) => void, initial = false) => {
  const input = control(
    `<label><input type="checkbox" ${initial ? "checked" : ""} /> ${label}</label>`
  ).querySelector("input")!;
  input.onchange = () => on(input.checked);
};
check2("Só entre ramos", (value) => {
  filter = { ...filter, crossAreas: value };
  graph.setFilter(filter);
});
check2("Grau ≥ 3", (value) => {
  filter = { ...filter, visible: value ? atLeastDegree(3) : null };
  graph.setFilter(filter);
});
check2("Profundidade 2", (value) => graph.setDepth(value ? 2 : 1));
check2("Destaque (20)", (value) => graph.spotlight(value ? spread(20) : null));
check2(
  "Setas",
  (value) => {
    display = { ...display, arrows: value };
    graph.setDisplay(display);
  },
  true
);
const slider = (
  label: string,
  key: "names" | "noteSize" | "relationStrength",
  min: number,
  max: number
) => {
  const input = control(
    `<label>${label} <input type="range" min="${min}" max="${max}" step="0.05" value="${display[key]}" /></label>`
  ).querySelector("input")!;
  input.oninput = () => {
    display = { ...display, [key]: Number(input.value) };
    graph.setDisplay(display);
  };
};
slider("Nomes", "names", 0, 2);
slider("Notas", "noteSize", 0.5, 2);
slider("Relações", "relationStrength", 0.3, 2.5);
control(`<button type="button">Enquadrar</button>`).onclick = () => graph.fit();
control(`<button type="button">Reorganizar</button>`).onclick = () => graph.reheat();
control(`<button type="button">Soltar</button>`).onclick = () => graph.unpinAll();
const fps = control(`<span id="fps">— fps</span>`);
let last = performance.now();
let count = 0;
const meter = (time: number) => {
  count += 1;
  if (time - last >= 500) {
    const info = probe.info();
    fps.textContent = `${Math.round((count * 1000) / (time - last))} fps · ${info.names} nomes`;
    last = time;
    count = 0;
  }
  requestAnimationFrame(meter);
};
if (!strip.hidden) requestAnimationFrame(meter);
addEventListener("keydown", (event) => {
  if (event.key === "Shift") graph.nameAll(true);
  if (event.key === "Escape") {
    graph.select(null);
    graph.focusArea(null);
  }
});
addEventListener("keyup", (event) => {
  if (event.key === "Shift") graph.nameAll(false);
});
// Space held is the hand, as in the app's lens.
watchHandKey(stage, (held) => graph.setHand(held));
