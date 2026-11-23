/**
 * The page side of the screens tool: it runs inside the fixture bundle. `mount` renders one surface
 * over a fake `window.app` in one mode and theme, waits for the surface's own frame to report
 * `[data-surface=<id>][data-state=<mode>]` (5 s at most) and answers with what it found.
 *
 * A surface that has its own frame (a panel inside `PanelFrame`) reports its state itself and a
 * disagreement fails. Only a hosted screen that has none yet (kind "hosted") is wrapped in a
 * stand-in frame that labels the mode; every other kind without its own frame fails. Either way the
 * check then needs DOM evidence that the surface really is in that state: an alert for error, a
 * busy or status region for loading, and neither for empty and success. The text of empty must
 * also differ from the text of success (`run.ts` compares the signatures).
 *
 * The harness additions (F6 T201) are all read back from the page, never echoed from the plan, so a
 * capture that silently rendered something else is caught: the variant the surface actually read
 * (`window.__screenVariant`, an accessor that notes the read), the language, theme class, viewport
 * width and reduced-motion setting the page really had, the time to the state and to the first paint
 * after it, the largest `data-label-drift-px` a surface wrote, and, in a reduced-motion run, every
 * element that still has a transition or an animation.
 *
 * Every mount first moves the page's pinned clock (`clock.cjs`, SCLOCK) back to the pinned instant and
 * reads it back (`rendered.clock`); a page without the pinned clock, or in another time zone, refuses
 * to mount, so no capture renders the machine's own date and time.
 */
import { createRoot, type Root } from "react-dom/client";

import { normalizeLanguageCode } from "../../packages/i18n/src/index";
import type {
  ScreenModule,
  ScreenMode,
  SurfaceKind
} from "../../apps/desktop/src/renderer/workspace/surfaces";
import {
  firstLineDifference,
  serializeDom,
  describeLineDifference,
  type DomSnapshot
} from "./determinism";
import { readEvidence } from "./evidence";
import { createFakeApi } from "./fake-api";
import type { OverflowBox, OverflowPlace, PageOverflowReading } from "./page-overflow";
import { buildVariant, type ScreenVariantPayload } from "./fixtures/variants";
import {
  resolveFrame,
  standStyle,
  stateReasons,
  textSignature,
  untilState,
  type FrameNode,
  type FrameSource
} from "./frame";

export type { FrameSource };
export type ScreenTheme = "light" | "dark";

/** What the page says it rendered: read from the document, not from the plan. */
export interface RenderedFacts {
  htmlLang: string;
  /** `dark`, `light`, `both` or `none` by the class on `<html>`. */
  themeClass: "dark" | "light" | "both" | "none";
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  reducedMotion: boolean;
  /** The surface says it expects a blank page (`[data-expects-blank]`): the flat-capture check stands down. */
  expectsBlank: boolean;
  /** The width a scrollbar takes from a scrolling box on this page: 0 in every capture (`harnessScrollbarCss`). */
  scrollbarGutterPx: number;
  /** The pinned clock as the page read it at the start of the mount (SCLOCK). */
  clock: ClockReading;
}

/** The page's reading of its pinned clock (`clock.cjs`), taken right after the mount re-anchored it. */
export interface ClockReading {
  /** `Date.now()` right after the clock was moved back to the pinned instant, as ISO (UTC). */
  startedAt: string;
  /** The zone `Date` and `Intl` use when none is given. */
  zone: string;
  /** The pinned instant on the page's local wall clock (`YYYY-MM-DD HH:MM`): the zone reached `Date` too. */
  localPinned: string;
  /** The locale `Intl` uses when none is given. */
  locale: string;
}

/** What `clock.cjs`'s page script leaves on `window` (not enumerable). */
interface PinnedClock {
  readonly pinnedMs: number;
  readonly zone: string;
  anchor(): number;
}

const pinnedClock = (): PinnedClock | undefined =>
  (window as unknown as { __screensClock?: PinnedClock }).__screensClock;

/**
 * Moves the page's clock back to the pinned instant, so every mount starts at the same "now" whatever
 * ran in this page before it, and reads the clock back; null when the page has no pinned clock.
 */
