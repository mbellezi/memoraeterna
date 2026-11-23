/**
 * `npm run screens -- [--screen id[,id…]] [--check] [--no-shots] [--mode m] [--theme t] [--width w]
 *                     [--locale en|pt-BR|es|fr|it] [--focus <css selector>]`
 *
 * Renders each requested surface (every surface whose implementation and screen module exist, by
 * default) in each mode (loading, empty, error, success), theme (light, dark) and width (960,
 * 1440) in a bare offscreen Electron over a fake `window.app`, and writes
 * `.cache/f5/screens/<run>/<surface>/<mode>-<theme>-<width>.png` and `.cache/f5/screens/<run>/check.json`.
 * `--locale` (default en) renders every surface in that language, through the same `createTranslator`
 * the app gives its components; a run is one locale, and `--check` proves the page really carried it.
 * `--focus <selector>` focuses the first element that matches after the surface is mounted (as the
 * keyboard would, so `:focus-visible` shows) and writes `<mode>-<theme>-<width>-focus.png`; a
 * selector that matches nothing fails the capture. It is how a screenshot shows a focus ring.
 * A surface that fills the window (the shell, the rail) is captured edge to edge at the stated width;
 * the others sit on a 1 rem stand. `--check` exits 1 unless every surface reported `[data-surface=<id>][data-state=<mode>]` within
 * five seconds in every combination (an object panel also shows its path ribbon in success).
 *
 * The capture harness (F6 T201) is the same tool with more flags, all additive: a run that uses none
 * of them is the run above, byte for byte in its output names. A run that uses any of them is a
 * harness run: it implies `--check`, writes into the MAIN checkout's `.cache/f6/screens/<out>/`
 * (`<out>` is `--out`, default the run id; found from the git common directory, so a worktree's
 * captures land where the orchestrator looks), names each file by every dimension it rendered
 * (`<mode>-<theme>-<width>.<locale>[.<variant>][.<state>][.<motion>][.<vision>].png`) and writes a
 * `.json` sidecar of the same stem with what the page reported it rendered; `check.json` is the latest run and `check.<locale>.json` each language's.
 *   --variant <name|family-*>[,…]  render a named fixture variant (`neighbours-5|11|24|40`, `panel-8|20`,
 *                                  `topics-30|300|1975`, `ramo-19|40topics|300rows`, `diff-6|12`,
 *                                  `density-10|100|1000`); an unknown name is refused, and a surface
 *                                  that never read the variant fails (it defaults to --mode success)
 *   --vision greyscale|deutan|protan|all   an extra PNG per capture through the filter (Machado 2009, severity 1)
 *   --reduced-motion               emulate prefers-reduced-motion: reduce; any transition or animation left fails
 *   --interact <name>=<step>[;…]   an extra success-state PNG after steps: hover:<sel>, click:<sel>, focus:<sel>,
 *                                  key:<Key>[+…], wait:<ms>; repeatable. A state byte-identical to its
 *                                  plain frame fails, unless a step says `unchanged` (every variant) or
 *                                  `unchanged:<variant>[,…]` (those): a step that changes nothing by design
 *   --determinism                  render every capture twice from scratch, compare the DOM and the pixels,
 *                                  and fail naming the first place they differ
 *   --contrast                     AA in place (F6 T221, D21): after each capture (base, focus and interaction
 *                                  states) read the page's text against its real ground (ancestors and the
 *                                  layers painted beneath it), the boundary of every field and bordered control,
 *                                  the marks the design tags (`data-contrast-mark`) and the focus indicator of
 *                                  every tab stop (focus is driven), against the bars of `scripts/contrast`; a
 *                                  failure fails the capture and lands in `check.json` (`captures[].contrast`);
 *                                  what cannot be read (a gradient or picture behind text, a canvas, a blend, a
 *                                  layer over the text, an element out of the capture) is `unverifiable`, listed
 *                                  with its reason and never counted as a pass
 *   --record-ceilings              with --contrast: write each capture's unread and tag-left-out counts into
 *                                  `scripts/screens/contrast-ceilings.json` instead of checking them (a run
 *                                  without it fails a capture whose counts differ or were never recorded)
 *   --contact-sheet                `<surface>/contact-sheet.<locale>[.<page>].png` per surface (beside the record frame where it has one)
 *   --out <name>                   the folder name under `.cache/f6/screens/` (a card id such as T201)
 * A surface that keeps `standing` interactions (`surfaces.ts`: the graph windows open their full-window layer)
 * takes them, on its plain fixture, in every run that takes screenshots, so a bare `--check` over such a surface
 * is a harness run too: the layer is opened once at each width and theme and judged like any `--interact` state.
 *   --list-variants                print the variant names and exit
 *   --plant <kind>                 test-only: plant a defect in every mount to prove a check fails on it
 * A harness capture fails, never passes in silence, when: the page rendered another locale, theme, width or
 * motion setting than asked; the capture is empty, not the window's size, or one flat colour (unless the surface
 * sets `data-expects-blank`); the surface threw after the mount or during a step; an `--interact` target matches
 * nothing, has no box or is covered; a check that was asked for left no result for a job. `--no-shots` is refused
 * with `--determinism`, `--vision`, `--interact` and `--contact-sheet`, and `--interact` with a `--mode` that leaves
 * success out. `check.json` and `check.<locale>.json` are the latest run's verdict; every run also keeps
 * `check.<run id>.json`, and the files of the run before move to `<out>/previous/`.
 * Every harness capture also logs its timing (`<surface>/timing.jsonl`, appended by every run: time to the state and to the
 * first paint after it, and the `data-label-drift-px` a surface sets, which fails above 2 px).
 *
 * Every capture renders at one pinned instant, 2026-11-23T12:00:00-03:00, in the zone America/Sao_Paulo
 * and with the run's locale as the page's default (`clock.cjs`, SCLOCK): the page's clock holds at the pin
 * while the bundle loads and, from the start of every mount, runs from the pin at real speed, so no label
 * depends on the calendar, the time of day, the machine's zone or language, how long the bundle took to
 * load, or how many captures ran before it. Each sidecar states the pin
 * (`clock`) and the page's own reading of it (`rendered.clock`); a capture whose reading disagrees fails.
 *
 * One capture runs at a time on the machine: the lock file lives in the repository's shared git
 * directory, so the worktrees of parallel cards take the same one. Run it at background QoS
 * (`taskpolicy -b`) while an F4 run holds the slots. It starts no Memora process and loads no model.
 * The capture appends each result as it finishes and is stopped only when it makes no progress for
 * `idleLimitMs`, so a long run over many surfaces is not cut by a fixed total time.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  screenModes,
  surfaces,
  type ScreenMode,
  type SurfaceEntry
} from "../../apps/desktop/src/renderer/workspace/surfaces";
import {
  defaultLanguageCode,
  isSupportedLanguageCode,
  supportedLanguageCodes,
  type LanguageCode
} from "../../packages/i18n/src/index";
import { buildBundle, rendererRoot, repositoryRoot } from "./build-bundle";
import { judgeSurface, type ContrastVerdict } from "../../e2e/support/contrast-surface";
import { contrastPlan, readContrastSamples } from "./contrast-check";
import { filterMatrices, parseVisionFilters } from "./filters";
import { expandVariants, variantNames } from "./fixtures/variants";
import {
  type CaptureJob,
  isHarnessRun,
  noHarness,
  plantKinds,
  type PlantKind,
  plannedFiles,
  type HarnessOptions
} from "./harness-plan";
import type { MountResult, ScreenTheme } from "./harness";
import { parseInteraction, type Interaction } from "./names";
import { selfTestSurface } from "./selftest/index";
import { writeHarnessOutputs } from "./harness-output";
import {
  failedCheckText,
  mainCheckoutRoot,
  outputPlace,
  setAsideChecks,
  validateOutName,
  writeChecks
} from "./outputs";
import { determinismNearEqualTotal, determinismNearEqualWords } from "./verify";
import type { CaptureLine, DeterminismLine } from "./verify";

export const allThemes: readonly ScreenTheme[] = ["light", "dark"];
export const allWidths: readonly number[] = [960, 1440];
const viewportHeight = 900;
/** The capture prints a line per finished job; this long without one (a job gives up at 20 s) kills it. */
export const idleLimitMs = 90 * 1000;

