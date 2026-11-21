/**
 * T183's windowed extraction prompts, rendered by the build's own builders (`buildKnowledgeGraphWindowPrompt` and
 * `buildKnowledgeGraphWindowRepairPrompt`, merged at 39a8c823), for the guard's tests: what the share guard reads is what
 * the app sends, not a copy of its text. The passages themselves are synthetic.
 */
import {
  buildKnowledgeGraphWindowPrompt,
  buildKnowledgeGraphWindowRepairPrompt,
  type KnowledgeGraphAtomicNoteInput
} from "../../apps/desktop/src/main/services/knowledge-processing.ts";

const source = (suffix: string) => ({ title: `Synthetic${suffix}`, language: "en" });

function passagesOf(aliases: readonly string[]): {
  passages: KnowledgeGraphAtomicNoteInput[];
  aliasMap: Map<string, string>;
} {
  const aliasMap = new Map(aliases.map((alias) => [alias, `chunk-${alias}`] as const));
  const passages = aliases.map((alias) => ({
    id: `p-${alias}`,
    title: `Passage ${alias}`,
    ideaStatement: "",
    bodyMarkdown: `Synthetic text of ${alias}.`,
    evidenceChunkIds: [`chunk-${alias}`]
  }));
  return { passages, aliasMap };
}

/** A rendered window prompt over passages with these evidence aliases. */
export function renderWindowPrompt(aliases: readonly string[] = ["c1", "c2"], suffix = ""): string {
  const { passages, aliasMap } = passagesOf(aliases);
  return buildKnowledgeGraphWindowPrompt(source(suffix), passages, aliasMap);
}

/** A rendered window repair (a whole repair or a coverage repair: one template) over these aliases. */
export function renderWindowRepairPrompt(aliases: readonly string[] = ["c2"]): string {
  const { passages, aliasMap } = passagesOf(aliases);
  return buildKnowledgeGraphWindowRepairPrompt(
    source(""),
    passages,
    aliasMap,
    "- Passages not accounted for: c2"
  );
}
