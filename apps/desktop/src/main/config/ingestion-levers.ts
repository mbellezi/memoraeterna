// The lean-ingestion levers of a run (F6 D15): the typed flags and graph batches of `@app/domain`,
// with the A/B's DEV knob applied. `MEMORA_GRAPH_WINDOW` selects the arm of a measurement run (D16)
// and is read only by an unpackaged build: a person's app takes the typed defaults whatever its
// environment holds.
import {
  defaultIngestionLevers,
  defaultKnowledgeGraphBatching,
  ladderKnowledgeGraphWindow,
  type IngestionLevers,
  type KnowledgeGraphBatching
} from "@app/domain";

export const graphWindowKnob = "MEMORA_GRAPH_WINDOW";

/** The arms the knob names: no lever, the ladder's 7,000-character step (L2a) or the typed window (L2b). */
export const graphWindowKnobValues = ["off", "7000", "10500"] as const;
export type GraphWindowKnobValue = (typeof graphWindowKnobValues)[number];

/** What the summary and graph stages of a run read: the flags and the batch of each writer. */
export interface IngestionConfig {
  levers: IngestionLevers;
  batching: KnowledgeGraphBatching;
}

export const defaultIngestionConfig: IngestionConfig = {
  levers: defaultIngestionLevers,
  batching: defaultKnowledgeGraphBatching
};

/**
 * The arm of this run: null when unset or packaged. Any other value throws, so a run never measures
 * one arm while believing it measures another.
 */
export function readGraphWindowKnob(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean }
): GraphWindowKnobValue | null {
  if (options.isPackaged) return null;
  const text = env[graphWindowKnob]?.trim();
  if (!text) return null;
  if (!(graphWindowKnobValues as readonly string[]).includes(text))
    throw new Error(`${graphWindowKnob} must be ${graphWindowKnobValues.join(", ")} (or unset)`);
  return text as GraphWindowKnobValue;
}

/**
 * The configuration of this run: the typed one, or the arm the knob names. An arm switches both
 * levers together, as the A/B measures them (B1: windows and one-call summaries; A2: neither); `7000`
 * replaces the remote window with the ladder's step.
 */
export function ingestionConfigForRun(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean },
  base: IngestionConfig = defaultIngestionConfig
): IngestionConfig {
  const arm = readGraphWindowKnob(env, options);
  if (arm === null) return base;
  const enabled = arm !== "off";
  return {
    levers: {
      ...base.levers,
      windowedExtraction: { enabled },
      summaryOneCallOnRemote: { enabled }
    },
    batching:
      arm === "7000"
        ? { ...base.batching, remoteWindowed: ladderKnowledgeGraphWindow }
        : base.batching
  };
}

/**
 * Whether this process is a packaged app. Outside Electron (a script or a test) there is no app and
 * the knob is not read, as in a packaged one.
 */
export async function processIsPackaged(
  versions: Readonly<Record<string, string | undefined>> = process.versions
): Promise<boolean> {
  if (!versions.electron) return true;
  try {
    const electron = await import("electron");
    return (electron as { app?: { isPackaged?: boolean } }).app?.isPackaged ?? true;
  } catch {
    return true;
  }
}

/** The configuration of this process: the typed one, with the knob applied in an unpackaged app. */
export async function processIngestionConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<IngestionConfig> {
  return ingestionConfigForRun(env, { isPackaged: await processIsPackaged() });
}
