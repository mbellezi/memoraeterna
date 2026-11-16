/**
 * The note replay's verdicts (SOAK24B repair R7), read from the run folders `clone-replay/run.ts`
 * (card R0) left for the `notes` export. No model runs here: each recorded first answer is read with
 * the product's own item reader (`atomicNoteItems`), so a note is "invalid" exactly as the product
 * would set it aside.
 *
 * N1 (the five soak jobs' first note calls, static grammar, at the soak's own sampling parameters,
 * repeated): classifies the invalid items of the calls that carry the soak's input. The card
 * asked for temperature 0 and a rerun that reproduces the soak's call (input AND output tokens equal),
 * but the soak's notes calls ran at 0.7 (the profile's temperature wins over the note default of 0),
 * so no rerun reproduces an answer: the report reads a reproduced call when there is one, else the
 * calls with the soak's input as new samples of the batch (`basis: "sampled"`). Outcome A (build R7)
 * when "one or more chunk ids are not allowed" is the majority of the invalid items; outcome B (card
 * dropped, recorded as gate work) when other problems dominate; `not_reproduced` when no call carries
 * the soak's input or none holds an invalid item, which the orchestrator reads before deciding.
 *
 * N2 (the five batches and 25 random note batches under the batch's own chunk ids): the mechanical
 * bars of the card (no failed job, every kept id in its batch and none cited outside it, notes per
 * batch within 15 % of the soak's stored counts, every call decoded under the grammar) and a sample of
 * ten notes with their chunk texts for the orchestrator to read for grounding. Without the stored
 * counts the verdict is `pending_stored_counts`, never `passed`.
 *
 *   npx tsx scripts/bench/notes-replay-report.ts --requests <inputs>/notes --n1 <run>/n1-static \
 *     [--n2 <run>/n2-narrowed [--stored-counts counts.json] [--expect 30] [--sample sample.md]] --out report.json
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  atomicNoteItems,
  type AtomicNoteItems
} from "../../apps/desktop/src/main/services/knowledge-processing.js";

/** The part of a clone-replay request file this report reads. */
export interface NoteRequestLite {
  id: string;
  group: string;
  prompt: string;
  callInputs: { chunkIds: string[] };
  soak?: { outputTokens?: number | null } | null;
}

/** The part of a clone-replay call record this report reads. */
export interface NoteCallLite {
  requestId: string;
  group: string;
  fidelity: string;
  outputTokensMatch: boolean | null;
  outputTokens: number | null;
  soakOutputTokens: number | null;
  schemaMode: string | null;
  output: string;
  error: string | null;
}

/** The problem line `atomicNoteItems` writes for a note citing a chunk the batch does not have. */
export const chunkIdsProblem = "evidenceChunkIds: one or more chunk ids are not allowed";

export type ItemClass = "chunk_ids" | "schema";

export interface ClassifiedItem {
  class: ItemClass;
  problems: string[];
  /** The raw note cites an id that is not the batch's (whatever else is wrong with it). */
  wrongId: boolean;
}

export interface ClassifiedCall {
  requestId: string;
  group: string;
  fidelity: string;
  outputTokensMatch: boolean | null;
  schemaMode: string | null;
  outputTokens: number | null;
  soakOutputTokens: number | null;
  /** `ok`: no invalid note; `partial`: some invalid, some kept (one partial re-ask); `nothing_valid`:
   * invalid notes only (a whole re-ask); `malformed`: not one JSON object with a notes list; `error`. */
  status: "ok" | "partial" | "nothing_valid" | "malformed" | "error";
  valid: number;
  invalid: ClassifiedItem[];
  keptTitles: string[];
}

const citedIds = (raw: unknown): string[] =>
  typeof raw === "object" &&
  raw !== null &&
  Array.isArray((raw as { evidenceChunkIds?: unknown }).evidenceChunkIds)
    ? ((raw as { evidenceChunkIds: unknown[] }).evidenceChunkIds.filter(
        (id) => typeof id === "string"
      ) as string[])
    : [];

