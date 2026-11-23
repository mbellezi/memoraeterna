// The verdict of the screens tool's `--contrast` (F6 T221, D21): what `collectInPage` read on one
// capture, judged against the bars of `scripts/contrast` (the token check's own numbers and its
// registered exceptions, imported, never copied). Text and glyphs meet AA (4.5:1, 3:1 for large text
// and glyphs, 7:1 for the chart names the design tags); the edge of a field or a bordered control, a
// tagged chart mark and the indicator a tab stop draws when it takes focus meet 3:1 (WCAG 1.4.11,
// 2.4.7) against the ground beside them. A registered exception lowers a bar by name, to the number
// the token check registered, and is listed apart. What the page cannot read (a gradient or a picture
// behind a text, a canvas, a blend mode, a layer that covers the sample, a colour it cannot parse, an
// element out of the capture) is `unverifiable` with its reason: counted, listed, never a pass.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  contract,
  contrastRatio,
  glyphMinimum,
  nameMinimum,
  parseHexColour,
  themeTokens,
  type Rgb,
  type ThemeName
} from "../../scripts/contrast/contrast.js";
import {
  css,
  effectiveColours,
  glyphCandidates,
  groundAt,
  isClippedAway,
  parseCssColor,
  requiredRatio,
  type ContrastSample,
  type FocusSignature,
  type GroundPoint,
  type Rgba,
  type Unverifiable,
  type UnverifiableCode
} from "./contrast.js";

/** A registered exception below the AA bar, by the rule id the token check gives it. */
export interface RegisteredException {
  name: string;
  minimum: number;
  basis: string;
}

/**
 * The exceptions of `scripts/contrast` (`contract` rules that carry an `exception`), by rule id. A
 * page names one with `data-contrast-exception="<rule id>"`; the bar is the rule's own minimum.
 */
export const registeredExceptions: ReadonlyMap<string, RegisteredException> = new Map(
  contract.flatMap((rule) =>
    rule.exception === undefined
      ? []
      : [[rule.id, { name: rule.id, minimum: rule.minimum, basis: rule.exception }] as const]
  )
);

const tokensFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/desktop/src/renderer/tokens.css"
);
const tokenCache = new Map<ThemeName, Map<string, string>>();

/** The colour tokens of a theme as the renderer's `tokens.css` draws them (aliases resolved). */
function tokensOf(theme: ThemeName): Map<string, string> {
  let found = tokenCache.get(theme);
  if (!found) {
    found = themeTokens(readFileSync(tokensFile, "utf8"), theme);
    tokenCache.set(theme, found);
  }
  return found;
}

/**
 * The colours a registered exception is for, as the capture's theme draws them: the foreground tokens
 * of its rule (what the mark must be painted in) and its ground tokens (what it must be drawn on).
 */
export function exceptionColours(
  name: string,
  theme: ThemeName
): { foregrounds: Rgb[]; grounds: Rgb[] } {
  const rule = contract.find((entry) => entry.id === name);
  const pick = (pattern: RegExp | undefined) =>
    [...tokensOf(theme)]
      .filter(([token]) => pattern?.test(token) === true)
      .flatMap(([, value]) => {
        const colour = parseHexColour(value);
        return colour ? [colour] : [];
      });
  return { foregrounds: pick(rule?.foreground), grounds: pick(rule?.background) };
}

const nearColour = (one: Rgb, other: Rgb, step = 1.5) =>
  Math.abs(one.r - other.r) <= step &&
  Math.abs(one.g - other.g) <= step &&
  Math.abs(one.b - other.b) <= step;

export type JudgedKind = "text" | "glyph" | "boundary" | "mark" | "focus";

/** What the options of a verdict say about the capture. */
export interface JudgeOptions {
  /** The theme the capture was drawn in (a registered exception is checked against its tokens). Default dark. */
  theme?: ThemeName;
}

/** How a finding names its element: role, accessible name and a short selector. */
export interface ElementRef {
  role: string;
  name: string;
  path: string;
}

export interface ContrastFailure {
  /** `capture`: the capture as a whole (it read nothing). */
  kind: JudgedKind | "capture";
  element: ElementRef;
  /** The colour that has to stand out (the text, edge, mark or indicator) and the ground it stands on. Null when nothing is drawn. */
  foreground: string | null;
  background: string | null;
  ratio: number | null;
  bar: number;
  /** What sets the bar. */
  basis: string;
  /** The registered exception that set it, when one did. */
  exception?: string;
  /** What else a reader needs: which edge, how many grounds, what was missing. */
  detail?: string;
}

export interface UnverifiableEntry {
  code: UnverifiableCode;
  reason: string;
  kind: JudgedKind | "canvas" | "skipped";
  element: ElementRef;
}

/** A hairline edge of a control that is identified by its label: listed, never a failure (R1). */
export interface AdvisoryEntry {
  kind: "boundary";
  element: ElementRef;
  foreground: string;
  background: string;
  ratio: number;
  bar: number;
  detail?: string;
}