export interface ScreensArgs extends HarnessOptions {
  screens: string[];
  check: boolean;
  shots: boolean;
  modes: ScreenMode[];
  themes: ScreenTheme[];
  widths: number[];
  locale: LanguageCode;
  /** A CSS selector to focus before each shot, or null. */
  focus: string | null;
  /** `--list-variants`: print the names and exit. */
  listVariants: boolean;
}

/** A run with no filter on surfaces, modes, variants, interactions or focus: it shows everything of its scope. */
export function everySurface(
  args: Pick<ScreensArgs, "screens" | "modes" | "variants" | "interactions" | "focus">
): boolean {
  return (
    args.screens.length === 0 &&
    args.modes.length === 0 &&
    args.variants.length === 0 &&
    args.interactions.length === 0 &&
    args.focus === null
  );
}

export function parseScreensArgs(argv: readonly string[]): ScreensArgs {
  const args: ScreensArgs = {
    screens: [],
    check: false,
    shots: true,
    modes: [],
    themes: [],
    widths: [],
    locale: defaultLanguageCode,
    focus: null,
    listVariants: false,
    ...noHarness()
  };
  const requestedVariants: string[] = [];
  const requestedVision: string[] = [];
  const values = (flag: string, index: number): string => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    if (flag === "--check") args.check = true;
    else if (flag === "--no-shots") args.shots = false;
    else if (flag === "--screen") {
      args.screens.push(...values(flag, index++).split(",").filter(Boolean));
    } else if (flag === "--mode") {
      const mode = values(flag, index++) as ScreenMode;
      if (!screenModes.includes(mode)) throw new Error(`Unknown mode ${mode}`);
      args.modes.push(mode);
    } else if (flag === "--theme") {
      const theme = values(flag, index++) as ScreenTheme;
      if (!allThemes.includes(theme)) throw new Error(`Unknown theme ${theme}`);
      args.themes.push(theme);
    } else if (flag === "--width") {
      const width = Number(values(flag, index++));
      if (!Number.isInteger(width) || width < 960) throw new Error("--width is at least 960");
      args.widths.push(width);
    } else if (flag === "--focus") {
      args.focus = values(flag, index++);
    } else if (flag === "--variant") {
      requestedVariants.push(...values(flag, index++).split(",").filter(Boolean));
    } else if (flag === "--vision") {
      requestedVision.push(values(flag, index++));
    } else if (flag === "--reduced-motion") args.reducedMotion = true;
    else if (flag === "--interact") {
      args.interactions.push(parseInteraction(values(flag, index++)));
    } else if (flag === "--contact-sheet") args.contactSheet = true;
    else if (flag === "--determinism") args.determinism = true;
    else if (flag === "--contrast") args.contrast = true;
    else if (flag === "--record-ceilings") args.recordCeilings = true;
    else if (flag === "--plant-nondeterminism") args.plants.push("nondeterminism");
    else if (flag === "--plant") {
      const kind = values(flag, index++);
      if (!(plantKinds as readonly string[]).includes(kind))
        throw new Error(`Unknown plant ${kind}; one of ${plantKinds.join(", ")}`);
      args.plants.push(kind as PlantKind);
    } else if (flag === "--list-variants") args.listVariants = true;
    else if (flag === "--out") {
      args.out = validateOutName(values(flag, index++));
    } else if (flag === "--locale") {
      const locale = values(flag, index++);
      if (!isSupportedLanguageCode(locale))
        throw new Error(`Unknown locale ${locale}; one of ${supportedLanguageCodes.join(", ")}`);
      args.locale = locale;
    } else throw new Error(`Unknown argument ${flag}`);
  }
  args.variants = expandVariants(requestedVariants);
  args.vision = parseVisionFilters(requestedVision);
  if (args.recordCeilings && !args.contrast)
    throw new Error("--record-ceilings records what --contrast reads: ask for --contrast too");
  // A check that needs the screenshots cannot run without them, and must not pass for it.
  if (!args.shots) {
    const needing = [
      args.determinism ? "--determinism" : null,
      args.contrast ? "--contrast" : null,
      args.vision.length > 0 ? "--vision" : null,
      args.interactions.length > 0 ? "--interact" : null,
      args.contactSheet ? "--contact-sheet" : null
    ].filter((flag) => flag !== null);
    if (needing.length > 0)
      throw new Error(
        `--no-shots cannot be combined with ${needing.join(", ")}: they need the screenshots`
      );
  }
  // Interaction states are taken on the success state only.
  if (args.interactions.length > 0 && args.modes.length > 0 && !args.modes.includes("success"))
    throw new Error("--interact takes its shots on the success state, which --mode leaves out");
  const names = args.interactions.map((interaction) => interaction.name);
  if (new Set(names).size !== names.length)
    throw new Error("Two --interact states have the same name");
  return args;
}

