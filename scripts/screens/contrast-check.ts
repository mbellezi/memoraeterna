/**
 * The contrast check of the screens harness (F6 T221, D21; `--contrast`): after each capture the page
 * is read in place by the journeys' sampler (`e2e/support/contrast.ts`, shipped to the page as text,
 * with the options that make it read the ground through the layers around each sample, sample field
 * and control boundaries, tagged marks and canvases, and drive focus on every tab stop), and
 * `e2e/support/contrast-surface.ts` judges the reading against the bars of `scripts/contrast`. This
 * file is the tool's side of it: what the capture process is told, how its reading comes back
 * (gzipped, one file per capture, so a full run never holds every page's samples at once) and how the
 * verdicts become failures, sidecar fields and the run's summary.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import {
  collectInPage,
  type CollectOptions,
  type ContrastSample
} from "../../e2e/support/contrast";
import {
  contrastFailureText,
  type ContrastVerdict,
  type ExceptionUse
} from "../../e2e/support/contrast-surface";

/** What the page is asked for: every kind of sample, and the most text and icon samples one capture takes. */
export const contrastCollect: { limit: number; options: CollectOptions } = {
  limit: 6000,
  options: { layers: true, controls: true, focus: true }
};

/** How long the capture process waits for the page's reading of one capture. */
export const contrastReadTimeoutMs = 60_000;

/** The failures one capture lists in the run's `failures`; the rest are in its verdict. */
export const contrastFailuresListed = 10;

/** The `--contrast` part of the capture plan: the sampler's source, its options and where the readings go. */
export interface ContrastPlan {
  /** `collectInPage` as source text: a function expression the capture process evaluates in the page. */
  source: string;
  limit: number;
  options: CollectOptions;
  /** A folder (made by the run) for the gzipped readings. */
  directory: string;
  timeoutMs: number;
}

export function contrastPlan(directory: string): ContrastPlan {
  return {
    source: collectInPage.toString(),
    limit: contrastCollect.limit,
    options: contrastCollect.options,
    directory,
    timeoutMs: contrastReadTimeoutMs
  };
}

/** A capture's reading, as the capture process wrote it: gzipped JSON of the page's samples. */
export function readContrastSamples(file: string): ContrastSample[] {
  const parsed: unknown = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${file} does not hold a list of samples`);
  return parsed as ContrastSample[];
}

/** The failures of one capture as the run lists them: the first few, then how many more. */
export function contrastFailures(
  verdict: ContrastVerdict,
  limit = contrastFailuresListed
): string[] {
  const lines = verdict.failures
    .slice(0, limit)
    .map((failure) => `contrast: ${contrastFailureText(failure)}`);
  if (verdict.failures.length > limit)
    lines.push(`contrast: ${verdict.failures.length - limit} more in this capture's verdict`);
  return lines;
}

/**
 * The most readings one capture may leave unread (`unread`: every unverifiable reading, a chart's
 * root and a key swatch the tags leave out included) and the most the design's tags may leave out of
 * it (`tagged`: `drawing` plus `swatch`). Recorded per surface, mode and state in
 * `contrast-ceilings.json`, so a coverage that quietly shrinks, or a tag added to an svg that is not a
 * chart or a key, fails the run that shows it. A new chart or key raises its ceiling in the commit
 * that adds it.
 */
export interface ContrastCeiling {
  unread: number;
  tagged: number;
}

export const contrastCeilingsFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "contrast-ceilings.json"
);

export function readContrastCeilings(
  file: string = contrastCeilingsFile
): Record<string, ContrastCeiling> {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const ceilings: Record<string, ContrastCeiling> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith("_")) continue;
    const entry = value as Partial<ContrastCeiling>;
    if (typeof entry.unread !== "number" || typeof entry.tagged !== "number")
      throw new Error(`${file}: "${key}" needs a number for unread and for tagged`);
    ceilings[key] = { unread: entry.unread, tagged: entry.tagged };
  }
  return ceilings;
}

/** The ceiling's key of a capture: its surface, mode and, when it has one, its state and interaction. */
export function contrastCeilingKey(capture: {
  surface: string;
  mode: string;
  state?: string | null;
  interaction?: { name: string } | null;
}): string {
  return [capture.surface, capture.mode, capture.state ?? "", capture.interaction?.name ?? ""]
    .filter((part) => part !== "")
    .join("/");
}

/** What a capture's verdict counts against its ceiling. */
export function contrastReadings(verdict: ContrastVerdict): ContrastCeiling {
  return {
    unread: verdict.unverifiable.total,
    tagged:
      (verdict.unverifiable.byReason["drawing"] ?? 0) +
      (verdict.unverifiable.byReason["swatch"] ?? 0)
  };
}

/** The failures of one capture that exceeds its recorded ceiling; `unrecorded` when it has none. */
export function ceilingFailures(
  key: string,
  verdict: ContrastVerdict,
  ceilings: Readonly<Record<string, ContrastCeiling>>
): { failures: string[]; unrecorded: boolean } {
  const ceiling = ceilings[key];
  if (!ceiling) return { failures: [], unrecorded: true };
  const read = contrastReadings(verdict);
  const failures: string[] = [];
  if (read.unread > ceiling.unread)
    failures.push(
      `contrast: ${read.unread} unread reading(s), above the ${ceiling.unread} recorded for ${key} in scripts/screens/contrast-ceilings.json`
    );
  if (read.tagged > ceiling.tagged)
    failures.push(
      `contrast: ${read.tagged} reading(s) left out by data-contrast-drawing or data-contrast-key, above the ${ceiling.tagged} recorded for ${key} in scripts/screens/contrast-ceilings.json`
    );
  return { failures, unrecorded: false };
}