/** Reads one recorded first answer the way the product's first reading does. */
export function classifyCall(call: NoteCallLite, request: NoteRequestLite): ClassifiedCall {
  const base = {
    requestId: call.requestId,
    group: call.group,
    fidelity: call.fidelity,
    outputTokensMatch: call.outputTokensMatch,
    schemaMode: call.schemaMode,
    outputTokens: call.outputTokens,
    soakOutputTokens: call.soakOutputTokens
  };
  if (call.error) return { ...base, status: "error", valid: 0, invalid: [], keptTitles: [] };
  const allowed = new Set(request.callInputs.chunkIds);
  let items: AtomicNoteItems;
  try {
    items = atomicNoteItems(call.output, allowed);
  } catch {
    return { ...base, status: "malformed", valid: 0, invalid: [], keptTitles: [] };
  }
  const invalid = items.invalid.map((item): ClassifiedItem => ({
    class:
      item.problems.length === 1 && item.problems[0] === chunkIdsProblem ? "chunk_ids" : "schema",
    problems: item.problems,
    wrongId: citedIds(item.raw).some((id) => !allowed.has(id))
  }));
  const status = invalid.length === 0 ? "ok" : items.valid.length > 0 ? "partial" : "nothing_valid";
  return {
    ...base,
    status,
    valid: items.valid.length,
    invalid,
    keptTitles: items.valid.map((note) => note.title)
  };
}

/** An N1 answer the sample may compare with: it was read and reproduces the soak's call. */
export const isBaseline = (call: ClassifiedCall): boolean =>
  call.status !== "error" &&
  call.status !== "malformed" &&
  call.fidelity === "faithful" &&
  call.outputTokensMatch === true;

export interface N1Report {
  calls: number;
  /** Calls that reproduce the soak's: input tokens (R0's `faithful`) and output tokens both equal. */
  faithfulCalls: number;
  /** Calls whose input tokens equal the soak's (R0's `faithful`), whatever their output. */
  inputFaithfulCalls: number;
  /** Calls whose output token count equals the soak's. */
  outputTokensMatchCalls: number;
  /**
   * Which calls were read: `reproduced` (the card's rule: input and output tokens equal), else
   * `sampled` (the soak decoded at temperature 0.7, which no rerun reproduces: the calls that are the
   * soak's input, each a fresh sample of the same batch), else `none`.
   */
  basis: "reproduced" | "sampled" | "none";
  invalidItems: number;
  /** Fewer than {@link n1MinimumInvalidItems} invalid items: the share is read, not decided, by the script. */
  thin: boolean;
  byClass: Record<ItemClass, number>;
  /** Share of the invalid items that are `chunk_ids` (null with no invalid item). */
  chunkIdsShare: number | null;
  /** The first problem line of the `schema` items, counted (whitespace-only fields and the like). */
  schemaProblems: Record<string, number>;
  outcome: "A" | "B" | "not_reproduced";
}

/** The invalid items N1 wants before its share is more than a reading (a `thin` report says so). */
export const n1MinimumInvalidItems = 3;

/**
 * N1's rule. The card calls a call faithful only if input AND output token counts equal the soak's,
 * which holds for a rerun at temperature 0. The soak's own notes calls ran at 0.7 (R0's request
 * files carry the soak rows' effective parameters; the profile's temperature wins over the note
 * default of 0), so a rerun is a new sample of the batch and the output never matches by design:
 * the classification then reads the calls with the soak's input (`sampled`), repeated per batch, and
 * says so. With no such call, or no invalid item, the outcome is `not_reproduced`.
 */
