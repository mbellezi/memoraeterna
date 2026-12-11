/**
 * The import lab's fetch step: the only container with a network. Downloads every manifest entry
 * (or `--only id,id`) into the corpus as `<id>.<format>`, checks the first bytes and the pinned
 * sha256, and writes `fetch-report.json` to the output folder. It never writes the manifest:
 * `lab.mjs pin` copies hashes and sizes from the report on the host.
 *
 *   node fetch.mjs [--only id,id] [--max-mib 40] [--timeout-sec 180]
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createPacer, downloadEntry, labUserAgent } from "./fetch-core.ts";
import { corpusFileName, parseLabManifest } from "./manifest.ts";

const lab = { manifest: "/lab/manifest.json", corpus: "/lab/corpus", out: "/lab/out" };
const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const only = value("--only") ? new Set(value("--only")!.split(",").filter(Boolean)) : null;
const maxBytes = Math.round(Number(value("--max-mib") ?? 40) * 1024 * 1024);
const timeoutMs = Math.round(Number(value("--timeout-sec") ?? 180) * 1000);
if (!(maxBytes > 0) || !(timeoutMs > 0)) {
  console.error("--max-mib and --timeout-sec take positive numbers.");
  process.exit(2);
}

const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
const entries = manifest.entries.filter((entry) => !only || only.has(entry.id));
const pace = createPacer();
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

interface FetchRow {
  id: string;
  url: string;
  status: string;
  finalUrl: string | null;
  httpStatus: number | null;
  contentType: string | null;
  bytes: number | null;
  sha256: string | null;
  seconds: number;
  error?: string;
}

const rows: FetchRow[] = [];
for (const [index, entry] of entries.entries()) {
  const started = performance.now();
  const path = join(lab.corpus, corpusFileName(entry));
  process.stdout.write(`[${index + 1}/${entries.length}] ${entry.id} ... `);
  const row: FetchRow = {
    id: entry.id,
    url: entry.url,
    status: "error",
    finalUrl: null,
    httpStatus: null,
    contentType: null,
    bytes: null,
    sha256: null,
    seconds: 0
  };
  const existing = existsSync(path) ? new Uint8Array(await readFile(path)) : null;
  if (existing && (!entry.sha256 || entry.sha256 === sha256(existing))) {
    Object.assign(row, { status: "present", bytes: existing.byteLength, sha256: sha256(existing) });
  } else {
    const result = await downloadEntry(entry, {
      fetcher: (url, init) => fetch(url, init),
      resolve: async (hostname) =>
        (await lookup(hostname, { all: true, verbatim: true })).map((item) => item.address),
      pace,
      limits: { maxBytes, timeoutMs, maxRedirects: 5 }
    });
    Object.assign(row, {
      status: result.status,
      finalUrl: result.finalUrl,
      httpStatus: result.httpStatus,
      contentType: result.contentType,
      ...(result.error ? { error: result.error } : {})
    });
    if (result.bytes) {
      const hash = sha256(result.bytes);
      Object.assign(row, { bytes: result.bytes.byteLength, sha256: hash });
      if (entry.sha256 && entry.sha256 !== hash) {
        row.status = "sha-mismatch";
        row.error = `downloaded ${hash}, pinned ${entry.sha256}; not kept`;
      } else {
        const partial = `${path}.part`;
        await writeFile(partial, result.bytes);
        await rename(partial, path);
      }
    }
  }
  row.seconds = Number(((performance.now() - started) / 1000).toFixed(1));
  rows.push(row);
  console.log(
    `${row.status}${row.bytes ? ` (${row.bytes} bytes)` : ""}${row.error ? `: ${row.error}` : ""}`
  );
}

// Rows of entries not fetched this time stay from the previous report.
const reportPath = join(lab.out, "fetch-report.json");
const previous = existsSync(reportPath)
  ? ((JSON.parse(await readFile(reportPath, "utf8")) as { rows?: FetchRow[] }).rows ?? [])
  : [];
const fetched = new Set(rows.map((row) => row.id));
const merged = [...previous.filter((row) => !fetched.has(row.id)), ...rows].sort((left, right) =>
  left.id.localeCompare(right.id)
);
await writeFile(
  reportPath,
  `${JSON.stringify({ fetchedAt: new Date().toISOString(), userAgent: labUserAgent, rows: merged }, null, 2)}\n`
);
const failures = rows.filter((row) => !["downloaded", "present"].includes(row.status)).length;
console.log(
  `\n${rows.length} entr${rows.length === 1 ? "y" : "ies"}; ${failures} not kept. Report: out/fetch-report.json`
);
process.exitCode = failures ? 1 : 0;
