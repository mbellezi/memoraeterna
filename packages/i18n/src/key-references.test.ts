import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { messages } from "./index.js";

// Every interface-text key a source file names must exist in `en`, and every place that builds a
// key at run time must be registered here, so a deleted key cannot hide behind a template. The scan
// reads the production sources of `apps/*/src` and `packages/*/src` (tests, fixtures and generated
// output are not readers).

const root = fileURLToPath(new URL("../../../", import.meta.url));
const skippedDirectories = new Set(["node_modules", "dist", "out", "build", "coverage", ".cache"]);

function walk(directory: string, out: string[]): string[] {
  for (const name of readdirSync(directory)) {
    if (skippedDirectories.has(name) || name.startsWith(".")) continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (
      /\.tsx?$/u.test(name) &&
      !/\.(test|spec)\.tsx?$/u.test(name) &&
      !name.endsWith(".d.ts")
    )
      out.push(path);
  }
  return out;
}

function sourceFiles(): string[] {
  const files: string[] = [];
  for (const group of ["apps", "packages"]) {
    for (const project of readdirSync(join(root, group))) {
      const src = join(root, group, project, "src");
      try {
        if (statSync(src).isDirectory()) walk(src, files);
      } catch {
        // A project without a `src` folder has no source to scan.
      }
    }
  }
  return files
    .map((file) => relative(root, file).split("\\").join("/"))
    .filter((file) => !file.startsWith("packages/i18n/src/locales/"))
    .sort();
}

const flatten = (node: unknown, path: string, out: Set<string>): Set<string> => {
  if (typeof node === "string") out.add(path);
  else if (node !== null && typeof node === "object")
    for (const [key, value] of Object.entries(node))
      flatten(value, path === "" ? key : `${path}.${key}`, out);
  return out;
};

const english = flatten(messages.en, "", new Set());
const namespaces = new Set([...english].map((key) => key.split(".")[0]));

