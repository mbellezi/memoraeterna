import { legacyPromptEntryHashes } from "./prompt-legacy-fingerprints.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import {
  promptCandidate,
  promptDefinitions,
  promptDefinition,
  renderPromptTemplate,
  validatePromptGraph,
  PromptPinSchema,
  type PromptPin,
  type PromptCompositionSnapshot
} from "@app/domain";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const context = new AsyncLocalStorage<{
  pin: PromptPin;
  provenance: Map<string, PromptCompositionSnapshot[]>;
}>();
let active: PromptPin | null = null;
let domains: Record<string, PromptPin> = {};
const provenance = new Map<string, PromptCompositionSnapshot[]>();
export function defaultPromptPin(domainId: string | null = null): PromptPin {
  return {
    version: "prompt-catalog-v1",
    domainId,
    entries: promptDefinitions.map((d) => ({
      id: d.id,
      fields: Object.fromEntries(d.fields.map((f) => [f.id, f.template])),
      revisions: [{ id: d.id, revisionId: `shipped-${d.defaultVersion}` }],
      origin: "default"
    }))
  };
}
let pinGeneration = 0;
export function installPromptPin(pin: PromptPin, scoped: Record<string, PromptPin> = {}) {
  active = PromptPinSchema.parse(pin);
  domains = structuredClone(scoped);
  pinGeneration += 1;
}
/** Moves each time the installed prompts change: what is derived from them is valid for one value. */
export function promptPinGeneration(): number {
  return pinGeneration;
}
export function capturePromptPin(domainId?: string | null): PromptPin {
  return structuredClone(
    context.getStore()?.pin ?? (domainId ? domains[domainId] : null) ?? active ?? defaultPromptPin()
  );
}
/**
 * The pin with one prompt's wording replaced by a catalog candidate revision (plan decision 29). DEV
 * measurements only: the candidate's revision ID travels in every composition snapshot, so the AI
 * audit and the prompt fingerprint tell it apart from the shipped revision.
 */
export function promptPinWithCandidate(pin: PromptPin, id: string, revisionId: string): PromptPin {
  const candidate = promptCandidate(id, revisionId),
    definition = promptDefinition(id);
  return {
    ...pin,
    entries: [
      ...pin.entries.filter((entry) => entry.id !== id),
      {
        id,
        fields: {
          ...Object.fromEntries(definition.fields.map((field) => [field.id, field.template])),
          ...candidate.fields
        },
        revisions: [{ id, revisionId: candidate.revisionId }],
        origin: "default"
      }
    ]
  };
}
export function withPromptPin<T>(pin: PromptPin | null | undefined, fn: () => T): T {
  if (pin && context.getStore()?.pin === pin) return fn();
  return context.run({ pin: pin ?? defaultPromptPin(), provenance: new Map() }, fn);
}
export function promptFingerprint(
  ids: readonly string[],
  pin = capturePromptPin(),
  includeProviderFragments: boolean | string | readonly string[] = true
): string {
  const visited = new Set<string>();
  const collect = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const definition = promptDefinition(id);
    definition.fragmentIds.forEach(collect);
    definition.providerFragments
      .filter((f) =>
        includeProviderFragments === true || typeof includeProviderFragments === "string"
          ? includeProviderFragments === true || f.provider === includeProviderFragments
          : Array.isArray(includeProviderFragments) && includeProviderFragments.includes(f.provider)
      )
      .forEach((f) => collect(f.id));
  };
  ids.forEach(collect);
  return hash(
    [...visited].sort().map((id) => {
      const entry = pin.entries.find((e) => e.id === id);
      const d = promptDefinition(id);
      return [
        id,
        hash({
          fields: entry?.fields ?? Object.fromEntries(d.fields.map((f) => [f.id, f.template])),
          variables: d.variables.map((v) => [
            v.key,
            v.valueType,
            v.serialization,
            v.originResolver
          ]),
          serializerVersion: d.variables.some((v) =>
            /^(content|relation|source)_language$/.test(v.key)
          )
            ? "prompt-language-names-v2"
            : "prompt-renderer-v1"
        })
      ];
    })
  );
}
/** Existing byte-equivalent embedding defaults retain their model space. Only effective embedding wording/serializers split it. */
export function embeddingPromptIdentity(pin = capturePromptPin()): string | null {
  const ids = promptDefinitions.filter((d) => d.id.startsWith("embedding.")).map((d) => d.id);
  const current = promptFingerprint(ids, pin);
  return current === legacyPromptFingerprint(ids) ? null : current;
}
export function promptAudit(input: string): PromptCompositionSnapshot[] {
  return structuredClone((context.getStore()?.provenance ?? provenance).get(hash(input)) ?? []);
}
export function rememberPrompt(input: string, snapshots: PromptCompositionSnapshot[]): string {
  const merged = [
    ...new Map(snapshots.map((s) => [s.promptId + ":" + s.compositionHash, s])).values()
  ];
  const records = context.getStore()?.provenance ?? provenance;
  records.set(hash(input), merged);
  if (records === provenance && provenance.size > 4096)
    provenance.delete(provenance.keys().next().value!);
  return input;
}
export function joinPrompts(...parts: string[]): string {
  return rememberPrompt(parts.join(""), parts.flatMap(promptAudit));
}
export function renderPrompt(
  id: string,
  values: Record<string, unknown> = {},
  pin?: PromptPin,
  additionalFragmentIds: readonly string[] = []
): string {
  const resolved = pin ?? context.getStore()?.pin ?? active ?? defaultPromptPin(),
    definition = promptDefinition(id),
    entry = resolved.entries.find((e) => e.id === id);
  validatePromptGraph(Object.fromEntries(promptDefinitions.map((d) => [d.id, d.fragmentIds])));
  const fields =
    entry?.fields ?? Object.fromEntries(definition.fields.map((f) => [f.id, f.template]));
  const inputs = {
    ...values,
    ...Object.fromEntries(
      definition.fields.filter((f) => !f.editable).map((f) => [f.id, f.template])
    )
  };
  const rendered = definition.fields
    .filter((f) => f.editable)
    .map((field) =>
      renderPromptTemplate(
        fields[field.id] ?? field.template,
        definition.variables,
        inputs,
        field.requiredContractIds
      )
    );
  const dependencyIds = new Set<string>();
  const collect = (id: string) => {
    if (dependencyIds.has(id)) return;
    dependencyIds.add(id);
    promptDefinition(id).fragmentIds.forEach(collect);
  };
  collect(id);
  additionalFragmentIds.forEach(collect);
  const revisions = [...dependencyIds].flatMap(
    (key) =>
      resolved.entries.find((e) => e.id === key)?.revisions ?? [
        { id: key, revisionId: `shipped-${promptDefinition(key).defaultVersion}` }
      ]
  );
  const snapshot: PromptCompositionSnapshot = {
    version: "prompt-catalog-v1",
    promptId: id,
    revisions,
    compositionHash: promptFingerprint([id, ...additionalFragmentIds], resolved, false),
    templateLanguage: "en",
    origin: entry?.origin ?? "default",
    outputContractVersion: definition.defaultVersion,
    embeddingStrategyIdentity: id.startsWith("embedding.")
      ? embeddingPromptIdentity(resolved)
      : null
  };
  return rememberPrompt(rendered.join("\n\n"), [
    snapshot,
    ...Object.values(values).flatMap((v) => (typeof v === "string" ? promptAudit(v) : []))
  ]);
}
export function changedPromptIdentity(
  ids: readonly string[],
  pin = capturePromptPin()
): string | null {
  const current = promptFingerprint(ids, pin);
  return current === legacyPromptFingerprint(ids) ? null : current;
}
/**
 * The windowed extraction's prompts (F6 D15), always left out of the knowledgeGraph stage family:
 * registering them must not move the stage fingerprint stored on every graph receipt and run, nor
 * the reuse decision that compares it, whether the lever is on or off. A window-made graph records
 * the fingerprint of these two prompts in its receipt's `metadata.window` instead; when such a graph
 * may be reused (or must be extracted again after a window prompt edit) is T211's to decide, with the
 * switch of the default.
 */
