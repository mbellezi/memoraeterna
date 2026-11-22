// The lean-ingestion levers of a run (F6 D15): the typed flags and graph batches of `@app/domain`.
// Since T211 the product takes the typed defaults (D55: one-call summaries on, windowed extraction and
// the identity regroup off) and its composition root reads no environment variable for them. The
// A/B's DEV knob `MEMORA_GRAPH_WINDOW` stays here only as tooling for tests and scripts that run a
// service outside the app: `ingestionConfigForRun` applies it to the config they pass in
// (`knowledge-service.ts` takes `ingestionConfig`; absent, the typed defaults).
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
