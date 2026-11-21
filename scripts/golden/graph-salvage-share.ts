/**
 * Offline salvage share of recorded knowledge-graph answers (F3 D35, T55, decision R9). For every
 * extraction answer in a cassette (first attempts and recorded repairs) it runs the recording-era
 * strict parse, and for the answers that parse rejects it runs the graph salvage that unpinned
 * extraction uses. The share is how many rejected answers salvage keeps with no further call.
 *
 *   npx tsx scripts/golden/graph-salvage-share.ts --cassette .cache/golden/cassettes/golden-small-f2 \
 *     --cassette .cache/topics/cassettes/e2e-plos --json .cache/f3/t55/salvage-share.json
 *
 * Read-only and offline ($0): it reads cassette entries and prints counts only, never text.
 *
 * `measureSalvageShare` and its command line read the recording-era cassettes by the old prompt text. `measureGraphShare`
 * is the ingestion A/B's guard (spec 4.3, F6 T182): it recognises extraction and repair entries by prompt id
 * (`graph.source_chunks`, `graph.source_window` and their repairs, from the catalog), parses each with its own prompt's
 * parser, and `repairSalvageShare` turns the counts and the arm's `ai_task_runs.is_repair` rows into the guard's figure:
 * (repair calls + first answers kept only by salvage) / first extraction calls.
 */
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { promptDefinitions } from "@app/domain";
import { z } from "zod";

import { salvageKnowledgeGraph } from "../../apps/desktop/src/main/services/graph-salvage.ts";
import { promptBody } from "./cassette-nonreg.ts";
import {
  parseJsonOutput,
  parseKnowledgeGraphOutput
} from "../../apps/desktop/src/main/services/knowledge-processing.ts";

const entrySchema = z.object({
  taskType: z.string(),
  request: z.object({ input: z.unknown() }).passthrough(),
  responses: z.array(z.object({ output: z.unknown() }).passthrough())
});

export interface SalvageShare {
  cassette: string;
  /** Extraction answers read (first attempts and repairs). */
  answers: number;
  /** Of those, the repair attempts. */
  repairAnswers: number;
  /** Answers the recording-era strict parse rejects. */
  strictFailures: number;
  /** Rejected answers that are not JSON at all. */
  invalidJson: number;
  /** Rejected, valid JSON, and kept by salvage (at least one valid entity) with no call. */
  salvageKept: number;
  /** Rejected and nothing valid left after salvage: they still need the repair call. */
  salvageEmpty: number;
  /** `salvageKept` over the rejected answers that are valid JSON; null with none. */
  keptShareOfValidJson: number | null;
  /** `salvageKept` over every rejected answer; null with none. */
  keptShareOfFailures: number | null;
  /** Items salvage dropped (no call), by reason, over the kept answers. */
  dropped: Record<string, number>;
  normalized: number;
  /** Entities and relations in the kept answers, as received and as kept: what salvage costs in content. */
  items: {
    entitiesReceived: number;
    entitiesKept: number;
    relationsReceived: number;
    relationsKept: number;
  };
  /** Recorded first attempts whose repair is in the cassette (repair prompts found). */
  recordedRepairs: number;
}

const extractionMarker = "Extract knowledge graph elements only from the";
const repairMarker = "Previous invalid output:\n";
const aliasMarker = "The only allowed evidence aliases in this batch are: ";

/** The evidence aliases a prompt allows, as the alias map the parser takes (alias to itself). */
export function aliasesOfPrompt(prompt: string, marker: string = aliasMarker): Map<string, string> {
  const start = prompt.indexOf(marker);
  if (start < 0) return new Map();
  const rest = prompt.slice(start + marker.length);
  const end = rest.indexOf("]");
  if (!rest.startsWith("[") || end < 0) return new Map();
  try {
    const list = z.array(z.string()).parse(JSON.parse(rest.slice(0, end + 1)));
    return new Map(list.map((alias) => [alias, alias]));
  } catch {
    return new Map();
  }
}

