/**
 * The harness half of a run's plan (F6 T201): which flags make it a harness run, and the files each
 * job writes (the base shot, its vision-filtered copies, its interaction states) named before the
 * capture starts, so the capture process only writes where it is told and the names live in one
 * tested place (`names.ts`).
 */
import type { LanguageCode } from "../../packages/i18n/src/index";
import type { ScreenMode } from "../../apps/desktop/src/renderer/workspace/surfaces";
import type { VisionFilter } from "./filters";
import {
  harnessShotName,
  legacyShotName,
  sidecarName,
  type Interaction,
  type ScreenTheme,
  type ShotName
} from "./names";

export interface CaptureJob {
  surface: string;
  mode: ScreenMode;
  theme: ScreenTheme;
  width: number;
  /** The named fixture variant to render; absent when the run asks for none. */
  variant?: string;
}

/** The harness flags of a run, all additive to the legacy ones. */
export interface HarnessOptions {
  /** Expanded variant names (`neighbours-*` already replaced). */
  variants: string[];
  vision: VisionFilter[];
  reducedMotion: boolean;
  interactions: Interaction[];
  contactSheet: boolean;
  determinism: boolean;
  /** `--contrast`: judge every capture's colours in place (text, edges, marks, focus; D21). */
  contrast: boolean;
  /** `--record-ceilings`: record what `--contrast` reads as the repository's expected counts. */
  recordCeilings: boolean;
  /** A folder name under the main checkout's `.cache/f6/screens/`, or null. */
  out: string | null;
  /** Test-only defects planted in every mount (`--plant <kind>`), to prove each check fails on one. */
  plants: PlantKind[];
}

/** The defects `--plant` can add: what each one proves is in `harness.tsx` (`plant`) and `selftest/`. */
export const plantKinds = [
  "nondeterminism",
  "timer-throws",
  "click-throws",
  "zero-target",
  "covered-target",
  "blank",
  "render-throws",
  "handler-throws",
  "motion-after-click",
  "low-contrast",
  "capture-crash"
] as const;
export type PlantKind = (typeof plantKinds)[number];

export const noHarness = (): HarnessOptions => ({
  variants: [],
  vision: [],
  reducedMotion: false,
  interactions: [],
  contactSheet: false,
  determinism: false,
  contrast: false,
  recordCeilings: false,
  out: null,
  plants: []
});

/**
 * A run that uses any harness flag writes harness names and sidecars; one that uses none is the legacy
 * run, unless `standing` says a selected surface keeps an interaction of its own that the run takes
 * (`SurfaceEntry.standing`, FULLW): those states are harness shots, so the run is a harness run.
 */
export function isHarnessRun(options: HarnessOptions, standing = false): boolean {
  return (
    standing ||
    options.variants.length > 0 ||
    options.vision.length > 0 ||
    options.reducedMotion ||
    options.interactions.length > 0 ||
    options.contactSheet ||
    options.determinism ||
    options.contrast ||
    options.out !== null ||
    options.plants.length > 0
  );
}

export interface PlannedFile {
  /** Relative to the run folder: `<surface>/<name>.png`. */
  file: string;
  /** The sidecar beside it. */
  sidecar: string;
}

export interface JobFiles {
  base: PlannedFile;
  vision: (PlannedFile & { filter: VisionFilter })[];
  interactions: (PlannedFile & {
    name: string;
    source: string;
    steps: Interaction["steps"];
    /** This job's shot may equal its plain frame (the interaction's `unchanged` step). */
    allowUnchanged: boolean;
  })[];
}

export function plannedFiles(
  job: CaptureJob,
  options: HarnessOptions,
  locale: LanguageCode,
  focus: boolean,
  /** The surface's own standing interactions (`SurfaceEntry.standing`): taken after the run's `--interact` states. */
  standing: readonly Interaction[] = []
): JobFiles {
  // A name the run already asked for by `--interact` is the run's, not repeated.
  const asked = new Set(options.interactions.map((interaction) => interaction.name));
  const states = [
    ...options.interactions,
    ...standing.filter((interaction) => !asked.has(interaction.name))
  ];
  const shot = (partial: Partial<ShotName>): ShotName => ({
    mode: job.mode,
    theme: job.theme,
    width: job.width,
    locale,
    variant: job.variant ?? null,
    state: null,
    reducedMotion: options.reducedMotion,
    vision: null,
    ...partial
  });
  const place = (name: ShotName): PlannedFile => ({
    file: `${job.surface}/${harnessShotName(name)}`,
    sidecar: `${job.surface}/${sidecarName(name)}`
  });
  const base = shot({ state: focus ? "focus" : null });
  return {
    base: place(base),
    vision: options.vision.map((filter) => ({ filter, ...place({ ...base, vision: filter }) })),
    // Interaction states are taken on the success state only: the others have nothing to act on.
    interactions:
      job.mode === "success"
        ? states.map((interaction) => ({
            name: interaction.name,
            source: interaction.source,
            steps: interaction.steps,
            allowUnchanged:
              interaction.unchanged === "all" ||
              (job.variant !== undefined &&
                job.variant !== null &&
                interaction.unchanged.includes(job.variant)),
            ...place(shot({ state: interaction.name }))
          }))
        : []
  };
}

/** The legacy file name of a job's shot, `<surface>/<mode>-<theme>-<width>[-focus].png`. */
export function legacyFile(job: CaptureJob, focus: boolean): string {
  return `${job.surface}/${legacyShotName(job, focus)}`;
}