export const windowedGraphPromptIds = [
  "graph.source_window",
  "graph.source_window.repair"
] as const;
const stageExcludedPromptIds: Readonly<Record<string, readonly string[]>> = {
  knowledgeGraph: windowedGraphPromptIds
};
export function stagePromptFingerprints(
  pin = capturePromptPin(),
  legacy = false,
  providers?: string | readonly string[] | Record<string, string>
): Record<string, string> {
  const families: Record<string, string[]> = {
    summarization: ["summary."],
    atomicNotes: ["notes.extract", "notes.repair"],
    knowledgeGraph: ["graph."],
    atomicNoteMatching: ["notes.match", "embedding.content.note", "embedding.query_instruction"],
    sourceMatching: ["sources."],
    embedding: ["embedding."]
  };
  const tasks: Record<string, string> = {
    summarization: "summarization",
    atomicNotes: "atomic-note-generation",
    knowledgeGraph: "knowledge-graph-generation",
    atomicNoteMatching: "reranking",
    sourceMatching: "reranking",
    embedding: "embedding"
  };
  return Object.fromEntries(
    Object.entries(families).map(([stage, prefixes]) => [
      stage,
      (legacy ? legacyPromptFingerprint : promptFingerprint)(
        promptDefinitions
          .filter(
            (d) =>
              !stageExcludedPromptIds[stage]?.includes(d.id) &&
              prefixes.some(
                (prefix) => d.id === prefix || (prefix.endsWith(".") && d.id.startsWith(prefix))
              )
          )
          .map((d) => d.id),
        pin,
        providers === undefined
          ? true
          : typeof providers === "string" || Array.isArray(providers)
            ? providers
            : ((providers as Record<string, string>)[tasks[stage]!] ?? false)
      )
    ])
  );
}
export function legacyPromptFingerprint(
  ids: readonly string[],
  _pin?: PromptPin,
  includeProviderFragments: boolean | string | readonly string[] = true
): string {
  const visited = new Set<string>();
  const collect = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const definition = promptDefinition(id);
    definition.fragmentIds.forEach(collect);
    definition.providerFragments
      .filter((f) =>
        includeProviderFragments === true || typeof includeProviderFragments === "string"
          ? includeProviderFragments === true || f.provider === includeProviderFragments
          : Array.isArray(includeProviderFragments) && includeProviderFragments.includes(f.provider)
      )
      .forEach((f) => collect(f.id));
  };
  ids.forEach(collect);
  return hash(
    [...visited].sort().map((id) => [id, legacyPromptEntryHashes[id] ?? "unknown_legacy_format"])
  );
}
export function legacyStagePromptFingerprints(providers?: Record<string, string>) {
  return stagePromptFingerprints(defaultPromptPin(), true, providers);
}

export function withOutputLanguageInstruction(input: string, language: string): string {
  const languageName =
    (
      {
        en: "English",
        "pt-BR": "Brazilian Portuguese",
        it: "Italian",
        fr: "French",
        es: "Spanish"
      } as Record<string, string>
    )[language] ?? language;
  return joinPrompts(
    renderPrompt("shared.output_language", { content_language: languageName }),
    "\n\n",
    input
  );
}