/** The whole run's contrast, summed over its captures. */
export interface ContrastTotals {
  asked: true;
  captures: number;
  checked: ContrastVerdict["checked"];
  hidden: number;
  failures: number;
  /** Captures with at least one failure. */
  failedCaptures: number;
  unverifiable: { total: number; byReason: Record<string, number> };
  /** Edges under 3:1 on controls a label identifies: listed, never a failure. */
  advisory: number;
  /** Inactive elements left out (disabled, aria-disabled, data-disabled). */
  exempt: number;
  /** What the run read against what it could not (the unverifiable, by reason above). */
  coverage: { read: number; unread: number; share: number | null };
  exceptions: ExceptionUse[];
  /** Capture keys with no recorded ceiling, with their readings, ready for `contrast-ceilings.json`. */
  unrecorded: string[];
}

export function totalContrast(verdicts: readonly ContrastVerdict[]): ContrastTotals {
  const totals: ContrastTotals = {
    asked: true,
    captures: verdicts.length,
    checked: { text: 0, glyph: 0, boundary: 0, mark: 0, focus: 0 },
    hidden: 0,
    failures: 0,
    failedCaptures: 0,
    unverifiable: { total: 0, byReason: {} },
    advisory: 0,
    exempt: 0,
    coverage: { read: 0, unread: 0, share: null },
    exceptions: [],
    unrecorded: []
  };
  const exceptions = new Map<string, ExceptionUse>();
  for (const verdict of verdicts) {
    for (const kind of Object.keys(totals.checked) as (keyof ContrastVerdict["checked"])[])
      totals.checked[kind] += verdict.checked[kind];
    totals.hidden += verdict.hidden;
    totals.failures += verdict.failures.length;
    if (verdict.failures.length > 0) totals.failedCaptures += 1;
    totals.advisory += verdict.advisory.total;
    totals.exempt += verdict.exempt;
    totals.unverifiable.total += verdict.unverifiable.total;
    for (const [code, count] of Object.entries(verdict.unverifiable.byReason))
      totals.unverifiable.byReason[code] = (totals.unverifiable.byReason[code] ?? 0) + count;
    for (const use of verdict.exceptions) {
      const sum = exceptions.get(use.name);
      exceptions.set(
        use.name,
        sum
          ? {
              ...sum,
              samples: sum.samples + use.samples,
              belowStandard: sum.belowStandard + use.belowStandard,
              lowest:
                sum.lowest === null || use.lowest === null
                  ? (sum.lowest ?? use.lowest)
                  : Math.min(sum.lowest, use.lowest)
            }
          : { ...use }
      );
    }
  }
  const read = Object.values(totals.checked).reduce((sum, count) => sum + count, 0);
  totals.coverage = {
    read,
    unread: totals.unverifiable.total,
    share:
      read + totals.unverifiable.total === 0
        ? null
        : Math.round((read / (read + totals.unverifiable.total)) * 10000) / 10000
  };
  totals.exceptions = [...exceptions.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  return totals;
}

/**
 * The console lines of a contrast run: the counts, the unverifiable apart from the passes (never
 * counted as one), and the registered exceptions apart from AA, as `npm run contrast` prints them.
 */
export function contrastRunLines(totals: ContrastTotals): string[] {
  const checked = Object.entries(totals.checked)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ");
  const lines = [
    `  contrast: ${totals.captures} capture(s) read; checked ${checked}; ${totals.failures} failure(s) in ${totals.failedCaptures} capture(s); ${totals.hidden} hidden (not judged)`
  ];
  lines.push(
    `  contrast coverage: ${totals.coverage.share === null ? "n/a" : `${Math.round(totals.coverage.share * 1000) / 10} %`} read (${totals.coverage.read} read, ${totals.coverage.unread} unread); ${totals.exempt} inactive element(s) exempt`
  );
  if (totals.advisory > 0)
    lines.push(
      `  contrast advisory (never a failure): ${totals.advisory} hairline edge(s) under 3:1 on controls a label identifies`
    );
  if (totals.unverifiable.total > 0)
    lines.push(
      `  contrast unverifiable (never a pass): ${totals.unverifiable.total} (${Object.entries(
        totals.unverifiable.byReason
      )
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([code, count]) => `${code} ${count}`)
        .join(", ")})`
    );
  if (totals.unrecorded.length > 0)
    lines.push(
      `  contrast ceilings: ${totals.unrecorded.length} capture key(s) with no recorded ceiling (not checked): ${totals.unrecorded.join("; ")}`
    );
  for (const use of totals.exceptions)
    lines.push(
      `  contrast registered exception (not AA) ${use.name}: bar ${use.minimum}:1; ${use.samples} sample(s), ${use.belowStandard} below the standard bar, lowest ${use.lowest ?? "n/a"}:1`
    );
  return lines;
}