async function entryFiles(directory: string): Promise<string[]> {
  const names = await readdir(join(directory, "entries"), { recursive: true });
  return names.filter((name) => name.endsWith(".json")).sort();
}

export async function measureSalvageShare(cassetteDirectory: string): Promise<SalvageShare> {
  const report: SalvageShare = {
    cassette: cassetteDirectory,
    answers: 0,
    repairAnswers: 0,
    strictFailures: 0,
    invalidJson: 0,
    salvageKept: 0,
    salvageEmpty: 0,
    keptShareOfValidJson: null,
    keptShareOfFailures: null,
    dropped: {},
    normalized: 0,
    items: { entitiesReceived: 0, entitiesKept: 0, relationsReceived: 0, relationsKept: 0 },
    recordedRepairs: 0
  };
  for (const name of await entryFiles(cassetteDirectory)) {
    const parsed = entrySchema.safeParse(
      JSON.parse(await readFile(join(cassetteDirectory, "entries", name), "utf8"))
    );
    if (!parsed.success || parsed.data.taskType !== "knowledge-graph-generation") continue;
    const prompt = typeof parsed.data.request.input === "string" ? parsed.data.request.input : "";
    // Entity identity and relation-type prompts never carry this sentence.
    const isRepair = prompt.includes(repairMarker) && prompt.includes(aliasMarker);
    if (!prompt.includes(extractionMarker) && !isRepair) continue;
    if (isRepair) {
      report.recordedRepairs += parsed.data.responses.length;
      report.repairAnswers += parsed.data.responses.length;
    }
    const aliases = aliasesOfPrompt(prompt);
    for (const response of parsed.data.responses) {
      report.answers += 1;
      try {
        parseKnowledgeGraphOutput(response.output, aliases);
        continue;
      } catch {
        report.strictFailures += 1;
      }
      let value: unknown;
      try {
        value = parseJsonOutput(response.output);
      } catch {
        report.invalidJson += 1;
        continue;
      }
      const salvage = salvageKnowledgeGraph(value, aliases);
      if (salvage.nothingValid) {
        report.salvageEmpty += 1;
        continue;
      }
      report.salvageKept += 1;
      report.normalized += salvage.normalized;
      const received = value as { entities?: unknown[]; relations?: unknown[] };
      report.items.entitiesReceived += received.entities?.length ?? 0;
      report.items.relationsReceived += received.relations?.length ?? 0;
      report.items.entitiesKept += salvage.output.entities.length;
      report.items.relationsKept += salvage.output.relations.length;
      for (const [reason, count] of Object.entries(salvage.dropped))
        report.dropped[reason] = (report.dropped[reason] ?? 0) + (count ?? 0);
    }
  }
  const validJson = report.strictFailures - report.invalidJson;
  report.keptShareOfValidJson = validJson > 0 ? report.salvageKept / validJson : null;
  report.keptShareOfFailures =
    report.strictFailures > 0 ? report.salvageKept / report.strictFailures : null;
  return report;
}

// --- The A/B's guard: repair and salvage share by prompt id (spec 4.3; F6 T182) --------------------------------------

/** One prompt id the guard knows: how it is told apart, where its aliases are listed and which parser reads its answers. */
export interface GraphPromptEntry {
  id: string;
  repair: boolean;
  /** The sentence before the JSON list of the passage aliases in the rendered prompt. */
  aliasMarker: string;
  /** `graph`: today's strict graph contract; `window`: T183's contract (the `empty` list, item-by-item salvage). */
  parser: "graph" | "window";
  /** What `%input_kind%` renders as for this id (`graphInputLabel`): part of what tells the ids apart. */
  inputKind: string;
}