// `t("a.b")`, `this.t("a.b")`, `translator("a.b")`, `say("a.b")` and `translate(locale, "a.b")`.
const literalCall =
  /(?<![\w$])(?:t|translator|say)\(\s*(["'`])([A-Za-z]\w*(?:\.\w+)+)\1|(?<![\w$])translate\(\s*[^,()]+,\s*(["'`])([A-Za-z]\w*(?:\.\w+)+)\3/gu;

// A template string that starts like a key of a known namespace and interpolates a value.
const keyTemplate = /`([A-Za-z][A-Za-z0-9]*\.[^`\n]*\$\{[^`\n]*)`/gu;

const files = sourceFiles();
const text = new Map(files.map((file) => [file, readFileSync(join(root, file), "utf8")]));

/**
 * The places that build a message key from a template, each with the key families it produces
 * (`file`, the template as written). Every family is kept in the catalog: a key it can produce is
 * never deleted as unread. A new builder is added here with the keys it reaches.
 */
const keyBuilders: readonly (readonly [string, string])[] = [
  [
    "apps/desktop/src/main/services/local-model-service.ts",
    "errors.localModels.${compatibility.reason}"
  ],
  [
    "apps/desktop/src/main/services/openai-codex-oauth.ts",
    "errors.ai.oauthTokenExchangeFailed:${response.status}"
  ],
  [
    "apps/desktop/src/renderer/components/ObsidianWikiCard.tsx",
    'obsidianWiki.errors.${errorKeys.find((key) => error?.includes(key)) ?? "write"}'
  ],
  ["apps/desktop/src/renderer/components/ObsidianWikiCard.tsx", "obsidianWiki.${kind}"],
  ["apps/desktop/src/renderer/components/note-page/note-page-model.ts", "notePage.band.${word}"],
  ["apps/desktop/src/renderer/components/note-page/note-page-model.ts", "notePage.state.${state}"],
  ["apps/desktop/src/renderer/components/reading/MarkdownEditor.tsx", "markdown.modes.${item}"],
  ["apps/desktop/src/renderer/components/reading/WhereIsThis.tsx", "objects.kinds.${ref.kind}"],
  ["apps/desktop/src/renderer/components/reading/WhereIsThis.tsx", "objects.kinds.${item.kind}"],
  [
    "apps/desktop/src/renderer/components/reading/WhereIsThis.tsx",
    "objects.whereIsThis.counts.${name}"
  ],
  [
    "apps/desktop/src/renderer/components/relations/SourceRelationsList.tsx",
    "sourceRelations.${statusKey}"
  ],
  [
    "apps/desktop/src/renderer/components/topics/TopicNavRow.tsx",
    "topics.navigator.kinds.${leaf.kind}"
  ],
  [
    "apps/desktop/src/renderer/components/topics/TopicNavRow.tsx",
    "topics.navigator.kinds.${place.kind}"
  ],
  [
    "apps/desktop/src/renderer/components/topics/TopicStatusLine.tsx",
    "topics.status.blocked.${line.reason}"
  ],
  ["apps/desktop/src/renderer/components/viz/dial/dial-layout.ts", "viz.bands.${value}"],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    "map.grafo.center.phrase.${stem[k]}None"
  ],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    "map.grafo.center.phrase.${stem[k]}Out"
  ],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    "map.grafo.center.header.related${n}"
  ],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    "map.grafo.center.header.contradictsNone${n}"
  ],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    'map.grafo.center.header.${stem[k]}${way === "in" ? "In" : "Out"}${n}'
  ],
  [
    "apps/desktop/src/renderer/components/viz/dial/dial-model.ts",
    'map.grafo.center.standfirst.pending${stemUpper[k]}${isSingular(locale, n) ? "One" : "Other"}'
  ],
  ["apps/desktop/src/renderer/components/viz/dial/dial-model.ts", "viz.bands.${value}"],
  ["apps/desktop/src/renderer/components/viz/scales.ts", "viz.kinds.${stem}Readout"],
  ["apps/desktop/src/renderer/components/viz/scales.ts", "viz.kinds.${stem}${part}${number}"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.thisToOther"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.otherToThis"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.titleToThis"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.thisToBelow"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.stance.${known}"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.card.verbs.${known}"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.thisToTitle"],
  ["apps/desktop/src/renderer/lib/relation-stance.ts", "notePage.sentences.${known}.onThis"],
  [
    "apps/desktop/src/renderer/settings/sections/advanced/MatchingGroup.tsx",
    "settingsAdvanced.units.${spec.unit}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/advanced/matching-model.ts",
    "settingsAdvanced.matching.subgroups.${subgroup}.title"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/advanced/matching-model.ts",
    "settingsAdvanced.matching.subgroups.${subgroup}.intro"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/ai/AiParameterFields.tsx",
    "settings.ai.parameters.reasoning.${level}"
  ],
  ["apps/desktop/src/renderer/settings/sections/ai/PromptsSettingsView.tsx", "prompts.${v}"],
  [
    "apps/desktop/src/renderer/settings/sections/ai/PromptsSettingsView.tsx",
    'organization.${detail.effective.origin === "default" ? "built_in" : detail.effective.origin}'
  ],
  ["apps/desktop/src/renderer/settings/sections/ai/PromptsSettingsView.tsx", "organization.${l}"],
  [
    "apps/desktop/src/renderer/settings/sections/ai/PromptsSettingsView.tsx",
    "organization.${r.scope.level}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/general/GeneralSection.tsx",
    "settingsGeneral.theme.${mode}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/GatewayRow.tsx",
    "settingsIntegrations.gateway.states.${gateway.state}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/ObsidianLayoutRow.tsx",
    "obsidianLayout.${reason}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/ObsidianLayoutRow.tsx",
    "obsidianWiki.${key}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/ObsidianReview.tsx",
    'obsidianWiki.errors.${errorKeys.find((key) => error?.includes(key)) ?? "write"}'
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/integrations-model.ts",
    "obsidianSync.stages.${status.stage}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/integrations-model.ts",
    "settingsIntegrations.gateway.states.${gateway.state}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/integrations/obsidian/ObsidianEditorialCard.tsx",
    "obsidianEditing.${kind}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/knowledge/knowledge-model.ts",
    "settingsKnowledge.autonomy.${value}.label"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/knowledge/knowledge-model.ts",
    "settingsKnowledge.autonomy.${value}.description"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/knowledge/knowledge-model.ts",
    "settingsKnowledge.treeShape.${value}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/privacy/LeavesRow.tsx",
    "settingsPrivacy.leaves.what.${job}"
  ],
  [
    "apps/desktop/src/renderer/settings/sections/privacy/LeavesRow.tsx",
    "settingsPrivacy.leaves.columns.${column}"
  ],
  [
    "apps/desktop/src/renderer/settings/settings-model.ts",
    "settingsRegistry.groups.${section}.${group}"
  ],
  [
    "apps/desktop/src/renderer/workspace/ObjectLinkModel.ts",
    "preview.counts.${entry.name}.${form}"
  ],
  [
    "apps/desktop/src/renderer/workspace/context/connections-tab.tsx",
    "contextPanel.headings.connections.${kind}.title"
  ],
  [
    "apps/desktop/src/renderer/workspace/context/connections-tab.tsx",
    "contextPanel.headings.connections.${kind}.description"
  ],
  [
    "apps/desktop/src/renderer/workspace/context/connections-tab.tsx",
    "contextPanel.connections.empty.${kind}"
  ],
  ["apps/desktop/src/renderer/workspace/context/context-parts.tsx", "objects.kinds.${object.kind}"],
  [
    "apps/desktop/src/renderer/workspace/context/context-parts.tsx",
    "contextPanel.errors.kept.${kept}"
  ],
  [
    "apps/desktop/src/renderer/workspace/destinations/map/branch/ramo-model.ts",
    "map.ramo.phrase.${mode}.${stem}${dir}${number}"
  ],
  [
    "apps/desktop/src/renderer/workspace/destinations/map/shape/ShapeView.tsx",
    "map.shape.readout.open.${level}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/entity/entity-model.ts",
    "knowledge.graph.entityTypes.${type}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/CatalogueBlock.tsx",
    "import.catalogue.${tense}Isbn"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/CatalogueBlock.tsx",
    "import.catalogue.${tense}Doi"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/CatalogueBlock.tsx",
    "import.catalogue.${tense}Title"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/CatalogueBlock.tsx",
    "import.sourceTypes.${identifierKind}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/Composer.tsx",
    "import.catalogue.appliedBy.${providerKey}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/Composer.tsx",
    "import.catalogue.coverBy.${providerKey}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/Composer.tsx",
    "import.composer.partsBy.${unitLabel}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/Composer.tsx",
    "import.composer.textPlaceholder.${unitLabel}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/Composer.tsx",
    "import.composer.noTextOk.${unitLabel}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/ComposerParts.tsx",
    "import.composer.partTitle.${unit}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/ComposerParts.tsx",
    "import.composer.partRemoved.${unit}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/ComposerParts.tsx",
    "import.composer.addPart.${unit}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/ConfirmStep.tsx",
    "import.sourceTypes.${descriptor.type}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/ImportTextEditor.tsx",
    "markdown.modes.${item}"
  ],
  ["apps/desktop/src/renderer/workspace/panels/import/KindChip.tsx", "import.sourceTypes.${kind}"],
  [
    "apps/desktop/src/renderer/workspace/panels/import/KindChip.tsx",
    "import.composer.kindHints.${item.kind}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/KindChip.tsx",
    "import.sourceTypes.${item.kind}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/MoreOptions.tsx",
    "import.options.stages.${stage}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/RecentImports.tsx",
    "import.sourceTypes.${item.kind}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/StructureEditor.tsx",
    'import.structureEditor.units.${unit}${count === 1 ? "One" : ""}'
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/StructureEditor.tsx",
    "structure.kinds.${level.kind}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/StructureRow.tsx",
    'import.structureEditor.units.chapter${childCount === 1 ? "One" : ""}'
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/field-registry.ts",
    "import.metadataFields.${name}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/import/import-options-next.screen.tsx",
    "addFlow.modes.${mode}.name"
  ],
  ["apps/desktop/src/renderer/workspace/panels/panel-screen-parts.tsx", "objects.kinds.${kind}"],
  [
    "apps/desktop/src/renderer/workspace/panels/source/source-panel-model.ts",
    "sourcePage.types.${detail.type}"
  ],
  ["apps/desktop/src/renderer/workspace/panels/source/source-parts.tsx", "notePage.band.${word}"],
  [
    "apps/desktop/src/renderer/workspace/panels/source/source-parts.tsx",
    "knowledge.relations.types.${type}"
  ],
  [
    "apps/desktop/src/renderer/workspace/panels/source/source-tab-bodies.tsx",
    "sourcePage.fields.${key}"
  ],
  [
    "apps/desktop/src/shared/settings-registry.ts",
    'settingsRegistry.${string}.${"label" | "help"}'
  ],
  [
    "apps/desktop/src/shared/settings-registry.ts",
    "settingsRegistry.${settingSlug(spec.id)}.label"
  ],
  ["apps/desktop/src/shared/settings-registry.ts", "settingsRegistry.${settingSlug(spec.id)}.help"],
  ["apps/desktop/src/shared/settings-search.ts", "settingsShell.words.${settingSlug(entry.id)}"],
  [
    "packages/ai/src/local-model-downloader.ts",
    "errors.localModels.downloadHttp:${response.status}"
  ],
  ["packages/db/src/repositories/topicOverviewRepository.ts", "changes.titles.overview.${origin}"],
  ["packages/db/src/scripts/verify-topic-tree.ts", "topics.changeSets.${origin}"],
  ["packages/domain/src/change-sets.ts", "changes.titles.relation.${kind}"],
  ["packages/domain/src/prompt-catalog.ts", "prompts.errors.${code}"],
  ["packages/i18n/src/index.ts", "promptCatalogMetadata.${group}.${key}"]
];