export interface ExceptionUse {
  name: string;
  minimum: number;
  basis: string;
  /** Samples that named it and were judged. */
  samples: number;
  /** How many of them would have failed the bar they have without it. */
  belowStandard: number;
  lowest: number | null;
}

/** One capture's contrast verdict, as `check.json` and the sidecar carry it. */
export interface ContrastVerdict {
  asked: true;
  checked: Record<JudgedKind, number>;
  /** Samples a person cannot see (clipped away, covered by an opaque layer): not judged. */
  hidden: number;
  failures: ContrastFailure[];
  unverifiable: {
    total: number;
    byReason: Record<string, number>;
    /** The first of them, in page order; `truncated` more are counted only. */
    listed: UnverifiableEntry[];
    truncated: number;
  };
  /** Edges that are under 3:1 on controls a label identifies (WCAG 1.4.11 needs no boundary there). */
  advisory: { total: number; listed: AdvisoryEntry[]; truncated: number };
  /** Elements left out as inactive (disabled, `aria-disabled`, `data-disabled`, a disabled control's label). */
  exempt: number;
  /**
   * How much of what the capture shows was read: `read` is what was judged, `unread` what could not be
   * (by reason, the unverifiable of this verdict), `share` is read over both. A gate reads the share.
   */
  coverage: { read: number; unread: number; share: number | null };
  exceptions: ExceptionUse[];
  ok: boolean;
}

/** What a counted-only skip says about itself. */
const skippedReasons: Partial<Record<UnverifiableCode, string>> = {
  clipped: "cut away completely by a scroller or an overflow clip: not in the capture",
  offscreen: "drawn outside the capture's viewport",
  drawing:
    "a chart's own svg (data-contrast-drawing): its marks are judged only where the design tags them (data-contrast-mark)",
  swatch:
    "a key swatch (data-contrast-key) with its own label: the words beside it carry its value",
  unsettled:
    "a finite transition or animation was still running when the 3 s wait for a rested page ended: the colours read are not those at rest, and the count depends on the machine's load",
  cap: "left unread because the capture holds more of these than the page reads (a cap of the sampler)",
  "generated-text": "text a ::before or ::after generates: its colours are not read",
  frame: "an iframe: the page does not read inside it",
  shadow: "a shadow root: the page does not read inside it"
};

/** The most unverifiable samples a capture lists one by one. */
export const unverifiableListLimit = 40;

const ref = (sample: ContrastSample): ElementRef => ({
  role: sample.role ?? "",
  name: sample.name || sample.text,
  path: sample.path
});

const round2 = (value: number) => Math.round(value * 100) / 100;

// ---------------------------------------------------------------------------------------------
// Shadows: the rings a control draws with `box-shadow`.

export interface ParsedShadow {
  colour: Rgba;
  x: number;
  y: number;
  blur: number;
  spread: number;
  inset: boolean;
}

/** Splits at the commas outside parentheses. */
function topLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The layers of a computed `box-shadow`; a layer whose colour cannot be parsed is dropped. */
export function parseShadows(value: string): ParsedShadow[] {
  if (value === "" || value === "none") return [];
  const shadows: ParsedShadow[] = [];
  for (const layer of topLevel(value)) {
    const colourText =
      /(?:rgba?|hsla?|oklch|oklab|color)\([^)]*\)|#[0-9a-f]{3,8}\b|transparent/iu.exec(layer)?.[0];
    const colour = colourText ? parseCssColor(colourText) : null;
    if (!colour) continue;
    const lengths = [...layer.replace(colourText ?? "", "").matchAll(/(-?\d*\.?\d+)px/gu)].map(
      (match) => Number(match[1])
    );
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    shadows.push({ colour, x, y, blur, spread, inset: /\binset\b/u.test(layer) });
  }
  return shadows;
}

/** A solid ring: no offset, no blur, outside, a width. The way the primitives draw an edge with a shadow. */
const isRing = (shadow: ParsedShadow) =>
  !shadow.inset && shadow.x === 0 && shadow.y === 0 && shadow.blur === 0 && shadow.spread > 0;
/** The same ring drawn inside the box. */
const isInsetRing = (shadow: ParsedShadow) =>
  shadow.inset && shadow.x === 0 && shadow.y === 0 && shadow.blur === 0 && shadow.spread > 0;

// ---------------------------------------------------------------------------------------------
// One sample, judged place by place.

interface PlaceReading {
  /** The numbers at this place, when the ground could be read. */
  value?: { ratio: number; foreground: Rgb; background: Rgb; note?: string };
  unverifiable?: Unverifiable;
  /** The place is out of sight: unreachable by a hit test or under an opaque layer. */
  hidden?: boolean;
}

/** What is painted over a place: nothing that matters, an opaque layer, or something the page cannot read through. */
function coverOf(point: GroundPoint | undefined): "none" | "opaque" | Unverifiable {
  for (const cover of point?.covers ?? []) {
    if (cover.media || cover.image || cover.effect) {
      const what =
        cover.media ?? (cover.image ? `background ${cover.image}` : (cover.effect ?? ""));
      return {
        code: "covered",
        reason: `covered by ${what} (${cover.path}): what the person reads there is not what the sample's colours say`
      };
    }
    const colour = parseCssColor(cover.background);
    if (!colour)
      return { code: "unparsed-colour", reason: `unparsed colour (${cover.background})` };
    const alpha = colour.a * cover.opacity;
    if (alpha >= 0.999) return "opaque";
    if (alpha > 0.001)
      return {
        code: "covered",
        reason: `covered by a translucent layer (${cover.path}): the colours under it are not what the person reads`
      };
  }
  return "none";
}

