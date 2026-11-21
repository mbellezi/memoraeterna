// The verdict of the screens tool's `--contrast` (F6 T221, D21): what `collectInPage` read on one
// capture, judged against the bars of `scripts/contrast` (the token check's own numbers and its
// registered exceptions, imported, never copied). Text and glyphs meet AA (4.5:1, 3:1 for large text
// and glyphs, 7:1 for the chart names the design tags); the edge of a field or a bordered control, a
// tagged chart mark and the indicator a tab stop draws when it takes focus meet 3:1 (WCAG 1.4.11,
// 2.4.7) against the ground beside them. A registered exception lowers a bar by name, to the number
// the token check registered, and is listed apart. What the page cannot read (a gradient or a picture
// behind a text, a canvas, a blend mode, a layer that covers the sample, a colour it cannot parse, an
// element out of the capture) is `unverifiable` with its reason: counted, listed, never a pass.
import {
  contract,
  contrastRatio,
  glyphMinimum,
  nameMinimum,
  type Rgb
} from "../../scripts/contrast/contrast.js";
import {
  css,
  effectiveColours,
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

export type JudgedKind = "text" | "glyph" | "boundary" | "mark" | "focus";

/** How a finding names its element: role, accessible name and a short selector. */
export interface ElementRef {
  role: string;
  name: string;
  path: string;
}

export interface ContrastFailure {
  kind: JudgedKind;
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
  exceptions: ExceptionUse[];
  ok: boolean;
}

/** What a counted-only skip says about itself. */
const skippedReasons: Partial<Record<UnverifiableCode, string>> = {
  clipped: "cut away completely by a scroller or an overflow clip: not in the capture",
  offscreen: "drawn outside the capture's viewport",
  drawing:
    "an svg larger than an icon: a drawing whose marks are judged only where the design tags them (data-contrast-mark)"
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
  | { status: "fail"; failure: ContrastFailure }
  | { status: "unverifiable"; entry: Unverifiable };

interface Bar {
  minimum: number;
  basis: string;
  /** The exception that set it, or a sentence when the sample names one that is not registered. */
  exception?: string;
  unregistered?: string;
  /** The bar the sample would have without its exception. */
  standard: number;
}

function barFor(sample: ContrastSample, standard: number, basis: string): Bar {
  if (sample.exception !== undefined && sample.exception !== "") {
    const registered = registeredExceptions.get(sample.exception);
    if (!registered)
      return {
        minimum: standard,
        basis,
        standard,
        unregistered: `the element names the exception "${sample.exception}", which scripts/contrast does not register (${[...registeredExceptions.keys()].join(", ") || "none"})`
      };
    return {
      minimum: registered.minimum,
      basis: `registered exception ${registered.name} (${registered.minimum}:1, below the ${standard}:1 of ${basis})`,
      exception: registered.name,
      standard
    };
  }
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
  const bar = barFor(sample, standard, basis);
  const reading = atPlaces(sample, (point) => {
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

function judgeMark(sample: ContrastSample): Outcome & { ratio?: number } {
  const paint = parseCssColor(sample.color);
  const bar = barFor(sample, glyphMinimum, "non-text mark, 3:1 (WCAG 1.4.11)");
  if (!paint)
    return {
      status: "unverifiable",
      entry: { code: "unparsed-colour", reason: `unparsed colour (${sample.color})` }
    };
  const alpha = paint.a * (sample.mark?.paintAlpha ?? 1) * (sample.opacities[0] ?? 1);
  const reading = atPlaces(sample, (point) => {
    const found = groundAt(sample, {
      from: 1,
      ...(point ? { point } : {}),
      paint: { ...paint, a: alpha }
    });
    if ("code" in found) return { unverifiable: found };
    const painted = found.painted as Rgb;
    return {
      value: {
        ratio: contrastRatio(painted, found.background),
        foreground: painted,
        background: found.background,
        note: sample.mark?.name ? `mark ${sample.mark.name}` : ""
      }
    };
  });
  return judgeAgainst(sample, "mark", bar, reading);
}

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
  const bar = barFor(sample, glyphMinimum, "non-text boundary, 3:1 (WCAG 1.4.11)");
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
    for (const shadow of parseShadows(boxShadow))
      if (isRing(shadow)) {
        edges.push({ label: `${where}ring`, paint: shadow.colour, kind: "ring", level });
        drawsAnEdge = true;
      }
  };
  addEdges(0, control.borders, control.boxShadow, "");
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
  return judgeAgainst(sample, "boundary", bar, reading);
}

// ---------------------------------------------------------------------------------------------
// Focus: what changed when the tab stop took focus.

interface Indicator {
  label: string;
  colour: Rgba;
  /** Drawn inside the control's box (an inset ring, a border, a fill): compared with the host the box stands on. Outside rings stand on the host too. */
  inside: boolean;
  /** The ring is painted over the control's own fill (an inset shadow). */
  onFill: boolean;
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
        inside: false,
        onFill: false,
        native: true
      });
    else if (colour)
      found.push({
        label: `outline ${after.outlineWidth}`,
        colour,
        inside: Number.parseFloat(after.outlineOffset) < 0,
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
      inside: shadow.inset,
      onFill: shadow.inset
    });
  }
  if (before.borderColor !== after.borderColor) {
    const widths = after.borderWidth.split("|").map(Number.parseFloat);
    const colours = after.borderColor.split("|");
    const was = before.borderColor.split("|");
    colours.forEach((text, side) => {
      const colour = parseCssColor(text);
      if (colour && text !== was[side] && (widths[side] ?? 0) > 0)
        found.push({
          label: `${["top", "right", "bottom", "left"][side]} border`,
          colour,
          inside: false,
          onFill: false
        });
    });
  }
  if (before.background !== after.background) {
    const colour = parseCssColor(after.background);
    if (colour) found.push({ label: "fill", colour, inside: true, onFill: false });
  }
  return found;
}

