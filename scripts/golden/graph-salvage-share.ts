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

/**
 * The extraction prompts of the arms by id: `graph.source_chunks` (today's) and `graph.source_window` (T183's windowed
 * prompt; its id is the spec's, and a catalog without it simply has no windowed entries), each with its `.repair`.
 */
export const graphExtractionPromptIds = [
  "graph.source_chunks",
  "graph.source_chunks.repair",
  "graph.source_window",
  "graph.source_window.repair"
] as const;

/** The rendered `%input_kind%` of an id whose label is fixed (`graphInputLabel`); other ids take any text there. */
const renderedInputKind: Readonly<Record<string, string>> = {
  "graph.source_chunks": "source excerpts",
  "graph.source_chunks.repair": "source excerpts"
};

export interface GraphPromptTemplate {
  id: string;
  /** The prompt's template, with `%variable%` markers. */
  template: string;
}

/** The shipped catalog's templates (the `body` field of each definition). */
export function shippedGraphCatalog(): GraphPromptTemplate[] {
  return promptDefinitions.map((definition) => ({
    id: definition.id,
    template: definition.fields.find((field) => field.id === "body")?.template ?? ""
  }));
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

interface PromptMatcher {
  id: string;
  repair: boolean;
  pattern: RegExp;
  /** How many variable markers the pattern leaves open: fewer means a more specific match. */
  open: number;
}

function matchersOf(catalog: readonly GraphPromptTemplate[]): PromptMatcher[] {
  const matchers: PromptMatcher[] = [];
  for (const id of graphExtractionPromptIds) {
    const entry = catalog.find((candidate) => candidate.id === id);
    if (!entry) continue;
    // The first line of the template names the prompt; the rest of a prompt changes with its batch.
    const firstLine = entry.template.split("\n", 1)[0] ?? "";
    let open = 0;
    let source = "";
    let last = 0;
    for (const marker of firstLine.matchAll(/%([a-z_]+)%/gu)) {
      source += escapeRegExp(firstLine.slice(last, marker.index));
      const fixed = marker[1] === "input_kind" ? renderedInputKind[id] : undefined;
      if (fixed !== undefined) source += escapeRegExp(fixed);
      else {
        source += "[^\\n]*?";
        open += 1;
      }
      last = marker.index + marker[0].length;
    }
    source += escapeRegExp(firstLine.slice(last));
    if (source === "") continue;
    matchers.push({
      id,
      repair: id.endsWith(".repair"),
      pattern: new RegExp(`^${source}`, "u"),
      open
    });
  }
  return matchers;
}

export type GraphPromptRecognition =
  | { kind: "known"; id: string; repair: boolean }
  | { kind: "ambiguous"; ids: string[] }
  | { kind: "unknown" };

/**
 * Which extraction prompt a recorded request is, by the opening line of each catalog template (the output-language
 * paragraph aside). The most specific match wins; two ids that match equally are ambiguous, never guessed.
 */
export function recogniseGraphPrompt(
  prompt: string,
  catalog: readonly GraphPromptTemplate[] = shippedGraphCatalog()
): GraphPromptRecognition {
  const body = promptBody(prompt);
  const hits = matchersOf(catalog).filter((matcher) => matcher.pattern.test(body));
  if (hits.length === 0) return { kind: "unknown" };
  const best = Math.min(...hits.map((hit) => hit.open));
  const top = hits.filter((hit) => hit.open === best);
  if (top.length > 1) return { kind: "ambiguous", ids: top.map((hit) => hit.id).sort() };
  return { kind: "known", id: top[0]!.id, repair: top[0]!.repair };
}

/** A prompt's own parser: it throws on an answer its contract rejects. */
export type GraphAnswerParser = (output: unknown, aliases: ReadonlyMap<string, string>) => unknown;

/**
 * The windowed prompt's answer is the graph plus the `empty` list (aliases of passages with nothing to extract, D15):
 * its parser takes `empty` out and applies the graph contract. T183's own parser replaces this one through
 * `options.parsers` when it merges; until then this is the documented reading of the spec's contract.
 */
export function parseWindowedGraphAnswer(
  output: unknown,
  aliases: ReadonlyMap<string, string>
): unknown {
  const value = parseJsonOutput(output);
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "empty" in value) {
    const rest = { ...(value as Record<string, unknown>) };
    delete rest.empty;
    return parseKnowledgeGraphOutput(rest, aliases);
  }
  return parseKnowledgeGraphOutput(value, aliases);
}