/**
 * Reads a sample at each of its places and keeps the worst that could be read. A place that cannot
 * be read matters only when no place could be, or when every readable place passes: a failure at a
 * readable place is a failure however the others read. `read` returns one place's reading.
 */
function atPlaces(
  sample: ContrastSample,
  read: (point: GroundPoint | undefined) => PlaceReading | null
): {
  worst?: NonNullable<PlaceReading["value"]>;
  grounds: number;
  unverifiable?: Unverifiable;
  hidden: boolean;
} {
  const points = sample.points ?? [undefined];
  const values: NonNullable<PlaceReading["value"]>[] = [];
  let unverifiable: Unverifiable | undefined;
  let unresolved: Unverifiable | undefined;
  let hiddenPlaces = 0;
  for (const point of points) {
    if (point?.unresolved) {
      unresolved ??= {
        code: "unresolved-ground",
        reason: "the element answers no hit test at its own place: what lies behind it is unknown"
      };
      continue;
    }
    const cover = coverOf(point);
    if (cover === "opaque") {
      hiddenPlaces += 1;
      continue;
    }
    if (cover !== "none") {
      unverifiable ??= cover;
      continue;
    }
    const reading = read(point);
    if (!reading) continue;
    if (reading.hidden) hiddenPlaces += 1;
    else if (reading.unverifiable) unverifiable ??= reading.unverifiable;
    else if (reading.value) values.push(reading.value);
  }
  const worst = values.reduce<NonNullable<PlaceReading["value"]> | undefined>(
    (best, value) => (best === undefined || value.ratio < best.ratio ? value : best),
    undefined
  );
  const grounds = new Set(values.map((value) => css(value.background))).size;
  return {
    ...(worst ? { worst } : {}),
    grounds,
    ...((unverifiable ?? (worst ? undefined : unresolved))
      ? { unverifiable: (unverifiable ?? unresolved) as Unverifiable }
      : {}),
    hidden: values.length === 0 && !unverifiable && !unresolved && hiddenPlaces > 0
  };
}

type Outcome =
  | { status: "pass" | "hidden" | "skip" }
  | { status: "advisory"; advisory: AdvisoryEntry }
  | { status: "fail"; failure: ContrastFailure }
  | { status: "unverifiable"; entry: Unverifiable };

interface Bar {
  minimum: number;
  basis: string;
  /** The registered exception that set it. */
  exception?: string;
  /** The bar the sample would have without its exception. */
  standard: number;
}

function barFor(standard: number, basis: string, rule?: RegisteredException): Bar {
  if (rule)
    return {
      minimum: rule.minimum,
      basis: `registered exception ${rule.name} (${rule.minimum}:1, below the ${standard}:1 of ${basis})`,
      exception: rule.name,
      standard
    };
  return { minimum: standard, basis, standard };
}

function judgeAgainst(
  sample: ContrastSample,
  kind: JudgedKind,
  bar: Bar,
  reading: ReturnType<typeof atPlaces>
): Outcome & { ratio?: number } {
  if (reading.hidden) return { status: "hidden" };
  const worst = reading.worst;
  if (worst && worst.ratio + 1e-9 < bar.minimum)
    return {
      status: "fail",
      ratio: worst.ratio,
      failure: {
        kind,
        element: ref(sample),
        foreground: css(worst.foreground),
        background: css(worst.background),
        ratio: round2(worst.ratio),
        bar: bar.minimum,
        basis: bar.basis,
        ...(bar.exception ? { exception: bar.exception } : {}),
        ...(worst.note || reading.grounds > 1
          ? {
              detail: [
                worst.note,
                reading.grounds > 1 ? `worst of ${reading.grounds} grounds under the sample` : ""
              ]
                .filter(Boolean)
                .join("; ")
            }
          : {})
      }
    };
  if (reading.unverifiable) return { status: "unverifiable", entry: reading.unverifiable };
  if (!worst) return { status: "hidden" };
  return { status: "pass", ratio: worst.ratio };
}

