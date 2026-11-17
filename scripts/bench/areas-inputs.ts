/**
 * The inputs of the Areas replay (SOAK24B repair R1) as cassettes `writer-replay.ts` reads beside the
 * recording (`--cassette <recording> --cassette <out> --contracts areas`). Each entry holds a first
 * Areas prompt and no recorded answer.
 *
 * - `subsets` (I6/I7): two 40-topic subsets of one recorded `topic.areas` prompt (odd and even
 *   aliases, re-aliased T1..T40, `areasSubsetBodies`);
 * - `requests` (I1/I2): the frozen request files of card R0's `areas` export. A pinned Area's kept
 *   children are not in the prompt, so their counts go to `kept.json` beside the cassette; the
 *   replay reads it through `MEMORA_REPLAY_AREAS_KEPT=<out>/kept.json` (`contracts/areas.ts`).
 *
 *   npx tsx scripts/bench/areas-inputs.ts subsets --cassette .cache/golden/cassettes/corpus-f2 \
 *     --key bb1e3fe9 --out .cache/f5/repairs/R1-replay/inputs/subsets
 *   npx tsx scripts/bench/areas-inputs.ts requests --requests .cache/f5/repairs/replay-inputs/areas \
 *     --out .cache/f5/repairs/R1-replay/inputs/clone
 *
 * Reads its sources only; refuses an `--out` that exists.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { areasSubsetBodies } from "./contracts/areas.ts";
import { composeInput, readCassette, splitLanguagePrefix } from "./replay-cassette.ts";

export interface InputEntry {
  name: string;
  key: string;
  file: string;
  entry: Record<string, unknown>;
  /** Children each pinned Area keeps, by alias (only for an entry whose Areas keep some). */
  kept?: Record<string, number>;
}

interface EntrySource {
  input: string;
  parameters: Record<string, unknown>;
  providerId: string;
  modelId: string;
  recordedAt: string;
  derivedFrom: Record<string, unknown>;
}

function cassetteEntry(name: string, keySeed: string, source: EntrySource): InputEntry {
  const key = createHash("sha256").update(`${keySeed}:${source.input}`).digest("hex");
  return {
    name,
    key,
    file: join("entries", key.slice(0, 2), `${key}.json`),
    entry: {
      format: "memora-ai-cassette-entry",
      version: 1,
      key,
      taskType: "structured-output",
      request: {
        input: source.input,
        parameters: source.parameters,
        instruction: null,
        // The harness reads the remote recordings only; these stand beside one.
        model: { providerId: source.providerId, modelId: source.modelId, runtime: "remote" },
        derivedFrom: source.derivedFrom
      },
      responses: [
        {
          output: "",
          providerId: source.providerId,
          modelId: source.modelId,
          runtime: "remote",
          durationMs: 0,
          recordedAt: source.recordedAt
        }
      ]
    }
  };
}

/** The entries of the two subsets of the recorded call whose key starts with `keyPrefix`. */
export async function subsetEntries(cassette: string, keyPrefix: string): Promise<InputEntry[]> {
  const calls = await readCassette(cassette, {
    taskTypes: new Set(["structured-output"]),
    runtime: "remote"
  });
  const matches = calls.filter((call) => call.key.startsWith(keyPrefix));
  if (matches.length !== 1)
    throw new Error(`${matches.length} recorded calls have a key starting with ${keyPrefix}.`);
  const source = matches[0]!;
  const split = splitLanguagePrefix(source.input);
  if (!split) throw new Error(`${source.key} has no output-language instruction.`);
  const subsets = areasSubsetBodies(split.body, split.language);
  if (!subsets)
    throw new Error(`${source.key} is not a first Areas prompt with 80 topics or more.`);
  return subsets.map(({ name, body }) =>
    cassetteEntry(name, `areas-subset:${name}`, {
      input: composeInput(body, split.language),
      parameters: source.parameters,
      providerId: source.providerId,
      modelId: source.modelId,
      recordedAt: source.recordedAt,
      derivedFrom: { key: source.key, subset: name }
    })
  );
}