/**
 * THE ONE TABLE of the registered extraction prompts (T182 review M4). Every recognition, alias and parser decision of
 * the guard comes from it; `assertGraphPromptTable` renders each template's first line and fails loudly when a registered
 * id that the catalog holds is not recognised as itself. Strings are T183's (`graph.source_window` and its repair,
 * `knowledge-processing.ts` `buildKnowledgeGraphWindowPrompt`/`...RepairPrompt`, the windowed operation names stay
 * `graph_source_chunks` and `graph_source_chunks_repair`); on a base without T183 the window ids are absent from the
 * catalog, which `measureGraphShare` reports unless a lever arm requires them.
 */
export const graphPromptTable: readonly GraphPromptEntry[] = [
  {
    id: "graph.source_chunks",
    repair: false,
    aliasMarker: aliasMarker,
    parser: "graph",
    inputKind: "source excerpts"
  },
  {
    id: "graph.source_chunks.repair",
    repair: true,
    aliasMarker: aliasMarker,
    parser: "graph",
    inputKind: "source excerpts"
  },
  {
    id: "graph.source_window",
    repair: false,
    aliasMarker: "The passages of this window have the evidence aliases ",
    parser: "window",
    inputKind: "source excerpts"
  },
  {
    id: "graph.source_window.repair",
    repair: true,
    aliasMarker: "The passages below have the evidence aliases ",
    parser: "window",
    inputKind: "source excerpts"
  }
];

/** Extraction prompts that are recognised and kept apart from the share: other input kinds of the same sentence. */
export const excludedGraphPrompts: ReadonlyArray<Pick<GraphPromptEntry, "id" | "inputKind">> = [
  { id: "graph.atomic_notes", inputKind: "atomic notes" },
  { id: "graph.atomic_notes.repair", inputKind: "atomic notes" },
  { id: "graph.catalog_metadata", inputKind: "source catalog metadata" },
  { id: "graph.catalog_metadata.repair", inputKind: "source catalog metadata" }
];

/** The ids of the table (and the excluded ones) a catalog can recognise. */
export const registeredGraphPromptIds: readonly string[] = graphPromptTable.map(
  (entry) => entry.id
);
export const windowedPromptIds: readonly string[] = graphPromptTable
  .filter((entry) => entry.parser === "window")
  .map((entry) => entry.id);

export interface GraphPromptTemplate {
  id: string;
  /** The prompt's template, with `%variable%` markers. */
  template: string;
}

let catalogOverride: GraphPromptTemplate[] | null = null;

/** Tests only: reads a catalog that holds T183's window templates before the build has them (null restores). */
export function overrideGraphCatalogForTests(catalog: GraphPromptTemplate[] | null): void {
  catalogOverride = catalog;
}

