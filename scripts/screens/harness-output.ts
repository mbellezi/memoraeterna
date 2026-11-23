/**
 * What a harness run writes after the capture process is done (F6 T201): the sidecar of every PNG,
 * the timing log of every surface, the contact sheets' HTML, and the failures only a harness run can
 * find (a capture that is not what was asked for, a file that was planned and not written, an
 * interaction step that did not run, a render that was not deterministic).
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import type { LanguageCode } from "../../packages/i18n/src/index";
import {
  contactSheetHtml,
  paginate,
  sheetRows,
  sheetWidth,
  type SheetEntry
} from "./contact-sheet";
import type { JobFiles } from "./harness-plan";
import type { ContrastVerdict } from "../../e2e/support/contrast-surface";
import {
  ceilingFailures,
  contrastCeilingKey,
  contrastCeilingsFile,
  contrastFailures,
  contrastReadings,
  contrastRunLines,
  readContrastCeilings,
  totalContrast,
  writeContrastCeilings,
  type CeilingScope,
  type ContrastCeiling,
  type ContrastTotals
} from "./contrast-check";
import { allowedScrollLines, overflowFailures, type PageOverflowVerdict } from "./page-overflow";
import {
  buildSidecar,
  determinismFailures,
  determinismNearEqual,
  timingLines,
  verifyRendered,
  type CaptureLine,
  type CheckedResult,
  type DeterminismLine,
  type Sidecar,
  type TimingLine
} from "./verify";

export interface HarnessOutputInput {
  /** The run folder. */
  outDirectory: string;
  run: string;
  locale: LanguageCode;
  reducedMotion: boolean;
  focus: string | null;
  contactSheet: boolean;
  shots: boolean;
  /** The checkout the tool runs in and the main checkout (the record's PNGs are searched in both). */
  root: string;
  mainRoot: string;
  jobs: readonly { surface: string; files?: JobFiles }[];
  /** The page's reading of each job, by job index. */
  results: ReadonlyMap<number, CheckedResult>;
  captures: readonly CaptureLine[];
  determinism: readonly DeterminismLine[];
  /** `--determinism` was asked for: every job must leave a determinism line. */
  determinismAsked: boolean;
  /**
   * `--contrast` was asked for: the verdict of each capture's reading, by the file the capture wrote
   * (a vision copy shares its base shot's). A capture that is not a vision copy and has no verdict
   * fails: asked for, never read, is not a pass.
   */
  contrast?: {
    verdicts: ReadonlyMap<string, ContrastVerdict>;
    /** `--record-ceilings`: write what the run measured into the ceilings file instead of checking it. */
    record?: boolean;
    /** With `record`, a run of every surface: its entries of this scope that it no longer shows are dropped. */
    prune?: CeilingScope;
    /** Overrides for the tests: the ceilings file. */
    ceilingsFile?: string;
  };
  /** Overrides for the tests: the registered scrolling pages. */
  scrollingPages?: Readonly<Record<string, string>>;
  /** Overrides for the tests: the commit and dirty flag. */
  repository?: { commit: string | null; dirty: boolean | null };
}

export interface SheetJob {
  html: string;
  png: string;
  width: number;
}

export interface HarnessOutputs {
  sidecars: Sidecar[];
  timings: TimingLine[];
  failures: string[];
  sheets: SheetJob[];
  /** One line per surface for the console: paint times and the label drift. */
  summary: string[];
  /** `--contrast`: the run's contrast summed over its captures (null when it was not asked for). */
  contrast: ContrastTotals | null;
}

export function repositoryState(root: string): { commit: string | null; dirty: boolean | null } {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    return {
      commit: git(["rev-parse", "HEAD"]).trim(),
      dirty: git(["status", "--porcelain"]).trim() !== ""
    };
  } catch {
    return { commit: null, dirty: null };
  }
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};

