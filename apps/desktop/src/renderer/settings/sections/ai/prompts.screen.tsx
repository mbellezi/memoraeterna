import { promptDefinition, renderPromptTemplate, type PromptDefinition } from "@app/domain";

import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { PromptsSettingsView } from "./PromptsSettingsView";

export const surface = "settings-prompts";

const t = screenTranslator();

const profileId = "00000000-0000-4000-8000-0000000000b1";
const draftRevisionId = "00000000-0000-4000-8000-0000000000a1";
const activeRevisionId = "00000000-0000-4000-8000-0000000000a2";
const savedRevisionId = "00000000-0000-4000-8000-0000000000a3";
const hash = "9f2c1ab04d7e5c38b6a1f0e2d4c7a9b83e5d1f60a2b4c6d8e0f13579bdf2468";

/** The selected prompt: one summary body with a single variable, `%chunks%`. */
const selectedId = "summary.short";

/** An edit that cites the one declared variable once more: a draft the person has not activated. */
const withCitation = (definition: PromptDefinition) =>
  `Cite each claim from %chunks%.\n${definition.fields[0]!.template}`;

function previewOf(definition: PromptDefinition, body: string) {
  const known = new Set(definition.variables.map((variable) => variable.key));
  const unknown = [...body.matchAll(/%([a-z_]+)%/gu)]
    .map((match) => match[1]!)
    .filter((key) => !known.has(key));
  const values = Object.fromEntries(
    definition.variables.map((variable) => [variable.key, variable.example])
  );
  let text = body;
  if (unknown.length === 0) {
    try {
      text = renderPromptTemplate(body, definition.variables, values);
    } catch {
      text = body;
    }
  }
  return {
    text,
    fragments: [],
    errors: unknown.map((variable) => ({
      field: "body",
      code: "prompts.errors.unknown_variable",
      variable
    })),
    compositionHash: hash,
    affected: [],
    variables: [{ field: "body", keys: [...new Set(body.match(/(?<=%)[a-z_]+(?=%)/gu) ?? [])] }]
  };
}

/**
 * The prompt catalog editor with its tree, the selected prompt, its body in the editor, the
 * variables it uses and the revision history. `custom` is the scene of a prompt somebody edited
 * (a draft that cites a variable once more, one active revision, a customized
 * mark in the tree); without it every prompt reads as shipped.
 */
function calls(custom: boolean) {
  const definition = promptDefinition(selectedId);
  const shipped = definition.fields[0]!.template;
  const body = custom ? withCitation(definition) : shipped;
  const draft = {
    id: draftRevisionId,
    promptId: selectedId,
    scope: { level: "function" as const, domainId: null },
    fields: { body },
    createdAt: "2026-11-20T09:30:00.000Z",
    origin: "draft" as const,
    legacy: null,
    validationHash: null,
    samplePassed: false
  };
  const active = {
    ...draft,
    id: activeRevisionId,
    fields: { body: `${shipped}\nKeep every number as written.` },
    createdAt: "2026-11-18T16:05:00.000Z",
    validationHash: hash,
    samplePassed: true
  };
  const overview = {
    definitions: [
      definition,
      promptDefinition("summary.partial"),
      promptDefinition("notes.extract")
    ],
    active: custom ? [active] : [],
    domains: [],
    states: custom ? [{ id: selectedId, draft: true, invalid: false }] : [],
    routes: [{ task: "summarization", profileId }],
    profiles: [
      { id: profileId, name: "Resumos", modelId: "gpt-5.4-mini", status: "ready", isDefault: true }
    ]
  };
  const detail = {
    definition,
    effective: {
      id: selectedId,
      fields: { body },
      revisions: [{ id: selectedId, revisionId: custom ? activeRevisionId : "builtin" }],
      origin: custom ? ("function" as const) : ("default" as const)
    },
    revisions: custom ? [draft, active] : [],
    activations: custom
      ? [
          {
            id: "00000000-0000-4000-8000-0000000000c1",
            revisionId: activeRevisionId,
            createdAt: "2026-11-18T16:10:00.000Z"
          }
        ]
      : [],
    preview: previewOf(definition, body),
    affected: []
  };
  return {
    "prompts.command": (input: {
      command: string;
      fields?: Record<string, string>;
      promptId?: string;
    }) => {
      if (input.command === "list") return overview;
      if (input.command === "get") return detail;
      if (input.command === "preview") return previewOf(definition, input.fields?.body ?? body);
      if (input.command === "save") return savedRevisionId;
      return null;
    }
  };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: calls(true),
  empty: calls(false)
};

/** The editor is a long page: the window holds its top and the page scrolls inside it. */
export const fullWindow = true;

export function render() {
  return (
    <div className="h-screen overflow-y-auto bg-background p-4 text-foreground">
      <div className="mx-auto max-w-5xl">
        <PromptsSettingsView t={t} language={t.locale} initialId={selectedId} />
      </div>
    </div>
  );
}