export function n1Report(calls: readonly ClassifiedCall[]): N1Report {
  const faithful = calls.filter(
    (call) => call.fidelity === "faithful" && call.outputTokensMatch === true
  );
  const inputFaithful = calls.filter((call) => call.fidelity === "faithful");
  const basis: N1Report["basis"] =
    faithful.length > 0 ? "reproduced" : inputFaithful.length > 0 ? "sampled" : "none";
  const read = basis === "reproduced" ? faithful : basis === "sampled" ? inputFaithful : calls;
  const byClass: Record<ItemClass, number> = { chunk_ids: 0, schema: 0 };
  const schemaProblems: Record<string, number> = {};
  for (const call of read)
    for (const item of call.invalid) {
      byClass[item.class] += 1;
      if (item.class === "schema") {
        const line = (item.problems[0] ?? "").replace(/\s+/gu, " ").slice(0, 80);
        schemaProblems[line] = (schemaProblems[line] ?? 0) + 1;
      }
    }
  const invalidItems = byClass.chunk_ids + byClass.schema;
  const chunkIdsShare = invalidItems > 0 ? byClass.chunk_ids / invalidItems : null;
  return {
    calls: calls.length,
    faithfulCalls: faithful.length,
    inputFaithfulCalls: inputFaithful.length,
    outputTokensMatchCalls: calls.filter((call) => call.outputTokensMatch === true).length,
    basis,
    invalidItems,
    thin: invalidItems < n1MinimumInvalidItems,
    byClass,
    chunkIdsShare,
    schemaProblems,
    outcome:
      basis === "none" || chunkIdsShare === null
        ? "not_reproduced"
        : chunkIdsShare > 0.5
          ? "A"
          : "B"
  };
}

export interface N2Options {
  /** Calls the arm should hold (5 soak jobs and 25 random batches). */
  expect: number;
  /** The soak's stored note count per request id, when known; else the output tokens stand in. */
  storedCounts?: Record<string, number> | undefined;
  /** The tolerated drift of the pooled notes per batch (the card's 15 %). */
  tolerance?: number;
}

export interface N2Bars {
  passed: boolean;
  /** `pending_stored_counts`: every other bar holds but the stored counts are missing, so the card's
   * notes-per-batch bar was not measured; the orchestrator supplies them and reads the report again. */
  verdict: "passed" | "failed" | "pending_stored_counts";
  inputs: { calls: number; expected: number; distinctRequests: number };
  /** Every call answered with one JSON document and no runtime error. */
  noErrors: boolean;
  /** Every call decoded under the grammar (a schema the helper drops shows as another mode). */
  decodedUnderGrammar: { grammar: number; calls: number; passed: boolean };
  /** Answers the product would re-ask as a whole (no note kept) or could not read at all. */
  failedJobs: number;
  /** Counted only: answers with some invalid notes (one partial re-ask each). */
  partialRepairs: number;
  /** Notes cited outside their batch, kept or not: the grammar's own guarantee is zero. */
  idsInBatch: { keptNotes: number; wrongIdItems: number; passed: boolean };
  notesPerBatch: {
    /** Notes kept against the stored counts, or the answer's tokens against the soak's when none are given. */
    basis: "stored-counts" | "output-tokens" | "none";
    replay: number;
    soak: number;
    ratio: number | null;
    /** The card's bar: true only on the stored counts and inside the tolerance. */
    passed: boolean;
    /** The pooled ratio is inside the tolerance on any basis; on `output-tokens` it is only indicative. */
    withinTolerance: boolean;
    /** Calls that kept no note where the soak's stored count is above zero (counted, not gating). */
    emptyWhereStored: number;
    perCall: Array<{ requestId: string; replay: number; soak: number | null }>;
  };
  invalidByClass: Record<ItemClass, number>;
  /** Not gating: the grounding sample is read by the orchestrator. */
  groundingReadPending: true;
}