export function writeHarnessOutputs(input: HarnessOutputInput): HarnessOutputs {
  const state = input.repository ?? repositoryState(input.root);
  const failures: string[] = [];
  const sidecars: Sidecar[] = [];
  const allowedPages: { surface: string; verdict: PageOverflowVerdict }[] = [];
  const bySurface = new Map<string, SheetEntry[]>();
  const counted: ContrastVerdict[] = [];
  // What a capture leaves unread is recorded exactly in the repository: a capture that differs, or that
  // was never recorded, fails; `--record-ceilings` writes what this run measured instead.
  const ceilingsFile = input.contrast?.ceilingsFile ?? contrastCeilingsFile;
  const ceilings =
    input.contrast && !input.contrast.record ? readContrastCeilings(ceilingsFile) : {};
  const measured: Record<string, ContrastCeiling> = {};

  for (const capture of input.captures) {
    const result = input.results.get(capture.index);
    if (!result) {
      failures.push(`${capture.file}: written for a job that reported no result`);
      continue;
    }
    // The verdict of a base shot, interaction state or focus shot; a vision copy carries its base's and reports nothing twice.
    const contrastVerdict = capture.contrastFile
      ? (input.contrast?.verdicts.get(capture.contrastFile) ?? null)
      : null;
    const sidecar = buildSidecar(capture, result, {
      run: input.run,
      commit: state.commit,
      dirty: state.dirty,
      locale: input.locale,
      reducedMotion: input.reducedMotion,
      focus: input.focus,
      ...(input.scrollingPages ? { scrollingPages: input.scrollingPages } : {}),
      // A vision copy carries its base shot's verdict (so it is not "verified" beside a failing base).
      ...(input.contrast ? { contrast: contrastVerdict } : {})
    });
    sidecars.push(sidecar);
    const path = join(input.outDirectory, capture.sidecar);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(sidecar, null, 2)}\n`);
    for (const problem of capture.problems ?? []) failures.push(`${capture.file}: ${problem}`);
    // A vision copy repeats its base shot's reading: the failure is reported once, on the base.
    if (capture.kind !== "vision") {
      // The check is part of every harness shot: a capture the page never measured is a failure, not a pass.
      if (!sidecar.pageOverflow)
        failures.push(`${capture.file}: the page reported no size of its page (no overflow check)`);
      else
        for (const problem of overflowFailures(sidecar.pageOverflow))
          failures.push(`${capture.file}: ${problem}`);
    }
    if (input.contrast && capture.kind !== "vision") {
      if (contrastVerdict) {
        counted.push(contrastVerdict);
        for (const line of contrastFailures(contrastVerdict))
          failures.push(`${capture.file}: ${line}`);
        const key = contrastCeilingKey(sidecar);
        // Only a capture that is what the plan asked for enters the record (the pinned clock, the
        // locale, the theme, the page's own checks): a failed one is reported, never recorded.
        if (input.contrast.record) {
          if (sidecar.verified) measured[key] = contrastReadings(contrastVerdict);
          else
            failures.push(
              `${capture.file}: not recorded in the contrast record: the capture failed verification`
            );
        } else
          for (const line of ceilingFailures(key, contrastVerdict, ceilings))
            failures.push(`${capture.file}: ${line}`);
      } else
        failures.push(
          `${capture.file}: the page reported no contrast reading (asked for with --contrast)`
        );
    }
    if (sidecar.pageOverflow)
      allowedPages.push({ surface: result.surface, verdict: sidecar.pageOverflow });
    bySurface.set(result.surface, [
      ...(bySurface.get(result.surface) ?? []),
      { file: capture.file, sidecar }
    ]);
  }

  // The page's reading of each job against the plan: one failure per job, however many files it wrote.
  for (const result of input.results.values())
    failures.push(
      ...verifyRendered(result, { locale: input.locale, reducedMotion: input.reducedMotion })
    );

  // Every check that was asked for must leave a result per job: a missing one is a failure, never a pass.
  if (!input.shots) {
    const asked = [
      input.determinismAsked ? "--determinism" : null,
      input.contrast ? "--contrast" : null,
      input.jobs.some((job) => (job.files?.vision.length ?? 0) > 0) ? "--vision" : null,
      input.jobs.some((job) => (job.files?.interactions.length ?? 0) > 0) ? "--interact" : null,
      input.contactSheet ? "--contact-sheet" : null
    ].filter((flag) => flag !== null);
    if (asked.length > 0)
      failures.push(`${asked.join(", ")} asked for with --no-shots: nothing was checked`);
  }
  if (input.determinismAsked) {
    const checked = new Set(input.determinism.map((line) => line.index));
    for (const [index, result] of input.results)
      if (!checked.has(index))
        failures.push(
          `${result.surface} ${result.mode} ${result.theme} ${result.width}${result.variant?.requested ? ` ${result.variant.requested}` : ""}: no determinism result (asked for, never reported)`
        );
  }
  // A file that was planned and never reported is a failure of its own.
  if (input.shots) {
    const written = new Set(input.captures.map((capture) => capture.file));
    input.jobs.forEach((job, index) => {
      if (!job.files || !input.results.has(index)) return;
      const planned = [
        job.files.base.file,
        ...job.files.vision.map((entry) => entry.file),
        ...job.files.interactions.map((entry) => entry.file)
      ];
      for (const file of planned)
        if (!written.has(file)) failures.push(`${file}: planned and not written`);
    });
  }
  failures.push(...determinismFailures(input.determinism));

  const timings = timingLines([...input.results.values()], input.determinism);
  const summary: string[] = [
    ...determinismNearEqual(input.determinism),
    ...allowedScrollLines(allowedPages)
  ];
  const surfaces = [...new Set(timings.map((line) => line.surface))];
  for (const surface of surfaces) {
    const lines = timings.filter((line) => line.surface === surface);
    const path = join(input.outDirectory, surface, "timing.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    // The log accumulates: every run of the folder appends its lines, each with its run and language.
    appendFileSync(
      path,
      `${lines.map((line) => JSON.stringify({ run: input.run, locale: input.locale, ...line })).join("\n")}\n`
    );
    const paints = lines.flatMap((line) => (line.layoutMs === null ? [] : [line.layoutMs]));
    const drifts = lines.flatMap((line) => (line.labelDriftPx === null ? [] : [line.labelDriftPx]));
    summary.push(
      `  timing ${surface}: state laid out in (median) ${median(paints) ?? "n/a"} ms, max ${paints.length ? Math.max(...paints) : "n/a"} ms over ${paints.length}; label drift ${drifts.length ? `max ${Math.max(...drifts)} px` : "not reported"}`
    );
  }

  const sheets: SheetJob[] = [];
  if (input.contactSheet && input.shots) {
    for (const [surface, entries] of bySurface) {
      const folder = join(input.outDirectory, surface);
      const recordPath = (file: string): string | null => {
        for (const root of [input.mainRoot, input.root]) {
          const absolute = join(root, "docs/design/f6-mockups", file);
          if (existsSync(absolute)) return relative(folder, absolute);
        }
        return null;
      };
      // A rerun in the same language must not leave pages of an older, longer sheet behind; another language's sheets stay.
      if (existsSync(folder))
        for (const name of readdirSync(folder))
          if (name.startsWith(`contact-sheet.${input.locale}`) && /\.(html|png)$/u.test(name))
            rmSync(join(folder, name));
      const pages = paginate(sheetRows(entries, recordPath));
      pages.forEach((rows, index) => {
        const stem = `contact-sheet.${input.locale}${index === 0 ? "" : `.${index + 1}`}`;
        const html = join(folder, `${stem}.html`);
        mkdirSync(folder, { recursive: true });
        writeFileSync(
          html,
          contactSheetHtml({ surface, run: input.run, page: index + 1, pages: pages.length, rows })
        );
        sheets.push({ html, png: join(folder, `${stem}.png`), width: sheetWidth });
      });
    }
  }
  const contrast = input.contrast ? totalContrast(counted) : null;
  if (contrast) {
    summary.push(...contrastRunLines(contrast));
    if (input.contrast?.record) {
      const written = writeContrastCeilings(measured, ceilingsFile, input.contrast.prune);
      summary.push(
        `  contrast ceilings: recorded ${written.recorded} capture key(s), dropped ${written.dropped}, in ${ceilingsFile}`
      );
    }
  }
  return { sidecars, timings, failures, sheets, summary, contrast };
}
