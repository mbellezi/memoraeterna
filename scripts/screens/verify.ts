/**
 * What a harness run proves about each capture (F6 T201): that the page rendered what the plan asked
 * for (read back from the document, so a silent fallback to another variant, theme, locale, width or
 * motion setting fails the capture), the sidecar that states it, the timing log (A8, with the label
 * drift T200's primitives screen writes) and the determinism verdicts (A7).
 */
import { createRequire } from "node:module";

import type { LanguageCode } from "../../packages/i18n/src/index";
import { describePixelDifference } from "./determinism";
import type { VisionFilter } from "./filters";
import type { ContrastVerdict } from "../../e2e/support/contrast-surface";
import { contrastFailures } from "./contrast-check";
import { fixtureLanguage } from "./fixtures/lang";
import type { ClockReading, MountResult, TimingReading } from "./harness";
import {
  judgePageOverflow,
  overflowFailures,
  type PageOverflowReading,
  type PageOverflowVerdict
} from "./page-overflow";

/** The pinned clock (`clock.cjs`, SCLOCK): the capture process's own module, shared as CommonJS. */
interface PinnedClockModule {
  pinnedInstant: string;
  pinnedTimeZone: string;
  clockProblems(clock: ClockReading | undefined, locale: string): string[];
}
const pinnedClock = createRequire(import.meta.url)("./clock.cjs") as PinnedClockModule;

/** The instant and zone every capture renders at (each sidecar states them). */
export const capturePin = {
  instant: pinnedClock.pinnedInstant,
  zone: pinnedClock.pinnedTimeZone
} as const;

/** The largest canvas-versus-table label drift a surface may report (design "must be seen" item 2). */
export const labelDriftLimitPx = 2;

export type CheckedResult = MountResult & { width: number };

/** What the plan asked for, per run; the page's reading is compared with it. */
export interface Expected {
  locale: LanguageCode;
  reducedMotion: boolean;
}

const where = (result: CheckedResult): string =>
  `${result.surface} ${result.mode} ${result.theme} ${result.width}${result.variant?.requested ? ` ${result.variant.requested}` : ""}`;

/** Every way the page's own reading disagrees with the plan; empty when the capture is what was asked for. */
export function verifyRendered(result: CheckedResult, expected: Expected): string[] {
  const reasons: string[] = [];
  const rendered = result.rendered;
  if (!rendered) return [`${where(result)}: the page reported nothing about what it rendered`];
  if (rendered.htmlLang !== expected.locale)
    reasons.push(`rendered in ${rendered.htmlLang}, expected ${expected.locale}`);
  if (rendered.themeClass !== result.theme)
    reasons.push(`theme class is ${rendered.themeClass}, expected ${result.theme}`);
  if (rendered.innerWidth !== result.width)
    reasons.push(`viewport is ${rendered.innerWidth} px wide, expected ${result.width}`);
  // The page rendered at the pinned instant, in the pinned zone, with the run's locale as its default.
  reasons.push(...pinnedClock.clockProblems(rendered.clock, expected.locale));
  if (rendered.scrollbarGutterPx !== 0)
    reasons.push(
      `a scrollbar takes ${rendered.scrollbarGutterPx} px of layout: the capture did not get the one scrollbar mode (none), so its widths depend on the system`
    );
  if (rendered.reducedMotion !== expected.reducedMotion)
    reasons.push(
      `prefers-reduced-motion is ${rendered.reducedMotion ? "reduce" : "no-preference"}, expected ${expected.reducedMotion ? "reduce" : "no-preference"}`
    );
  if (result.driftPx !== null && result.driftPx !== undefined && result.driftPx > labelDriftLimitPx)
    reasons.push(`label drift ${result.driftPx} px exceeds ${labelDriftLimitPx} px`);
  if (expected.reducedMotion && !result.motion)
    reasons.push("a reduced-motion run, and the page reported no motion reading");
  if (
    expected.reducedMotion &&
    result.motion &&
    result.motion.transitions + result.motion.animations > 0
  )
    reasons.push(
      `motion under reduced motion (${result.motion.transitions} transitions, ${result.motion.animations} animations): ${result.motion.samples.join("; ")}`
    );
  return reasons.map((reason) => `${where(result)}: ${reason}`);
}