/** The shipped catalog's templates (the `body` field of each definition). */
export function shippedGraphCatalog(): GraphPromptTemplate[] {
  if (catalogOverride) return catalogOverride;
  return promptDefinitions.map((definition) => ({
    id: definition.id,
    template: definition.fields.find((field) => field.id === "body")?.template ?? ""
  }));
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const firstLineOf = (text: string) => text.split("\n", 1)[0] ?? "";

interface PromptMatcher {
  id: string;
  repair: boolean;
  excluded: boolean;
  /** The whole first line of the rendered template: a prefix of another id's line cannot claim it. */
  pattern: RegExp;
}

/** The anchored pattern of an id's first line, `%input_kind%` rendered and every other variable open. */
function patternOf(template: string, inputKind: string): RegExp | null {
  const line = firstLineOf(template);
  let source = "";
  let last = 0;
  for (const marker of line.matchAll(/%([a-z_]+)%/gu)) {
    source += escapeRegExp(line.slice(last, marker.index));
    source += marker[1] === "input_kind" ? escapeRegExp(inputKind) : "[^\\n]*?";
    last = marker.index + marker[0].length;
  }
  source += escapeRegExp(line.slice(last));
  return source === "" ? null : new RegExp(`^${source}$`, "u");
}

function matchersOf(catalog: readonly GraphPromptTemplate[]): PromptMatcher[] {
  const matchers: PromptMatcher[] = [];
  const entries: Array<{ id: string; repair: boolean; inputKind: string; excluded: boolean }> = [
    ...graphPromptTable.map((entry) => ({ ...entry, excluded: false })),
    ...excludedGraphPrompts.map((entry) => ({
      ...entry,
      repair: entry.id.endsWith(".repair"),
      excluded: true
    }))
  ];
  for (const entry of entries) {
    const found = catalog.find((candidate) => candidate.id === entry.id);
    if (!found) continue;
    const pattern = patternOf(found.template, entry.inputKind);
    if (pattern)
      matchers.push({ id: entry.id, repair: entry.repair, excluded: entry.excluded, pattern });
  }
  return matchers;
}

export type GraphPromptRecognition =
  | { kind: "known"; id: string; repair: boolean; excluded: boolean }
  | { kind: "ambiguous"; ids: string[] }
  | { kind: "unknown" };

/**
 * Which extraction prompt a recorded request is, by the whole first line of each catalog template (the output-language
 * paragraph aside). Two ids that match are ambiguous, never guessed.
 */
export function recogniseGraphPrompt(
  prompt: string,
  catalog: readonly GraphPromptTemplate[] = shippedGraphCatalog()
): GraphPromptRecognition {
  const line = firstLineOf(promptBody(prompt));
  const hits = matchersOf(catalog).filter((matcher) => matcher.pattern.test(line));
  if (hits.length === 0) return { kind: "unknown" };
  if (hits.length > 1) return { kind: "ambiguous", ids: hits.map((hit) => hit.id).sort() };
  return { kind: "known", id: hits[0]!.id, repair: hits[0]!.repair, excluded: hits[0]!.excluded };
}

export class GraphPromptTableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "GraphPromptTableError";
  }
}

/**
 * Fails loudly when a registered id the catalog holds is not recognised as itself by its own first line: a template
 * edit, a renamed label or a colliding opening would otherwise misfile answers silently. `required` names ids that must
 * be in the catalog (a lever arm's build must hold the window ids).
 */
export function assertGraphPromptTable(
  catalog: readonly GraphPromptTemplate[] = shippedGraphCatalog(),
  required: readonly string[] = []
): void {
  for (const id of required)
    if (!catalog.some((entry) => entry.id === id))
      throw new GraphPromptTableError(
        `the build's prompt catalog has no ${id}: a windowed arm cannot be read (the build does not hold T183's levers)`
      );
  const ids = [...registeredGraphPromptIds, ...excludedGraphPrompts.map((entry) => entry.id)];
  for (const id of ids) {
    const found = catalog.find((entry) => entry.id === id);
    if (!found) continue;
    const inputKind =
      graphPromptTable.find((entry) => entry.id === id)?.inputKind ??
      excludedGraphPrompts.find((entry) => entry.id === id)!.inputKind;
    const rendered = firstLineOf(found.template)
      .replace(/%input_kind%/gu, inputKind)
      .replace(/%[a-z_]+%/gu, "x");
    const recognised = recogniseGraphPrompt(rendered, catalog);
    if (recognised.kind !== "known" || recognised.id !== id)
      throw new GraphPromptTableError(
        `the guard's prompt table does not recognise ${id} as itself (it reads ${recognised.kind === "known" ? recognised.id : recognised.kind}): the first line of its template changed`
      );
  }
}

/** A prompt's own parser: it throws on an answer its contract rejects; `salvagedItems` counts items kept by salvage. */
export type GraphAnswerParser = (
  output: unknown,
  aliases: ReadonlyMap<string, string>
) => { salvagedItems: number };

/** Today's strict graph contract: any rejection throws, nothing is salvaged by the parser itself. */
const strictGraphParser: GraphAnswerParser = (output, aliases) => {
  parseKnowledgeGraphOutput(output, aliases);
  return { salvagedItems: 0 };
};