function judgeText(sample: ContrastSample): Outcome & { ratio?: number } {
  const kind = sample.kind === "glyph" ? "glyph" : "text";
  const standard = sample.bar === "name" && kind === "text" ? nameMinimum : requiredRatio(sample);
  const basis =
    sample.bar === "name" && kind === "text"
      ? "chart names, 7:1 (design record F6 3)"
      : kind === "glyph"
        ? "AA glyph and icon, 3:1 (WCAG 1.4.11)"
        : standard === glyphMinimum
          ? "AA large text, 3:1 (WCAG 1.4.3)"
          : "AA text, 4.5:1 (WCAG 1.4.3)";
  const bar = barFor(standard, basis);
  if (kind === "text" && parseCssColor(sample.color)?.a === 0)
    return {
      status: "unverifiable",
      entry: {
        code: "unparsed-colour",
        reason:
          "the text paint is transparent (-webkit-text-fill-color, or a background-clip: text gradient): its colour is not what style.color says"
      }
    };
  // A shape with a fill and a stroke is as visible as the better of the two (a dot with a strong ring).
  const candidates = kind === "glyph" ? glyphCandidates(sample.shapes, sample.color) : [];
  const reading = atPlaces(sample, (point) => {
    if (candidates.length > 1) {
      let best: NonNullable<PlaceReading["value"]> | null = null;
      for (const paint of candidates) {
        const found = groundAt(sample, { ...(point ? { point } : {}), paint });
        if ("code" in found) return { unverifiable: found };
        const painted = found.painted as Rgb;
        const ratio = contrastRatio(painted, found.background);
        if (best === null || ratio > best.ratio)
          best = { ratio, foreground: painted, background: found.background };
      }
      return best ? { value: best } : null;
    }
    const found = effectiveColours(sample, point);
    if ("code" in found) return { unverifiable: found };
    return {
      value: {
        ratio: contrastRatio(found.foreground, found.background),
        foreground: found.foreground,
        background: found.background
      }
    };
  });
  return judgeAgainst(sample, kind, bar, reading);
}

/**
 * A mark. A registered exception applies only when the mark is tagged, the exception is registered, the mark
 * is painted in the rule's own foreground token (as the capture's theme draws it) and every place it is read
 * sits on one of the rule's ground tokens; otherwise the claim is a failure and the standard bar applies.
 *
 * A shape that is filled and stroked is its fill, unless the fill is the ground itself at every place it is
 * read (a hollow disc: the sheet colour inside a ring of its hue, a knock-out): that fill is the sheet showing
 * through, not a paint, so the mark is its stroke. The reader cannot know the drawing's sheet colour, so the
 * test is the ground itself, at every readable place; a hairline the mark crosses is not a ground (see
 * `MarkCrossing`), so a mark on its ring still reads as hollow. A fill that differs from the ground at any
 * place stays the mark: a tint, however strong its outline, is judged by its tint.
 */
function judgeMark(
  sample: ContrastSample,
  claimed: RegisteredException | undefined,
  theme: ThemeName
): Outcome & { ratio?: number; claimProblem?: string } {
  const fill = parseCssColor(sample.color);
  if (!fill)
    return {
      status: "unverifiable",
      entry: { code: "unparsed-colour", reason: `unparsed colour (${sample.color})` }
    };
  const stroke = sample.mark?.stroke ? parseCssColor(sample.mark.stroke.color) : null;
  const grounds: Rgb[] = [];
  let paint = fill;
  let alpha = fill.a * (sample.mark?.paintAlpha ?? 1) * (sample.opacities[0] ?? 1);
  const read = () => {
    grounds.length = 0;
    const ratios: number[] = [];
    const reading = atPlaces(sample, (point) => {
      const found = groundAt(sample, {
        from: 1,
        ...(point ? { point } : {}),
        paint: { ...paint, a: alpha }
      });
      if ("code" in found) return { unverifiable: found };
      const painted = found.painted as Rgb;
      grounds.push(found.background);
      const ratio = contrastRatio(painted, found.background);
      ratios.push(ratio);
      return {
        value: {
          ratio,
          foreground: painted,
          background: found.background,
          note: sample.mark?.name ? `mark ${sample.mark.name}` : ""
        }
      };
    });
    return { reading, ratios };
  };
  const first = read();
  let reading = first.reading;
  if (stroke && first.ratios.length > 0 && first.ratios.every((ratio) => ratio < hollowFillRatio)) {
    paint = stroke;
    alpha = stroke.a * Number(sample.mark?.stroke?.alpha ?? 1) * (sample.opacities[0] ?? 1);
    ({ reading } = read());
  }
  let rule = claimed;
  let claimProblem: string | undefined;
  if (rule) {
    const colours = exceptionColours(rule.name, theme);
    if (!colours.foregrounds.some((token) => nearColour(token, paint)) || alpha < 0.999)
      claimProblem = `the mark is not painted in the rule's own colour (${colours.foregrounds.map(css).join(" or ") || "no token"} in ${theme})`;
  }
  if (rule && !claimProblem) {
    const colours = exceptionColours(rule.name, theme);
    const off = grounds.find(
      (ground) => !colours.grounds.some((token) => nearColour(token, ground))
    );
    if (off)
      claimProblem = `the mark sits on ${css(off)}, which is not one of the rule's grounds (${colours.grounds.map(css).join(", ")})`;
  }
  if (claimProblem) {
    rule = undefined;
    ({ reading } = read());
  }
  const outcome = judgeAgainst(
    sample,
    "mark",
    barFor(glyphMinimum, "non-text mark, 3:1 (WCAG 1.4.11)", rule),
    reading
  );
  return claimProblem ? { ...outcome, claimProblem } : outcome;
}