/** What this script reads of an R0 request file (`scripts/bench/clone-replay/request.ts`). */
const areasRequestSchema = z.object({
  version: z.literal(1),
  kind: z.literal("areas"),
  id: z.string().min(1),
  contract: z.literal("topic_areas"),
  language: z.string().min(1),
  prompt: z.string().min(1),
  input: z.string().min(1),
  parameters: z.record(z.string(), z.unknown()),
  callInputs: z.object({
    input: z.object({
      fixed: z.array(z.object({ alias: z.string(), kept: z.array(z.unknown()) }))
    })
  })
});

/** The entries of R0's `areas` request files (I1, I2), in file-name order. */
export async function requestEntries(directory: string): Promise<InputEntry[]> {
  // Request files only: `i1.vectors.json` and `index.json` sit beside them.
  const files = (await readdir(directory))
    .filter((file) => /^[A-Za-z0-9_-]+\.json$/u.test(file) && file !== "index.json")
    .sort();
  const entries: InputEntry[] = [];
  for (const file of files) {
    const parsed = areasRequestSchema.safeParse(
      JSON.parse(await readFile(join(directory, file), "utf8"))
    );
    if (!parsed.success) continue;
    const request = parsed.data;
    if (composeInput(request.prompt, request.language) !== request.input)
      throw new Error(`${file}: its input is not its prompt in ${request.language}.`);
    const kept = Object.fromEntries(
      request.callInputs.input.fixed.map((area) => [area.alias, area.kept.length])
    );
    entries.push({
      ...cassetteEntry(request.id, `areas-request:${request.id}`, {
        input: request.input,
        parameters: request.parameters,
        providerId: "clone-export",
        modelId: "soak24b",
        recordedAt: new Date(0).toISOString(),
        derivedFrom: { request: file }
      }),
      ...(Object.keys(kept).length > 0 ? { kept } : {})
    });
  }
  if (entries.length === 0) throw new Error(`${directory} holds no areas request file.`);
  return entries;
}

/** Writes the entries as a cassette folder, and `kept.json` when some entry's Areas keep children. */
export async function writeInputCassette(out: string, entries: readonly InputEntry[]) {
  await mkdir(out, { recursive: true });
  const manifest = {
    format: "memora-ai-cassette",
    version: 1,
    createdAt: new Date().toISOString()
  };
  await writeFile(join(out, "cassette.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const { file, entry } of entries) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), `${JSON.stringify(entry, null, 2)}\n`);
  }
  const kept = Object.fromEntries(
    entries.flatMap((entry) => (entry.kept ? [[entry.key, entry.kept] as const] : []))
  );
  if (Object.keys(kept).length > 0)
    await writeFile(join(out, "kept.json"), `${JSON.stringify(kept, null, 2)}\n`);
}

const usage =
  "Usage: areas-inputs.ts subsets --cassette <dir> --key <prefix> --out <dir>\n" +
  "       areas-inputs.ts requests --requests <dir> --out <dir>";

async function main(argv: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      cassette: { type: "string" },
      key: { type: "string" },
      requests: { type: "string" },
      out: { type: "string" }
    }
  });
  const [mode] = positionals;
  if (!values.out) throw new Error(usage);
  const out = resolve(values.out);
  if (
    await stat(out).then(
      () => true,
      () => false
    )
  )
    throw new Error(`${out} exists.`);
  let entries: InputEntry[];
  if (mode === "subsets" && values.cassette && values.key)
    entries = await subsetEntries(resolve(values.cassette), values.key);
  else if (mode === "requests" && values.requests)
    entries = await requestEntries(resolve(values.requests));
  else throw new Error(usage);
  await writeInputCassette(out, entries);
  for (const { name, key, kept } of entries)
    console.info(`${name}: ${key}${kept ? ` kept ${JSON.stringify(kept)}` : ""}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(`[areas-inputs] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
