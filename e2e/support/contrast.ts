// The contrast scan of every journey step (F5 T137, exit bar X12). At a step screenshot the page
// reports each visible text node, input value or placeholder and top-level icon with its computed
// colour, the background colours of its ancestors, their background images and opacities; this
// module composes the effective background, measures the WCAG ratio and applies AA: 4.5:1 for text,
// 3:1 for large text (24 px, or 18.66 px at weight 700 or more) and for icons and glyphs. Disabled
// controls are exempt (WCAG 1.4.3). A colour it cannot parse, or a background image under the text,
// makes the sample unverifiable: listed apart, never a pass.
import type { Page } from "@playwright/test";

import {
  contrastRatio,
  glyphMinimum,
  textMinimum,
  type Rgb
} from "../../scripts/contrast/contrast.js";

export interface Rgba extends Rgb {
  readonly a: number;
}

const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A number, a percentage of `percentOf`, or `none` (0). */
function component(text: string, percentOf: number): number | null {
  if (text === "none") return 0;
  const match = /^(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)(%|deg)?$/iu.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return match[2] === "%" ? (value / 100) * percentOf : value;
}

/** `a b c / alpha` or `a, b, c, alpha` into the channel texts and the alpha (default 1). */
function splitArguments(inner: string): { channels: string[]; alpha: number } | null {
  const [main, slash] = inner.split("/");
  const channels = (main ?? "")
    .trim()
    .split(/[\s,]+/u)
    .filter(Boolean);
  let alphaText = slash?.trim();
  if (alphaText === undefined && channels.length === 4) alphaText = channels.pop();
  const alpha = alphaText === undefined ? 1 : component(alphaText, 1);
  if (channels.length !== 3 || alpha === null) return null;
  return { channels, alpha: clamp(alpha, 0, 1) };
}

function gamma(linear: number): number {
  const value = clamp(linear, 0, 1);
  return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** Oklab (L 0-1) to gamma-encoded sRGB 0-255, clipped to the gamut (Björn Ottosson's matrices). */
export function oklabToRgb(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: 255 * gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: 255 * gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: 255 * gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  };
}

/**
 * Parses the colour forms Chromium's computed styles use: `rgb()`/`rgba()`, `oklch()`, `oklab()`,
 * `color(srgb …)`, `color(srgb-linear …)`, hex and `transparent`. Null for anything else.
 */
export function parseCssColor(value: string): Rgba | null {
  const text = value.trim().toLowerCase();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/u.exec(text)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const byte = (index: number) => Number.parseInt(full.slice(index, index + 2), 16);
    return { r: byte(0), g: byte(2), b: byte(4), a: full.length === 8 ? byte(6) / 255 : 1 };
  }
  const call = /^([a-z-]+)\((.*)\)$/u.exec(text);
  if (!call) return null;
  const [, name, inner = ""] = call;
  if (name === "color") {
    const [space, ...rest] = inner.trim().split(/\s+/u);
    const parsed = splitArguments(rest.join(" "));
    if (!parsed) return null;
    const values = parsed.channels.map((channel) => component(channel, 1));
    if (values.some((entry) => entry === null)) return null;
    const [r, g, b] = values as [number, number, number];
    if (space === "srgb")
      return {
        r: 255 * clamp(r, 0, 1),
        g: 255 * clamp(g, 0, 1),
        b: 255 * clamp(b, 0, 1),
        a: parsed.alpha
      };
    if (space === "srgb-linear")
      return { r: 255 * gamma(r), g: 255 * gamma(g), b: 255 * gamma(b), a: parsed.alpha };
    return null;
  }
  const parsed = splitArguments(inner);
  if (!parsed) return null;
  const [first = "", second = "", third = ""] = parsed.channels;
  if (name === "rgb" || name === "rgba") {
    const values = [first, second, third].map((channel) => component(channel, 255));
    if (values.some((entry) => entry === null)) return null;
    const [r, g, b] = (values as number[]).map((entry) => clamp(entry, 0, 255)) as [
      number,
      number,
      number
    ];
    return { r, g, b, a: parsed.alpha };
  }
  if (name === "oklch" || name === "oklab") {
    const lightness = component(first, 1);
    const x = component(second, 0.4);
    const y = component(third, name === "oklch" ? 1 : 0.4);
    if (lightness === null || x === null || y === null) return null;
    const [a, b] =
      name === "oklch"
        ? [x * Math.cos((y * Math.PI) / 180), x * Math.sin((y * Math.PI) / 180)]
        : [x, y];
    return { ...oklabToRgb(lightness, a, b), a: parsed.alpha };
  }
  return null;
}

