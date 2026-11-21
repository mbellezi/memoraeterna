/**
 * The ingestion A/B's registration as typed constants (`docs/kpi-f6.md` section 4, registered at `9207f945`; spec 4.3,
 * D14-D16). Every bar, tolerance and rule of validity the A/B tools apply is read from here and from nowhere else, so
 * a number cannot drift between the arm runner, the validity classifier, the guards and the verdict. The registration
 * wins over the task card: when they disagree, this file follows `docs/kpi-f6.md` and the report names the line.
 *
 * `ingestion-ab-registration.test.ts` reads `docs/kpi-f6.md` and fails when a constant stops matching its text.
 */

/** The arms. A1 is the live control; A2 and A3 the flag-off controls; B1 and B2 the windowed arms; L2a the ladder arm. */
export const armNames = ["A1", "A2", "B1", "B2", "A3", "L2a"] as const;
export type ArmName = (typeof armNames)[number];

/** Arms that run on a stripped copy of CA1 (everything but the control that records CA1). */
export const strippedArms: readonly ArmName[] = ["A2", "B1", "B2", "A3", "L2a"];

/** What an arm is: its role, its flag value and the cap it runs under. */
export interface ArmSpec {
  readonly name: ArmName;
  readonly role: "control-live" | "control" | "lever" | "ladder";
  /** `MEMORA_GRAPH_WINDOW` (T183's DEV knob, spec 3.6): `off`, or the window in characters. */
  readonly graphWindow: "off" | "10500" | "7000";
  /** Whether the arm records into an empty CA1 (A1) or onto a fresh stripped copy of it. */
  readonly cassette: "empty" | "stripped";
  /** `MEMORA_GOLDEN_MAX_TOKENS` (live Codex tokens). */
  readonly maxLiveTokens: number;
}

const capA1 = 1_200_000;
const capOthers = 900_000;

export const armSpecs: Readonly<Record<ArmName, ArmSpec>> = {
  A1: {
    name: "A1",
    role: "control-live",
    graphWindow: "off",
    cassette: "empty",
    maxLiveTokens: capA1
  },
  A2: {
    name: "A2",
    role: "control",
    graphWindow: "off",
    cassette: "stripped",
    maxLiveTokens: capOthers
  },
  B1: {
    name: "B1",
    role: "lever",
    graphWindow: "10500",
    cassette: "stripped",
    maxLiveTokens: capOthers
  },
  B2: {
    name: "B2",
    role: "lever",
    graphWindow: "10500",
    cassette: "stripped",
    maxLiveTokens: capOthers
  },
  A3: {
    name: "A3",
    role: "control",
    graphWindow: "off",
    cassette: "stripped",
    maxLiveTokens: capOthers
  },
  L2a: {
    name: "L2a",
    role: "ladder",
    graphWindow: "7000",
    cassette: "stripped",
    maxLiveTokens: capOthers
  }
};

/** The golden runner's fixed knobs for every arm (`docs/kpi-f6.md` "Subject and scope"). */
export const goldenArmEnvironment: Readonly<Record<string, string>> = {
  MEMORA_AI_CASSETTE: "record",
  MEMORA_GOLDEN_RESET: "1",
  MEMORA_GOLDEN_PIN: "off",
  MEMORA_GOLDEN_TOPICS: "deterministic",
  MEMORA_GOLDEN_RELATIONS: "live",
  MEMORA_AI_LANES: "product",
  MEMORA_GOLDEN_EXIT: "1"
};

/** The cumulative harness stop: checked before each arm starts, raised by the orchestrator, never by the tool. */
export const cumulativeStopTokens = 3_500_000;

/** The subject: golden-small, `env-g` clone (10 roots, 197 chunks, 30 sources, 160 notes). */
export const subject = {
  manifestName: "golden-small",
  roots: 10,
  sources: 30,
  chunks: 197,
  notes: 160,
  /** D2/D14: a reference chapter is 30 chunks; R30 is the calls one 30-chunk source costs. */
  referenceChapterChunks: 30,
  /** The direct check of the fit (map ingestion section 0.7): one document of 32 chunks. */
  transinformacao: { key: "transinformacao-esquecimento-destruicao-2025", chunks: 32 }
} as const;

/** E2 and the conditions around R30. */
export const r30Registration = {
  /** E2: at most 15 generative calls on R30. */
  bar: 15,
  /** T184 runs when the forecast of L1 + L2b is above this. */
  identityRegroupAbove: 14.5,
  /** |fit(30) - direct(Transinformacao) x 30/32| must not exceed this, in calls; else E2 reads the larger. */
  fitCheckToleranceCalls: 2.0
} as const;