function anchorClock(): ClockReading | null {
  const clock = pinnedClock();
  if (!clock) return null;
  const startedAt = clock.anchor();
  const pinned = new Date(clock.pinnedMs);
  const two = (value: number) => String(value).padStart(2, "0");
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  return {
    startedAt: new Date(startedAt).toISOString(),
    zone: resolved.timeZone,
    localPinned: `${pinned.getFullYear()}-${two(pinned.getMonth() + 1)}-${two(pinned.getDate())} ${two(pinned.getHours())}:${two(pinned.getMinutes())}`,
    locale: resolved.locale
  };
}

/** One read of the variant through `screenVariant(family)`: the family asked for and the name handed over. */
export interface VariantRead {
  family: string;
  name: string;
}

export interface VariantReading {
  requested: string | null;
  /** The name the surface was handed by its last read through `screenVariant()`, or null when it never read one. */
  consumed: string | null;
  /** Every read of this mount, in order. */
  reads?: VariantRead[];
}

export interface TimingReading {
  /** Milliseconds from `render()` to the surface's own frame reporting the state; null when only polling saw it. */
  frameMs: number | null;
  /**
   * Milliseconds from `render()` until the state was in the DOM, styled and laid out (a forced
   * layout one task after it was seen): the earliest a first paint can start, and the stable number
   * A8's 100 ms bars are read from.
   */
  layoutMs: number | null;
  /**
   * Milliseconds from `render()` to the second animation frame after the state was seen. The
   * offscreen window schedules frames coarsely, so this runs well above `layoutMs`; it is logged, not barred.
   */
  paintMs: number | null;
  source: "frame" | "poll" | "none";
}

export interface MotionReading {
  /** Elements with a non-zero transition duration. */
  transitions: number;
  /** Elements with a running CSS animation, and Web Animations still running. */
  animations: number;
  /** The first few offenders, as `tag.class property duration`. */
  samples: string[];
}

export interface MountOptions {
  /** The named fixture variant to hand the surface, or null. */
  variant?: string | null;
  /** Measure what still moves (the run emulates `prefers-reduced-motion: reduce`). */
  reducedMotion?: boolean;
  /** Keep a serialization of the mounted DOM for `compare()`. */
  snapshot?: boolean;
  /**
   * Test-only defects planted after mounting, to prove each check fails on them: `nondeterminism`,
   * `timer-throws`, `click-throws` (a button `[data-planted-click]`), `zero-target`
   * (`[data-planted-zero]`), `covered-target` (`[data-planted-covered]`), `blank`, `low-contrast` (a failing sample of each `--contrast` kind); and for the
   * self-test surface `render-throws` and `handler-throws` (read from `window.__screenPlants`).
   */
  plants?: readonly string[];
}

export interface MountResult {
  surface: string;
  mode: ScreenMode;
  theme: ScreenTheme;
  /** The language the page was built for (`<html lang>`), so a run can prove the locale reached it. */
  locale: string;
  frame: FrameSource;
  /** What `data-state` said when the check ended. */
  state: string | null;
  /** A signature of the text shown when the check ended (empty must differ from success). */
  signature: string;
  ok: boolean;
  reasons: string[];
  /** The labels that step down when they do not fit, and the form each one shows (`pill=2@width/room`). */
  fits: string[];
  /** Calls the surface made that its fixtures did not answer. */
  missing: string[];
  /** Uncaught page errors (an unhandled promise rejection is not one). */
  pageErrors: string[];
  // Harness additions; absent in a legacy run's lines.
  rendered?: RenderedFacts;
  variant?: VariantReading;
  timing?: TimingReading;
  /** The largest `data-label-drift-px` on the page, or null when no element sets one. */
  driftPx?: number | null;
  motion?: MotionReading | null;
}

export const frameTimeoutMs = 5000;
const pollMs = 50;
const settleMs = 200;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextFrames = (count: number) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(count);
  });

let root: Root | null = null;
let host: HTMLElement | null = null;
const pageErrors: string[] = [];
/** Every uncaught error since the job started, across its mounts (`forget()` starts a job). */
const jobErrors: string[] = [];
window.addEventListener("error", (event) => {
  pageErrors.push(String(event.message));
  jobErrors.push(String(event.message));
});

/** The fixture variant of the current mount, and each read of it through `screenVariant()`. */
const variantState: { current: ScreenVariantPayload | null; reads: VariantRead[] } = {
  current: null,
  reads: []
};
Object.defineProperty(window, "__screenVariant", {
  configurable: true,
  get: () => variantState.current ?? undefined
});
// `screenVariant(family)` reports each read here: the raw global above counts for nothing.
(
  window as unknown as { __screenVariantRead: (family: string, name: string) => void }
).__screenVariantRead = (family, name) => {
  variantState.reads.push({ family, name });
};