/** One written PNG, as the capture process reports it (`{"capture": …}`). */
export interface CaptureLine {
  index: number;
  kind: "base" | "focus" | "vision" | "interaction";
  /** Relative to the run folder. */
  file: string;
  sidecar: string;
  state: string | null;
  vision: VisionFilter | null;
  steps?: string;
  /** The page and its content as the page read them after the shot (F6 OVF); absent in older runs. */
  overflow?: PageOverflowReading | null;
  /** The capture process's reading of the page for `--contrast` (a gzipped file the run judges, then drops). */
  contrastFile?: string | null;
  size: { width: number; height: number } | null;
  /** The base shot a vision copy derives from. */
  source?: string;
  problems?: string[];
}

export interface Sidecar {
  schema: 1;
  file: string;
  /** Where the capture came from in the repository, so a judge knows what code it shows. */
  run: string;
  commit: string | null;
  dirty: boolean | null;
  surface: string;
  mode: string;
  theme: string;
  width: number;
  size: { width: number; height: number } | null;
  /** The interface language, and the language of the fixture's text (English for es, fr, it). */
  locale: string;
  fixtureLanguage: string;
  variant: { requested: string | null; consumed: string | null };
  /** `focus` (the run's `--focus`, with its selector), an interaction's name, or null. */
  state: string | null;
  focus: string | null;
  interaction: { name: string; steps: string } | null;
  vision: VisionFilter | null;
  /** For a vision copy, the base shot whose pixels it filters. */
  derivedFrom: string | null;
  reducedMotion: boolean;
  /** The instant and zone the capture was pinned to (SCLOCK); `rendered.clock` is the page's own reading. */
  clock: { instant: string; zone: string };
  /** The page-overflow check's reading and verdict for this capture; null when the page read none. */
  pageOverflow: PageOverflowVerdict | null;
  /** `--contrast`: the capture's contrast verdict (D21), or null when the run did not ask for one or it was not read. */
  contrast: ContrastVerdict | null;
  /** What the page said it had: language, theme class, viewport, motion preference. */
  rendered: MountResult["rendered"] | null;
  timing: TimingReading | null;
  labelDriftPx: number | null;
  motion: MountResult["motion"] | null;
  frame: string;
  verified: boolean;
  problems: string[];
}

export interface SidecarContext {
  run: string;
  commit: string | null;
  dirty: boolean | null;
  locale: LanguageCode;
  reducedMotion: boolean;
  focus: string | null;
  /** The surfaces registered as scrolling pages (default: `scrollingPages`); the tests hand their own. */
  scrollingPages?: Readonly<Record<string, string>>;
  /** The capture's contrast verdict when the run asked for `--contrast` and it was read; its failures are the capture's problems. */
  contrast?: ContrastVerdict | null;
}

export function buildSidecar(
  capture: CaptureLine,
  result: CheckedResult,
  context: SidecarContext
): Sidecar {
  const pageOverflow = capture.overflow
    ? judgePageOverflow(result.surface, capture.overflow, context.scrollingPages)
    : null;
  const problems = [
    ...verifyRendered(result, { locale: context.locale, reducedMotion: context.reducedMotion }).map(
      (reason) => reason.slice(reason.indexOf(": ") + 2)
    ),
    ...(result.ok ? [] : result.reasons),
    ...(capture.problems ?? []),
    ...(pageOverflow ? overflowFailures(pageOverflow) : []),
    ...(context.contrast ? contrastFailures(context.contrast) : [])
  ];
  return {
    schema: 1,
    file: capture.file.slice(capture.file.lastIndexOf("/") + 1),
    run: context.run,
    commit: context.commit,
    dirty: context.dirty,
    surface: result.surface,
    mode: result.mode,
    theme: result.theme,
    width: result.width,
    size: capture.size,
    locale: context.locale,
    fixtureLanguage: fixtureLanguage(context.locale),
    variant: result.variant ?? { requested: null, consumed: null },
    state: capture.state,
    focus: capture.state === "focus" ? context.focus : null,
    interaction:
      capture.kind === "interaction" && capture.state
        ? { name: capture.state, steps: capture.steps ?? "" }
        : null,
    vision: capture.vision,
    derivedFrom: capture.source ? capture.source.slice(capture.source.lastIndexOf("/") + 1) : null,
    reducedMotion: context.reducedMotion,
    clock: { ...capturePin },
    pageOverflow,
    contrast: context.contrast ?? null,
    rendered: result.rendered ?? null,
    timing: result.timing ?? null,
    labelDriftPx: result.driftPx ?? null,
    motion: result.motion ?? null,
    frame: result.frame,
    verified: problems.length === 0,
    problems
  };
}

