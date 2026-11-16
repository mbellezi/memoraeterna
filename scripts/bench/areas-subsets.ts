/**
 * The I6/I7 inputs of the Areas replay (SOAK24B repair R1): two 40-topic subsets of one recorded
 * `topic.areas` prompt (odd and even aliases, re-aliased T1..T40, `areasSubsetBodies`), written as a
 * cassette of two entries with no recorded answer, so `writer-replay.ts` replays them beside the
 * recording they come from (`--cassette <recording> --cassette <out> --contracts areas`).
 *
 *   npx tsx scripts/bench/areas-subsets.ts --cassette .cache/golden/cassettes/corpus-f2 \
 *     --key bb1e3fe9 --out .cache/f5/repairs/replay-inputs/areas-subsets
 *
 * Reads the recording only; refuses an `--out` that exists.
 */
import { createHash } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { areasSubsetBodies } from "./contracts/areas.ts";
import { composeInput, readCassette, splitLanguagePrefix } from "./replay-cassette.ts";

export interface SubsetEntry {
  name: "odd" | "even";
  key: string;
  file: string;
  entry: Record<string, unknown>;
}

/** The cassette entries of the two subsets of the recorded call whose key starts with `keyPrefix`. */
export async function subsetEntries(cassette: string, keyPrefix: string): Promise<SubsetEntry[]> {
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
  return subsets.map(({ name, body }) => {
    const input = composeInput(body, split.language);
    const key = createHash("sha256").update(`areas-subset:${name}:${input}`).digest("hex");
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
          input,
          parameters: source.parameters,
          instruction: null,
          model: { providerId: source.providerId, modelId: source.modelId, runtime: "remote" },
          derivedFrom: { key: source.key, subset: name }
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
  });
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      cassette: { type: "string" },
      key: { type: "string" },
      out: { type: "string" }
    }
  });
  if (!values.cassette || !values.key || !values.out)
    throw new Error("Usage: areas-subsets.ts --cassette <dir> --key <prefix> --out <dir>");
  const out = resolve(values.out);
  if (await stat(out).then(() => true, () => false)) throw new Error(`${out} exists.`);
  const entries = await subsetEntries(resolve(values.cassette), values.key);
  await mkdir(out, { recursive: true });
  const manifest = { format: "memora-ai-cassette", version: 1, createdAt: new Date().toISOString() };
  await writeFile(join(out, "cassette.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const { file, entry, name, key } of entries) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), `${JSON.stringify(entry, null, 2)}\n`);
    console.info(`${name}: ${key}`);
  }
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(`[areas-subsets] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