/**
 * T183's window parser (`parseKnowledgeGraphWindowOutput`), imported from the build when it exists; else a stand-in with
 * the same contract (a strict null `description` reads as none, valid items are kept with the rest dropped, it throws when
 * nothing is valid or the answer is not JSON). `source` says which one read the cassette, and the report names it.
 */
export async function loadWindowParser(): Promise<{
  parser: GraphAnswerParser;
  source: "build" | "stand-in";
}> {
  const module =
    (await import("../../apps/desktop/src/main/services/knowledge-processing.ts")) as unknown as Record<
      string,
      unknown
    >;
  const imported = module.parseKnowledgeGraphWindowOutput;
  if (typeof imported === "function") {
    const read = imported as (
      output: unknown,
      aliases: ReadonlyMap<string, string>
    ) => { salvage: { salvagedItems: number } };
    return {
      source: "build",
      parser: (output, aliases) => ({ salvagedItems: read(output, aliases).salvage.salvagedItems })
    };
  }
  return { source: "stand-in", parser: standInWindowParser };
}

const standInWindowParser: GraphAnswerParser = (output, aliases) => {
  const value = parseJsonOutput(output);
  const record =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const entities = Array.isArray(record?.entities)
    ? record.entities.map((entity: unknown) => {
        if (entity === null || typeof entity !== "object" || Array.isArray(entity)) return entity;
        const rest = { ...(entity as Record<string, unknown>) };
        if (rest.description === null) delete rest.description;
        return rest;
      })
    : record?.entities;
  const salvage = salvageKnowledgeGraph(record ? { ...record, entities } : value, aliases);
  if (salvage.nothingValid) throw new Error("knowledge_graph_nothing_valid");
  return { salvagedItems: salvage.salvagedItems };
};

export interface PromptTally {
  /** Answers to first attempts (a recorded call may hold several answers). */
  firstAnswers: number;
  /** Answers to repair prompts. */
  repairAnswers: number;
  /** First answers its own parser rejects (a window's: throws, nothing valid). */
  firstStrictFailures: number;
  /** Of those, the answers that are not JSON at all. */
  firstInvalidJson: number;
  /** First answers kept only by salvage, with no further call (a window's: the parser reports salvaged items). */
  firstSalvageKept: number;
  firstSalvageEmpty: number;
}

const emptyTally = (): PromptTally => ({
  firstAnswers: 0,
  repairAnswers: 0,
  firstStrictFailures: 0,
  firstInvalidJson: 0,
  firstSalvageKept: 0,
  firstSalvageEmpty: 0
});

export interface GraphShareReport {
  cassette: string;
  /** By the base prompt id (`graph.source_chunks`, `graph.source_window`): repairs under their base. */
  byPrompt: Record<string, PromptTally>;
  totals: PromptTally;
  /** Graph extraction entries whose opening matches no id, or two ids equally (listed by their opening). */
  unrecognized: { count: number; examples: string[] };
  /** Recognised extraction prompts of other input kinds (atomic notes, catalog metadata): kept apart, counted by id. */
  excluded: Record<string, number>;
  /** Which parser read the windowed answers: T183's from the build, or the stand-in. */
  windowParser: "build" | "stand-in";
}

export interface GraphShareOptions {
  catalog?: readonly GraphPromptTemplate[];
  /** Replaces a parser by base id (tests); the default reads windows with T183's parser when the build has it. */
  parsers?: Readonly<Record<string, GraphAnswerParser>>;
  /** Ids the build's catalog must hold (a windowed arm requires the window ids). */
  requireIds?: readonly string[];
}

const extractionOpenings = [
  "Extract knowledge graph elements only from the",
  "The previous knowledge-graph response was invalid or incomplete"
];

/**
 * Reads an arm's cassette: for each extraction and repair entry, recognised by prompt id, the answers its own parser
 * rejects and the ones kept only by salvage with no further call. Read-only and offline; counts only, never text.
 */