interface Registry {
  modules: Readonly<Record<string, ScreenModule>>;
  ribbons: readonly string[];
  kinds: Readonly<Record<string, SurfaceKind>>;
}

/** The time to the state and to the paint after it, noted by whichever of the observer or the poll sees it first. */
function readyTimer(start: number) {
  const reading: TimingReading = { frameMs: null, layoutMs: null, paintMs: null, source: "none" };
  let paint: Promise<void> = Promise.resolve();
  const mark = (source: "frame" | "poll") => {
    if (reading.source !== "none") return;
    const now = performance.now();
    reading.source = source;
    if (source === "frame") reading.frameMs = now - start;
    const layout = new Promise<void>((resolve) =>
      setTimeout(() => {
        void document.body.offsetHeight;
        reading.layoutMs = performance.now() - start;
        resolve();
      }, 0)
    );
    paint = Promise.all([
      layout,
      nextFrames(2).then(() => {
        reading.paintMs = performance.now() - start;
      })
    ]).then(() => undefined);
  };
  return { mark, reading, done: () => paint.then(() => reading) };
}

function observeFrame(id: string, mode: ScreenMode, mark: () => void): () => void {
  // The surface's own frame only: the stand-in the harness labels for a hosted screen is not a frame.
  const selector = `[data-surface="${id}"][data-state="${mode}"]:not([data-harness])`;
  const test = () => {
    if (document.querySelector(selector)) {
      observer.disconnect();
      mark();
    }
  };
  const observer = new MutationObserver(test);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-state", "data-surface"]
  });
  test();
  return () => observer.disconnect();
}

function readDrift(): number | null {
  const values = [...document.querySelectorAll("[data-label-drift-px]")]
    .map((element) => Number(element.getAttribute("data-label-drift-px")))
    .filter((value) => Number.isFinite(value));
  return values.length === 0 ? null : Math.max(...values);
}

function readMotion(scope: Element): MotionReading {
  const samples: string[] = [];
  let transitions = 0;
  let animations = 0;
  const seconds = (value: string) =>
    Math.max(
      0,
      ...value
        .split(",")
        .map((part) => Number.parseFloat(part) * (part.trim().endsWith("ms") ? 0.001 : 1) || 0)
    );
  for (const element of [scope, ...scope.querySelectorAll("*")]) {
    const style = getComputedStyle(element);
    const label = () =>
      `${element.tagName.toLowerCase()}${typeof element.className === "string" && element.className ? `.${element.className.split(/\s+/u)[0]}` : ""}`;
    if (style.transitionProperty !== "none" && seconds(style.transitionDuration) > 0) {
      transitions += 1;
      if (samples.length < 5)
        samples.push(
          `${label()} transition ${style.transitionProperty} ${style.transitionDuration}`
        );
    }
    if (style.animationName !== "none" && seconds(style.animationDuration) > 0) {
      animations += 1;
      if (samples.length < 5)
        samples.push(`${label()} animation ${style.animationName} ${style.animationDuration}`);
    }
  }
  const running = document.getAnimations().filter((animation) => animation.playState === "running");
  animations += running.length;
  return { transitions, animations, samples };
}

function readRendered(): Omit<RenderedFacts, "clock"> {
  const classes = document.documentElement.classList;
  const dark = classes.contains("dark");
  const light = classes.contains("light");
  return {
    htmlLang: document.documentElement.lang,
    themeClass: dark && light ? "both" : dark ? "dark" : light ? "light" : "none",
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    expectsBlank: document.querySelector("[data-expects-blank]") !== null,
    scrollbarGutterPx: readScrollbarGutter()
  };
}

/** The width or height a scrollbar takes from a scrolling box here, measured on a throwaway box. */
function readScrollbarGutter(): number {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:absolute;left:-9999px;top:0;width:100px;height:100px;overflow:scroll;visibility:hidden";
  const inner = document.createElement("div");
  inner.style.cssText = "width:300px;height:300px";
  probe.append(inner);
  document.body.append(probe);
  const gutter = Math.max(
    probe.offsetWidth - probe.clientWidth,
    probe.offsetHeight - probe.clientHeight
  );
  probe.remove();
  return gutter;
}

const boxOf = (element: Element): OverflowBox => ({
  scrollHeight: element.scrollHeight,
  clientHeight: element.clientHeight,
  scrollWidth: element.scrollWidth,
  clientWidth: element.clientWidth
});