/** Templates that look like keys and are not: validation text, a record id or a prompt id. */
const notMessageKeys: readonly (readonly [string, string])[] = [
  [
    "apps/desktop/src/main/services/firstrun-e2e/run.ts",
    "topics.release.${releases.indexOf(entry) + 1}"
  ],
  ["apps/desktop/src/main/services/firstrun-e2e/run.ts", "import.${which}.started"],
  ["apps/desktop/src/main/services/firstrun-e2e/run.ts", "import.${which}.queued"],
  ["apps/desktop/src/main/services/graph-salvage.ts", "relations.${index}: too many"],
  ["apps/desktop/src/main/services/graph-salvage.ts", "relations.${index}: must be an object"],
  ["apps/desktop/src/main/services/graph-salvage.ts", "relations.${index}: unknown evidence alias"],
  [
    "apps/desktop/src/main/services/graph-salvage.ts",
    "relations.${index}.predicate: not snake_case"
  ],
  [
    "apps/desktop/src/main/services/graph-salvage.ts",
    'relations.${index}: ${validationProblems(checked.error, 1)[0] ?? "invalid"}'
  ],
  [
    "apps/desktop/src/main/services/graph-salvage.ts",
    "relations.${index}: references an unknown entity key"
  ],
  [
    "apps/desktop/src/main/services/graph-salvage.ts",
    "relations.${index}: connects an entity to itself"
  ],
  [
    "apps/desktop/src/main/services/verify-phase4-e2e.ts",
    "objects.locate did not place the note under its source: ${JSON.stringify(locatedNote)}."
  ],
  [
    "apps/desktop/src/main/services/verify-phase4-e2e.ts",
    "objects.locate did not locate the source: ${JSON.stringify(locatedSource)}."
  ],
  [
    "apps/desktop/src/renderer/settings/sections/knowledge/KnowledgeSection.tsx",
    "knowledge.controls.v1.${field}"
  ],
  ["apps/desktop/src/shared/settings-registry.ts", "knowledge.controls.v1.${field}"],
  ["packages/domain/src/prompt-definitions.ts", "consultation.${slot}"],
  ["packages/domain/src/remote-budget.ts", "gardener.blocked.cap.${blockedReason}"]
];