export async function measureGraphShare(
  cassetteDirectory: string,
  options: GraphShareOptions = {}
): Promise<GraphShareReport> {
  const catalog = options.catalog ?? shippedGraphCatalog();
  assertGraphPromptTable(catalog, options.requireIds ?? []);
  const window = await loadWindowParser();
  const parsers: Record<string, GraphAnswerParser> = {
    "graph.source_chunks": strictGraphParser,
    "graph.source_window": window.parser,
    ...options.parsers
  };
  const report: GraphShareReport = {
    cassette: cassetteDirectory,
    byPrompt: {},
    totals: emptyTally(),
    unrecognized: { count: 0, examples: [] },
    excluded: {},
    windowParser: window.source
  };
  for (const name of await entryFiles(cassetteDirectory)) {
    const parsed = entrySchema.safeParse(
      JSON.parse(await readFile(join(cassetteDirectory, "entries", name), "utf8"))
    );
    if (!parsed.success || parsed.data.taskType !== "knowledge-graph-generation") continue;
    const prompt = typeof parsed.data.request.input === "string" ? parsed.data.request.input : "";
    const body = promptBody(prompt);
    const recognised = recogniseGraphPrompt(prompt, catalog);
    if (recognised.kind === "known" && recognised.excluded) {
      report.excluded[recognised.id] =
        (report.excluded[recognised.id] ?? 0) + parsed.data.responses.length;
      continue;
    }
    // An entry no id claims is listed only when it still opens like an extraction prompt: identity prompts are not.
    if (
      recognised.kind === "unknown" &&
      !extractionOpenings.some((opening) => body.startsWith(opening))
    )
      continue;
    if (recognised.kind !== "known") {
      report.unrecognized.count += parsed.data.responses.length;
      if (report.unrecognized.examples.length < 3)
        report.unrecognized.examples.push(firstLineOf(body).slice(0, 80));
      continue;
    }
    const entry = graphPromptTable.find((candidate) => candidate.id === recognised.id)!;
    const baseId = recognised.id.replace(/\.repair$/u, "");
    const parse = parsers[baseId];
    if (!parse) throw new Error(`No parser is registered for ${baseId}`);
    const tally = (report.byPrompt[baseId] ??= emptyTally());
    const aliases = aliasesOfPrompt(prompt, entry.aliasMarker);
    for (const response of parsed.data.responses) {
      if (recognised.repair) {
        tally.repairAnswers += 1;
        report.totals.repairAnswers += 1;
        continue;
      }
      tally.firstAnswers += 1;
      report.totals.firstAnswers += 1;
      if (entry.parser === "window") {
        // T183's parser is itself the salvage: it keeps valid items and throws only when nothing is valid.
        try {
          const read = parse(response.output, aliases);
          if (read.salvagedItems > 0) {
            tally.firstSalvageKept += 1;
            report.totals.firstSalvageKept += 1;
          }
        } catch {
          tally.firstStrictFailures += 1;
          report.totals.firstStrictFailures += 1;
          try {
            parseJsonOutput(response.output);
            tally.firstSalvageEmpty += 1;
            report.totals.firstSalvageEmpty += 1;
          } catch {
            tally.firstInvalidJson += 1;
            report.totals.firstInvalidJson += 1;
          }
        }
        continue;
      }
      try {
        parse(response.output, aliases);
        continue;
      } catch {
        tally.firstStrictFailures += 1;
        report.totals.firstStrictFailures += 1;
      }
      let value: unknown;
      try {
        value = parseJsonOutput(response.output);
      } catch {
        tally.firstInvalidJson += 1;
        report.totals.firstInvalidJson += 1;
        continue;
      }
      if (salvageKnowledgeGraph(value, aliases).nothingValid) {
        tally.firstSalvageEmpty += 1;
        report.totals.firstSalvageEmpty += 1;
      } else {
        tally.firstSalvageKept += 1;
        report.totals.firstSalvageKept += 1;
      }
    }
  }
  return report;
}