/**
 * How big the page is and how big its content is, now (F6 OVF): the document's scrolling element,
 * the harness stand around the surface and the surface's own root element. `page-overflow.ts` judges it.
 */
function readPageOverflow(): PageOverflowReading {
  const stand = host?.querySelector("[data-harness]") ?? null;
  const frame = stand?.querySelector("[data-surface]") ?? null;
  const places: [OverflowPlace, Element | null][] = [
    ["document", document.scrollingElement ?? document.documentElement],
    ["stand", stand],
    ["frame", frame]
  ];
  const culprits: NonNullable<PageOverflowReading["culprits"]> = {};
  for (const [place, element] of places) {
    if (!element) continue;
    for (const axis of ["x", "y"] as const) {
      const found = furthestElement(element, axis);
      if (found) culprits[`${place}.${axis}`] = found;
    }
  }
  return {
    document: boxOf(document.scrollingElement ?? document.documentElement),
    stand: stand ? boxOf(stand) : null,
    frame: frame ? boxOf(frame) : null,
    culprits
  };
}

/**
 * The element under `root` that reaches furthest past `root`'s own edge on one axis, skipping what a
 * scroller between it and `root` already clips; written as `tag.class (edge px past)`, or null.
 */
function furthestElement(root: Element, axis: "x" | "y"): string | null {
  const rootRect = root.getBoundingClientRect();
  const limit = axis === "y" ? rootRect.top + root.clientHeight : rootRect.left + root.clientWidth;
  let best: { element: Element; edge: number } | null = null;
  for (const element of root.querySelectorAll("*")) {
    // A scroller clips what its box contains: an absolutely positioned element is contained by its
    // nearest positioned ancestor, so only that one and those above it clip it; a fixed one adds no scroll.
    const position = getComputedStyle(element).position;
    if (position === "fixed") continue;
    let skipping = position === "absolute";
    let clipped = false;
    for (let up = element.parentElement; up && up !== root; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (skipping && (style.position !== "static" || style.transform !== "none")) skipping = false;
      if (skipping) continue;
      if ((axis === "y" ? style.overflowY : style.overflowX) !== "visible") {
        clipped = true;
        break;
      }
    }
    if (clipped) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const edge = axis === "y" ? rect.bottom : rect.right;
    if (!best || edge > best.edge) best = { element, edge };
  }
  if (!best || best.edge <= limit + 1) return null;
  const klass = (best.element.getAttribute("class") ?? "").split(/\s+/u).slice(0, 6).join(".");
  return `${best.element.tagName.toLowerCase()}${klass ? `.${klass}` : ""} (${Math.round(best.edge - limit)} px past)`;
}

/** Test-only defects, planted after a mount so each check can be shown to fail on one. */
function plant(stand: HTMLElement, kinds: readonly string[]): void {
  const box = (name: string, css: string, text = "") => {
    const element = document.createElement("button");
    element.setAttribute(name, "");
    element.style.cssText = `position:absolute;${css}`;
    element.textContent = text;
    stand.append(element);
    return element;
  };
  if (kinds.includes("nondeterminism")) {
    // A value that is different on every render: the determinism check must fail on it.
    const mark = document.createElement("div");
    mark.setAttribute("data-planted", "nondeterminism");
    mark.style.cssText = `position:absolute;right:8px;top:8px;width:24px;height:24px;background:hsl(${Math.floor(Math.random() * 360)} 70% 50%)`;
    mark.textContent = String(Math.random());
    stand.append(mark);
  }
  if (kinds.includes("timer-throws"))
    setTimeout(() => {
      throw new Error("planted: a timer threw after the mount");
    }, 120);
  if (kinds.includes("click-throws"))
    box("data-planted-click", "left:8px;top:8px;width:72px;height:24px", "boom").addEventListener(
      "click",
      () => {
        throw new Error("planted: a click handler threw");
      }
    );
  if (kinds.includes("zero-target"))
    box(
      "data-planted-zero",
      "left:96px;top:8px;width:0;height:0;padding:0;border:0;overflow:hidden",
      "zero"
    );
  if (kinds.includes("covered-target")) {
    box("data-planted-covered", "left:96px;top:48px;width:72px;height:24px", "covered");
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;left:88px;top:40px;width:96px;height:40px;z-index:99999";
    stand.append(cover);
  }
  if (kinds.includes("blank")) stand.style.visibility = "hidden";
  if (kinds.includes("low-contrast")) {
    // One failing sample of each kind `--contrast` judges, on a ground of its own: a text at 1.75:1, a
    // field whose only edge is a 1.35:1 border, a tab stop that shows nothing when focused, and a canvas
    // (unverifiable). The ground is opaque and set here, so the plant fails whatever the surface is.
    const planted = document.createElement("div");
    planted.setAttribute("data-planted", "low-contrast");
    planted.style.cssText =
      "position:absolute;right:8px;bottom:8px;width:260px;padding:6px;background:#171e28;color:#e4eaf2";
    const text = document.createElement("p");
    text.textContent = "planted low-contrast text";
    text.style.cssText = "margin:0 0 6px;color:#3a4658";
    const field = document.createElement("input");
    field.setAttribute("aria-label", "planted weak field");
    field.style.cssText =
      "display:block;margin-bottom:6px;background:transparent;border:1px solid #2a3544;outline:none;color:#e4eaf2";
    const button = document.createElement("button");
    button.textContent = "planted no ring";
    button.style.cssText = "background:transparent;border:0;outline:none;color:#e4eaf2";
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "planted canvas");
    canvas.width = 40;
    canvas.height = 12;
    canvas.style.cssText = "display:block;margin-top:6px";
    planted.append(text, field, button, canvas);
    stand.append(planted);
  }
}