export function n2Bars(calls: readonly ClassifiedCall[], options: N2Options): N2Bars {
  const tolerance = options.tolerance ?? 0.15;
  const distinct = new Set(calls.map((call) => call.requestId)).size;
  const noErrors = calls.every((call) => call.status !== "error" && call.status !== "malformed");
  const grammar = calls.filter((call) => call.schemaMode === "grammar").length;
  const failedJobs = calls.filter(
    (call) =>
      call.status === "malformed" || call.status === "error" || call.status === "nothing_valid"
  ).length;
  const keptNotes = calls.reduce((sum, call) => sum + call.valid, 0);
  const wrongIdItems = calls.reduce(
    (sum, call) => sum + call.invalid.filter((item) => item.wrongId).length,
    0
  );
  const stored = options.storedCounts;
  const haveStored =
    calls.length > 0 &&
    stored !== undefined &&
    calls.every((call) => typeof stored[call.requestId] === "number");
  const haveTokens =
    calls.length > 0 &&
    calls.every(
      (call) => typeof call.outputTokens === "number" && typeof call.soakOutputTokens === "number"
    );
  const basis = haveStored ? "stored-counts" : haveTokens ? "output-tokens" : "none";
  const replayOf = (call: ClassifiedCall) =>
    basis === "output-tokens" ? (call.outputTokens ?? 0) : call.valid;
  const soakOf = (call: ClassifiedCall) =>
    basis === "output-tokens" ? (call.soakOutputTokens ?? 0) : (stored?.[call.requestId] ?? 0);
  const replay = basis === "none" ? 0 : calls.reduce((sum, call) => sum + replayOf(call), 0);
  const soak = basis === "none" ? 0 : calls.reduce((sum, call) => sum + soakOf(call), 0);
  const ratio = basis !== "none" && soak > 0 ? replay / soak : null;
  const withinTolerance = ratio !== null && Math.abs(ratio - 1) <= tolerance;
  const notesPerBatch: N2Bars["notesPerBatch"] = {
    basis,
    replay,
    soak,
    ratio,
    passed: basis === "stored-counts" && withinTolerance,
    withinTolerance,
    emptyWhereStored:
      basis === "stored-counts"
        ? calls.filter((call) => call.valid === 0 && (stored?.[call.requestId] ?? 0) > 0).length
        : 0,
    perCall: calls.map((call) => ({
      requestId: call.requestId,
      replay: replayOf(call),
      soak: basis === "none" ? null : soakOf(call)
    }))
  };
  const invalidByClass: Record<ItemClass, number> = { chunk_ids: 0, schema: 0 };
  for (const call of calls) for (const item of call.invalid) invalidByClass[item.class] += 1;
  const inputs = { calls: calls.length, expected: options.expect, distinctRequests: distinct };
  const idsInBatch = { keptNotes, wrongIdItems, passed: wrongIdItems === 0 };
  const decodedUnderGrammar = {
    grammar,
    calls: calls.length,
    passed: calls.length > 0 && grammar === calls.length
  };
  const otherBarsHold =
    calls.length === options.expect &&
    distinct === calls.length &&
    noErrors &&
    decodedUnderGrammar.passed &&
    failedJobs === 0 &&
    idsInBatch.passed;
  const verdict: N2Bars["verdict"] = !otherBarsHold
    ? "failed"
    : basis !== "stored-counts"
      ? "pending_stored_counts"
      : notesPerBatch.passed
        ? "passed"
        : "failed";
  return {
    passed: verdict === "passed",
    verdict,
    inputs,
    noErrors,
    decodedUnderGrammar,
    failedJobs,
    partialRepairs: calls.filter((call) => call.status === "partial").length,
    idsInBatch,
    notesPerBatch,
    invalidByClass,
    groundingReadPending: true
  };
}

// --- the grounding sample ------------------------------------------------------------------------