/** The surfaces a run covers: the requested ones, else every surface that exists. */
export function selectSurfaces(
  requested: readonly string[],
  exists: (path: string) => boolean,
  entries: readonly SurfaceEntry[] = surfaces
): SurfaceEntry[] {
  const built = (entry: SurfaceEntry) => exists(entry.implementation) && exists(entry.screen);
  if (requested.length === 0) return entries.filter(built);
  return [...new Set(requested)].map((id) => {
    const entry = entries.find((candidate) => candidate.id === id);
    if (!entry) throw new Error(`Unknown surface ${id}; surfaces.ts lists the ids`);
    if (!exists(entry.implementation))
      throw new Error(`Surface ${id} is planned: ${entry.implementation} does not exist yet`);
    if (!exists(entry.screen))
      throw new Error(`Surface ${id} has no screen module at ${entry.screen}`);
    return entry;
  });
}

export type { CaptureJob };

/**
 * Width is the outer loop, so the window is resized as seldom as possible. A run with `--variant`
 * renders the success state of each variant unless `--mode` says otherwise (the other states draw no
 * dataset, so a variant has nothing to show in them).
 */
export function captureJobs(
  selected: readonly SurfaceEntry[],
  args: Pick<ScreensArgs, "modes" | "themes" | "widths"> & { variants?: readonly string[] }
): CaptureJob[] {
  const variants = args.variants ?? [];
  const modes =
    args.modes.length > 0 ? args.modes : variants.length > 0 ? (["success"] as const) : screenModes;
  const themes = args.themes.length > 0 ? args.themes : allThemes;
  const widths = args.widths.length > 0 ? args.widths : allWidths;
  const jobs: CaptureJob[] = [];
  for (const width of widths)
    for (const entry of selected)
      for (const variant of variants.length > 0 ? variants : [null])
        for (const mode of modes)
          for (const theme of themes)
            jobs.push({
              surface: entry.id,
              mode,
              theme,
              width,
              ...(variant === null ? {} : { variant })
            });
  return jobs;
}