/** `top` drawn over the opaque `bottom` (straight alpha). */
export function composite(top: Rgba, bottom: Rgb): Rgb {
  return {
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a)
  };
}

/**
 * The paint of one shape inside an icon (see `collectInPage`): the computed `fill` and `stroke`
 * (colour strings, or `none`), the paint opacities, the shape's own opacity and its box area.
 */
export interface ShapePaint {
  /** The element name (`path`, `circle`, `line`…). */
  tag: string;
  fill: string;
  stroke: string;
  fillOpacity: number;
  strokeOpacity: number;
  opacity: number;
  area: number;
}

/** The box facts of one element that could hide what it holds (see `isClippedAway`). */
export interface ClipBox {
  width: number;
  height: number;
  overflow: string;
  clip: string;
  clipPath: string;
}

/**
 * Whether the element clips everything it holds away: a box of one pixel or less that cuts its
 * overflow, `clip: rect(0, 0, 0, 0)`, or `clip-path: inset(50%)` or more. This is the screen-reader-
 * only pattern (`sr-only`): the text exists for assistive technology and is not seen, so it has
 * no contrast to judge.
 */
export function isClippedAway(box: ClipBox): boolean {
  const collapsed = box.width <= 1 && box.height <= 1 && box.overflow !== "visible";
  const clippedRect = /^rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)$/u.test(box.clip);
  const clippedPath = /^inset\(\s*(50|100)%\s*\)$/u.test(box.clipPath);
  return collapsed || clippedRect || clippedPath;
}

/** What the page reports for one text, input or icon (see `collectInPage`). */
export interface ContrastSample {
  kind: "text" | "glyph";
  /** The text (cut to 80 characters) or the icon's label. */
  text: string;
  /** A short CSS path of the element, for the report. */
  path: string;
  color: string;
  /** Background colours from the element up to the root, in that order. */
  backgrounds: string[];
  /** Whether each of those elements paints a background image. */
  images: boolean[];
  /** Each element's own opacity. */
  opacities: number[];
  fontSizePx: number;
  fontWeight: number;
  /**
   * A transition or a finite animation is running on the element or an ancestor, so the computed
   * colours are somewhere between two states and say nothing about either.
   */
  animating?: boolean;
  /**
   * The elements from the sample's up to the root that could clip it away: a collapsed box, a
   * `clip` or a `clip-path`. Judged by `isClippedAway`.
   */
  boxes?: ClipBox[];
  /**
   * An icon: the paint of each shape drawn inside it. The icons of `solid-glyphs.tsx` and the line
   * samples put the paint on their children (`fill="currentColor"`), so the root's own `fill` is the
   * default black and says nothing about what the person sees; `color` is the root's paint, kept as
   * the fallback for an icon with no painted shape.
   */
  shapes?: ShapePaint[];
}

export interface ContrastFinding {
  kind: ContrastSample["kind"];
  text: string;
  path: string;
  ratio: number;
  required: number;
  foreground: string;
  background: string;
}

export interface ContrastResult {
  checked: number;
  /** Samples a person cannot see (clipped away, as a screen-reader-only text is): not judged. */
  hidden: number;
  failures: ContrastFinding[];
  unverifiable: { text: string; path: string; reason: string }[];
  /** The theme the page was drawn in when it was scanned (see `readDrawnTheme`), when known. */
  drawnTheme?: DrawnTheme;
}

