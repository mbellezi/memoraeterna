/**
 * The soak's stored note counts for the note replay's bar (SOAK24B repair R7, N2 `notesPerBatch`):
 * how many notes the soak kept for each exported note batch. R0's request files do not carry them,
 * so this reads them from an APFS copy of the kept clone through R0's read-only session (a scratch
 * PostgreSQL, no model, no lock; it refuses while a Memora Electron runs).
 *
 * A batch is one document's note call, so its stored count is the notes created from its source item
 * (`created_from_source_item_id`, every status) [I: a later supersession or removal would lower the
 * count the call produced; the soak's note runs ended before any]. The output maps a request id to
 * the count, which `notes-replay-report.ts` reads with `--stored-counts`.
 *
 *   npx tsx scripts/bench/notes-stored-counts.ts --requests <inputs>/notes --out stored-counts.json \
 *     [--clone <clone folder>] [--data-root <.cache>]
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { defaultCloneName, withCloneSession } from "./clone-replay/session.ts";

/** The part of a clone-replay request file this script reads. */
export interface NoteSourceRequest {
  id: string;
  callInputs?: { sourceItemId?: string } | null;
}

export const storedNoteCountsSql = `select created_from_source_item_id::text as id, count(*)::int as notes
     from atomic_notes where created_from_source_item_id = any($1::uuid[]) group by 1`;

/** Request id to stored count: a source with no row stored no note (0); a request without a source is left out. */
export function storedCountsByRequest(
  requests: readonly NoteSourceRequest[],
  rows: ReadonlyArray<{ id: string; notes: number }>
): Record<string, number> {
  const bySource = new Map(rows.map((row) => [row.id, row.notes]));
  const counts: Record<string, number> = {};
  for (const request of requests) {
    const source = request.callInputs?.sourceItemId;
    if (typeof source === "string" && source.length > 0)
      counts[request.id] = bySource.get(source) ?? 0;
  }
  return counts;
}

export async function readNoteRequests(folder: string): Promise<NoteSourceRequest[]> {
  const requests: NoteSourceRequest[] = [];
  for (const name of (await readdir(folder)).sort()) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    requests.push(JSON.parse(await readFile(join(folder, name), "utf8")) as NoteSourceRequest);
  }
  return requests;
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      requests: { type: "string" },
      out: { type: "string" },
      clone: { type: "string" },
      "data-root": { type: "string" }
    },
    strict: true
  });
  if (!values.requests || !values.out)
    throw new Error(
      "usage: notes-stored-counts.ts --requests <inputs>/notes --out <file> [--clone <dir>] [--data-root <.cache>]"
    );
  const dataRoot = resolve(values["data-root"] ?? join(process.cwd(), ".cache"));
  const clone = resolve(values.clone ?? join(dataRoot, "f4", "scratch", defaultCloneName));
  const requests = await readNoteRequests(resolve(values.requests));
  const sources = [
    ...new Set(requests.flatMap((request) => request.callInputs?.sourceItemId ?? []))
  ];
  const rows = await withCloneSession(
    { dataRoot, clone },
    async (session) =>
      (await session.pool.query<{ id: string; notes: number }>(storedNoteCountsSql, [sources])).rows
  );
  const counts = storedCountsByRequest(requests, rows);
  await writeFile(resolve(values.out), `${JSON.stringify(counts, null, 2)}\n`);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  console.info(
    `[notes-stored-counts] ${Object.keys(counts).length} of ${requests.length} requests, ${total} stored notes -> ${values.out}`
  );
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[notes-stored-counts] ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