export interface CheckSummary {
  passed: boolean;
  total: number;
  failed: number;
  failures: string[];
}

export function summarize(
  results: readonly (MountResult & { width: number })[],
  expected = results.length,
  exitCode = 0,
  locale: string = defaultLanguageCode
): CheckSummary {
  const failures = results
    .filter((result) => !result.ok)
    .map(
      (result) =>
        `${result.surface} ${result.mode} ${result.theme} ${result.width}: ${result.reasons.join("; ") || "failed"}`
    );
  // The language must have reached the page, not only the plan.
  for (const result of results)
    if (result.locale !== locale)
      failures.push(
        `${result.surface} ${result.mode} ${result.theme} ${result.width}: rendered in ${result.locale}, expected ${locale}`
      );
  // An empty state that shows what the success state shows is not an empty state.
  const shown = new Map<string, string>();
  for (const result of results)
    if (result.ok && result.mode === "success")
      shown.set(`${result.surface} ${result.theme} ${result.width}`, result.signature);
  for (const result of results) {
    const key = `${result.surface} ${result.theme} ${result.width}`;
    if (result.ok && result.mode === "empty" && shown.get(key) === result.signature)
      failures.push(`${key}: empty shows what success shows`);
  }
  if (results.length < expected)
    failures.push(`the capture ended after ${results.length} of ${expected} captures`);
  if (exitCode !== 0) failures.push(`the capture process exited with ${exitCode}`);
  return {
    passed: failures.length === 0 && results.length > 0,
    total: expected,
    failed: failures.length,
    failures
  };
}

export interface CapturedLines {
  results: (MountResult & { width: number })[];
  blocked: string[];
  /** The same results by the job's index in the plan (harness runs). */
  indexed: Map<number, MountResult & { width: number }>;
  /** One per PNG a harness run wrote. */
  captures: CaptureLine[];
  /** One per job a determinism run rendered twice. */
  determinism: DeterminismLine[];
  /** Contact sheets the capture process could not render. */
  sheetErrors: string[];
  /** Contact sheets it rendered (the PNG paths). */
  sheetsWritten: string[];
}

