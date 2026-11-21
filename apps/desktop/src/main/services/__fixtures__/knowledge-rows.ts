// The rows the summary and graph stages store for the synthetic library of `knowledge-requests.ts`
// (F6 T183 review FP-2), and the stage fingerprints an ingestion run stores, as the row snapshots
// compare them.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  defaultPromptPin,
  legacyStagePromptFingerprints,
  stagePromptFingerprints
} from "../prompt-runtime.js";
import type { KnowledgeRequestRepositories } from "./knowledge-request-repositories.js";
import type { RecordedKnowledgeTrace } from "./knowledge-requests.js";

/** Every row a run stores, in call order, as the repositories receive them. */
export function storedKnowledgeRows(
  repositories: KnowledgeRequestRepositories,
  traces: readonly RecordedKnowledgeTrace[]
) {
  const calls = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls;
  return {
    graphExtractions: calls(repositories.graph.replaceSourceExtraction).map((call) => call[0]),
    graphProjections: calls(repositories.graph.projectSource),
    documentRevisions: calls(repositories.hierarchy.ensureCurrentDocumentRevision),
    knowledgeGenerations: calls(repositories.hierarchy.createKnowledgeGeneration).map(
      (call) => call[0]
    ),
    summaries: calls(repositories.summaries.create).map((call) => call[0]),
    summaryClears: calls(repositories.summaries.clearCurrent),
    sourceUpdates: calls(repositories.sources.update),
    monitoringOperations: traces
  };
}

/** The text a rows snapshot holds: the rows as indented JSON. */
export function storedRowsSnapshot(rows: unknown): string {
  return `${JSON.stringify(rows, null, 2)}\n`;
}

/** The stage fingerprints an ingestion run stores, for the provider sets a run can state. */
export function stageFingerprintVariants() {
  const pin = defaultPromptPin();
  const graphLocal = { "knowledge-graph-generation": "local" };
  const perTaskCodex = {
    summarization: "openai-codex",
    "atomic-note-generation": "openai-codex",
    "knowledge-graph-generation": "openai-codex",
    reranking: "openai-codex",
    embedding: "local"
  };
  return {
    current: {
      unset: stagePromptFingerprints(pin),
      codex: stagePromptFingerprints(pin, false, ["openai-codex"]),
      local: stagePromptFingerprints(pin, false, "local"),
      perTaskCodex: stagePromptFingerprints(pin, false, perTaskCodex)
    },
    legacy: {
      unset: legacyStagePromptFingerprints(),
      graphLocal: legacyStagePromptFingerprints(graphLocal),
      perTaskCodex: legacyStagePromptFingerprints(perTaskCodex)
    }
  };
}

/** A recorded snapshot file of `__snapshots__/knowledge-requests/`, as text. */
export function recordedKnowledgeFile(name: string): Promise<string> {
  return readFile(
    fileURLToPath(new URL(`../__snapshots__/knowledge-requests/${name}`, import.meta.url)),
    "utf8"
  );
}