export const defaultGraphParsers: Readonly<Record<string, GraphAnswerParser>> = {
  "graph.source_chunks": parseKnowledgeGraphOutput,
  "graph.source_window": parseWindowedGraphAnswer
};

export interface PromptTally {
  /** Answers to first attempts (a recorded call may hold several answers). */
  firstAnswers: number;
  /** Answers to repair prompts. */
  repairAnswers: number;
  /** First answers its own parser rejects. */
  firstStrictFailures: number;
  /** Of those, the answers that are not JSON at all. */
  firstInvalidJson: number;
  /** First answers its parser rejects that salvage keeps (at least one valid entity) with no further call. */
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
}

export interface GraphShareOptions {
  catalog?: readonly GraphPromptTemplate[];
  parsers?: Readonly<Record<string, GraphAnswerParser>>;
  /** Alias markers (the sentence before the alias list) of the prompts; the default is today's. */
  aliasMarkers?: readonly string[];
}

const extractionOpenings = [
  "Extract knowledge graph elements only from the",
  "The previous knowledge-graph response was invalid or incomplete"
];

/**
 * Reads an arm's cassette: for each extraction and repair entry, recognised by prompt id, the answers its own parser
 * rejects and the ones salvage keeps with no further call. Read-only and offline; counts only, never text.
 */
export async function measureGraphShare(
  cassetteDirectory: string,
  options: GraphShareOptions = {}
): Promise<GraphShareReport> {
  const catalog = options.catalog ?? shippedGraphCatalog();
  const parsers = { ...defaultGraphParsers, ...options.parsers };
  const aliasMarkers = options.aliasMarkers ?? [aliasMarker];
  const report: GraphShareReport = {
    cassette: cassetteDirectory,
    byPrompt: {},
    totals: emptyTally(),
    unrecognized: { count: 0, examples: [] }
  };
  for (const name of await entryFiles(cassetteDirectory)) {
    const parsed = entrySchema.safeParse(
      JSON.parse(await readFile(join(cassetteDirectory, "entries", name), "utf8"))
    );
    if (!parsed.success || parsed.data.taskType !== "knowledge-graph-generation") continue;
    const prompt = typeof parsed.data.request.input === "string" ? parsed.data.request.input : "";
    const body = promptBody(prompt);
    const recognised = recogniseGraphPrompt(prompt, catalog);
    // An entry no id claims is listed only when it still opens like an extraction prompt: identity prompts are not.
    if (
      recognised.kind !== "known" &&
      (recognised.kind === "unknown"
        ? !extractionOpenings.some((opening) => body.startsWith(opening))
        : false)
    )
      continue;
    if (recognised.kind !== "known") {
      report.unrecognized.count += parsed.data.responses.length;
      if (report.unrecognized.examples.length < 3)
        report.unrecognized.examples.push(body.split("\n", 1)[0]!.slice(0, 80));
      continue;
    }
    const baseId = recognised.id.replace(/\.repair$/u, "");
    const parse = parsers[baseId];
    if (!parse) throw new Error(`No parser is registered for ${baseId}`);
    const tally = (report.byPrompt[baseId] ??= emptyTally());
    const aliases = aliasMapOf(prompt, aliasMarkers);
    for (const response of parsed.data.responses) {
      if (recognised.repair) {
        tally.repairAnswers += 1;
        report.totals.repairAnswers += 1;
        continue;
      }
      tally.firstAnswers += 1;
      report.totals.firstAnswers += 1;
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
      if (baseId === "graph.source_window" && value !== null && typeof value === "object") {
        const rest = { ...(value as Record<string, unknown>) };
        delete rest.empty;
        value = rest;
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