/** The results file: one JSON line per finished capture or blocked request (a cut last line is ignored). */
export function readCaptureLines(text: string): CapturedLines {
  const captured: CapturedLines = {
    results: [],
    blocked: [],
    indexed: new Map(),
    captures: [],
    determinism: [],
    sheetErrors: [],
    sheetsWritten: []
  };
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as {
        result?: MountResult & { width: number };
        index?: number;
        blocked?: string;
        capture?: CaptureLine;
        determinism?: DeterminismLine;
        sheet?: { png: string; error?: string; size?: unknown };
      };
      if (parsed.result) {
        captured.results.push(parsed.result);
        if (typeof parsed.index === "number") captured.indexed.set(parsed.index, parsed.result);
      } else if (typeof parsed.blocked === "string") captured.blocked.push(parsed.blocked);
      else if (parsed.capture) captured.captures.push(parsed.capture);
      else if (parsed.determinism) captured.determinism.push(parsed.determinism);
      else if (parsed.sheet?.error)
        captured.sheetErrors.push(`${parsed.sheet.png}: ${parsed.sheet.error}`);
      else if (parsed.sheet) captured.sheetsWritten.push(parsed.sheet.png);
    } catch {
      // The last line of a capture that was killed can be cut.
    }
  }
  return captured;
}

/** Calls `onIdle` once when `touch` has not been called for `limitMs`. */
export function idleWatchdog(limitMs: number, onIdle: () => void): { touch(): void; stop(): void } {
  let timer = setTimeout(onIdle, limitMs);
  return {
    touch() {
      clearTimeout(timer);
      timer = setTimeout(onIdle, limitMs);
    },
    stop() {
      clearTimeout(timer);
    }
  };
}

/**
 * The one lock every checkout of this repository shares: the git directory common to the worktrees
 * (a worktree's own `.cache` is not shared). Outside a git checkout it falls back to the checkout.
 */
export function sharedLockFile(
  root: string,
  git: (args: string[], cwd: string) => string = (args, cwd) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
): string {
  try {
    const common = git(["rev-parse", "--git-common-dir"], root).trim();
    if (common !== "") return join(realpathSync(resolve(root, common)), "memora-screens.lock");
  } catch {
    // Not a git checkout.
  }
  mkdirSync(join(root, ".cache/f5/screens"), { recursive: true });
  return join(root, ".cache/f5/screens/.lock");
}

/** One capture at a time: a lock file holding the owner's pid; a dead owner's lock is replaced. */
export function takeLock(file: string, alive: (pid: number) => boolean = isAlive): () => void {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch {
      const owner = Number(readFileSync(file, "utf8"));
      if (Number.isInteger(owner) && alive(owner))
        throw new Error(`Another screens capture is running (pid ${owner})`);
      rmSync(file, { force: true });
    }
  }
  throw new Error("Could not take the screens lock");
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function runId(now = new Date()): string {
  return now
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "")
    .replace("T", "-");
}

function electronBinary(): string {
  const binary: unknown = createRequire(import.meta.url)("electron");
  if (typeof binary !== "string") throw new Error("The electron package gave no binary path");
  return binary;
}