export type DrawnTheme = "light" | "dark";

/**
 * Runs in the page: the theme the document is drawn in. The app's own theme setting puts a `dark` or
 * `light` class on the root and that wins; only a root with neither follows the OS colour scheme. A
 * journey switches the OS scheme, which moves the page only when the setting is "system".
 */
export function readDrawnTheme(): DrawnTheme {
  const classes = document.documentElement.classList;
  if (classes.contains("dark")) return "dark";
  if (classes.contains("light")) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** A sentence when the page was drawn in another theme than the scan was asked for, else null. */
export function themeMismatch(asked: DrawnTheme, drawn: DrawnTheme | undefined): string | null {
  if (drawn === undefined || drawn === asked) return null;
  return `the page was drawn in ${drawn}, not ${asked}: the theme setting is not "system", so the colour-scheme switch did not reach it`;
}

/** AA for this sample: 3:1 for glyphs and large text, 4.5:1 otherwise. */
export function requiredRatio(sample: Pick<ContrastSample, "kind" | "fontSizePx" | "fontWeight">) {
  if (sample.kind === "glyph") return glyphMinimum;
  const large = sample.fontSizePx >= 24 || (sample.fontSizePx >= 18.66 && sample.fontWeight >= 700);
  return large ? glyphMinimum : textMinimum;
}

const unpainted = (paint: string) => paint === "" || paint === "none" || paint === "transparent";

/**
 * The colour a person reads an icon in: the fill of its largest filled shape (a solid glyph's disc
 * or triangle; the cut-out strokes drawn on it are not its colour), else the stroke of its largest
 * stroked shape (an outline icon), else the root's own paint. Paint and shape opacities apply. Null
 * when the paint cannot be read (a gradient, an unknown colour form).
 */
export function glyphForeground(
  shapes: readonly ShapePaint[] | undefined,
  rootPaint: string
): Rgba | null {
  const largest = (candidates: readonly ShapePaint[]) =>
    candidates.reduce((best, shape) => (shape.area > best.area ? shape : best));
  // A line has no interior: its computed `fill` is the default black and nothing is drawn with it.
  const filled = (shapes ?? []).filter(
    (shape) =>
      shape.tag !== "line" && !unpainted(shape.fill) && shape.fillOpacity * shape.opacity > 0
  );
  const stroked = (shapes ?? []).filter(
    (shape) => !unpainted(shape.stroke) && shape.strokeOpacity * shape.opacity > 0
  );
  let paint = rootPaint;
  let alpha = 1;
  if (filled.length > 0) {
    const shape = largest(filled);
    paint = shape.fill;
    alpha = shape.fillOpacity * shape.opacity;
  } else if (stroked.length > 0) {
    const shape = largest(stroked);
    paint = shape.stroke;
    alpha = shape.strokeOpacity * shape.opacity;
  }
  const colour = parseCssColor(paint);
  return colour && { ...colour, a: colour.a * alpha };
}

const css = (colour: Rgb) =>
  `rgb(${Math.round(colour.r)}, ${Math.round(colour.g)}, ${Math.round(colour.b)})`;

/** A colour with premultiplied channels (0-255 scaled by alpha) and its alpha. */
interface Premultiplied {
  r: number;
  g: number;
  b: number;
  a: number;
}

const premultiply = (colour: Rgba): Premultiplied => ({
  r: colour.r * colour.a,
  g: colour.g * colour.a,
  b: colour.b * colour.a,
  a: colour.a
});

const over = (top: Premultiplied, bottom: Premultiplied): Premultiplied => ({
  r: top.r + bottom.r * (1 - top.a),
  g: top.g + bottom.g * (1 - top.a),
  b: top.b + bottom.b * (1 - top.a),
  a: top.a + bottom.a * (1 - top.a)
});

/**
 * What one pixel of the element looks like over the window's white, drawn the way the browser does:
 * each element paints its own background, then what it holds (the next element in, or the paint
 * itself at the sample's own element), and its `opacity` fades that whole group, so a faded ancestor
 * fades the opaque panel and the text inside it together and toward what lies behind it.
 */
function renderPixel(
  layers: readonly Rgba[],
  opacities: readonly number[],
  paint: Rgba | null
): Rgb {
  let group: Premultiplied | null = null;
  layers.forEach((layer, index) => {
    let buffer = premultiply(layer);
    if (index === 0 && paint) buffer = over(premultiply(paint), buffer);
    if (group) buffer = over(group, buffer);
    const opacity = opacities[index] ?? 1;
    group = {
      r: buffer.r * opacity,
      g: buffer.g * opacity,
      b: buffer.b * opacity,
      a: buffer.a * opacity
    };
  });
  const pixel = over(group ?? { r: 0, g: 0, b: 0, a: 0 }, premultiply(white));
  return { r: pixel.r, g: pixel.g, b: pixel.b };
}

/**
 * The effective colours of a sample: the background and the foreground as the person sees them,
 * the layers of every ancestor (tints, translucent fills, opacity) composed over the window's white.
 * Null with a reason when that cannot be known.
 */
export function effectiveColours(
  sample: ContrastSample
): { foreground: Rgb; background: Rgb } | { reason: string } {
  const foreground =
    sample.kind === "glyph"
      ? glyphForeground(sample.shapes, sample.color)
      : parseCssColor(sample.color);
  const layers = sample.backgrounds.map(parseCssColor);
  if (!foreground || layers.some((layer) => layer === null))
    return { reason: `unparsed colour (${[sample.color, ...sample.backgrounds].join(" | ")})` };
  if (sample.animating) return { reason: "colour in transition" };
  const painted = layers as Rgba[];
  // How much of a layer shows: its own alpha, faded by the opacity of its element and every ancestor.
  const shown = (index: number) =>
    (painted[index] as Rgba).a *
    sample.opacities.slice(index).reduce((product, value) => product * value, 1);
  // A background image decides the colour only down to the nearest layer that hides what is behind.
  const start = painted.findIndex((_layer, index) => shown(index) >= 0.999);
  if (sample.images.slice(0, start === -1 ? undefined : start + 1).some(Boolean))
    return { reason: "background image under the element" };
  return {
    foreground: renderPixel(painted, sample.opacities, foreground),
    background: renderPixel(painted, sample.opacities, null)
  };
}

export function evaluateSamples(samples: readonly ContrastSample[]): ContrastResult {
  const result: ContrastResult = { checked: 0, hidden: 0, failures: [], unverifiable: [] };
  for (const sample of samples) {
    if (sample.boxes?.some(isClippedAway)) {
      result.hidden += 1;
      continue;
    }
    const colours = effectiveColours(sample);
    if ("reason" in colours) {
      result.unverifiable.push({ text: sample.text, path: sample.path, reason: colours.reason });
      continue;
    }
    result.checked += 1;
    const ratio = contrastRatio(colours.foreground, colours.background);
    const required = requiredRatio(sample);
    if (ratio + 1e-9 < required)
      result.failures.push({
        kind: sample.kind,
        text: sample.text,
        path: sample.path,
        ratio: Math.round(ratio * 100) / 100,
        required,
        foreground: css(colours.foreground),
        background: css(colours.background)
      });
  }
  return result;
}

/**
 * Runs in the page: the samples of the visible viewport. Self-contained (Playwright sends its
 * source), so it repeats nothing from Node: colours stay the computed strings.
 */
export function collectInPage(limit: number): ContrastSample[] {
  const samples: ContrastSample[] = [];
  const width = window.innerWidth;
  const height = window.innerHeight;
  const inView = (rect: DOMRect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < height &&
    rect.left < width;
  const visible = (element: Element) => {
    const check = (element as Element & { checkVisibility?: (options: object) => boolean })
      .checkVisibility;
    if (check && !check.call(element, { opacityProperty: true, visibilityProperty: true }))
      return false;
    return inView(element.getBoundingClientRect());
  };
  // Inactive controls are exempt (WCAG 1.4.3 and 1.4.11): a disabled control or fieldset, anything
  // inside an element marked inactive (`aria-disabled`, Radix's `data-disabled`) or inert, and the
  // label of a disabled control. cmdk writes `data-disabled="false"` on every enabled item, so
  // that value does not mark anything inactive.
  const exempt = (element: Element) => {
    if (
      element.closest(
        ':disabled, [aria-disabled="true"], [data-disabled]:not([data-disabled="false"]), [inert]'
      ) !== null
    )
      return true;
    const control = (element.closest("label") as HTMLLabelElement | null)?.control;
    return control instanceof HTMLElement && control.matches(":disabled");
  };
  const pathOf = (element: Element) => {
    const parts: string[] = [];
    for (let node: Element | null = element; node && parts.length < 4; node = node.parentElement) {
      const id = node.id ? `#${node.id}` : "";
      const surface = node.getAttribute("data-surface");
      parts.unshift(
        `${node.tagName.toLowerCase()}${id}${surface ? `[data-surface=${surface}]` : ""}`
      );
    }
    return parts.join(" > ");
  };
  const add = (element: Element, kind: "text" | "glyph", text: string, color: string) => {
    const backgrounds: string[] = [];
    const images: boolean[] = [];
    const opacities: number[] = [];
    const boxes: ClipBox[] = [];
    let animating = false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      for (const animation of node.getAnimations()) {
        const end = animation.effect?.getComputedTiming().endTime;
        if (animation.playState === "running" && typeof end === "number" && Number.isFinite(end))
          animating = true;
      }
      backgrounds.push(style.backgroundColor);
      images.push(style.backgroundImage !== "none" && style.backgroundImage !== "");
      opacities.push(Number(style.opacity));
      const rect = node.getBoundingClientRect();
      if (
        (rect.width <= 1 && rect.height <= 1) ||
        (style.clip !== "auto" && style.clip !== "") ||
        style.clipPath !== "none"
      )
        boxes.push({
          width: rect.width,
          height: rect.height,
          overflow: style.overflow,
          clip: style.clip,
          clipPath: style.clipPath
        });
    }
    const style = getComputedStyle(element);
    samples.push({
      kind,
      text: text.slice(0, 80),
      path: pathOf(element),
      color,
      backgrounds,
      images,
      opacities,
      fontSizePx: Number.parseFloat(style.fontSize),
      fontWeight: Number(style.fontWeight) || 400,
      boxes,
      animating
    });
  };
  const seen = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node && samples.length < limit; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const parent = node.parentElement;
    if (!text || !parent || seen.has(parent)) continue;
    if (parent.closest("script, style, noscript, template, title")) continue;
    range.selectNodeContents(node);
    if (!inView(range.getBoundingClientRect()) || !visible(parent) || exempt(parent)) continue;
    seen.add(parent);
    const style = getComputedStyle(parent);
    const inSvg = parent.closest("svg") !== null;
    const color = inSvg ? style.fill : style.color;
    if (color === "none") continue;
    add(parent, "text", text, color);
  }
  for (const field of Array.from(document.querySelectorAll("input, textarea, select"))) {
    if (samples.length >= limit) break;
    const input = field as HTMLInputElement;
    const hiddenTypes = ["hidden", "checkbox", "radio", "range", "color", "file", "image"];
    if (hiddenTypes.includes(input.type) || !visible(input) || exempt(input)) continue;
    if (input.value) add(input, "text", input.value, getComputedStyle(input).color);
    else if (input.placeholder)
      add(input, "text", input.placeholder, getComputedStyle(input, "::placeholder").color);
  }
  for (const icon of Array.from(document.querySelectorAll("svg"))) {
    if (samples.length >= limit) break;
    if (icon.parentElement?.closest("svg")) continue;
    const rect = icon.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8 || !visible(icon) || exempt(icon)) continue;
    const style = getComputedStyle(icon);
    const stroke = style.stroke;
    const color = stroke && stroke !== "none" && stroke !== "transparent" ? stroke : style.fill;
    const shapes: ShapePaint[] = [];
    for (const shape of Array.from(
      icon.querySelectorAll("path, circle, rect, ellipse, line, polyline, polygon")
    )) {
      const paint = getComputedStyle(shape);
      let area = 0;
      try {
        const box = (shape as SVGGraphicsElement).getBBox();
        // A line has no area; one pixel of height keeps it comparable with the shapes beside it.
        area = Math.max(box.width, 1) * Math.max(box.height, 1);
      } catch {
        // A shape that is not rendered has no box and nothing to judge.
      }
      shapes.push({
        tag: shape.tagName.toLowerCase(),
        fill: paint.fill,
        stroke: paint.stroke,
        fillOpacity: Number(paint.fillOpacity),
        strokeOpacity: Number(paint.strokeOpacity),
        opacity: Number(paint.opacity),
        area
      });
    }
    const drawn = (paint: string) => paint !== "" && paint !== "none";
    if (!drawn(color) && !shapes.some((shape) => drawn(shape.fill) || drawn(shape.stroke)))
      continue;
    const label =
      icon.getAttribute("aria-label") ??
      icon.closest("[aria-label]")?.getAttribute("aria-label") ??
      "icon";
    add(icon, "glyph", label, color);
    const added = samples[samples.length - 1];
    if (added) added.shapes = shapes;
  }
  return samples;
}