const snapshots: DomSnapshot[] = [];

async function mount(
  registry: Registry,
  id: string,
  mode: ScreenMode,
  theme: ScreenTheme,
  options: MountOptions = {}
): Promise<MountResult> {
  const module = registry.modules[id];
  const base = { surface: id, mode, theme, locale: document.documentElement.lang };
  const refused = (reason: string): MountResult => ({
    ...base,
    frame: "none",
    state: null,
    signature: "",
    ok: false,
    reasons: [reason],
    fits: [],
    missing: [],
    pageErrors: []
  });
  if (!module) return refused("no screen module");
  root?.unmount();
  root = null;
  host?.remove();
  // Before the variant and the fixtures are built and the surface renders: "now" is the pinned instant.
  const clock = anchorClock();
  if (!clock)
    return refused(
      "the page's clock is not pinned (scripts/screens/clock.cjs): it would render the machine's date and time"
    );
  if (clock.zone !== pinnedClock()?.zone)
    return refused(`the page's time zone is ${clock.zone}, not the pinned ${pinnedClock()?.zone}`);
  pageErrors.length = 0;
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(theme);

  // The variant, built for the run's language before the surface renders; an unknown name throws here.
  variantState.reads = [];
  (window as unknown as { __screenPlants: readonly string[] }).__screenPlants =
    options.plants ?? [];
  const requested = options.variant ?? null;
  variantState.current = requested
    ? buildVariant(requested, normalizeLanguageCode(document.documentElement.lang))
    : null;

  const fake = createFakeApi(
    mode,
    mode === "success" || mode === "empty" ? module.fixtures[mode] : {},
    mode === "error" ? module.fixtures.error : {},
    mode === "loading" ? module.fixtures.loading : {}
  );
  (window as unknown as { app: unknown }).app = fake.app;
  host = document.createElement("div");
  host.id = "screen-host";
  document.body.append(host);
  const stand = document.createElement("div");
  stand.setAttribute("data-harness", "");
  stand.style.height = "100vh";
  const box = standStyle(module.fullWindow === true);
  stand.style.padding = box.padding;
  stand.style.boxSizing = "border-box";
  // The window's own box: an absolutely positioned child (an `sr-only` label deep in a scroller) is
  // contained and clipped here, as the app's `body { overflow: hidden }` does, and adds no page height.
  stand.style.position = "relative";
  stand.style.overflow = box.overflow;
  host.append(stand);
  root = createRoot(stand);

  const start = performance.now();
  const timer = readyTimer(start);
  const stopObserving = observeFrame(id, mode, () => timer.mark("frame"));
  root.render(module.render());

  const kind = registry.kinds[id] ?? "panel";
  const check = () => {
    const frame = resolveFrame(
      [...document.querySelectorAll<HTMLElement>("[data-surface]")] as FrameNode[],
      stand as FrameNode,
      id,
      mode,
      kind
    );
    const reasons = stateReasons({
      mode,
      ribbon: registry.ribbons.includes(id),
      ribbonShown: document.querySelector("[data-path-ribbon]") !== null,
      frame,
      evidence: readEvidence(document.body),
      mounted: stand.isConnected,
      missing: fake.missing()
    });
    if (reasons.length === 0) timer.mark("poll");
    return { frame: frame.frame, state: frame.state, reasons };
  };

  const last = await untilState(check, sleep, {
    timeoutMs: frameTimeoutMs,
    pollMs,
    settleMs
  });
  stopObserving();
  await document.fonts.ready;
  if (options.plants && options.plants.length > 0) plant(stand, options.plants);
  const timing = await timer.done();
  if (options.snapshot) snapshots.push(serializeDom(stand));

  const reasons = [...last.reasons];
  const reads = [...variantState.reads];
  const consumed = reads.length > 0 ? (reads[reads.length - 1]?.name ?? null) : null;
  // A variant counts for the success state, where the surface draws the data; the others draw no
  // dataset. Only a read through `screenVariant()` counts, and it must have asked for the run's
  // family (or any, for tooling) and been handed the name the run requested.
  if (requested && mode === "success") {
    const family = variantState.current?.family;
    if (reads.length === 0)
      reasons.push(`the surface never read the variant ${requested} through screenVariant()`);
    for (const read of reads) {
      if (read.family !== "*" && read.family !== family)
        reasons.push(
          `the surface asked for the ${read.family} variants, the run's is ${requested}`
        );
      if (read.name !== requested)
        reasons.push(`the surface was handed ${read.name}, not ${requested}`);
    }
  }
  if (pageErrors.length > 0) reasons.push("uncaught page error");
  return {
    ...base,
    frame: last.frame,
    state: last.state,
    signature: textSignature(stand.innerText),
    ok: reasons.length === 0,
    reasons,
    fits: [...document.querySelectorAll<HTMLElement>("[data-fit]")].map(
      (element) =>
        `${element.dataset.fit}=${element.dataset.fitLevel}@${Math.round(element.getBoundingClientRect().width)}/${element.parentElement?.clientWidth ?? 0}`
    ),
    missing: fake.missing(),
    pageErrors: [...pageErrors],
    rendered: { ...readRendered(), clock },
    variant: { requested, consumed, reads },
    timing,
    driftPx: readDrift(),
    motion: options.reducedMotion ? readMotion(document.body) : null
  };
}