async function runCapture(planFile: string, total: number): Promise<number> {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("MEMORA_") && name !== "ELECTRON_RUN_AS_NODE"
    )
  );
  return new Promise((resolveCode, reject) => {
    const child = spawn(
      electronBinary(),
      [join(repositoryRoot, "scripts/screens/capture.cjs"), planFile],
      {
        cwd: repositoryRoot,
        env: environment,
        stdio: ["ignore", "pipe", "inherit"]
      }
    );
    const watchdog = idleWatchdog(idleLimitMs, () => {
      console.error(`screens: no progress for ${idleLimitMs / 1000} s; stopping the capture`);
      child.kill("SIGKILL");
    });
    child.stdout.on("data", (chunk: Buffer) => {
      watchdog.touch();
      for (const line of chunk.toString().split("\n")) {
        const done = /^screens-capture (\d+)\//u.exec(line)?.[1];
        if (done !== undefined && Number(done) % 100 === 0)
          console.log(`screens: ${done}/${total} captured`);
      }
    });
    child.once("error", (error) => {
      watchdog.stop();
      reject(error);
    });
    child.once("exit", (code) => {
      watchdog.stop();
      resolveCode(code ?? 1);
    });
  });
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseScreensArgs(argv);
  if (args.listVariants) {
    console.log(variantNames.join("\n"));
    return 0;
  }
  // The harness's own surface is bundled only when it is asked for by id.
  const entries = args.screens.includes(selfTestSurface.id)
    ? [...surfaces, selfTestSurface]
    : surfaces;
  const selected = selectSurfaces(
    args.screens,
    (path) => existsSync(join(rendererRoot, path)),
    entries
  );
  if (selected.length === 0)
    throw new Error("No surface has an implementation and a screen module");
  const jobs = captureJobs(selected, args);
  // A surface's standing interactions (a full-window layer opened once) are taken on its plain
  // fixture in any run that takes screenshots; such a run is a harness run (FULLW).
  const standingOf = (surface: string): Interaction[] =>
    args.shots
      ? (selected.find((entry) => entry.id === surface)?.standing ?? []).map((state) =>
          parseInteraction(`${state.name}=${state.steps}`)
        )
      : [];
  const harness = isHarnessRun(
    args,
    selected.some((entry) => standingOf(entry.id).length > 0)
  );

  const run = runId();
  const place = outputPlace(repositoryRoot, harness, args.out, run);
  mkdirSync(place.base, { recursive: true });
  const release = takeLock(sharedLockFile(repositoryRoot));
  const scratch = mkdtempSync(join(tmpdir(), "memora-screens-bundle-"));
  const outDirectory = place.directory;
  try {
    mkdirSync(outDirectory, { recursive: true });
    // A harness folder collects runs: the last run's check files move aside, so a run that dies
    // before it writes its own never leaves an older `passed: true` standing as its verdict.
    if (harness) setAsideChecks(outDirectory);
    const bundle = await buildBundle(selected, scratch, rendererRoot, args.locale);
    console.log(
      `screens: ${selected.length} surface(s), ${jobs.length} capture(s) in ${args.locale}, bundle ${(bundle.bytes / 1e6).toFixed(1)} MB`
    );
    const resultsFile = join(scratch, "results.json");
    const planFile = join(scratch, "plan.json");
    const contrastDirectory = join(scratch, "contrast");
    if (args.contrast) mkdirSync(contrastDirectory, { recursive: true });
    const planned = harness
      ? jobs.map((job) => ({
          ...job,
          files: plannedFiles(
            job,
            args,
            args.locale,
            args.focus !== null,
            job.variant ? [] : standingOf(job.surface)
          )
        }))
      : jobs;
    writeFileSync(
      planFile,
      JSON.stringify({
        bundle: bundle.file,
        outDirectory,
        resultsFile,
        jobs: planned,
        locale: args.locale,
        focus: args.focus,
        shots: args.shots,
        height: viewportHeight,
        ...(harness
          ? {
              harness: true,
              reducedMotion: args.reducedMotion,
              determinism: args.determinism,
              ...(args.contrast ? { contrast: contrastPlan(contrastDirectory) } : {}),
              plants: [...new Set(args.plants)],
              filters: filterMatrices
            }
          : {})
      })
    );
    const code = await runCapture(planFile, jobs.length);
    const captured = readCaptureLines(
      existsSync(resultsFile) ? readFileSync(resultsFile, "utf8") : ""
    );
    if (captured.results.length === 0) throw new Error(`The capture process failed (${code})`);
    const summary = summarize(captured.results, jobs.length, code, args.locale);
    let harnessSummary: string[] = [];
    let timings: unknown[] = [];
    let contrastTotals: unknown = null;
    // The readings are judged one at a time and dropped: a full run never holds every page's samples.
    const contrastVerdicts = new Map<string, ContrastVerdict>();
    if (harness && args.contrast)
      for (const capture of captured.captures) {
        const file = capture.contrastFile;
        if (!file || contrastVerdicts.has(file)) continue;
        try {
          // A registered exception is checked against the tokens of the theme the capture was drawn in.
          const theme = captured.indexed.get(capture.index)?.theme;
          contrastVerdicts.set(
            file,
            judgeSurface(readContrastSamples(file), theme ? { theme } : {})
          );
        } catch (error) {
          summary.failures.push(
            `${capture.file}: the contrast reading could not be judged: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    if (harness) {
      const written = writeHarnessOutputs({
        outDirectory,
        run,
        locale: args.locale,
        reducedMotion: args.reducedMotion,
        focus: args.focus,
        contactSheet: args.contactSheet,
        shots: args.shots,
        root: repositoryRoot,
        mainRoot: mainCheckoutRoot(repositoryRoot),
        jobs: planned,
        results: captured.indexed,
        captures: captured.captures,
        determinism: captured.determinism,
        determinismAsked: args.determinism,
        ...(args.contrast
          ? {
              contrast: {
                verdicts: contrastVerdicts,
                record: args.recordCeilings,
                // A run of every surface in every mode, plainly, owns its locale, themes and widths.
                ...(args.recordCeilings && everySurface(args)
                  ? {
                      prune: {
                        locale: args.locale,
                        themes: args.themes.length > 0 ? args.themes : allThemes,
                        widths: args.widths.length > 0 ? args.widths : allWidths
                      }
                    }
                  : {})
              }
            }
          : {})
      });
      contrastTotals = written.contrast;
      summary.failures.push(...written.failures);
      if (written.sheets.length > 0) {
        const sheetPlan = join(scratch, "sheets.json");
        const sheetResults = join(scratch, "sheets-results.json");
        writeFileSync(
          sheetPlan,
          JSON.stringify({
            sheets: written.sheets,
            resultsFile: sheetResults,
            locale: args.locale,
            height: viewportHeight
          })
        );
        const sheetCode = await runCapture(sheetPlan, 0);
        const sheetLines = readCaptureLines(
          existsSync(sheetResults) ? readFileSync(sheetResults, "utf8") : ""
        );
        summary.failures.push(...sheetLines.sheetErrors.map((error) => `contact sheet ${error}`));
        // A sheet that was planned must be reported written, or its absence is the failure.
        for (const sheet of written.sheets)
          if (
            !sheetLines.sheetsWritten.includes(sheet.png) &&
            !sheetLines.sheetErrors.some((e) => e.startsWith(sheet.png))
          )
            summary.failures.push(`contact sheet ${sheet.png}: planned and not written`);
        if (sheetCode !== 0)
          summary.failures.push(`the contact sheet process exited with ${sheetCode}`);
      }
      summary.failed = summary.failures.length;
      summary.passed = summary.failures.length === 0 && captured.results.length > 0;
      harnessSummary = written.summary;
      timings = written.timings;
    }
    // The near-equal pairs at the top of the record and in the summary line (round 7, §3).
    const nearEqual =
      harness && args.determinism ? determinismNearEqualTotal(captured.determinism) : null;
    const checkText = `${JSON.stringify(
      {
        run,
        locale: args.locale,
        surfaces: selected.map((entry) => entry.id),
        ...summary,
        ...(nearEqual ? { determinism: { nearEqual } } : {}),
        ...(contrastTotals ? { contrast: contrastTotals } : {}),
        blockedRequests: captured.blocked,
        results: captured.results,
        ...(harness
          ? {
              harness: {
                variants: args.variants,
                vision: args.vision,
                reducedMotion: args.reducedMotion,
                interactions: args.interactions.map(({ name, source }) => ({
                  name,
                  steps: source
                })),
                determinism: args.determinism,
                contrast: args.contrast,
                contactSheet: args.contactSheet
              },
              // Each capture's contrast verdict (D21) replaces the capture process's own reading.
              captures: captured.captures.map(({ contrastFile, ...capture }) => ({
                ...capture,
                ...(args.contrast && capture.kind !== "vision"
                  ? { contrast: (contrastFile && contrastVerdicts.get(contrastFile)) || null }
                  : {})
              })),
              determinismResults: captured.determinism,
              timings
            }
          : {})
      },
      null,
      2
    )}\n`;
    writeFileSync(join(outDirectory, "check.json"), checkText);
    // A harness folder collects runs: each keeps its own check file, and `check.<locale>.json` is the latest in that language.
    if (harness) writeChecks(outDirectory, run, args.locale, checkText);
    console.log(
      `screens: ${summary.failed} failure(s) in ${summary.total} capture(s)${nearEqual ? determinismNearEqualWords(nearEqual) : ""}; ${outDirectory}`
    );
    for (const line of harnessSummary) console.log(line);
    for (const failure of summary.failures.slice(0, 30)) console.log(`  FAIL ${failure}`);
    if (summary.failures.length > 30) console.log(`  ... ${summary.failures.length - 30} more`);
    // A harness run is a check: a capture that is not what was asked for never passes in silence.
    return (args.check || harness) && !summary.passed ? 1 : 0;
  } catch (error) {
    // A harness run that dies before it has results still says so where the next reader looks.
    if (harness)
      writeChecks(
        outDirectory,
        run,
        args.locale,
        failedCheckText(
          run,
          args.locale,
          selected.map((entry) => entry.id),
          jobs.length,
          error
        )
      );
    throw error;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  );
}