/** The chunk texts a note prompt holds (`[<id>]` then the text), by id, cut at the next chunk. */
export function chunkTexts(prompt: string, chunkIds: readonly string[]): Record<string, string> {
  const starts = chunkIds
    .map((id) => ({ id, marker: `[${id}]\n` }))
    .map(({ id, marker }) => ({ id, at: prompt.indexOf(marker), length: marker.length }))
    .filter((entry) => entry.at >= 0)
    .toSorted((left, right) => left.at - right.at);
  return Object.fromEntries(
    starts.map((entry, index) => [
      entry.id,
      prompt.slice(entry.at + entry.length, starts[index + 1]?.at ?? prompt.length).trim()
    ])
  );
}

export interface SampleNote {
  requestId: string;
  title: string;
  ideaStatement: string;
  bodyMarkdown: string;
  evidence: Array<{ id: string; text: string }>;
  /**
   * `changed`: the same request's N1 answer did not keep this title (the narrowing changed it);
   * `same`: N1 kept it; `none`: the request has no N1 answer to compare with (a random batch).
   */
  versusN1: "changed" | "same" | "none";
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * Ten notes for the orchestrator to read against their chunks: the notes N1 did not keep first
 * (`changed`, only for requests N1 answered), then the notes of requests without an N1 answer (`none`:
 * not compared, so never labelled changed), then those N1 kept too, each group in a fixed hash order
 * so the pick is the same on every read.
 */
export function groundingSample(
  calls: ReadonlyArray<{ call: NoteCallLite; classified: ClassifiedCall }>,
  requests: ReadonlyMap<string, NoteRequestLite>,
  n1Titles: ReadonlyMap<string, ReadonlySet<string>>,
  size = 10
): SampleNote[] {
  const all: SampleNote[] = [];
  for (const { call, classified } of calls) {
    const request = requests.get(call.requestId);
    if (!request || classified.status === "error" || classified.status === "malformed") continue;
    const items = atomicNoteItems(call.output, new Set(request.callInputs.chunkIds));
    const texts = chunkTexts(request.prompt, request.callInputs.chunkIds);
    for (const note of items.valid)
      all.push({
        requestId: call.requestId,
        title: note.title,
        ideaStatement: note.ideaStatement,
        bodyMarkdown: note.bodyMarkdown,
        evidence: note.evidenceChunkIds.map((id) => ({
          id,
          text: (texts[id] ?? "").slice(0, 700)
        })),
        versusN1: !n1Titles.has(call.requestId)
          ? "none"
          : n1Titles.get(call.requestId)?.has(note.title)
            ? "same"
            : "changed"
      });
  }
  const order = (note: SampleNote) => hashOf(`${note.requestId}\u0000${note.title}`);
  const byHash = (left: SampleNote, right: SampleNote) => order(left).localeCompare(order(right));
  return (["changed", "none", "same"] as const)
    .flatMap((kind) => all.filter((note) => note.versusN1 === kind).toSorted(byHash))
    .slice(0, size);
}

const versusLabel = {
  changed: ", changed",
  same: ", kept by N1 too",
  none: ", no N1 answer"
} as const;

export function sampleMarkdown(sample: readonly SampleNote[]): string {
  const count = (kind: SampleNote["versusN1"]) =>
    sample.filter((note) => note.versusN1 === kind).length;
  return [
    "# R7 N2: notes to read for grounding",
    "",
    "Read each note against its chunk text: does the note say what the chunks support?",
    `Of these ${sample.length}: ${count("changed")} changed against N1's answer for the same batch, ` +
      `${count("none")} from batches N1 did not run (not compared), ${count("same")} kept by N1 too.`,
    ...sample.flatMap((note, index) => [
      "",
      `## ${index + 1}. ${note.title} (${note.requestId}${versusLabel[note.versusN1]})`,
      "",
      `Idea: ${note.ideaStatement}`,
      "",
      note.bodyMarkdown,
      "",
      ...note.evidence.flatMap((chunk) => [
        `Chunk ${chunk.id}:`,
        "",
        `> ${chunk.text.replace(/\n/gu, "\n> ")}`,
        ""
      ])
    ])
  ].join("\n");
}

// --- the run folders -----------------------------------------------------------------------------

async function readNdjson(path: string): Promise<NoteCallLite[]> {
  const byKey = new Map<string, NoteCallLite>();
  for (const line of (await readFile(path, "utf8")).split("\n")) {
    if (line.trim() === "") continue;
    const record = JSON.parse(line) as NoteCallLite & { key?: string };
    byKey.set(record.key ?? record.requestId, record);
  }
  return [...byKey.values()];
}

async function readRequests(directory: string): Promise<Map<string, NoteRequestLite>> {
  const requests = new Map<string, NoteRequestLite>();
  for (const name of (await readdir(directory)).toSorted()) {
    if (!name.endsWith(".json") || name === "index.json" || name.endsWith(".vectors.json"))
      continue;
    const request = JSON.parse(await readFile(join(directory, name), "utf8")) as NoteRequestLite;
    if (Array.isArray(request.callInputs?.chunkIds)) requests.set(request.id, request);
  }
  return requests;
}

function classifyArm(
  calls: readonly NoteCallLite[],
  requests: ReadonlyMap<string, NoteRequestLite>
): Array<{ call: NoteCallLite; classified: ClassifiedCall }> {
  return calls.map((call) => {
    const request = requests.get(call.requestId);
    if (!request) throw new Error(`No request file for ${call.requestId}.`);
    return { call, classified: classifyCall(call, request) };
  });
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      requests: { type: "string" },
      n1: { type: "string" },
      n2: { type: "string" },
      "stored-counts": { type: "string" },
      expect: { type: "string" },
      sample: { type: "string" },
      out: { type: "string" }
    }
  });
  if (!values.requests || !values.out || (!values.n1 && !values.n2))
    throw new Error(
      "Usage: notes-replay-report.ts --requests <notes inputs> [--n1 <arm folder>] [--n2 <arm folder> " +
        "[--stored-counts <json>] [--expect 30] [--sample <md>]] --out <file>"
    );
  const requests = await readRequests(resolve(values.requests));
  const report: Record<string, unknown> = { createdAt: new Date().toISOString() };
  const n1Titles = new Map<string, Set<string>>();
  if (values.n1) {
    const arm = classifyArm(await readNdjson(join(resolve(values.n1), "calls.ndjson")), requests);
    // Only an N1 answer that reproduces the soak's and was read is a baseline to compare with.
    for (const { classified } of arm)
      if (isBaseline(classified)) {
        const titles = n1Titles.get(classified.requestId) ?? new Set<string>();
        for (const title of classified.keptTitles) titles.add(title);
        n1Titles.set(classified.requestId, titles);
      }
    report.n1 = {
      ...n1Report(arm.map((entry) => entry.classified)),
      perCall: arm.map((entry) => ({
        requestId: entry.classified.requestId,
        status: entry.classified.status,
        fidelity: entry.classified.fidelity,
        outputTokensMatch: entry.classified.outputTokensMatch,
        kept: entry.classified.valid,
        invalid: entry.classified.invalid.map((item) => ({
          class: item.class,
          problems: item.problems
        }))
      }))
    };
  }
  if (values.n2) {
    const arm = classifyArm(await readNdjson(join(resolve(values.n2), "calls.ndjson")), requests);
    const storedCounts = values["stored-counts"]
      ? (JSON.parse(await readFile(resolve(values["stored-counts"]), "utf8")) as Record<
          string,
          number
        >)
      : undefined;
    report.n2 = n2Bars(
      arm.map((entry) => entry.classified),
      { expect: Number(values.expect ?? 30), storedCounts }
    );
    if (values.sample)
      await writeFile(
        resolve(values.sample),
        `${sampleMarkdown(groundingSample(arm, requests, n1Titles))}\n`
      );
  }
  await writeFile(resolve(values.out), `${JSON.stringify(report, null, 2)}\n`);
  console.info(JSON.stringify(report, null, 2));
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[notes-replay-report] ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