/** A fill closer to the ground than this at every place is the ground showing through: the mark is its stroke. */
const hollowFillRatio = 1.02;

/** One way a control, or a box that hugs a field, draws its edge. */
interface Edge {
  label: string;
  /** A border (over the fill of its element), a ring (over the host), or the fill itself. */
  paint: Rgba | "fill";
  kind: "fill" | "border" | "ring";
  /** The chain element that draws it: 0 the control, 1 its parent. Its host is the chain from the next one up. */
  level: number;
}

function judgeBoundary(sample: ContrastSample): Outcome & { ratio?: number } {
  const bar = barFor(glyphMinimum, "non-text boundary, 3:1 (WCAG 1.4.11)");
  const control = sample.control;
  if (!control) return { status: "skip" };
  // Every way the control, or a box that hugs a field, draws its edge. Only a border or a ring makes
  // a control a subject (D21: a border that is its only boundary); a fill can satisfy it.
  const edges: Edge[] = [];
  let drawsAnEdge = false;
  const addEdges = (
    level: number,
    borders: { side: string; color: string }[],
    boxShadow: string,
    where: string
  ) => {
    edges.push({ label: `${where}fill`, paint: "fill", kind: "fill", level });
    for (const border of borders) {
      const colour = parseCssColor(border.color);
      if (colour) {
        edges.push({
          label: `${where}${border.side} border`,
          paint: colour,
          kind: "border",
          level
        });
        drawsAnEdge = true;
      }
    }
    for (const shadow of parseShadows(boxShadow)) {
      if (isRing(shadow)) {
        edges.push({ label: `${where}ring`, paint: shadow.colour, kind: "ring", level });
        drawsAnEdge = true;
      } else if (isInsetRing(shadow)) {
        // An inset ring is painted over the element's own fill, like a border.
        edges.push({
          label: `${where}inset ring`,
          paint: shadow.colour,
          kind: "border",
          level
        });
        drawsAnEdge = true;
      }
    }
  };
  addEdges(0, control.borders, control.boxShadow, "");
  if (control.outline) {
    const colour = parseCssColor(control.outline.color);
    if (colour) {
      // An outline at rest is an edge: outside the box (a ring over the host), or inside it with a negative offset.
      edges.push({
        label: "outline",
        paint: colour,
        kind: control.outline.offset < 0 ? "border" : "ring",
        level: 0
      });
      drawsAnEdge = true;
    }
  }
  for (const wrapper of control.wrappers ?? [])
    addEdges(wrapper.depth, wrapper.borders, wrapper.boxShadow, "the box around it: ");
  if (!drawsAnEdge) return { status: "skip" };
  const reading = atPlaces(sample, (point) => {
    const place = point ? { point } : {};
    let best: { ratio: number; painted: Rgb; ground: Rgb; label: string } | null = null;
    for (const edge of edges) {
      // The ground beside the box that draws the edge: what lies behind it, from the next element up.
      const host = groundAt(sample, { from: edge.level + 1, ...place });
      if ("code" in host) return { unverifiable: host };
      let painted: Rgb;
      if (edge.paint === "fill") {
        const fill = groundAt(sample, { from: edge.level, ...place });
        if ("code" in fill) return { unverifiable: fill };
        painted = fill.background;
      } else {
        // A border is painted over its element's own fill; a ring outside it, over the host.
        const found = groundAt(sample, {
          from: edge.kind === "ring" ? edge.level + 1 : edge.level,
          ...place,
          paint: edge.paint
        });
        if ("code" in found) return { unverifiable: found };
        painted = found.painted as Rgb;
      }
      const ratio = contrastRatio(painted, host.background);
      if (best === null || ratio > best.ratio)
        best = { ratio, painted, ground: host.background, label: edge.label };
    }
    if (best === null) return null;
    return {
      value: {
        ratio: best.ratio,
        foreground: best.painted,
        background: best.ground,
        note: `best edge: ${best.label}${control.field ? " (a field)" : ""}`
      }
    };
  });
  const outcome = judgeAgainst(sample, "boundary", bar, reading);
  // A control a visible label or glyph identifies owes no boundary: a hairline under 3:1 is advisory.
  if (outcome.status === "fail" && !control.owes) {
    const failure = outcome.failure;
    return {
      status: "advisory",
      advisory: {
        kind: "boundary",
        element: failure.element,
        foreground: failure.foreground ?? "",
        background: failure.background ?? "",
        ratio: failure.ratio ?? 0,
        bar: failure.bar,
        ...(failure.detail ? { detail: failure.detail } : {})
      }
    };
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------
// Focus: what changed when the tab stop took focus.

interface Indicator {
  label: string;
  colour: Rgba;
  /**
   * `outline`, `ring` and `named` (a ring a component draws and names) are judged against what lies
   * around them; a `border` or a `fill` that changed is judged against that and against what the
   * control was before the focus, since a change nobody can see is no indicator.
   */
  kind: "outline" | "ring" | "border" | "fill" | "named";
  /** The ring is painted over the control's own fill (an inset shadow, an outline inside the box). */
  onFill: boolean;
  /** The colour a border had before the focus (a fill's is the control's own fill). */
  before?: Rgba | null;
  native?: boolean;
}

function indicatorsOf(before: FocusSignature, after: FocusSignature): Indicator[] {
  const found: Indicator[] = [];
  const outline = (signature: FocusSignature) =>
    signature.outlineStyle === "none" || Number.parseFloat(signature.outlineWidth) === 0
      ? null
      : `${signature.outlineStyle} ${signature.outlineWidth} ${signature.outlineColor} ${signature.outlineOffset}`;
  if (outline(after) !== null && outline(after) !== outline(before)) {
    const colour = parseCssColor(after.outlineColor);
    if (after.outlineStyle === "auto")
      found.push({
        label: "the browser's own focus ring",
        colour: colour ?? { r: 0, g: 0, b: 0, a: 1 },
        kind: "outline",
        onFill: false,
        native: true
      });
    else if (colour)
      found.push({
        label: `outline ${after.outlineWidth}`,
        colour,
        kind: "outline",
        onFill: Number.parseFloat(after.outlineOffset) < 0
      });
  }
  const had = new Set(parseShadows(before.boxShadow).map((shadow) => JSON.stringify(shadow)));
  for (const shadow of parseShadows(after.boxShadow)) {
    if (had.has(JSON.stringify(shadow))) continue;
    if (shadow.colour.a === 0 || (shadow.spread <= 0 && shadow.blur <= 0)) continue;
    found.push({
      label: `${shadow.inset ? "inset " : ""}${isRing(shadow) ? "ring" : "shadow"} ${shadow.spread}px`,
      colour: shadow.colour,
      kind: "ring",
      onFill: shadow.inset
    });
  }
  if (before.borderColor !== after.borderColor) {
    const widths = after.borderWidth.split("|").map(Number.parseFloat);
    const wasWidths = before.borderWidth.split("|").map(Number.parseFloat);
    const colours = after.borderColor.split("|");
    const was = before.borderColor.split("|");
    colours.forEach((text, side) => {
      const colour = parseCssColor(text);
      if (colour && text !== was[side] && (widths[side] ?? 0) > 0)
        found.push({
          label: `${["top", "right", "bottom", "left"][side]} border`,
          colour,
          kind: "border",
          onFill: false,
          before: (wasWidths[side] ?? 0) > 0 ? parseCssColor(was[side] ?? "") : null
        });
    });
  }
  if (before.background !== after.background) {
    const colour = parseCssColor(after.background);
    if (colour) found.push({ label: "fill", colour, kind: "fill", onFill: false });
  }
  return found;
}

function judgeFocus(sample: ContrastSample): Outcome & { ratio?: number } {
  const bar = barFor(glyphMinimum, "focus indicator, 3:1 (WCAG 1.4.11, 2.4.7)");
  const facts = sample.focus;
  if (!facts) return { status: "hidden" };
  if (!facts.took)
    return {
      status: "unverifiable",
      entry: {
        code: "focus-lost",
        reason: "focus() did not leave the element focused, so no indicator could be read"
      }
    };
  const point = sample.points?.[Math.min(1, (sample.points?.length ?? 1) - 1)];
  const place = point ? { point } : {};
  type Scored = { ratio: number; painted: Rgb; ground: Rgb; label: string };
  let best: Scored | null = null;
  let native: Unverifiable | null = null;
  let unverifiable: Unverifiable | null = null;
  let any = false;
  const measure = (indicator: Indicator, depth: number) => {
    any = true;
    if (indicator.native) {
      native ??= {
        code: "native-focus-ring",
        reason:
          "the element draws the browser's own focus ring (outline: auto), whose colours the page does not set"
      };
      return;
    }
    // An outside ring stands on what is beside the element; an inside one on the element's own fill.
    const from = indicator.onFill ? depth : depth + 1;
    const found = groundAt(sample, { from, ...place, paint: indicator.colour });
    if ("code" in found) {
      unverifiable ??= found;
      return;
    }
    const painted = found.painted as Rgb;
    let ratio = contrastRatio(painted, found.background);
    let label = indicator.label;
    if (indicator.kind === "border" || indicator.kind === "fill") {
      // A border or a fill that changed has to differ from what it was, as well as from the host beside it.
      const was =
        indicator.kind === "border" && indicator.before
          ? groundAt(sample, { from: depth, ...place, paint: indicator.before })
          : groundAt(sample, { from: depth, ...place });
      if ("code" in was) {
        unverifiable ??= was;
        return;
      }
      const wasPixel = was.painted ?? was.background;
      const change = contrastRatio(painted, wasPixel);
      if (change < ratio) {
        ratio = change;
        label = `${indicator.label} (from ${css(wasPixel)}, ${round2(change)}:1 against what it was)`;
      }
    }
    if (best === null || ratio > best.ratio)
      best = { ratio, painted, ground: found.background, label };
  };
  for (const level of facts.levels)
    for (const indicator of indicatorsOf(level.before, level.after))
      measure(indicator, level.depth);
  if (facts.ring) {
    const colour = parseCssColor(facts.ring.color);
    if (colour)
      measure(
        {
          label: "the ring the component draws",
          colour: { ...colour, a: colour.a * facts.ring.alpha },
          kind: "named",
          onFill: false
        },
        0
      );
  }
  const scored = best as Scored | null;
  if (scored && scored.ratio + 1e-9 >= bar.minimum) return { status: "pass", ratio: scored.ratio };
  if (scored)
    return {
      status: "fail",
      ratio: scored.ratio,
      failure: {
        kind: "focus",
        element: ref(sample),
        foreground: css(scored.painted),
        background: css(scored.ground),
        ratio: round2(scored.ratio),
        bar: bar.minimum,
        basis: bar.basis,
        detail: `best indicator: ${scored.label}`
      }
    };
  if (unverifiable) return { status: "unverifiable", entry: unverifiable };
  if (native) return { status: "unverifiable", entry: native };
  return {
    status: "fail",
    failure: {
      kind: "focus",
      element: ref(sample),
      foreground: null,
      background: null,
      ratio: null,
      bar: bar.minimum,
      basis: bar.basis,
      detail: any
        ? "no indicator could be measured"
        : "focusing the element changed no outline, ring, border or fill, on it or on a box around it"
    }
  };
}

// ---------------------------------------------------------------------------------------------
// A capture's verdict.

/** Judges the samples `collectInPage` returned for one capture. Pure and ordered: the same samples give the same verdict. */
export function judgeSurface(
  samples: readonly ContrastSample[],
  options: JudgeOptions = {}
): ContrastVerdict {
  const theme = options.theme ?? "dark";
  const verdict: ContrastVerdict = {
    asked: true,
    checked: { text: 0, glyph: 0, boundary: 0, mark: 0, focus: 0 },
    hidden: 0,
    failures: [],
    unverifiable: { total: 0, byReason: {}, listed: [], truncated: 0 },
    advisory: { total: 0, listed: [], truncated: 0 },
    exempt: 0,
    coverage: { read: 0, unread: 0, share: null },
    exceptions: [],
    ok: true
  };
  const uses = new Map<string, ExceptionUse>();
  const unverifiable = (entry: UnverifiableEntry, count = 1) => {
    verdict.unverifiable.total += count;
    verdict.unverifiable.byReason[entry.code] =
      (verdict.unverifiable.byReason[entry.code] ?? 0) + count;
    if (verdict.unverifiable.listed.length < unverifiableListLimit)
      verdict.unverifiable.listed.push(entry);
    else verdict.unverifiable.truncated += 1;
  };
  for (const sample of samples) {
    if (sample.kind === "skipped") {
      const code = (sample.reason ?? "offscreen") as UnverifiableCode | "exempt";
      // An inactive control is exempt by WCAG: counted apart, not unread.
      if (code === "exempt") {
        verdict.exempt += sample.count ?? 0;
        continue;
      }
      const examples = sample.text === "" ? [] : sample.text.split("\n");
      const count = sample.count ?? examples.length;
      verdict.unverifiable.total += count;
      verdict.unverifiable.byReason[code] = (verdict.unverifiable.byReason[code] ?? 0) + count;
      let listed = 0;
      for (const example of examples) {
        if (verdict.unverifiable.listed.length >= unverifiableListLimit) break;
        // The page writes an example as `<short path>: <text or name>`; a path never holds ": ".
        const split = example.indexOf(": ");
        verdict.unverifiable.listed.push({
          code,
          kind: "skipped",
          reason: skippedReasons[code] ?? "not read",
          element: {
            role: "",
            name: split === -1 ? example : example.slice(split + 2),
            path: split === -1 ? "" : example.slice(0, split)
          }
        });
        listed += 1;
      }
      verdict.unverifiable.truncated += Math.max(0, count - listed);
      continue;
    }
    if (sample.kind === "canvas") {
      unverifiable({
        code: "canvas",
        kind: "canvas",
        reason:
          "a canvas or WebGL surface: its marks and labels are pixels the page cannot read, so no colour of it is judged here",
        element: ref(sample)
      });
      continue;
    }
    const kind = sample.kind as JudgedKind;
    // An exception means something only on a mark that carries `data-contrast-mark`, and is checked
    // against the rule's own colours (judgeMark); anywhere else it is a failure, however the sample reads.
    let rule: RegisteredException | undefined;
    let claimProblem: string | undefined;
    if (sample.exception !== undefined) {
      const registered = registeredExceptions.get(sample.exception);
      if (kind !== "mark" || sample.markTag !== true)
        claimProblem = `only a mark that carries data-contrast-mark may name an exception, and this is ${kind === "mark" ? "a mark without the tag" : `a ${kind}`}`;
      else if (!registered)
        claimProblem = `the exception "${sample.exception}" is not registered in scripts/contrast (${[...registeredExceptions.keys()].join(", ") || "none"})`;
      else rule = registered;
    }
    if (sample.boxes?.some(isClippedAway)) {
      if (claimProblem) pushClaim(verdict, sample, kind, claimProblem);
      verdict.hidden += 1;
      continue;
    }
    const outcome =
      kind === "text" || kind === "glyph"
        ? judgeText(sample)
        : kind === "boundary"
          ? judgeBoundary(sample)
          : kind === "mark"
            ? judgeMark(sample, rule, theme)
            : judgeFocus(sample);
    const markProblem = (outcome as { claimProblem?: string }).claimProblem;
    if (markProblem) {
      claimProblem = markProblem;
      rule = undefined;
    }
    if (claimProblem) pushClaim(verdict, sample, kind, claimProblem);
    // A control that draws no edge of its own is not a subject of the boundary rule: nothing to count.
    if (outcome.status === "skip") continue;
    if (outcome.status === "hidden") {
      verdict.hidden += 1;
      continue;
    }
    if (outcome.status === "unverifiable") {
      unverifiable({
        code: outcome.entry.code,
        reason: outcome.entry.reason,
        kind,
        element: ref(sample)
      });
      continue;
    }
    if (outcome.status === "advisory") {
      verdict.advisory.total += 1;
      if (verdict.advisory.listed.length < unverifiableListLimit)
        verdict.advisory.listed.push(outcome.advisory);
      else verdict.advisory.truncated += 1;
      continue;
    }
    verdict.checked[kind] += 1;
    const standard =
      kind === "text" || kind === "glyph"
        ? sample.bar === "name" && kind === "text"
          ? nameMinimum
          : requiredRatio(sample)
        : glyphMinimum;
    if (rule) {
      const use = uses.get(rule.name) ?? {
        name: rule.name,
        minimum: rule.minimum,
        basis: rule.basis,
        samples: 0,
        belowStandard: 0,
        lowest: null
      };
      use.samples += 1;
      const ratio =
        "ratio" in outcome && outcome.ratio !== undefined ? round2(outcome.ratio) : null;
      const shown = outcome.status === "fail" ? outcome.failure.ratio : ratio;
      if (shown !== null) {
        if (shown + 1e-9 < standard) use.belowStandard += 1;
        use.lowest = use.lowest === null ? shown : Math.min(use.lowest, shown);
      }
      uses.set(rule.name, use);
    }
    if (outcome.status === "fail") verdict.failures.push(outcome.failure);
  }
  verdict.exceptions = [...uses.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  const read = Object.values(verdict.checked).reduce((sum, count) => sum + count, 0);
  verdict.coverage = {
    read,
    unread: verdict.unverifiable.total,
    share:
      read + verdict.unverifiable.total === 0
        ? null
        : round2(read / (read + verdict.unverifiable.total))
  };
  // A capture that read nothing proves nothing: it fails, it never passes.
  if (read === 0 && verdict.unverifiable.total === 0 && verdict.hidden === 0)
    verdict.failures.push({
      kind: "capture",
      element: { role: "", name: "", path: "" },
      foreground: null,
      background: null,
      ratio: null,
      bar: 0,
      basis: "a capture has to be read",
      detail: "nothing was read: no text, glyph, control or tab stop was sampled on this page"
    });
  verdict.ok = verdict.failures.length === 0;
  return verdict;
}

function pushClaim(
  verdict: ContrastVerdict,
  sample: ContrastSample,
  kind: JudgedKind,
  problem: string
): void {
  verdict.failures.push({
    kind,
    element: ref(sample),
    foreground: null,
    background: null,
    ratio: null,
    bar: 0,
    basis: "exception used outside its rule",
    detail: `data-contrast-exception="${sample.exception}": ${problem}`
  });
}

/** An element in one line: `button "Salvar" (button > span)`. */
export function describeElement(element: ElementRef): string {
  const role = element.role ? `${element.role} ` : "";
  const name = element.name ? `"${element.name}" ` : "";
  return `${role}${name}(${element.path})`.trim();
}

/** One sentence per failure, for the run's list and the console. */
export function contrastFailureText(failure: ContrastFailure): string {
  // A claim or a capture failure has no bar of its own: it says what is wrong.
  if (failure.bar === 0)
    return `${failure.kind} ${describeElement(failure.element)}: ${failure.basis}${failure.detail ? `: ${failure.detail}` : ""}`.replace(
      /\s+/gu,
      " "
    );
  const colours =
    failure.foreground !== null && failure.background !== null
      ? `${failure.foreground} on ${failure.background} is ${failure.ratio}:1`
      : "nothing drawn";
  return `${failure.kind} ${describeElement(failure.element)}: ${colours}, the bar is ${failure.bar}:1 (${failure.basis})${failure.detail ? `; ${failure.detail}` : ""}`;
}

/** The count line of a verdict: how many samples were judged, failed and could not be read. */
export function contrastSummaryLine(verdict: ContrastVerdict): string {
  const checked = Object.entries(verdict.checked)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ");
  const reasons = Object.entries(verdict.unverifiable.byReason)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, count]) => `${count} ${code}`)
    .join(", ");
  return `${verdict.failures.length} failure(s) in ${checked || "no"} samples${verdict.unverifiable.total > 0 ? `; ${verdict.unverifiable.total} unverifiable (${reasons})` : ""}`;
}
