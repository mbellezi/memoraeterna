// The lean-ingestion levers of a run (F6 D15): the typed flags and graph batches of `@app/domain`.
// Since T211 the typed defaults are the only switch of a packaged app (D55: one-call summaries on,
// windowed extraction and the identity regroup off): it ignores every environment variable named
// here. An unpackaged (DEV) app keeps the A/B's knob `MEMORA_GRAPH_WINDOW`, read at the composition
// root through `ingestionSetupForApp` with `app.isPackaged`, as the other DEV knobs, so the A/B's
// control and lever arms still run on a build that ships one-call summaries. A service given no
// configuration (tests, scripts) takes the typed defaults and never reads the environment.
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
 * The arm a DEV tool's environment names: null when unset or packaged. Any other value throws, so a
 * tool never measures one arm while believing it measures another.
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
 * The configuration of a DEV tool's run: the typed one, or the arm the knob names. An arm switches the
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

/**
 * What the composition root hands the knowledge service: the typed defaults in a packaged app
 * (whatever its environment holds), the arm the knob names in an unpackaged one, with its startup
 * notice. A refused value throws, so the app stops before anything starts.
 */
export function ingestionSetupForApp(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean }
): { config: IngestionConfig; notice: string | null } {
  return {
    config: ingestionConfigForRun(env, options),
    notice: graphWindowArmNotice(env, options)
  };
}
