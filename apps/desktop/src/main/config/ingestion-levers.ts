// The lean-ingestion levers of a run (F6 D15): the typed flags and graph batches of `@app/domain`,
// with the A/B's DEV knob applied. `MEMORA_GRAPH_WINDOW` selects the arm of a measurement run (D16)
// and is read at the composition root with `app.isPackaged`, as the other DEV knobs: a packaged app
// takes the typed defaults whatever its environment holds, and a service given no configuration
// (tests, scripts) takes the typed defaults without reading the environment.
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
 * The configuration of this run: the typed one, or the arm the knob names. An arm switches the
 * levers together, as the A/B measures them (B1: windows, one-call summaries and the identity regroup;
 * A2: none); `7000`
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
      summaryOneCallOnRemote: { enabled },
      identityRegroup: { enabled }
    },
    batching:
      arm === "7000"
        ? { ...base.batching, remoteWindowed: ladderKnowledgeGraphWindow }
        : base.batching
  };
}

/**
 * The line an unpackaged app logs once at startup when the knob names an arm, so a value inherited
 * from a shell is never in force unseen; null when the knob is unset or the app is packaged.
 */
export function graphWindowArmNotice(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean }
): string | null {
  const arm = readGraphWindowKnob(env, options);
  if (arm === null) return null;
  return arm === "off"
    ? `[ingestion] ${graphWindowKnob}=off: windowed extraction, one-call summaries and the identity regroup off`
    : `[ingestion] ${graphWindowKnob}=${arm}: windowed extraction (${arm} characters), one-call summaries and the identity regroup on`;
}