function judgeFocus(sample: ContrastSample): Outcome & { ratio?: number } {
  const bar = barFor(sample, glyphMinimum, "focus indicator, 3:1 (WCAG 1.4.11, 2.4.7)");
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
  type Scored = { ratio: number; painted: Rgb; ground: Rgb; label: string; native: boolean };
  let best: Scored | null = null;
  let native: Unverifiable | null = null;
  let unverifiable: Unverifiable | null = null;
  let any = false;
  for (const level of facts.levels) {
    for (const indicator of indicatorsOf(level.before, level.after)) {
      any = true;
      if (indicator.native) {
        native ??= {
          code: "native-focus-ring",
          reason:
            "the element draws the browser's own focus ring (outline: auto), whose colours the page does not set"
        };
        continue;
      }
      // An outside ring stands on what is beside the element; an inside one on the element's own fill.
      const from = indicator.onFill ? level.depth : level.depth + 1;
      const found = groundAt(sample, {
        from,
        ...(point ? { point } : {}),
        paint: indicator.colour
      });
      if ("code" in found) {
        unverifiable ??= found;
        continue;
      }
      const painted = found.painted as Rgb;
      // A fill or a border that replaces what the control was is judged against the host beside it.
      const against =
        indicator.inside && !indicator.onFill
          ? groundAt(sample, { from: level.depth + 1, ...(point ? { point } : {}) })
          : found;
      if ("code" in against) {
        unverifiable ??= against;
        continue;
      }
      const ratio = contrastRatio(painted, against.background);
      if (best === null || ratio > best.ratio)
        best = {
          ratio,
          painted,
          ground: against.background,
          label: indicator.label,
          native: false
        };
    }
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
        ...(bar.exception ? { exception: bar.exception } : {}),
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
        : "focusing the element changed no outline, ring, border or fill, on it or on a wrapper that hugs it"
    }
  };
}

// ---------------------------------------------------------------------------------------------
// A capture's verdict.

/** Judges the samples `collectInPage` returned for one capture. Pure and ordered: the same samples give the same verdict. */
export function judgeSurface(samples: readonly ContrastSample[]): ContrastVerdict {
  const verdict: ContrastVerdict = {
    asked: true,
    checked: { text: 0, glyph: 0, boundary: 0, mark: 0, focus: 0 },
    hidden: 0,
    failures: [],
    unverifiable: { total: 0, byReason: {}, listed: [], truncated: 0 },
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
      const code = (sample.reason ?? "offscreen") as UnverifiableCode;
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
    if (sample.boxes?.some(isClippedAway)) {
      verdict.hidden += 1;
      continue;
    }
    const kind = sample.kind as JudgedKind;
    const outcome =
      kind === "text" || kind === "glyph"
        ? judgeText(sample)
        : kind === "boundary"
          ? judgeBoundary(sample)
          : kind === "mark"
            ? judgeMark(sample)
            : judgeFocus(sample);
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
    verdict.checked[kind] += 1;
    const standard =
      kind === "text" || kind === "glyph"
        ? sample.bar === "name" && kind === "text"
          ? nameMinimum
          : requiredRatio(sample)
        : glyphMinimum;
    if (sample.exception) {
      const registered = registeredExceptions.get(sample.exception);
      if (!registered) {
        verdict.failures.push({
          kind,
          element: ref(sample),
          foreground: null,
          background: null,
          ratio: null,
          bar: standard,
          basis: "an exception must be registered in scripts/contrast",
          detail: `the element names the exception "${sample.exception}", which is not registered (${[...registeredExceptions.keys()].join(", ") || "none"})`
        });
      } else {
        const use = uses.get(registered.name) ?? {
          name: registered.name,
          minimum: registered.minimum,
          basis: registered.basis,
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
        uses.set(registered.name, use);
      }
    }
    if (outcome.status === "fail") verdict.failures.push(outcome.failure);
  }
  verdict.exceptions = [...uses.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  verdict.ok = verdict.failures.length === 0;
  return verdict;
}

/** An element in one line: `button "Salvar" (button > span)`. */
export function describeElement(element: ElementRef): string {
  const role = element.role ? `${element.role} ` : "";
  const name = element.name ? `"${element.name}" ` : "";
  return `${role}${name}(${element.path})`.trim();
}

/** One sentence per failure, for the run's list and the console. */
export function contrastFailureText(failure: ContrastFailure): string {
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
