/** A request file for the kit's tests: a graph call with its soak row (synthetic values). */
import { sha256Hex, type RequestFile } from "../request.ts";

export function sampleRequest(overrides: Partial<RequestFile> = {}): RequestFile {
  const input = "Write the answer in Portuguese (pt-BR).\n\nPrompt body";
  return {
    version: 1,
    kind: "graph",
    id: "sample-1",
    group: "control",
    contract: "knowledge_graph",
    taskType: "knowledge-graph-generation",
    operation: "graph_source_chunks",
    workloadClass: "write-quality",
    language: "pt-BR",
    prompt: "Prompt body",
    input,
    inputSha256: sha256Hex(input),
    parameters: { temperature: 0.7, maxTokens: 4096 },
    parameterSource: "soak-row",
    maxOutputTokens: null,
    soak: {
      rowId: "89539a1e-0000-4000-8000-000000000001",
      jobId: null,
      operation: "graph_source_chunks",
      attempt: 0,
      isRepair: false,
      inputTokens: 1020,
      outputTokens: 300,
      inputHash: sha256Hex(input),
      inputHashMatch: true,
      schemaMode: "grammar",
      startedAt: "2026-11-14T03:00:00.000Z"
    },
    builder: "head",
    callInputs: {},
    notes: [],
    ...overrides
  };
}