const registered = new Set(
  [...keyBuilders, ...notMessageKeys].map(([file, template]) => `${file}\n${template}`)
);

function templatesOf(file: string): string[] {
  const found: string[] = [];
  for (const match of (text.get(file) ?? "").matchAll(keyTemplate))
    if (namespaces.has(match[1]!.split(".")[0]!)) found.push(match[1]!);
  return found;
}

describe("message keys named by the source", () => {
  it("scans a believable amount of source", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(english.size).toBeGreaterThan(1000);
  });

  it('resolves every literal t("…") key in en', () => {
    const unresolved: string[] = [];
    let seen = 0;
    for (const [file, source] of text) {
      for (const match of source.matchAll(literalCall)) {
        const key = match[2] ?? match[4]!;
        seen += 1;
        if (!english.has(key)) unresolved.push(`${file}: ${key}`);
      }
    }
    expect(seen).toBeGreaterThan(1000);
    expect(unresolved).toEqual([]);
  });

  it("registers every template that builds a key", () => {
    const unregistered: string[] = [];
    for (const file of files)
      for (const template of templatesOf(file))
        if (!registered.has(`${file}\n${template}`)) unregistered.push(`${file}: \`${template}\``);
    expect(unregistered).toEqual([]);
  });

  it("keeps no stale builder registration", () => {
    const stale: string[] = [];
    for (const [file, template] of [...keyBuilders, ...notMessageKeys])
      if (!templatesOf(file).includes(template)) stale.push(`${file}: \`${template}\``);
    expect(stale).toEqual([]);
  });

  it("lets every registered builder reach at least one key of the catalog", () => {
    const empty: string[] = [];
    for (const [file, template] of keyBuilders) {
      const head = template.slice(0, template.indexOf("${")).replace(/[.:]$/u, "");
      if (
        ![...english].some(
          (key) => key === head || key.startsWith(`${head}.`) || key.startsWith(head)
        )
      )
        empty.push(`${file}: \`${template}\``);
    }
    expect(empty).toEqual([]);
  });
});