/**
 * The entities of every first extraction answer of a cassette that parses as JSON with an entities list (names, types
 * and aliases, unfolded and without source): the cassette-only figure of O1's floor pre-estimate, reported and never
 * used. Answers are read as they are, with no parser: a rejected answer's entities still count here.
 */
export async function listGraphAnswerEntities(
  cassetteDirectory: string,
  options: Pick<GraphShareOptions, "catalog"> = {}
): Promise<Array<{ name: string; type: string; aliases: string[] }>> {
  const catalog = options.catalog ?? shippedGraphCatalog();
  const found: Array<{ name: string; type: string; aliases: string[] }> = [];
  for (const name of await entryFiles(cassetteDirectory)) {
    const parsed = entrySchema.safeParse(
      JSON.parse(await readFile(join(cassetteDirectory, "entries", name), "utf8"))
    );
    if (!parsed.success || parsed.data.taskType !== "knowledge-graph-generation") continue;
    const prompt = typeof parsed.data.request.input === "string" ? parsed.data.request.input : "";
    const recognised = recogniseGraphPrompt(prompt, catalog);
    if (recognised.kind !== "known" || recognised.repair) continue;
    for (const response of parsed.data.responses) {
      let value: unknown;
      try {
        value = parseJsonOutput(response.output);
      } catch {
        continue;
      }
      const entities = (value as { entities?: unknown } | null)?.entities;
      if (!Array.isArray(entities)) continue;
      for (const entity of entities) {
        const item = entity as { canonicalName?: unknown; type?: unknown; aliases?: unknown };
        if (typeof item.canonicalName !== "string" || typeof item.type !== "string") continue;
        found.push({
          name: item.canonicalName,
          type: item.type,
          aliases: Array.isArray(item.aliases)
            ? item.aliases.filter((alias): alias is string => typeof alias === "string")
            : []
        });
      }
    }
  }
  return found;
}

function aliasMapOf(prompt: string, markers: readonly string[]): Map<string, string> {
  for (const marker of markers) {
    const found = aliasesOfPrompt(prompt, marker);
    if (found.size > 0) return found;
  }
  return new Map();
}

/**
 * The guard's figure for one arm (4.3): (repair calls + first answers kept only by salvage) / first extraction calls,
 * from the arm's call rows (`ai_task_runs.is_repair`) and its cassette. Null when the arm made no first call.
 */
export function repairSalvageShare(input: {
  firstCalls: number;
  repairCalls: number;
  salvageKeptFirstAnswers: number;
}): number | null {
  return input.firstCalls > 0
    ? (input.repairCalls + input.salvageKeptFirstAnswers) / input.firstCalls
    : null;
}

async function main() {
  const { values } = parseArgs({
    options: { cassette: { type: "string", multiple: true }, json: { type: "string" } }
  });
  const cassettes = values.cassette ?? [];
  if (cassettes.length === 0) {
    console.error(
      "Usage: graph-salvage-share.ts --cassette <dir> [--cassette <dir>] [--json <out>]"
    );
    process.exitCode = 2;
    return;
  }
  const reports: SalvageShare[] = [];
  for (const cassette of cassettes) reports.push(await measureSalvageShare(resolve(cassette)));
  const total = reports.reduce(
    (sum, report) => ({
      answers: sum.answers + report.answers,
      strictFailures: sum.strictFailures + report.strictFailures,
      invalidJson: sum.invalidJson + report.invalidJson,
      salvageKept: sum.salvageKept + report.salvageKept
    }),
    { answers: 0, strictFailures: 0, invalidJson: 0, salvageKept: 0 }
  );
  const output = { total, cassettes: reports };
  console.log(JSON.stringify(output, null, 2));
  if (values.json) {
    await mkdir(dirname(resolve(values.json)), { recursive: true });
    await writeFile(resolve(values.json), `${JSON.stringify(output, null, 2)}\n`);
  }
}

if (import.meta.main) await main();