/**
 * Runs in the page: waits until every transition and finite animation has ended (a theme switch
 * starts a 120 ms colour transition on each button, and the scan would read the colours halfway
 * between the two themes), then two frames for the last paint. A moving ring or pulse never ends and
 * is not waited for. Returns how many were still running at the deadline.
 */
export async function settleInPage(timeoutMs: number): Promise<number> {
  const running = () =>
    document.getAnimations().filter((animation) => {
      const end = animation.effect?.getComputedTiming().endTime;
      return (
        (animation.playState === "running" || animation.pending) &&
        typeof end === "number" &&
        Number.isFinite(end)
      );
    });
  const deadline = performance.now() + timeoutMs;
  for (
    let pending = running();
    pending.length > 0 && performance.now() < deadline;
    pending = running()
  )
    await Promise.race([
      Promise.allSettled(pending.map((animation) => animation.finished)),
      new Promise((done) => setTimeout(done, Math.max(0, deadline - performance.now())))
    ]);
  // Two frames, or a quarter of a second in a window that draws none.
  await new Promise<void>((done) => {
    let frames = 0;
    const tick = () => (++frames >= 2 ? done() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
    setTimeout(done, 250);
  });
  return running().length;
}

/** Lets the page's transitions and animations finish (see `settleInPage`). */
export async function settleAnimations(page: Page, timeoutMs = 2_000): Promise<void> {
  await page.evaluate(settleInPage, timeoutMs);
}

/** How a wait for still colours ended (see `settleStillInPage`). */
export interface StillOutcome {
  /** True when the page held still for the whole quiet window before the deadline. */
  still: boolean;
  /** Finite transitions and animations still running when the wait ended (0 when still). */
  running: number;
  /** How long the wait took, in milliseconds. */
  waitedMs: number;
}

/**
 * Runs in the page: waits until the colours are still, for a screenshot. `settleInPage` returns as soon
 * as nothing runs, and a transition that has not started yet does not run: the app moves its theme
 * class in a React effect after the scheme change, so the 120 ms colour transitions start a frame or
 * more after the switch and a wait that looked too early saw a still page. This one requires a quiet
 * window: no finite transition or animation running at any check (each check flushes style, so a
 * class that just moved has started its transitions) for at least `quietMs` since the wait began and
 * for two painted frames since the last one ended (or a quarter of a second in a window that draws
 * none). A transition that starts inside the window is waited for and the frames count again. An
 * endless spinner or pulse is not counted, nor a CSS transition of a property that cannot move a
 * colour (a progress bar's `width` restarts on every tick). At `timeoutMs` it stops and says so
 * (`still: false`).
 */
export async function settleStillInPage(options: {
  quietMs: number;
  timeoutMs: number;
}): Promise<StillOutcome> {
  // A CSS transition counts only when its property can move a colour; a CSS animation or a Web
  // Animation always counts (it may animate anything).
  const sides = "(-(top|right|bottom|left|block|inline)(-(start|end))?)?";
  const colourBearing = new RegExp(
    "^(all|.*color|background|opacity|box-shadow|text-shadow|fill|stroke|filter|" +
      `(-webkit-)?backdrop-filter|outline|border${sides})$`,
    "u"
  );
  const running = () =>
    document.getAnimations().filter((animation) => {
      const end = animation.effect?.getComputedTiming().endTime;
      const property = (animation as { transitionProperty?: unknown }).transitionProperty;
      return (
        (animation.playState === "running" || animation.pending) &&
        typeof end === "number" &&
        Number.isFinite(end) &&
        (typeof property !== "string" || colourBearing.test(property))
      );
    });
  // One painted frame (true), or 50 ms without one (false).
  const tick = () =>
    new Promise<boolean>((done) => {
      let frame = 0;
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        done(false);
      }, 50);
      frame = requestAnimationFrame(() => {
        clearTimeout(timer);
        done(true);
      });
    });
  const start = performance.now();
  const deadline = start + options.timeoutMs;
  let lastMoving = start;
  let frames = 0;
  for (;;) {
    const now = performance.now();
    const pending = running();
    if (pending.length > 0) {
      if (now >= deadline) return { still: false, running: pending.length, waitedMs: now - start };
      // Checked again at least every 50 ms: in a window that draws no frames a transition's
      // `finished` may not settle when its time is up, while `running()` (which flushes style) sees it.
      await Promise.race([
        Promise.allSettled(pending.map((animation) => animation.finished)),
        new Promise((done) => setTimeout(done, Math.max(0, Math.min(50, deadline - now))))
      ]);
      lastMoving = performance.now();
      frames = 0;
      continue;
    }
    const painted = frames >= 2 || now - lastMoving >= 250;
    if (painted && now - start >= options.quietMs)
      return { still: true, running: 0, waitedMs: now - start };
    if (now >= deadline) return { still: false, running: 0, waitedMs: now - start };
    if (await tick()) frames += 1;
  }
}

/**
 * The quiet window of `waitForStillColours`: a margin for a transition that starts late (a component
 * that follows the theme in an effect of its own, after the root's class moved). It is a margin, not
 * derived from any transition's duration: a transition that starts inside it is waited for in full.
 */
export const stillQuietMs = 150;

/** Waits until the page's colours are still, or the deadline (see `settleStillInPage`). */
export async function waitForStillColours(
  page: Page,
  options: { quietMs?: number; timeoutMs?: number } = {}
): Promise<StillOutcome> {
  return page.evaluate(settleStillInPage, {
    quietMs: options.quietMs ?? stillQuietMs,
    timeoutMs: options.timeoutMs ?? 3_000
  });
}

/**
 * The scan of the page as it is now (the caller sets the theme and waits for it first). The page is
 * settled first, and a colour that is still in transition is listed as unverifiable, never judged.
 */
export async function scanContrast(page: Page, limit = 4_000): Promise<ContrastResult> {
  await settleAnimations(page);
  const samples = await page.evaluate(collectInPage, limit);
  return { ...evaluateSamples(samples), drawnTheme: await page.evaluate(readDrawnTheme) };
}
