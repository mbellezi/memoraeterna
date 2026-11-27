// The contrast scan of every journey step (F5 T137, exit bar X12). At a step screenshot the page
// reports each visible text node, input value or placeholder and top-level icon with its computed
// colour, the background colours of its ancestors, their background images and opacities; this
// module composes the effective background, measures the WCAG ratio and applies AA: 4.5:1 for text,
// 3:1 for large text (24 px, or 18.66 px at weight 700 or more) and for icons and glyphs. Disabled
// controls are exempt (WCAG 1.4.3). A colour it cannot parse, or a background image under the text,
// makes the sample unverifiable: listed apart, never a pass.
//
// The screens tool's `--contrast` (F6 T221, D21) runs the same page function with options: the ground
// is then also read through the elements painted beneath and over the sample (`layers`), and boundary,
// mark, canvas and focus samples join the text and glyph ones (`controls`, `focus`). Its verdicts
// are in `contrast-surface.ts`; the journeys call it with no options and get the text and icon samples only.
// Both read an icon alike: a drawing larger than an icon and a legend swatch (hidden, plain shapes, words
// beside it) are keys, not icons, so neither scan judges them as a glyph unless the design tags them.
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
  /** The shape's box has no width or no height: a straight stroke, which has no interior to fill. */
  flat?: boolean;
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

/** What the page can be asked to add to its reading (see `collectInPage`). All off by default (the journeys). */
export interface CollectOptions {
  /** Resolve each sample's ground through the elements painted beneath it and over it, not through its ancestors alone. */
  layers?: boolean;
  /** Sample the boundary of every field and bordered control, the marks the design tags, and every canvas. */
  controls?: boolean;
  /** Drive focus on every tab stop and sample the indicator it draws. */
  focus?: boolean;
  /** The most controls sampled for boundaries and marks (default 2,000). */
  controlLimit?: number;
  /** The most tab stops focused (default 400). */
  focusLimit?: number;
  /** The most scroll steps taken over all the scroll containers (default 40). */
  sweepLimit?: number;
}

/**
 * Something painted at a sample point that is not one of the sample's ancestors: `at` is the index,
 * in the sample's own chain (0 is the element, 1 its parent...), of the nearest ancestor they share.
 * Beneath the sample it is painted over that ancestor's background and under the next one in; over
 * the sample (`covers`) it hides or tints what the person reads.
 */
export interface Underlay {
  path: string;
  at: number;
  /** The paint as a computed colour (a background colour, or an SVG shape's fill or stroke at the point). */
  background: string;
  /** The element's opacity and its ancestors' below the shared ancestor, times the paint's own opacity. */
  opacity: number;
  /** A background image the element paints (`url()`), or a gradient. */
  image?: "image" | "gradient";
  /** A canvas, picture, image or video: pixels the DOM cannot read. */
  media?: string;
  /** A blend mode, filter or backdrop filter on the element: the colour is not what its style says. */
  effect?: string;
}

/** One place on a sample, with what the page found painted there beside its ancestors. */
export interface GroundPoint {
  x: number;
  y: number;
  /** Beneath the sample, in paint order from the bottom up. */
  underlays?: Underlay[];
  /** Over the sample, in paint order from the bottom up. */
  covers?: Underlay[];
  /** The element at the point could not be found (it takes no hit): the ground there is unknown. */
  unresolved?: boolean;
}

/** The style a focus indicator can come from, read from one element (see `collectInPage`). */
export interface FocusSignature {
  outlineStyle: string;
  outlineWidth: string;
  outlineOffset: string;
  outlineColor: string;
  boxShadow: string;
  /** Top, right, bottom, left, joined with `|`. */
  borderColor: string;
  borderWidth: string;
  background: string;
}

/** What focusing a tab stop changed, per element from the control up (depth 0, 1, 2, 3). */
export interface FocusFacts {
  /** False when `focus()` did not leave the element focused. */
  took: boolean;
  levels: { depth: number; before: FocusSignature; after: FocusSignature }[];
  /** The ring a component names (`data-contrast-focus-ring`) and draws from its own state after the focus. */
  ring?: { color: string; alpha: number };
}

/** What the page reports for one text, input, icon or control (see `collectInPage`). */
export interface ContrastSample {
  /**
   * `text` and `glyph` are judged by AA; `boundary` (a field or bordered control), `mark` (a tagged
   * chart mark), `focus` (a tab stop's focus indicator), `canvas` (pixels the DOM cannot read) and
   * `skipped` (a count of elements the page could not sample, with the reason) only come back when
   * the page was asked for them.
   */
  kind: "text" | "glyph" | "boundary" | "mark" | "focus" | "canvas" | "skipped";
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
  // From here on, only when the page was given options.
  /** The element's role and accessible name, so a finding can be found by a person. */
  role?: string;
  name?: string;
  /** Which of `images` is a gradient and not a picture. */
  gradients?: boolean[];
  /** Per chain element: `mix-blend-mode`, `filter` or `backdrop-filter` when it has one, else "". */
  effects?: string[];
  /** The places sampled, with what lies beneath and over each. */
  points?: GroundPoint[];
  /** The registered exception the element itself names (`data-contrast-exception`), a rule id of `scripts/contrast`. */
  exception?: string;
  /** The element carries `data-contrast-mark`: the only kind of element an exception can apply to. */
  markTag?: boolean;
  /** `data-contrast-bar="name"`: the text is a chart name and meets the names bar. */
  bar?: string;
  /** A boundary sample: what the control draws as its edge (its fill is `backgrounds[0]`). */
  control?: ControlFacts;
  /**
   * A mark sample: the mark's name and paint (`color` is the paint, `paintAlpha` its own opacity). A shape that
   * draws a fill and a stroke also reports the stroke: a hollow mark (a disc filled with the sheet colour and
   * ringed in its hue) is its stroke, which `contrast-surface.ts` reads when the fill is the ground itself.
   */
  mark?: { name: string; paintAlpha: number; stroke?: { color: string; alpha: number } };
  /** A focus sample: what focusing the element changed. */
  focus?: FocusFacts;
  /** A skipped sample: why, and how many. */
  reason?: string;
  count?: number;
}

/** The edge a control draws: its borders and the solid rings it paints with a shadow. */
export interface ControlFacts {
  /** A text field, select or the like. */
  field: boolean;
  /**
   * The control owes a 3:1 boundary (WCAG 1.4.11: where it is needed to identify it): a field, a choice
   * control, a control tagged a mark, or one that shows no text and no glyph. A button, tab, row or card
   * that shows its label is identified by it: its hairline edge is advisory.
   */
  owes: boolean;
  /** An outline the control draws at rest. */
  outline?: { width: number; color: string; offset: number };
  borders: {
    side: "top" | "right" | "bottom" | "left";
    width: number;
    style: string;
    color: string;
  }[];
  /** The computed `box-shadow`, parsed by the judge. */
  boxShadow: string;
  /** For a field: the boxes that hug it and draw an edge (depth 1 is its parent), which count as its edge. */
  wrappers?: {
    depth: number;
    borders: {
      side: "top" | "right" | "bottom" | "left";
      width: number;
      style: string;
      color: string;
    }[];
    boxShadow: string;
  }[];
}

export interface ContrastFinding {
  kind: "text" | "glyph";
  text: string;
  path: string;
  ratio: number;
  required: number;
  foreground: string;
  background: string;
}

export interface SkippedReading {
  count: number;
  examples: string[];
}