/** The operations that make up the summaries (`KP:254,289,331`, `KS:899`). */
export const summaryOperations: readonly string[] = [
  "summary",
  "summary_map",
  "summary_reduce",
  "hierarchy_summary"
];

/**
 * A live call of one of these, or of a note-layer embedding below, voids an arm that is not A1: the note layer must be
 * A1's (`docs/kpi-f6.md` "Validity", amended by D53 R1).
 */
export const noteLayerOperations: readonly string[] = [
  "atomic_note_generation",
  "atomic_note_repair"
];

/**
 * The operations that embed a note's text (`knowledge-service.ts` `note_creation_embedding` and `note_embedding`,
 * `ai-task-parameters.ts` `note_matching_embedding`). D53 R1: only these embeddings void an arm; every other live
 * embedding (entity and relation-type identity, topic labels) is expected in a stripped arm, because re-asked extraction
 * names things differently, and is counted per operation in the arm report.
 */
export const noteLayerEmbeddingOperations: readonly string[] = [
  "note_creation_embedding",
  "note_embedding",
  "note_matching_embedding"
];

/**
 * The writer's route: every generative remote call of every arm is on the Codex sign-in route and on one model, the
 * same in every arm (T182 review S6). A spend that is not this route, or arms on two models, makes the comparison void
 * of meaning.
 */
export const registeredWriterProvider = "openai-codex";

/**
 * How many generative rows that resolve to no source an arm may have before its R30 is unreadable (T182 review S7;
 * the number is T182's proposal, and the default is to refuse on any: rows with no source and no job look cheaper).
 */
export const maxUnresolvedGenerativeRows = 0;

/** The operations whose calls the extraction guard counts (the operation name stays under the windowed prompts). */
export const graphExtractionOperation = "graph_source_chunks";
export const graphRepairOperation = "graph_source_chunks_repair";

/** Mention recall, precision and the floor (`docs/kpi-f6.md` "Mention matching", "The floor threshold"). */
export const recallRegistration = {
  /** The floor threshold when O1 has no pre-estimate below it. */
  floorThreshold: 0.85,
  /** With a pre-estimate below 0.85 the threshold is the pre-estimate minus this. */
  floorPreEstimateMargin: 0.05,
  /** E3: rec(B1|A1) >= rec(A2|A1) - this. */
  recallTolerance: 0.05,
  /** Inconclusive when rec(B1|A1) is within this of the bar (1 point). */
  nearBandPoints: 0.01,
  /** prec(B1|A1) >= prec(A2|A1) - this. */
  precisionTolerance: 0.05,
  /** B1's entities per source within [low, high] x A2's. */
  entityCountBand: { low: 0.8, high: 1.25 }
} as const;

/** The repair and salvage share guard: B1's <= A1's + this (2 points). */
export const salvageShareMargin = 0.02;

/** The summary panel (`docs/kpi-f6.md` "Summary panel"). */
export const panelRegistration = {
  judges: 3,
  /** Pass when m <= this. */
  passMax: 0.05,
  /** hw = z x sd(d) / sqrt(n). */
  z: 1.96,
  answers: ["worse", "same", "better"] as const
} as const;
export type PanelAnswer = (typeof panelRegistration.answers)[number];

/** The panel prompt, word for word (`docs/kpi-f6.md` "The panel prompt (frozen)"); the two tags are replaced. */
export const panelPromptTemplate = `You are one of three independent judges. Below are two summaries of the same text: a reference summary and a
candidate summary. You do not see the original text, where either summary came from, or the other judges'
answers.

Is the candidate a worse summary than the reference, about the same, or a better one? Answer with exactly one
word: worse, same or better.

Reference summary:
<A1's summary of the item>

Candidate summary:
<the item's summary from B1 or from A2>
`;
export const panelPromptReferenceTag = "<A1's summary of the item>";
export const panelPromptCandidateTag = "<the item's summary from B1 or from A2>";

/** The ladder: L2a runs once; then L1 alone if a panel passed; else no lever. */
export const ladderOrder = ["L2a", "L1-alone", "none"] as const;

/** Reserve arms run once, after an inconclusive reading. */
export const reserveArms: readonly ArmName[] = ["B2", "A3"];

/** A float comparison slack for the registered thresholds (never wider than rounding). */
export const epsilon = 1e-9;
