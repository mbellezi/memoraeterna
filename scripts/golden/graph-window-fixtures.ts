/**
 * T183's windowed extraction prompts as the guard must read them, for the tests (T182 review M4). The strings are the
 * first line and the alias sentence of `graph.source_window` and `graph.source_window.repair` as T183 committed them
 * (`packages/domain/src/prompt-defaults.ts` on its branch at 89a701f5; `buildKnowledgeGraphWindowPrompt` renders
 * `input_kind` as `source excerpts`); the rest of each template is not read by the guard and is left out. When T183
 * merges, the shipped catalog holds the real ones and `assertGraphPromptTable` checks them against this table.
 */
import { shippedGraphCatalog, type GraphPromptTemplate } from "./graph-salvage-share.ts";

export const windowTemplate: GraphPromptTemplate = {
  id: "graph.source_window",
  template:
    "Extract knowledge graph elements only from the %input_kind% below. They form one window of consecutive passages of the source.\n" +
    "Return exactly one complete JSON object. Do not use Markdown fences or add commentary.\n" +
    "The passages of this window have the evidence aliases %evidence_aliases%. Never output any other alias.\n" +
    "Source title: %source_title%"
};

export const windowRepairTemplate: GraphPromptTemplate = {
  id: "graph.source_window.repair",
  template:
    "The previous knowledge-graph response for these passages was invalid or did not account for every passage. Extract again using only the %input_kind% below.\n" +
    "Return one complete compact JSON object only.\n" +
    "The passages below have the evidence aliases %evidence_aliases%. Never output any other alias. Account for every one of them.\n" +
    "Source title: %source_title%"
};

/** The shipped catalog with T183's window templates added when the build does not hold them yet. */
export function catalogWithWindows(): GraphPromptTemplate[] {
  const shipped = shippedGraphCatalog();
  return [
    ...shipped,
    ...[windowTemplate, windowRepairTemplate].filter(
      (entry) => !shipped.some((known) => known.id === entry.id)
    )
  ];
}

/** A rendered window prompt, as `buildKnowledgeGraphWindowPrompt` renders it (the passages themselves left out). */
export const renderWindowPrompt = (aliases = '["c1","c2"]', suffix = ""): string =>
  "Extract knowledge graph elements only from the source excerpts below. They form one window of consecutive passages of the source.\n" +
  "Return exactly one complete JSON object. Do not use Markdown fences or add commentary.\n" +
  `The passages of this window have the evidence aliases ${aliases}. Never output any other alias.\n` +
  `Source title: Synthetic${suffix}`;

export const renderWindowRepairPrompt = (aliases = '["c2"]'): string =>
  "The previous knowledge-graph response for these passages was invalid or did not account for every passage. Extract again using only the source excerpts below.\n" +
  "Return one complete compact JSON object only.\n" +
  `The passages below have the evidence aliases ${aliases}. Never output any other alias. Account for every one of them.\n` +
  "Source title: Synthetic";