export interface ContrastResult {
  checked: number;
  /** Samples a person cannot see (clipped away, as a screen-reader-only text is): not judged. */
  hidden: number;
  failures: ContrastFinding[];
  unverifiable: { text: string; path: string; reason: string }[];
  /**
   * What the scan left out by the design's own tags, counted, never silent: `drawing` is a chart root
   * (`data-contrast-drawing`), `swatch` a key swatch with its own label (`data-contrast-key`), `mark` a
   * `data-contrast-mark` inside such a root that the journeys' page cannot judge on what it is painted on
   * (the screens' scan judges it).
   * `examples` are the first few elements' short selectors, `<path>: <words or name>`.
   */
  skipped: { drawing: SkippedReading; swatch: SkippedReading; mark: SkippedReading };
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
  // A line, or a path that is a straight stroke, has no interior: its computed `fill` is the default
  // black and nothing is drawn with it (the "!" of a warning triangle).
  const filled = (shapes ?? []).filter(
    (shape) =>
      shape.tag !== "line" &&
      shape.flat !== true &&
      !unpainted(shape.fill) &&
      shape.fillOpacity * shape.opacity > 0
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

/**
 * Every paint a person can read an icon by: the fill of its largest filled shape and the stroke of its
 * largest stroked one (a dot with a strong ring is as visible as its ring). The screens tool judges the
 * better of them; the journeys keep `glyphForeground` (the fill first). Falls back to the root paint.
 */
export function glyphCandidates(
  shapes: readonly ShapePaint[] | undefined,
  rootPaint: string
): Rgba[] {
  const largest = (candidates: readonly ShapePaint[]) =>
    candidates.reduce((best, shape) => (shape.area > best.area ? shape : best));
  const filled = (shapes ?? []).filter(
    (shape) =>
      shape.tag !== "line" &&
      shape.flat !== true &&
      !unpainted(shape.fill) &&
      shape.fillOpacity * shape.opacity > 0
  );
  const stroked = (shapes ?? []).filter(
    (shape) => !unpainted(shape.stroke) && shape.strokeOpacity * shape.opacity > 0
  );
  const found: Rgba[] = [];
  const add = (paint: string, alpha: number) => {
    const colour = parseCssColor(paint);
    if (colour) found.push({ ...colour, a: colour.a * alpha });
  };
  if (filled.length > 0) {
    const shape = largest(filled);
    add(shape.fill, shape.fillOpacity * shape.opacity);
  }
  if (stroked.length > 0) {
    const shape = largest(stroked);
    add(shape.stroke, shape.strokeOpacity * shape.opacity);
  }
  if (found.length === 0) add(rootPaint, 1);
  return found;
}

export const css = (colour: Rgb) =>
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

/** A layer that is not an ancestor of the sample, painted over `chain[at]`'s own background (see `Underlay`). */
interface PaintedUnder {
  at: number;
  colour: Rgba;
}

/**
 * What one pixel of the element looks like over the window's white, drawn the way the browser does:
 * each element paints its own background, then what lies beneath its content (`under`: elements that
 * are not its ancestors, painted after it and before the next element in), then what it holds (the
 * next element in, or the paint itself at the sample's own element), and its `opacity` fades that
 * whole group, so a faded ancestor fades the opaque panel and the text inside it together and toward
 * what lies behind it.
 */
function renderPixel(
  layers: readonly Rgba[],
  opacities: readonly number[],
  paint: Rgba | null,
  under: readonly PaintedUnder[] = []
): Rgb {
  let group: Premultiplied | null = null;
  layers.forEach((layer, index) => {
    let buffer = premultiply(layer);
    for (const lower of under)
      if (lower.at === index) buffer = over(premultiply(lower.colour), buffer);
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

/** Why a ground cannot be known: a code to count by, and a sentence to read. */
export type UnverifiableCode =
  | "unparsed-colour"
  | "transition"
  | "image"
  | "gradient"
  | "canvas"
  | "media"
  | "effect"
  | "covered"
  | "unresolved-ground"
  | "offscreen"
  | "clipped"
  | "cap"
  | "generated-text"
  | "frame"
  | "shadow"
  | "drawing"
  | "swatch"
  | "mark"
  | "native-focus-ring"
  | "focus-lost"
  | "unsettled";

export interface Unverifiable {
  code: UnverifiableCode;
  reason: string;
}

export interface GroundOptions {
  /** The first chain element that counts (0 is the element itself, 1 its parent: a control's host). */
  from?: number;
  /** The place sampled; its underlays join the chain. */
  point?: GroundPoint;
  /** Painted over the first counted element (the text, mark or border colour). */
  paint?: Rgba | null;
}

/**
 * What a mark says of itself when the ground under it is read: how wide it is (its stroke when it is drawn by
 * its stroke, its thinnest side when filled) and, for a straight line, its direction on the screen. A stroke no
 * wider than that, and not lying along the mark, is a line it crosses, not the ground it stands on.
 */
export interface MarkCrossing {
  width: number;
  direction: { x: number; y: number } | null;
}

export const isUnverifiable = (value: object): value is Unverifiable => "code" in value;

/**
 * The colour of what lies behind (and with `paint`, the paint over) one place of a sample: the
 * chain of ancestors from `from` up, the elements painted beneath it at the point, everything
 * composed over the window's white as the browser draws it. Whatever it cannot know (an unparsed
 * colour, a colour in transition, an image, a gradient, a canvas, a blend or filter) is returned as
 * an `Unverifiable`, never guessed.
 */
export function groundAt(
  sample: ContrastSample,
  options: GroundOptions = {}
): { background: Rgb; painted: Rgb | null } | Unverifiable {
  const from = options.from ?? 0;
  const layers = sample.backgrounds.slice(from).map(parseCssColor);
  const lower = (options.point?.underlays ?? []).filter((entry) => entry.at >= from);
  const lowerColours = lower.map((entry) => parseCssColor(entry.background));
  if (layers.some((layer) => layer === null) || lowerColours.some((layer) => layer === null))
    return {
      code: "unparsed-colour",
      reason: `unparsed colour (${[sample.color, ...sample.backgrounds, ...lower.map((entry) => entry.background)].join(" | ")})`
    };
  if (sample.animating) return { code: "transition", reason: "colour in transition" };
  const painted = layers as Rgba[];
  const opacities = sample.opacities.slice(from);
  // How much of a layer shows: its own alpha, faded by the opacity of its element and every ancestor.
  const shown = (index: number) =>
    (painted[index] as Rgba).a *
    opacities.slice(index).reduce((product, value) => product * value, 1);
  // A background image decides the colour only down to the nearest layer that hides what is behind.
  const start = painted.findIndex((_layer, index) => shown(index) >= 0.999);
  const reaches = start === -1 ? painted.length : start + 1;
  const imageAt = sample.images.slice(from).slice(0, reaches).findIndex(Boolean);
  if (imageAt !== -1) {
    const gradient = sample.gradients?.[from + imageAt] === true;
    return {
      code: gradient ? "gradient" : "image",
      reason: gradient
        ? "background gradient under the element"
        : "background image under the element"
    };
  }
  const effect = sample.effects
    ?.slice(from)
    .slice(0, reaches)
    .find((entry) => entry !== "");
  if (effect) return { code: "effect", reason: `${effect} on an element under the sample` };
  const under: PaintedUnder[] = [];
  for (const [index, entry] of lower.entries()) {
    const at = entry.at - from;
    if (at >= reaches) continue; // hidden behind an opaque element
    if (entry.media)
      return {
        code: entry.media === "canvas" ? "canvas" : "media",
        reason: `${entry.media} under the sample (${entry.path}): pixels the page cannot read`
      };
    if (entry.image)
      return {
        code: entry.image === "gradient" ? "gradient" : "image",
        reason: `background ${entry.image} under the sample (${entry.path})`
      };
    if (entry.effect)
      return {
        code: "effect",
        reason: `${entry.effect} on an element under the sample (${entry.path})`
      };
    const colour = lowerColours[index] as Rgba;
    under.push({ at, colour: { ...colour, a: colour.a * entry.opacity } });
  }
  return {
    background: renderPixel(painted, opacities, null, under),
    painted: options.paint ? renderPixel(painted, opacities, options.paint, under) : null
  };
}

/**
 * The effective colours of a sample: the background and the foreground as the person sees them,
 * the layers of every ancestor (tints, translucent fills, opacity) composed over the window's white.
 * Null with a reason when that cannot be known.
 */
export function effectiveColours(
  sample: ContrastSample,
  point?: GroundPoint
): { foreground: Rgb; background: Rgb } | Unverifiable {
  const foreground =
    sample.kind === "glyph"
      ? glyphForeground(sample.shapes, sample.color)
      : parseCssColor(sample.color);
  if (!foreground)
    return {
      code: "unparsed-colour",
      reason: `unparsed colour (${[sample.color, ...sample.backgrounds].join(" | ")})`
    };
  const found = groundAt(sample, point ? { point, paint: foreground } : { paint: foreground });
  if (isUnverifiable(found)) return found;
  return { foreground: found.painted as Rgb, background: found.background };
}

export function evaluateSamples(samples: readonly ContrastSample[]): ContrastResult {
  const result: ContrastResult = {
    checked: 0,
    hidden: 0,
    failures: [],
    unverifiable: [],
    skipped: {
      drawing: { count: 0, examples: [] },
      swatch: { count: 0, examples: [] },
      mark: { count: 0, examples: [] }
    }
  };
  for (const sample of samples) {
    // What the design's tags leave out is counted with its examples, never dropped.
    if (
      sample.kind === "skipped" &&
      (sample.reason === "drawing" || sample.reason === "swatch" || sample.reason === "mark")
    ) {
      const entry = result.skipped[sample.reason];
      entry.count += sample.count ?? 0;
      entry.examples = [
        ...entry.examples,
        ...sample.text.split("\n").filter((example) => example !== "")
      ].slice(0, 5);
      continue;
    }
    // The text and glyph samples are the journeys' (the other kinds are judged by `judgeSurface`).
    if (sample.kind !== "text" && sample.kind !== "glyph") continue;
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
 * source, and the screens tool sends it as text), so it repeats nothing from Node: colours stay the
 * computed strings. With no `options` it returns the text, input and icon samples the journeys judge.
 * With options (the screens tool, F6 T221) it also reads each sample's ground through the elements
 * painted beneath and over it (and through the `::before` and `::after` that paint a layer),
 * scrolls every scroll container through its extent so what lies below the fold is read too, samples
 * the boundary of fields and bordered controls, the marks the design tags (`data-contrast-mark`),
 * every canvas, and the focus indicator of every tab stop, then puts the page back (the injected
 * styles removed, the scroll positions and the focus where they were). Whatever it cannot read is
 * counted, with a reason, in `skipped` samples, never dropped.
 */
export async function collectInPage(
  limit: number,
  options?: CollectOptions
): Promise<ContrastSample[]> {
  const samples: ContrastSample[] = [];
  const asked = options ?? {};
  const layered = Boolean(asked.layers || asked.controls || asked.focus);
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
  // inside an element marked inactive (`aria-disabled`, Radix's `data-disabled`) and, for the
  // journeys, anything inert, and the label of a disabled control. cmdk writes `data-disabled="false"`
  // on every enabled item, so that value does not mark anything inactive. The screens tool judges
  // inert content that is still painted (it is drawn, so a person reads it) and counts what it exempts.
  const inactiveSelector = layered
    ? ':disabled, [aria-disabled="true"], [data-disabled]:not([data-disabled="false"])'
    : ':disabled, [aria-disabled="true"], [data-disabled]:not([data-disabled="false"]), [inert]';
  const exempt = (element: Element) => {
    if (element.closest(inactiveSelector) !== null) return true;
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
  const clear = (colour: string) =>
    colour === "" ||
    colour === "transparent" ||
    colour === "rgba(0, 0, 0, 0)" ||
    /\/\s*0\s*\)$/u.test(colour);
  const text80 = (value: string | null | undefined) =>
    (value ?? "").replace(/\s+/gu, " ").trim().slice(0, 80);
  const roleOf = (element: Element): string => {
    const explicit = element.getAttribute("role")?.split(/\s+/u)[0];
    if (explicit) return explicit;
    const tag = element.tagName.toLowerCase();
    if (tag === "a") return element.hasAttribute("href") ? "link" : "generic";
    if (tag === "input") {
      const kinds: Record<string, string> = {
        checkbox: "checkbox",
        radio: "radio",
        range: "slider",
        number: "spinbutton",
        search: "searchbox",
        button: "button",
        submit: "button",
        reset: "button"
      };
      return kinds[(element as HTMLInputElement).type] ?? "textbox";
    }
    const tags: Record<string, string> = {
      button: "button",
      summary: "button",
      select: "combobox",
      textarea: "textbox",
      img: "img",
      svg: "img",
      canvas: "canvas",
      h1: "heading",
      h2: "heading",
      h3: "heading",
      h4: "heading",
      h5: "heading",
      h6: "heading"
    };
    return tags[tag] ?? tag;
  };
  const nameOf = (element: Element): string => {
    const label = element.getAttribute("aria-label");
    if (label) return text80(label);
    const by = element.getAttribute("aria-labelledby");
    if (by) {
      const named = by
        .split(/\s+/u)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
      if (text80(named)) return text80(named);
    }
    const labels = (element as HTMLInputElement).labels;
    if (labels && labels.length > 0 && text80(labels[0]?.textContent))
      return text80(labels[0]?.textContent);
    const title = element.getAttribute("title");
    const placeholder = element.getAttribute("placeholder");
    return text80(element.textContent) || text80(placeholder) || text80(title);
  };
  const isGraphic = (element: Element): element is SVGGeometryElement =>
    typeof (element as SVGGeometryElement).isPointInFill === "function";
  const opacityOf = (element: Element, stop: Element | null): number => {
    let product = 1;
    for (let node: Element | null = element; node && node !== stop; node = node.parentElement)
      product *= Number(getComputedStyle(node).opacity);
    return product;
  };
  const effectOf = (style: CSSStyleDeclaration): string => {
    if (style.mixBlendMode && style.mixBlendMode !== "normal")
      return `mix-blend-mode: ${style.mixBlendMode}`;
    if (style.filter && style.filter !== "none") return `filter: ${style.filter}`;
    const backdrop = style.getPropertyValue("backdrop-filter");
    if (backdrop && backdrop !== "none") return `backdrop-filter: ${backdrop}`;
    return "";
  };
  /** Waits for `count` painted frames, or 25 ms each in a window that draws none. */
  const frames = async (count: number) => {
    for (let seen = 0; seen < count; seen += 1)
      await new Promise<void>((done) => {
        requestAnimationFrame(() => done());
        setTimeout(done, 25);
      });
  };
  /**
   * Waits (at most 3 s) until no finite transition or animation is running at two checks a painted frame
   * apart, so the page is read as it rests. A control focused on mount starts a colour transition when the
   * scan's own input arrives (the screens tool turns focus emulation on and presses a key just before), and how
   * much of it is left at the first read depends on the machine's load: a reading taken mid-transition is
   * listed as "transition", a count that moves from run to run. Waiting changes no reading that was already
   * still. What never ends (a spinner) is not finite, and an animation longer than 2 s (a slow pulse, not a
   * transition settling) is not waited for: it stays listed as moving, as before. Returns false when the 3 s
   * bound was reached with something still running: the capture then lists "unsettled", so the exact record
   * fails with a clear reason instead of holding a reading that depends on the machine's load.
   */
  const settleFinite = async (): Promise<boolean> => {
    const running = () =>
      document.getAnimations().filter((animation) => {
        const end = animation.effect?.getComputedTiming().endTime;
        return (
          (animation.playState === "running" || animation.pending) &&
          typeof end === "number" &&
          Number.isFinite(end) &&
          end <= 2_000
        );
      });
    const stop = performance.now() + 3_000;
    let quiet = 0;
    for (; quiet < 2 && performance.now() < stop;) {
      await frames(1);
      const pending = running();
      if (pending.length === 0) {
        quiet += 1;
        continue;
      }
      quiet = 0;
      await Promise.race([
        Promise.allSettled(pending.map((animation) => animation.finished)),
        new Promise((done) => setTimeout(done, 50))
      ]);
    }
    return quiet >= 2;
  };
  const settled = await settleFinite();
  /**
   * The paint an SVG shape has at a client point: its fill, else its stroke, with the paint's opacity. With
   * `crossing` (the ground of a mark), a stroke no wider than the mark itself is a line the mark crosses or ends
   * on (a ring, a spoke), not a surface it stands on: it paints nothing there. A line the mark runs along (the
   * same direction, within 15 degrees) is read as ground whatever its width, and so is any stroke wider than the
   * mark. `width` is the mark's own: its stroke when it is drawn by its stroke, its thinnest side when filled.
   */
  /** Whether a stroke is crossed by the mark, not lain along or wider than it (see `graphicPaintAt`). */
  const crossesOnly = (
    shape: SVGGeometryElement,
    style: CSSStyleDeclaration,
    matrix: DOMMatrix,
    crossing: MarkCrossing
  ): boolean => {
    const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
    if (Number.parseFloat(style.strokeWidth) * scale > crossing.width + 0.01) return false;
    if (crossing.direction && shape instanceof SVGLineElement) {
      const from = new DOMPoint(shape.x1.baseVal.value, shape.y1.baseVal.value).matrixTransform(
        matrix
      );
      const to = new DOMPoint(shape.x2.baseVal.value, shape.y2.baseVal.value).matrixTransform(
        matrix
      );
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const sine =
        length > 0
          ? Math.abs(
              (to.x - from.x) * crossing.direction.y - (to.y - from.y) * crossing.direction.x
            ) / length
          : 1;
      if (sine < 0.26) return false;
    }
    return true;
  };
  const graphicPaintAt = (
    shape: SVGGeometryElement,
    x: number,
    y: number,
    crossing: MarkCrossing | null = null
  ): { colour: string; alpha: number; gradient: boolean } | null => {
    const style = getComputedStyle(shape);
    const matrix = shape.getScreenCTM();
    if (!matrix) return null;
    try {
      const local = new DOMPoint(x, y).matrixTransform(matrix.inverse());
      if (style.fill !== "none" && shape.isPointInFill(local))
        return {
          colour: style.fill,
          alpha: Number(style.fillOpacity),
          gradient: style.fill.startsWith("url(")
        };
      if (
        style.stroke !== "none" &&
        shape.isPointInStroke(local) &&
        !(crossing && crossesOnly(shape, style, matrix, crossing))
      )
        return {
          colour: style.stroke,
          alpha: Number(style.strokeOpacity),
          gradient: style.stroke.startsWith("url(")
        };
    } catch {
      // A shape with no geometry has no paint.
    }
    return null;
  };

  // What was not read, by reason and by element, so an element read in a later round (after a scroll)
  // stops being counted as unread.
  const skipped = new Map<string, Map<unknown, string>>();
  const skip = (reason: string, key: unknown, example: string) => {
    const entries = skipped.get(reason) ?? new Map<unknown, string>();
    entries.set(key, example);
    skipped.set(reason, entries);
  };
  const unskip = (key: unknown) => {
    for (const entries of skipped.values()) entries.delete(key);
  };
  /** The elements the page exempts (a disabled control and what it holds), counted apart. */
  const exempted = new Map<unknown, string>();
  const doneText = new WeakSet<Element>();
  const doneField = new WeakSet<Element>();
  const doneIcon = new WeakSet<Element>();
  const doneControl = new WeakSet<Element>();
  const doneMark = new WeakSet<Element>();
  const doneCanvas = new WeakSet<Element>();
  // The page was still moving at the bound of `settleFinite`: the reading depends on the machine's load.
  if (!settled)
    skip("unsettled", document.documentElement, "a transition or animation still ran after 3 s");

  /** `::before` and `::after` of an element that paint a layer over or under what it holds (cached). */
  const pseudoCache = new Map<Element, { under: Underlay[]; over: Underlay[] }>();
  const pseudoOf = (node: Element) => {
    const cached = pseudoCache.get(node);
    if (cached) return cached;
    const found = { under: [] as Underlay[], over: [] as Underlay[] };
    pseudoCache.set(node, found);
    if (!layered) return found;
    const box = node.getBoundingClientRect();
    for (const pseudo of ["::before", "::after"] as const) {
      const style = getComputedStyle(node, pseudo);
      const content = style.content;
      if (!content || content === "none" || content === "normal") continue;
      const generated =
        content.replace(/^["']|["']$/gu, "").trim() !== "" || /counter\(|attr\(/u.test(content);
      if (generated && !content.startsWith("url(") && box.width > 0 && box.height > 0)
        skip(
          "generated-text",
          `${pathOf(node)}${pseudo}`,
          `${pathOf(node)}${pseudo}: ${text80(content)}`
        );
      const image =
        style.backgroundImage !== "none" && style.backgroundImage !== ""
          ? style.backgroundImage.includes("url(")
            ? "image"
            : "gradient"
          : content.startsWith("url(")
            ? "image"
            : undefined;
      const painted = !clear(style.backgroundColor) || image !== undefined;
      if (!painted) continue;
      // Only a pseudo-element that covers the whole box counts as a layer: its geometry is not
      // reachable from the DOM, so a decoration (a bar, a dot) is left out rather than guessed.
      const covers =
        (style.position === "absolute" || style.position === "fixed") &&
        Number.parseFloat(style.width) >= 0.9 * box.width &&
        Number.parseFloat(style.height) >= 0.9 * box.height &&
        box.width > 0 &&
        box.height > 0;
      if (!covers) continue;
      const layer: Underlay = {
        path: `${pathOf(node)}${pseudo}`,
        at: 0,
        background: clear(style.backgroundColor) ? "rgba(0, 0, 0, 0)" : style.backgroundColor,
        opacity: Number(style.opacity),
        ...(image ? { image } : {})
      };
      const zIndex = Number.parseInt(style.zIndex, 10);
      (Number.isFinite(zIndex) && zIndex < 0 ? found.under : found.over).push(layer);
    }
    return found;
  };

  const groundPoints = (
    element: Element,
    chain: readonly Element[],
    places: readonly { x: number; y: number }[],
    crossing: MarkCrossing | null = null
  ): GroundPoint[] | undefined => {
    const index = new Map<Element, number>();
    chain.forEach((node, at) => index.set(node, at));
    // What the chain's own pseudo-elements paint, at the chain index of the element that owns it.
    const pseudoUnder: Underlay[] = [];
    const pseudoOver: Underlay[] = [];
    chain.forEach((node, at) => {
      const layers = pseudoOf(node);
      for (const layer of layers.under) pseudoUnder.push({ ...layer, at });
      for (const layer of layers.over) pseudoOver.push({ ...layer, at });
    });
    let any = pseudoUnder.length > 0 || pseudoOver.length > 0;
    const found = places.map((place) => {
      const point: GroundPoint = { x: Math.round(place.x), y: Math.round(place.y) };
      const stack = document.elementsFromPoint(place.x, place.y);
      let own = stack.indexOf(element);
      // A hit on a child shape (an svg icon's path) is a hit on the element at its own place.
      if (own === -1) own = stack.findIndex((hit) => element.contains(hit));
      // An empty place of an icon (nothing painted there) hits the box around it: that is the element's place.
      if (own === -1) own = stack.findIndex((hit) => hit.contains(element));
      if (own === -1) {
        point.unresolved = true;
        any = true;
        return point;
      }
      const describeLayer = (other: Element, below = false): Underlay | null => {
        let at = -1;
        for (let up: Element | null = other; up; up = up.parentElement)
          if (index.has(up)) {
            at = index.get(up) as number;
            break;
          }
        const style = getComputedStyle(other);
        const layer: Underlay = {
          path: pathOf(other),
          at: Math.max(at, 0),
          background: "rgba(0, 0, 0, 0)",
          opacity: opacityOf(other, at >= 0 ? (chain[at] as Element) : null)
        };
        const tag = other.tagName.toLowerCase();
        if (["canvas", "video", "img", "picture"].includes(tag)) layer.media = tag;
        if (isGraphic(other)) {
          // Only what lies beneath is a ground a mark may cross; what covers it is read as it is.
          const paint = graphicPaintAt(other, place.x, place.y, below ? crossing : null);
          if (paint) {
            layer.background = paint.colour;
            layer.opacity *= paint.alpha;
            if (paint.gradient) layer.image = "gradient";
          }
        } else if (!clear(style.backgroundColor)) layer.background = style.backgroundColor;
        if (style.backgroundImage !== "none" && style.backgroundImage !== "")
          layer.image = style.backgroundImage.includes("url(") ? "image" : "gradient";
        const effect = effectOf(style);
        if (effect) layer.effect = effect;
        const paints =
          layer.media !== undefined ||
          layer.image !== undefined ||
          layer.effect !== undefined ||
          !clear(layer.background);
        // An element that paints nothing (a click catcher, a wrapper) changes nothing under or over the sample.
        return paints ? layer : null;
      };
      const beneath: Underlay[] = [...pseudoUnder];
      for (const other of stack.slice(own + 1).reverse()) {
        if (index.has(other)) continue;
        const layer = describeLayer(other, true);
        if (layer) beneath.push(layer);
      }
      const above: Underlay[] = [];
      for (const other of stack.slice(0, own).reverse()) {
        if (element.contains(other) || index.has(other)) continue;
        const layer = describeLayer(other);
        if (layer) above.push(layer);
      }
      above.push(...pseudoOver);
      if (beneath.length > 0) {
        point.underlays = beneath;
        any = true;
      }
      if (above.length > 0) {
        point.covers = above;
        any = true;
      }
      return point;
    });
    return any ? found : undefined;
  };
  /**
   * Up to three places along the first and the last line of a box, an inset from its edges. `every` reads
   * each rect (a mark's own points) instead of the first and the last.
   */
  const placesOf = (rects: readonly DOMRect[], every = false): { x: number; y: number }[] => {
    const lines = rects.filter((rect) => rect.width > 0 && rect.height > 0);
    const picked = every
      ? lines
      : lines.length > 1
        ? [lines[0], lines[lines.length - 1]]
        : lines.slice(0, 1);
    const places: { x: number; y: number }[] = [];
    for (const rect of picked) {
      if (!rect) continue;
      for (const share of [0.2, 0.5, 0.8]) {
        const x = Math.min(Math.max(rect.left + rect.width * share, 0.5), width - 0.5);
        const y = Math.min(Math.max(rect.top + rect.height / 2, 0.5), height - 0.5);
        if (!places.some((place) => Math.abs(place.x - x) < 1 && Math.abs(place.y - y) < 1))
          places.push({ x, y });
      }
    }
    return places;
  };
  /**
   * Whether `node` is the box of the control whose box is `rect`, as a field's frame is: it holds the
   * control and is no more than a line taller and a glyph and some padding wider (an icon beside the input).
   */
  const boxesIt = (node: Element, rect: DOMRect) => {
    const box = node.getBoundingClientRect();
    return (
      rect.left >= box.left - 1 &&
      rect.top >= box.top - 1 &&
      rect.right <= box.right + 1 &&
      rect.bottom <= box.bottom + 1 &&
      box.height <= rect.height + 24 &&
      box.width <= rect.width + 160
    );
  };
  /** An element a scroller or a `overflow: hidden` ancestor cuts away completely. */
  const clippedAway = (element: Element, rect: DOMRect) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const box = node.getBoundingClientRect();
      if (
        rect.right <= box.left ||
        rect.left >= box.right ||
        rect.bottom <= box.top ||
        rect.top >= box.bottom
      )
        return true;
    }
    return false;
  };
  /**
   * The parts of `rects` a person can see: each cut by the viewport and by every ancestor that clips
   * (`overflow` other than visible). A part under 2 px either way is not a place to read a colour at.
   */
  const visibleParts = (element: Element, rects: readonly DOMRect[]): DOMRect[] => {
    const limits: DOMRect[] = [new DOMRect(0, 0, width, height)];
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      limits.push(node.getBoundingClientRect());
    }
    const parts: DOMRect[] = [];
    for (const rect of rects) {
      let left = rect.left;
      let top = rect.top;
      let right = rect.right;
      let bottom = rect.bottom;
      for (const box of limits) {
        left = Math.max(left, box.left);
        top = Math.max(top, box.top);
        right = Math.min(right, box.right);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right - left >= 2 && bottom - top >= 2)
        parts.push(new DOMRect(left, top, right - left, bottom - top));
    }
    return parts;
  };
  /** A text a screen reader gets and a person does not: inside a box of a pixel or less that clips, or a clipped rect. */
  const readerOnly = (node: Node, stop: Element): boolean => {
    for (let up = node.parentElement; up && up !== stop; up = up.parentElement) {
      const style = getComputedStyle(up);
      const box = up.getBoundingClientRect();
      if (
        (box.width <= 1 && box.height <= 1 && style.overflow !== "visible") ||
        /^rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)$/u.test(style.clip) ||
        /^inset\(\s*(50|100)%\s*\)$/u.test(style.clipPath)
      )
        return true;
    }
    return false;
  };
  /** Whether a control shows a text label or a glyph a person can see (a clipped screen-reader text is not one). */
  const showsLabel = (control: Element): boolean => {
    if (control instanceof HTMLInputElement && /^(button|submit|reset)$/u.test(control.type))
      return control.value.trim() !== "";
    const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!(node.textContent ?? "").trim() || readerOnly(node, control.parentElement as Element))
        continue;
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width > 1 && box.height > 1) return true;
    }
    for (const glyph of Array.from(control.querySelectorAll("svg, img"))) {
      const box = glyph.getBoundingClientRect();
      if (box.width >= 8 && box.height >= 8 && !readerOnly(glyph, control.parentElement as Element))
        return true;
    }
    return false;
  };

  const sweep = document.createElement("style");
  sweep.setAttribute("data-contrast-sweep", "");
  if (layered) {
    // Every element answers a hit test while the page is read, so a label that takes no pointer and
    // the layers around it are found all the same; removed before the function returns.
    sweep.textContent = "*,*::before,*::after{pointer-events:auto!important}";
    document.head.append(sweep);
  }
  const scrolls: { element: Element; top: number; left: number }[] = [];
  // Inert content is still painted, so the screens tool judges it; an inert subtree answers no hit test, so its
  // attribute is lifted while the page is read (and put back), and its controls are not focused.
  const inertRoots = layered ? Array.from(document.querySelectorAll("[inert]")) : [];
  for (const root of inertRoots) root.removeAttribute("inert");
  const inInert = (element: Element) => inertRoots.some((root) => root.contains(element));
  try {
    const add = (
      element: Element,
      kind: ContrastSample["kind"],
      text: string,
      color: string,
      rects?: readonly DOMRect[],
      owner: Element = element,
      everyPlace = false,
      crossing: MarkCrossing | null = null
    ) => {
      const backgrounds: string[] = [];
      const images: boolean[] = [];
      const gradients: boolean[] = [];
      const effects: string[] = [];
      const opacities: number[] = [];
      const boxes: ClipBox[] = [];
      const chain: Element[] = [];
      let animating = false;
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        chain.push(node);
        for (const animation of node.getAnimations()) {
          const end = animation.effect?.getComputedTiming().endTime;
          if (animation.playState === "running" && typeof end === "number" && Number.isFinite(end))
            animating = true;
        }
        backgrounds.push(style.backgroundColor);
        const image = style.backgroundImage !== "none" && style.backgroundImage !== "";
        images.push(image);
        gradients.push(image && !style.backgroundImage.includes("url("));
        effects.push(layered ? effectOf(style) : "");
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
      const sample: ContrastSample = {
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
      };
      if (layered) {
        sample.role = roleOf(element);
        sample.name = nameOf(element);
        if (gradients.some(Boolean)) sample.gradients = gradients;
        if (effects.some((entry) => entry !== "")) sample.effects = effects;
        const wanted = rects ?? [element.getBoundingClientRect()];
        // Places are read where a person can see the element (not under a scroller's clip or past the window).
        const seenParts = visibleParts(element, wanted);
        const places = placesOf(seenParts.length > 0 ? seenParts : wanted, everyPlace);
        const points = groundPoints(element, chain, places, crossing);
        if (points) sample.points = points;
        // An exception is read from the element that carries it, never from an ancestor, and only means
        // something on a mark that also carries `data-contrast-mark`.
        if (owner.hasAttribute("data-contrast-exception"))
          sample.exception = owner.getAttribute("data-contrast-exception") ?? "";
        if (owner.hasAttribute("data-contrast-mark")) sample.markTag = true;
        const bar = element.closest("[data-contrast-bar]");
        if (bar) sample.bar = bar.getAttribute("data-contrast-bar") ?? "";
      }
      samples.push(sample);
      return sample;
    };

    const range = document.createRange();
    const stops: { element: HTMLElement; sample: ContrastSample; chain: Element[] }[] = [];
    const stopped = new WeakSet<Element>();
    const fieldSelector =
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="image"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], [role="spinbutton"], [role="slider"], [contenteditable=""], [contenteditable="true"]';
    const buttonSelector =
      'button, input[type="button"], input[type="submit"], input[type="reset"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"]';
    const choiceSelector =
      '[role="listbox"], [role="slider"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="textbox"], [role="searchbox"], [role="spinbutton"]';
    const focusableSelector =
      'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]';
    const controlLimit = asked.controlLimit ?? 2000;
    let controls = 0;

    /** Everything the page shows now that has not been read yet. Called at rest, then at each scroll stop. */
    const readRound = (root: Element = document.body) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || doneText.has(parent)) continue;
        const text = node.textContent?.trim() ?? "";
        if (!text) continue;
        if (parent.closest("script, style, noscript, template, title, [data-contrast-sweep]"))
          continue;
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (layered && !inView(box)) {
          // Drawn, but not in this capture: counted, never passed.
          if (box.width > 0 && box.height > 0) {
            const shown = (parent as Element & { checkVisibility?: (options: object) => boolean })
              .checkVisibility;
            if (!shown || shown.call(parent, { opacityProperty: true, visibilityProperty: true })) {
              if (exempt(parent)) exempted.set(parent, "");
              else
                skip(
                  clippedAway(parent, box) ? "clipped" : "offscreen",
                  parent,
                  `${pathOf(parent)}: ${text80(text)}`
                );
            }
          }
          continue;
        }
        if (!inView(box) || !visible(parent)) continue;
        if (exempt(parent)) {
          if (layered) exempted.set(parent, "");
          continue;
        }
        const lines = Array.from(range.getClientRects());
        const parts = layered ? visibleParts(parent, lines.length > 0 ? lines : [box]) : [];
        if (layered && parts.length === 0) {
          skip("clipped", parent, `${pathOf(parent)}: ${text80(text)}`);
          continue;
        }
        const style = getComputedStyle(parent);
        const inSvg = parent.closest("svg") !== null;
        // The journeys' page reads a ground through the ancestors alone. A text drawn over a shape of
        // its own chart (the Árvore's "aqui" on its accent pill) has that shape as its ground, and the
        // shape is a sibling: read against the page behind the chart it gave a ratio of 1 for a
        // white-on-accent label. Inside a chart the design tagged (`data-contrast-drawing`, already
        // counted as left out) such a text is the screens scan's to judge (it reads the layers);
        // a text of the chart that stands on the page itself is still judged here.
        if (!layered && inSvg) {
          const drawing = parent.closest("svg[data-contrast-drawing]");
          if (drawing !== null) {
            const onOwnShape = document
              .elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2)
              .some((under) => {
                if (under === parent || under === drawing || under.contains(parent)) return false;
                if (!drawing.contains(under) || under.tagName.toLowerCase() === "text")
                  return false;
                const paint = getComputedStyle(under).fill;
                return paint !== "none" && paint !== "transparent" && paint !== "rgba(0, 0, 0, 0)";
              });
            if (onOwnShape) continue;
          }
        }
        // The paint of the glyphs: `-webkit-text-fill-color` when the page sets one, else `color`.
        const fill = style.getPropertyValue("-webkit-text-fill-color");
        const color = inSvg ? style.fill : fill && fill !== "" ? fill : style.color;
        if (color === "none") continue;
        if (samples.length >= limit) {
          skip("cap", parent, `${pathOf(parent)}: ${text80(text)}`);
          continue;
        }
        doneText.add(parent);
        unskip(parent);
        add(parent, "text", text, color, layered ? parts : lines);
      }
      for (const field of Array.from(root.querySelectorAll("input, textarea, select"))) {
        if (doneField.has(field)) continue;
        const input = field as HTMLInputElement;
        const hiddenTypes = ["hidden", "checkbox", "radio", "range", "color", "file", "image"];
        if (hiddenTypes.includes(input.type) || !visible(input)) continue;
        if (exempt(input)) {
          if (layered) exempted.set(input, "");
          continue;
        }
        if (!input.value && !input.placeholder) continue;
        if (samples.length >= limit) {
          skip("cap", input, `${pathOf(input)}: ${text80(input.value || input.placeholder)}`);
          continue;
        }
        doneField.add(input);
        if (input.value) add(input, "text", input.value, getComputedStyle(input).color);
        else add(input, "text", input.placeholder, getComputedStyle(input, "::placeholder").color);
      }
      const shapeSelector = "path, circle, rect, ellipse, line, polyline, polygon";
      /** The paint of every shape of an element: itself when it is one, and those below it. */
      const shapePaints = (from: Element): ShapePaint[] => {
        const found: ShapePaint[] = [];
        const nodes = Array.from(from.querySelectorAll(shapeSelector));
        if (from.matches(shapeSelector)) nodes.unshift(from);
        for (const shape of nodes) {
          const paint = getComputedStyle(shape);
          let area = 0;
          let flat = false;
          try {
            const box = (shape as SVGGraphicsElement).getBBox();
            // A line has no area; one pixel of height keeps it comparable with the shapes beside it.
            area = Math.max(box.width, 1) * Math.max(box.height, 1);
            flat = box.width < 0.01 || box.height < 0.01;
          } catch {
            // A shape that is not rendered has no box and nothing to judge.
          }
          found.push({
            tag: shape.tagName.toLowerCase(),
            fill: paint.fill,
            stroke: paint.stroke,
            fillOpacity: Number(paint.fillOpacity),
            strokeOpacity: Number(paint.strokeOpacity),
            opacity: Number(paint.opacity),
            area,
            ...(flat ? { flat } : {})
          });
        }
        return found;
      };
      /**
       * The words of a swatch's own label: the text of a sibling of the swatch, or, when the swatch sits
       * alone in wrappers hidden from readers (a key item's mark), of a sibling of the outermost of them
       * (three levels at most), and only when the swatch is the one svg of that group. The words must be
       * outside every aria-hidden subtree: a label nobody is read is no label. A sibling that holds
       * another key swatch and a heading are not words of its own: a neighbour's words or a title are not
       * its label, and two swatches never share one.
       */
      const labelOf = (swatch: Element): string => {
        const hidden = '[aria-hidden="true"]';
        let node: Element = swatch;
        for (let level = 0; level < 3; level += 1) {
          const group = node.parentElement;
          if (group === null || group.querySelectorAll("svg").length !== 1) return "";
          const words: string[] = [];
          for (const child of Array.from(group.childNodes)) {
            if (child === node) continue;
            const text = (child.textContent ?? "").trim();
            if (text === "") continue;
            if (child instanceof Element) {
              if (child.closest(hidden) !== null) continue;
              if (
                /^h[1-6]$/u.test(child.tagName.toLowerCase()) ||
                child.getAttribute("role") === "heading"
              )
                continue;
              if (
                child.matches("[data-contrast-key]") ||
                child.querySelector("[data-contrast-key]")
              )
                continue;
            }
            words.push(text);
          }
          if (words.length > 0) return words.join(" ").replace(/\s+/gu, " ").slice(0, 60);
          // Only wrappers hidden from readers are climbed out of: they are the swatch's own mark.
          if (group.closest(hidden) === null) return "";
          node = group;
        }
        return "";
      };
      for (const icon of Array.from(root.querySelectorAll("svg"))) {
        if (doneIcon.has(icon)) continue;
        if (icon.parentElement?.closest("svg")) continue;
        const rect = icon.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8 || !visible(icon)) continue;
        if (exempt(icon)) {
          if (layered) exempted.set(icon, "");
          continue;
        }
        // The two tags the design puts on a chart's own svg, and nothing else is exempt (opt-in):
        // `data-contrast-drawing` on a chart's root (its marks are judged where `data-contrast-mark`
        // tags them), `data-contrast-key` on a key swatch whose own label says its value. Every other
        // svg is a glyph, whatever its size or shapes (a risk meter, a stance glyph and a pause icon
        // are made of rects and discs).
        if (icon.hasAttribute("data-contrast-drawing")) {
          doneIcon.add(icon);
          skip("drawing", icon, `${pathOf(icon)}: ${nameOf(icon) || "svg"}`);
          // A mark means something only inside such a root. The layered scan's mark pass judges each one
          // against what it is painted on (the layers and the shapes beneath its own points); the
          // journeys' page has no such read, so it counts them as left out, apart, and the screens'
          // scan is the authority on a mark (the per-place ceilings count them).
          if (!layered)
            for (const mark of Array.from(icon.querySelectorAll("[data-contrast-mark]")))
              if (inView(mark.getBoundingClientRect()))
                skip(
                  "mark",
                  mark,
                  `${pathOf(mark)}: ${mark.getAttribute("data-contrast-mark") ?? "mark"}`
                );
          continue;
        }
        // An svg that is itself one mark (a single shape tagged `data-contrast-mark`, as the Grafo's topic
        // swatch is) is judged by the layered scan's mark pass; any other svg is a glyph, whatever it
        // holds, so a tagged dot cannot take a whole icon out of the glyph pass.
        if (
          layered &&
          icon.hasAttribute("data-contrast-mark") &&
          icon.querySelectorAll("path, circle, rect, ellipse, line, polyline, polygon").length === 1
        ) {
          doneIcon.add(icon);
          continue;
        }
        const style = getComputedStyle(icon);
        const stroke = style.stroke;
        const color = stroke && stroke !== "none" && stroke !== "transparent" ? stroke : style.fill;
        const shapes = shapePaints(icon);
        const drawn = (paint: string) => paint !== "" && paint !== "none";
        if (!drawn(color) && !shapes.some((shape) => drawn(shape.fill) || drawn(shape.stroke)))
          continue;
        // A key swatch (plain shapes, tagged `data-contrast-key`) with its own words beside it: the
        // words carry its value (design 3: "the value always in text"). One rule for the journeys'
        // scan and the layered one; an untagged svg, or a tagged one with no label of its own, is a
        // glyph in both.
        if (
          icon.hasAttribute("data-contrast-key") &&
          shapes.length > 0 &&
          shapes.every((shape) => /^(rect|circle|ellipse)$/u.test(shape.tag))
        ) {
          const label = labelOf(icon);
          if (label !== "") {
            doneIcon.add(icon);
            skip("swatch", icon, `${pathOf(icon)}: ${label}`);
            continue;
          }
        }
        if (samples.length >= limit) {
          skip("cap", icon, `${pathOf(icon)}: ${nameOf(icon) || "icon"}`);
          continue;
        }
        const label =
          icon.getAttribute("aria-label") ??
          icon.closest("[aria-label]")?.getAttribute("aria-label") ??
          "icon";
        doneIcon.add(icon);
        const added = add(icon, "glyph", label, color);
        added.shapes = shapes;
      }

      if (asked.controls) {
        for (const control of Array.from(
          root.querySelectorAll(`${fieldSelector}, ${buttonSelector}`)
        )) {
          if (doneControl.has(control) || !visible(control)) continue;
          if (exempt(control)) {
            exempted.set(control, "");
            continue;
          }
          const rect = control.getBoundingClientRect();
          if (rect.width < 8 || rect.height < 8) continue;
          const style = getComputedStyle(control);
          const field = control.matches(fieldSelector);
          /** The borders an element really draws: a width, a style and a colour that is not transparent. */
          const bordersOf = (node: Element) => {
            const own = getComputedStyle(node);
            return (["top", "right", "bottom", "left"] as const)
              .map((side) => ({
                side,
                width: Number.parseFloat(own.getPropertyValue(`border-${side}-width`)),
                style: own.getPropertyValue(`border-${side}-style`),
                color: own.getPropertyValue(`border-${side}-color`)
              }))
              .filter(
                (border) =>
                  border.width > 0 &&
                  border.style !== "none" &&
                  border.style !== "hidden" &&
                  !clear(border.color)
              );
          };
          const borders = bordersOf(control);
          // A rest-state outline is an edge too (an outline drawn all the time).
          const outline =
            style.outlineStyle !== "none" &&
            style.outlineStyle !== "auto" &&
            Number.parseFloat(style.outlineWidth) > 0 &&
            !clear(style.outlineColor)
              ? {
                  width: Number.parseFloat(style.outlineWidth),
                  color: style.outlineColor,
                  offset: Number.parseFloat(style.outlineOffset) || 0
                }
              : undefined;
          // A field is often a bare input inside a box that draws its edge: the boxes around it count.
          const wrappers: NonNullable<ControlFacts["wrappers"]> = [];
          if (field) {
            let node = control.parentElement;
            for (let depth = 1; node && depth <= 3; depth += 1, node = node.parentElement) {
              if (!boxesIt(node, rect)) break;
              const edges = bordersOf(node);
              const shadow = getComputedStyle(node).boxShadow;
              if (edges.length > 0 || shadow !== "none")
                wrappers.push({ depth, borders: edges, boxShadow: shadow });
            }
          }
          // A control that draws no border or ring of its own (or, for a field, through a box that hugs it)
          // has no boundary to judge: D21 holds a border that is its only boundary to 3:1.
          if (
            borders.length === 0 &&
            style.boxShadow === "none" &&
            outline === undefined &&
            wrappers.every(
              (wrapper) => wrapper.borders.length === 0 && wrapper.boxShadow === "none"
            )
          )
            continue;
          if (controls >= controlLimit) {
            skip("cap", control, `${pathOf(control)}: ${nameOf(control)}`);
            continue;
          }
          doneControl.add(control);
          // WCAG 1.4.11 asks a boundary where it is needed to identify the control: a form field or a
          // choice control, or a control that shows no text and no glyph. A button, tab, row or card that shows
          // its label is identified by it, so its hairline edge is advisory (unless the design tags it a mark).
          const owes =
            field ||
            control.matches(choiceSelector) ||
            control.hasAttribute("data-contrast-mark") ||
            !showsLabel(control);
          const sample = add(control, "boundary", nameOf(control), style.color, [
            new DOMRect(rect.left + 0.25 * rect.width, rect.top, 0.5 * rect.width, rect.height)
          ]);
          sample.control = {
            field,
            owes,
            borders,
            boxShadow: style.boxShadow,
            ...(outline ? { outline } : {}),
            wrappers
          };
          controls += 1;
        }
        for (const mark of Array.from(root.querySelectorAll("[data-contrast-mark]"))) {
          if (doneMark.has(mark)) continue;
          // A mark on an svg root is the paint of its plain shape.
          const painter =
            mark.tagName.toLowerCase() === "svg"
              ? (mark.querySelector("rect, circle, ellipse, polygon, path") ?? mark)
              : mark;
          const style = getComputedStyle(painter);
          // A stroke is drawn outside the box of its geometry (a line has no height at all).
          const grow = Math.max((Number.parseFloat(style.strokeWidth) || 0) / 2, 0.5);
          const box = painter.getBoundingClientRect();
          const grown = new DOMRect(
            box.left - grow,
            box.top - grow,
            box.width + 2 * grow,
            box.height + 2 * grow
          );
          const shown = (mark as Element & { checkVisibility?: (options: object) => boolean })
            .checkVisibility;
          if (
            !inView(grown) ||
            (shown && !shown.call(mark, { opacityProperty: true, visibilityProperty: true }))
          )
            continue;
          if (exempt(mark)) {
            exempted.set(mark, "");
            continue;
          }
          if (controls >= controlLimit) {
            skip("cap", mark, `${pathOf(mark)}: mark`);
            continue;
          }
          doneMark.add(mark);
          let paint = style.backgroundColor;
          let paintAlpha = 1;
          let drawnByStroke = false;
          if (isGraphic(painter) || painter.closest("svg")) {
            // A line has no interior: its computed fill is the default black and nothing is drawn with it.
            const drawn =
              style.fill !== "none" && style.fill !== "" && painter.tagName.toLowerCase() !== "line"
                ? "fill"
                : "stroke";
            drawnByStroke = drawn === "stroke";
            paint = drawn === "fill" ? style.fill : style.stroke;
            paintAlpha = Number(drawn === "fill" ? style.fillOpacity : style.strokeOpacity);
          }
          const rects: DOMRect[] = [];
          if (isGraphic(painter)) {
            // Places on the mark itself: along a stroke, a few inside a fill.
            const matrix = painter.getScreenCTM();
            const total = painter.getTotalLength();
            if (matrix && total > 0) {
              for (const share of [0.25, 0.5, 0.75]) {
                const at = new DOMPoint(
                  painter.getPointAtLength(total * share).x,
                  painter.getPointAtLength(total * share).y
                ).matrixTransform(matrix);
                rects.push(new DOMRect(at.x - 0.5, at.y - 0.5, 1, 1));
              }
            }
          }
          // A shape that is filled and stroked reports its stroke too: when the fill is the sheet itself (a
          // hollow disc), the stroke is the mark. It is read at all of its places, not only the first and the
          // last: a mark that sits on a ring can have two of its places on the ring's hairline.
          const matrix = isGraphic(painter) ? painter.getScreenCTM() : null;
          const scale = matrix ? Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) : 1;
          const ownWidth =
            drawnByStroke && Number.parseFloat(style.strokeWidth) > 0
              ? Number.parseFloat(style.strokeWidth) * scale
              : Math.min(box.width, box.height);
          const crossing: MarkCrossing = {
            width: ownWidth,
            direction:
              matrix && painter instanceof SVGLineElement
                ? (() => {
                    const from = new DOMPoint(
                      painter.x1.baseVal.value,
                      painter.y1.baseVal.value
                    ).matrixTransform(matrix);
                    const to = new DOMPoint(
                      painter.x2.baseVal.value,
                      painter.y2.baseVal.value
                    ).matrixTransform(matrix);
                    const length = Math.hypot(to.x - from.x, to.y - from.y);
                    return length > 0
                      ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
                      : null;
                  })()
                : null
          };
          const stroked =
            paint === style.fill &&
            style.stroke !== "none" &&
            style.stroke !== "" &&
            Number.parseFloat(style.strokeWidth) > 0;
          const sample = add(
            painter,
            "mark",
            mark.getAttribute("data-contrast-mark") ?? "",
            paint,
            rects.length > 0
              ? rects
              : [new DOMRect(box.left + 0.25 * box.width, box.top, 0.5 * box.width, box.height)],
            mark,
            stroked,
            crossing
          );
          if (painter !== mark) sample.name = nameOf(mark) || sample.name || "";
          sample.mark = { name: mark.getAttribute("data-contrast-mark") ?? "", paintAlpha };
          if (stroked)
            sample.mark.stroke = { color: style.stroke, alpha: Number(style.strokeOpacity) };
          controls += 1;
        }
        for (const canvas of Array.from(root.querySelectorAll("canvas"))) {
          if (doneCanvas.has(canvas) || !visible(canvas)) continue;
          const rect = canvas.getBoundingClientRect();
          if (rect.width < 8 || rect.height < 8) continue;
          doneCanvas.add(canvas);
          samples.push({
            kind: "canvas",
            text: nameOf(canvas) || "canvas",
            path: pathOf(canvas),
            color: "",
            backgrounds: [],
            images: [],
            opacities: [],
            fontSizePx: 0,
            fontWeight: 0,
            role: "canvas",
            name: nameOf(canvas)
          });
        }
      }

      if (asked.focus) {
        const focusLimit = asked.focusLimit ?? 400;
        for (const element of Array.from(root.querySelectorAll<HTMLElement>(focusableSelector))) {
          if (stopped.has(element)) continue;
          if (
            element.tabIndex < 0 ||
            (element instanceof HTMLInputElement && element.type === "hidden") ||
            inInert(element) ||
            !visible(element)
          )
            continue;
          if (exempt(element)) {
            exempted.set(element, "");
            continue;
          }
          stopped.add(element);
          if (stops.length >= focusLimit) {
            skip("cap", element, `${pathOf(element)}: ${nameOf(element)}`);
            continue;
          }
          const rect = element.getBoundingClientRect();
          const chain: Element[] = [];
          for (
            let node: Element | null = element;
            node && chain.length < 7;
            node = node.parentElement
          )
            chain.push(node);
          const sample = add(element, "focus", nameOf(element), getComputedStyle(element).color, [
            new DOMRect(rect.left + 0.25 * rect.width, rect.top, 0.5 * rect.width, rect.height)
          ]);
          stops.push({ element, sample, chain });
        }
      }
    };

    // Frames and shadow roots are not read: counted, never dropped.
    if (layered)
      for (const element of Array.from(document.querySelectorAll("*"))) {
        if (element.shadowRoot) skip("shadow", element, `${pathOf(element)}: a shadow root`);
        else if (/^(iframe|frame)$/u.test(element.tagName.toLowerCase()))
          skip("frame", element, `${pathOf(element)}: a frame`);
      }

    readRound();

    if (layered) {
      // What lies below the fold of a scroll container is read by scrolling it through its extent, a
      // step at a time, and putting it back; what still cannot be reached stays counted as clipped.
      const sweepLimit = asked.sweepLimit ?? 40;
      // A sweep that runs long stops where it is: what it did not reach stays counted as clipped.
      const deadline = performance.now() + 12000;
      let steps = 0;
      const scrollers: Element[] = [];
      for (const element of Array.from(document.querySelectorAll("*"))) {
        if (element === document.body || element === document.documentElement) continue;
        const style = getComputedStyle(element);
        const vertical =
          /(auto|scroll)/u.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
        const horizontal =
          /(auto|scroll)/u.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1;
        if ((vertical || horizontal) && inView(element.getBoundingClientRect()))
          scrollers.push(element);
      }
      for (const scroller of scrollers) {
        scrolls.push({ element: scroller, top: scroller.scrollTop, left: scroller.scrollLeft });
        for (const axis of ["y", "x"] as const) {
          const extent =
            axis === "y"
              ? scroller.scrollHeight - scroller.clientHeight
              : scroller.scrollWidth - scroller.clientWidth;
          if (extent <= 1) continue;
          const view = axis === "y" ? scroller.clientHeight : scroller.clientWidth;
          const step = Math.max(view * 0.8, 40);
          const positions: number[] = [];
          const at = axis === "y" ? scroller.scrollTop : scroller.scrollLeft;
          if (at > 0) positions.push(0);
          for (let place = step; place < extent; place += step) positions.push(Math.round(place));
          positions.push(extent);
          for (const place of positions) {
            if (steps >= sweepLimit || performance.now() > deadline) break;
            steps += 1;
            if (axis === "y") scroller.scrollTop = place;
            else scroller.scrollLeft = place;
            await frames(2);
            readRound(scroller);
          }
          if (axis === "y") scroller.scrollTop = scrolls[scrolls.length - 1]?.top ?? 0;
          else scroller.scrollLeft = scrolls[scrolls.length - 1]?.left ?? 0;
        }
      }
      for (const saved of scrolls) {
        saved.element.scrollTop = saved.top;
        saved.element.scrollLeft = saved.left;
      }
      if (scrolls.length > 0) await frames(1);
    }

    if (asked.focus) {
      const style = document.createElement("style");
      style.setAttribute("data-contrast-sweep", "");
      // A ring that fades in is read when it has finished, not on its first frame.
      style.textContent = "*,*::before,*::after{transition:none!important}";
      document.head.append(style);
      const previous = document.activeElement as HTMLElement | null;
      try {
        // What is focused already (a search field the surface focuses on mount) would carry its ring into
        // the "before" reading: every tab stop is read from a page with nothing focused.
        if (previous && previous !== document.body) previous.blur();
        const signature = (element: Element): FocusSignature => {
          const computed = getComputedStyle(element);
          const sides = ["top", "right", "bottom", "left"];
          return {
            outlineStyle: computed.outlineStyle,
            outlineWidth: computed.outlineWidth,
            outlineOffset: computed.outlineOffset,
            outlineColor: computed.outlineColor,
            boxShadow: computed.boxShadow,
            borderColor: sides
              .map((side) => computed.getPropertyValue(`border-${side}-color`))
              .join("|"),
            borderWidth: sides
              .map((side) => computed.getPropertyValue(`border-${side}-width`))
              .join("|"),
            background: computed.backgroundColor
          };
        };
        const before = new Map(
          stops.map(({ element, chain }) => [element, chain.map((node) => signature(node))])
        );
        for (const { element, sample, chain } of stops) {
          element.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
          // A ring drawn from state after the focus (a chart's own ring) is read once it has painted.
          await frames(2);
          const took = document.activeElement === element;
          const levels: FocusFacts["levels"] = [];
          let ring: FocusFacts["ring"];
          if (took) {
            const rect = element.getBoundingClientRect();
            const area = Math.max(rect.width * rect.height, 1);
            chain.forEach((node, depth) => {
              // A box around the control draws the ring for it (`:focus-within`) when it holds the control
              // and is of a size a field's or a composer's frame can be (not a page-sized container).
              if (depth > 0) {
                const box = node.getBoundingClientRect();
                const holds =
                  rect.left >= box.left - 1 &&
                  rect.top >= box.top - 1 &&
                  rect.right <= box.right + 1 &&
                  rect.bottom <= box.bottom + 1;
                if (!holds || box.width * box.height > 20 * area) return;
              }
              const was = (before.get(element) ?? [])[depth] as FocusSignature;
              const now = signature(node);
              if (JSON.stringify(was) !== JSON.stringify(now))
                levels.push({ depth, before: was, after: now });
            });
            // A component that draws its own ring names it, and it is read as the indicator.
            // It belongs to the tab stop when it sits inside it or around it; a chart's ring drawn on top
            // of every mark (so no neighbour paints over it) is a sibling instead, and belongs to the
            // tab stop of the same drawing when it is on screen.
            const rings = Array.from(document.querySelectorAll("[data-contrast-focus-ring]"));
            const drawing = element.closest("svg");
            const named =
              rings.find(
                (candidate) => element.contains(candidate) || candidate.contains(element)
              ) ??
              rings.find(
                (candidate) =>
                  drawing !== null &&
                  candidate.closest("svg") === drawing &&
                  candidate.getBoundingClientRect().width > 0
              );
            if (named) {
              const painted = getComputedStyle(named);
              const onShape = named.closest("svg") !== null;
              const strokeDrawn = painted.stroke !== "none" && painted.stroke !== "";
              const colour = onShape
                ? strokeDrawn
                  ? painted.stroke
                  : painted.fill
                : painted.outlineStyle !== "none" && !clear(painted.outlineColor)
                  ? painted.outlineColor
                  : !clear(painted.borderTopColor) && Number.parseFloat(painted.borderTopWidth) > 0
                    ? painted.borderTopColor
                    : painted.backgroundColor;
              ring = {
                color: colour,
                alpha:
                  Number(
                    onShape ? (strokeDrawn ? painted.strokeOpacity : painted.fillOpacity) : 1
                  ) * opacityOf(named, null)
              };
            }
          }
          sample.focus = { took, levels, ...(ring ? { ring } : {}) };
          element.blur();
        }
      } finally {
        if (previous && previous !== document.body && previous.isConnected)
          previous.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
        style.remove();
      }
    }

    if (exempted.size > 0)
      samples.push({
        kind: "skipped",
        text: "",
        path: "",
        color: "",
        backgrounds: [],
        images: [],
        opacities: [],
        fontSizePx: 0,
        fontWeight: 0,
        reason: "exempt",
        count: exempted.size
      });
    for (const [reason, entries] of [...skipped].sort(([one], [two]) => (one < two ? -1 : 1))) {
      if (entries.size === 0) continue;
      samples.push({
        kind: "skipped",
        text: [...entries.values()].slice(0, 25).join("\n"),
        path: "",
        color: "",
        backgrounds: [],
        images: [],
        opacities: [],
        fontSizePx: 0,
        fontWeight: 0,
        reason,
        count: entries.size
      });
    }
    return samples;
  } finally {
    for (const saved of scrolls) {
      saved.element.scrollTop = saved.top;
      saved.element.scrollLeft = saved.left;
    }
    for (const root of inertRoots) root.setAttribute("inert", "");
    sweep.remove();
  }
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