// ---------------------------------------------------------------------------------------------
// The timing log (A8).

export interface TimingLine {
  surface: string;
  variant: string | null;
  mode: string;
  theme: string;
  width: number;
  frameMs: number | null;
  /** The number A8's bars read: the state laid out in the DOM. */
  layoutMs: number | null;
  paintMs: number | null;
  source: string;
  labelDriftPx: number | null;
  /** The second render's layout time when the determinism check ran. */
  secondLayoutMs: number | null;
}

const rounded = (value: number | null | undefined): number | null =>
  value === null || value === undefined ? null : Math.round(value * 10) / 10;

export function timingLines(
  results: readonly CheckedResult[],
  determinism: readonly DeterminismLine[]
): TimingLine[] {
  return results.map((result) => {
    const second = determinism.find(
      (line) =>
        line.surface === result.surface &&
        line.mode === result.mode &&
        line.theme === result.theme &&
        line.width === result.width &&
        line.variant === (result.variant?.requested ?? null)
    );
    return {
      surface: result.surface,
      variant: result.variant?.requested ?? null,
      mode: result.mode,
      theme: result.theme,
      width: result.width,
      frameMs: rounded(result.timing?.frameMs),
      layoutMs: rounded(result.timing?.layoutMs),
      paintMs: rounded(result.timing?.paintMs),
      source: result.timing?.source ?? "none",
      labelDriftPx: result.driftPx ?? null,
      secondLayoutMs: rounded(second?.timing[1]?.layoutMs)
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Determinism (A7).

export interface DeterminismLine {
  index: number;
  surface: string;
  mode: string;
  theme: string;
  width: number;
  variant: string | null;
  dom: { same: boolean; message: string | null; lines: [number, number] };
  pixels: {
    reason: string;
    x: number;
    y: number;
    expected: number[] | null;
    actual: number[] | null;
    count?: number;
    /** The largest channel difference among the differing pixels. */
    maxDelta?: number;
    /** At most 64 pixels, each within 1 per channel: the same render (antialiasing). */
    nearEqual?: boolean;
  } | null;
  secondOk: boolean;
  secondReasons: string[];
  timing: [TimingReading | null, TimingReading | null];
  same: boolean;
}

/** One line per capture whose two renders were near-equal: "near-equal: 22 px, max Δ1". */
export function determinismNearEqual(lines: readonly DeterminismLine[]): string[] {
  return lines
    .filter((line) => line.same && line.pixels?.nearEqual)
    .map(
      (line) =>
        `  determinism ${line.surface} ${line.mode} ${line.theme} ${line.width}${line.variant ? ` ${line.variant}` : ""}: near-equal: ${line.pixels!.count ?? 0} px, max Δ${line.pixels!.maxDelta ?? 0}`
    );
}

/** The near-equal pairs of a run in one place (round 7, §3): how many jobs, their pixels, the largest. */
export interface DeterminismNearEqualTotal {
  jobs: number;
  pixels: number;
  largest: number;
}

export function determinismNearEqualTotal(
  lines: readonly DeterminismLine[]
): DeterminismNearEqualTotal {
  const counts = lines
    .filter((line) => line.same && line.pixels?.nearEqual)
    .map((line) => line.pixels!.count ?? 0);
  return {
    jobs: counts.length,
    pixels: counts.reduce((sum, count) => sum + count, 0),
    largest: counts.reduce((most, count) => Math.max(most, count), 0)
  };
}

/** The run's summary line's words for it: "; determinism near-equal: 1 job, 22 px (largest 22)". */
export function determinismNearEqualWords(total: DeterminismNearEqualTotal): string {
  return `; determinism near-equal: ${total.jobs} job${total.jobs === 1 ? "" : "s"}, ${total.pixels} px (largest ${total.largest})`;
}

/** One sentence per capture that rendered differently the second time, naming the first place. */
export function determinismFailures(lines: readonly DeterminismLine[]): string[] {
  return lines
    .filter((line) => !line.same)
    .map((line) => {
      const parts: string[] = [];
      if (!line.secondOk)
        parts.push(`the second render failed: ${line.secondReasons.join("; ") || "failed"}`);
      if (line.dom.message) parts.push(line.dom.message);
      if (line.pixels) parts.push(describePixelDifference(line.pixels));
      return `${line.surface} ${line.mode} ${line.theme} ${line.width}${line.variant ? ` ${line.variant}` : ""}: not deterministic: ${parts.join("; ")}`;
    });
}