export interface CompareResult {
  same: boolean;
  /** The first place the last two snapshots differ, as a sentence. */
  message: string | null;
  lines: [number, number];
}

/** Compares the last two serialized mounts (`snapshot: true`), element by element. */
function compare(): CompareResult {
  const [first, second] = snapshots.slice(-2);
  if (!first || !second) throw new Error("compare() needs two snapshots");
  const difference = firstLineDifference(first, second);
  return {
    same: difference === null,
    message: difference ? describeLineDifference(difference) : null,
    lines: [first.lines.length, second.lines.length]
  };
}

export interface ScreensApi {
  ids: string[];
  mount(
    id: string,
    mode: ScreenMode,
    theme: ScreenTheme,
    options?: MountOptions
  ): Promise<MountResult>;
  compare(): CompareResult;
  /** Forgets the snapshots (a new job starts). */
  forget(): void;
  /** The uncaught errors of the current mount so far (it changes after the mount returns). */
  errors(): string[];
  /** The uncaught errors since the job started, across all its mounts. */
  jobErrors(): string[];
  /** What still moves now, over the whole body (portals included). */
  motion(): MotionReading;
  /** The size of the page and of its content now (the page-overflow check reads it after each shot). */
  overflow(): PageOverflowReading;
}

/** Called by the generated entry: publishes the screens the bundle holds. */
export function registerScreens(
  modules: Readonly<Record<string, ScreenModule>>,
  ribbons: readonly string[],
  kinds: Readonly<Record<string, SurfaceKind>>
): void {
  const registry: Registry = { modules, ribbons, kinds };
  const api: ScreensApi = {
    ids: Object.keys(modules),
    mount: (id, mode, theme, options) => mount(registry, id, mode, theme, options),
    compare,
    forget: () => {
      snapshots.length = 0;
      jobErrors.length = 0;
    },
    jobErrors: () => [...jobErrors],
    errors: () => [...pageErrors],
    motion: () => readMotion(document.body),
    overflow: readPageOverflow
  };
  (window as unknown as { __screens: ScreensApi }).__screens = api;
}
