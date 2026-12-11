/**
 * The import lab's run step, inside the container (network none). For every selected corpus file:
 * convert through ConversionRouter with a DoclingClient and nothing else (no crop keeper, formula
 * reader or figure describer), cached by file hash, then detect divisions exactly as the desktop
 * app's ingestion service does. Each document runs in its own child process so a crash, a hang or
 * an out-of-memory in one never stops the run.
 *
 *   node run.mjs [--only id,id | --filter text] [--max-pages 150] [--timeout-min 15]
 *   node run.mjs --one <id> ...                          (child: one document)
 *   node run.mjs --host-convert <pdf> --python <bin> --artifacts <dir> --sidecar <py>
 *                --work <dir> --output <md>              (parity check on the host, trusted file)
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  ConversionRouter,
  DoclingClient,
  detectDocumentStructure,
  readPdfPageCount,
  type MarkdownConversionResult
} from "@app/conversion";
import { defaultImportConfig } from "@app/domain";

import { createSnapshot, validateDetection } from "./detection-report.ts";
import { corpusFileName, parseLabManifest, type LabEntry } from "./manifest.ts";
import { readNativeNavigation } from "./native-nav.ts";

const lab = {
  manifest: "/lab/manifest.json",
  corpus: "/lab/corpus",
  out: "/lab/out",
  cache: "/lab/cache/conversions",
  bundle: "/lab/bundle",
  sidecar: "/lab/sidecar/docling_sidecar.py",
  python: "/opt/docling/bin/python3.13",
  artifacts: "/opt/docling/artifacts",
  pipFreeze: "/opt/docling/pip-freeze.txt",
  home: "/tmp/lab-home",
  tmp: "/tmp/conversion"
};
const cacheVersion = 1;
const resultMarker = "LAB-RESULT ";

interface Options {
  only: Set<string> | null;
  filter: string | null;
  maxPages: number;
  timeoutMinutes: number;
}

export interface RunRow {
  id: string;
  kind: string;
  format: string;
  status:
    | "ok"
    | "invalid"
    | "empty"
    | "missing"
    | "hash-mismatch"
    | "refused-format"
    | "refused-pages"
    | "timeout"
    | "error";
  seconds: number;
  conversionSeconds: number | null;
  cached: boolean | null;
  pages: number | null;
  markdownLength: number | null;
  divisions: number | null;
  processable: number | null;
  issues: string[];
  error?: string;
}

const args = process.argv.slice(2);
const value = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const options: Options = {
  only: value("--only") ? new Set(value("--only")!.split(",").filter(Boolean)) : null,
  filter: value("--filter")?.toLocaleLowerCase() ?? null,
  maxPages: positive(value("--max-pages"), 150),
  timeoutMinutes: positive(value("--timeout-min"), 15)
};

function positive(text: string | undefined, fallback: number): number {
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function doclingClient(paths: {
  python: string;
  artifacts: string;
  sidecar: string;
  home: string;
  tmp: string;
  timeoutMs: number;
}): DoclingClient {
  const { docling } = defaultImportConfig;
  return new DoclingClient({
    executablePath: paths.python,
    sidecarScriptPath: paths.sidecar,
    timeoutMs: paths.timeoutMs,
    maxOutputBytes: docling.maxOutputBytes,
    conversionOptions: { maxPages: docling.maxPages },
    // The environment the desktop app gives the sidecar (ingestion-service resolveDoclingRuntime).
    env: {
      PATH: join(paths.python, ".."),
      HOME: paths.home,
      TMPDIR: paths.tmp,
      LANG: "en_US.UTF-8",
      DOCLING_ARTIFACTS_PATH: paths.artifacts,
      DOCLING_NUM_THREADS: String(docling.numThreads),
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      HF_HUB_DISABLE_TELEMETRY: "1",
      HTTP_PROXY: "http://127.0.0.1:9",
      HTTPS_PROXY: "http://127.0.0.1:9",
      ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: ""
    }
  });
}

/** The plain conversion the app would give the file: Docling only, sanitized by the router. */
async function convert(
  client: DoclingClient,
  path: string,
  fileName: string,
  mimeType: string,
  data: Uint8Array
): Promise<MarkdownConversionResult> {
  const router = new ConversionRouter({
    doclingClient: client,
    materializeForDocling: async (input) => ({
      path: input.sourcePath!,
      cleanup: async () => undefined
    })
  });
  return router.convert({ data, sourcePath: path, fileName, mimeType, profile: "standard" });
}

const mimeTypes = { pdf: "application/pdf", epub: "application/epub+zip" } as const;

async function hostConvert() {
  const input = value("--host-convert")!;
  const work = value("--work")!;
  await mkdir(join(work, "home"), { recursive: true });
  await mkdir(join(work, "tmp"), { recursive: true });
  const client = doclingClient({
    python: value("--python")!,
    artifacts: value("--artifacts")!,
    sidecar: value("--sidecar")!,
    home: join(work, "home"),
    tmp: join(work, "tmp"),
    timeoutMs: options.timeoutMinutes * 60_000
  });
  const started = performance.now();
  const result = await convert(
    client,
    input,
    "selftest-paper.pdf",
    mimeTypes.pdf,
    new Uint8Array()
  );
  await writeFile(value("--output")!, result.markdown);
  console.log(
    `Host conversion: ${((performance.now() - started) / 1000).toFixed(1)} s, ${result.markdown.length} characters.`
  );
}

async function readEntries(): Promise<LabEntry[]> {
  const manifest = parseLabManifest(JSON.parse(await readFile(lab.manifest, "utf8")));
  return manifest.entries.filter(
    (entry) =>
      (!options.only || options.only.has(entry.id)) &&
      (!options.filter ||
        entry.id.toLocaleLowerCase().includes(options.filter) ||
        entry.title.toLocaleLowerCase().includes(options.filter))
  );
}

async function runAll(): Promise<number> {
  const entries = await readEntries();
  const unknown = options.only
    ? [...options.only].filter((id) => !entries.some((entry) => entry.id === id))
    : [];
  if (unknown.length) {
    console.error(`Not in the manifest: ${unknown.join(", ")}`);
    return 2;
  }
  const buildInfo = await readFile(join(lab.bundle, "build-info.json"), "utf8")
    .then((text) => JSON.parse(text) as Record<string, unknown>)
    .catch(() => null);
  const rows: RunRow[] = [];
  const started = performance.now();
  for (const [index, entry] of entries.entries()) {
    process.stdout.write(`[${index + 1}/${entries.length}] ${entry.id} ... `);
    const row = await runChild(entry);
    rows.push(row);
    console.log(
      `${row.status} (${row.seconds.toFixed(1)} s${row.cached ? ", cached" : ""}` +
        `${row.divisions !== null ? `, ${row.divisions} divisions` : ""}` +
        `${row.issues.length ? `, ${row.issues.length} issues` : ""}${row.error ? `: ${row.error}` : ""})`
    );
  }
  const counts = rows.reduce<Record<string, number>>((total, row) => {
    total[row.status] = (total[row.status] ?? 0) + 1;
    return total;
  }, {});
  await writeFile(
    join(lab.out, "run-report.json"),
    `${JSON.stringify(
      {
        finishedAt: new Date().toISOString(),
        seconds: Number(((performance.now() - started) / 1000).toFixed(1)),
        bundle: buildInfo,
        limits: { maxPages: options.maxPages, timeoutMinutes: options.timeoutMinutes },
        counts,
        rows
      },
      null,
      2
    )}\n`
  );
  console.log(
    `\n${rows.length} file(s): ${Object.entries(counts)
      .map(([status, count]) => `${count} ${status}`)
      .join(", ")}. Report: out/run-report.json`
  );
  return 0;
}

async function runChild(entry: LabEntry): Promise<RunRow> {
  const started = performance.now();
  await rm(join(lab.out, entry.id), { recursive: true, force: true });
  const base: RunRow = {
    id: entry.id,
    kind: entry.kind,
    format: entry.format,
    status: "error",
    seconds: 0,
    conversionSeconds: null,
    cached: null,
    pages: null,
    markdownLength: null,
    divisions: null,
    processable: null,
    issues: []
  };
  const child = spawn(
    process.execPath,
    [
      "--max-old-space-size=3072",
      join(lab.bundle, "run.mjs"),
      "--one",
      entry.id,
      "--max-pages",
      String(options.maxPages),
      "--timeout-min",
      String(options.timeoutMinutes)
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout = `${stdout}${chunk}`.slice(-1024 * 1024);
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = `${stderr}${chunk}`.slice(-8 * 1024);
  });
  let timedOut = false;
  // Docling has the per-file limit; detection gets two more minutes before the child is killed.
  const timer = setTimeout(
    () => {
      timedOut = true;
      child.kill("SIGKILL");
    },
    (options.timeoutMinutes + 2) * 60_000
  );
  const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  clearTimeout(timer);
  const seconds = (performance.now() - started) / 1000;
  const line = stdout
    .split("\n")
    .reverse()
    .find((candidate) => candidate.startsWith(resultMarker));
  if (line) return { ...(JSON.parse(line.slice(resultMarker.length)) as RunRow), seconds };
  return {
    ...base,
    seconds,
    status: timedOut ? "timeout" : "error",
    error: timedOut
      ? "killed after the per-file limit"
      : `child exited ${String(code)}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`
  };
}

async function runOne(id: string) {
  const started = performance.now();
  const entry = (await readEntries()).find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`Unknown entry ${id}`);
  const row: RunRow = {
    id,
    kind: entry.kind,
    format: entry.format,
    status: "error",
    seconds: 0,
    conversionSeconds: null,
    cached: null,
    pages: null,
    markdownLength: null,
    divisions: null,
    processable: null,
    issues: []
  };
  const outDir = join(lab.out, id);
  const finish = async (meta: Record<string, unknown> = {}) => {
    row.seconds = Number(((performance.now() - started) / 1000).toFixed(1));
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "meta.json"), `${JSON.stringify({ ...row, ...meta }, null, 2)}\n`);
    process.stdout.write(`\n${resultMarker}${JSON.stringify(row)}\n`);
  };
  try {
    const fileName = corpusFileName(entry);
    const path = join(lab.corpus, fileName);
    if (!existsSync(path)) {
      row.status = "missing";
      return await finish();
    }
    const bytes = new Uint8Array(await readFile(path));
    const fileHash = createHash("sha256").update(bytes).digest("hex");
    if (entry.sha256 && entry.sha256 !== fileHash) {
      row.status = "hash-mismatch";
      row.error = `corpus file ${fileHash} differs from the pinned ${entry.sha256}`;
      return await finish();
    }
    const magic = Buffer.from(bytes.subarray(0, 5)).toString("latin1");
    if (entry.format === "pdf" ? magic !== "%PDF-" : !magic.startsWith("PK")) {
      row.status = "refused-format";
      row.error = `first bytes do not look like ${entry.format}`;
      return await finish();
    }
    // The navigation as authored, read without the detector; a failure is recorded in the file.
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "native-nav.json"),
      `${JSON.stringify(await readNativeNavigation(entry.format, bytes), null, 2)}\n`
    );
    if (entry.format === "pdf") {
      row.pages = await readPdfPageCount(path);
      if (row.pages > options.maxPages) {
        row.status = "refused-pages";
        row.error = `${row.pages} pages; the lab converts at most ${options.maxPages}`;
        return await finish();
      }
    }

    const mimeType = mimeTypes[entry.format];
    // As the app: a PDF's bytes are not read for conversion or detection, an EPUB's are.
    const data = entry.format === "pdf" ? new Uint8Array() : bytes;
    const { conversion, seconds, cached } = await cachedConversion(fileHash, async () => {
      await mkdir(join(lab.home, "docling-home"), { recursive: true });
      await mkdir(lab.tmp, { recursive: true });
      const client = doclingClient({
        python: lab.python,
        artifacts: lab.artifacts,
        sidecar: lab.sidecar,
        home: join(lab.home, "docling-home"),
        tmp: lab.tmp,
        timeoutMs: options.timeoutMinutes * 60_000
      });
      return convert(client, path, fileName, mimeType, data);
    });
    row.conversionSeconds = seconds;
    row.cached = cached;
    row.markdownLength = conversion.markdown.length;
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "source.md"), conversion.markdown);
    // Block types and pages by Markdown offset, for the digest's heading list.
    await writeFile(
      join(outDir, "blocks.json"),
      `${JSON.stringify(
        conversion.blocks.map(({ type, page, markdownStart, markdownEnd }) => ({
          type,
          page: page ?? null,
          markdownStart,
          markdownEnd
        }))
      )}\n`
    );
    const conversionMeta = {
      engine: conversion.engine,
      engineVersion: conversion.engineVersion,
      warnings: conversion.warnings,
      quality: conversion.quality,
      conversionStatus: conversion.status
    };
    if (!conversion.markdown.trim()) {
      // The app refuses an empty conversion (errors.conversion.emptyResult).
      row.status = "empty";
      return await finish(conversionMeta);
    }

    // Exactly as IngestionService.preparedStructure calls it.
    const detection = await detectDocumentStructure({
      data,
      sourcePath: path,
      fileName,
      mimeType,
      conversion,
      documentKind: entry.kind
    });
    const issues = validateDetection(detection, conversion.markdown.length);
    const snapshot = createSnapshot(fileHash, conversion, detection, issues);
    await writeFile(join(outDir, "structure.json"), `${JSON.stringify(snapshot, null, 2)}\n`);
    row.status = issues.length ? "invalid" : "ok";
    row.issues = issues;
    row.divisions = detection.divisions.length;
    row.processable = detection.divisions.filter((division) => division.isProcessable).length;
    row.pages ??= snapshot.pageCount;
    await finish({
      ...conversionMeta,
      pageCount: snapshot.pageCount,
      outlineCount: snapshot.outlineCount,
      navigationKind: snapshot.navigationKind,
      detectorVersion: detection.detectorVersion,
      detectionWarnings: detection.warnings
    });
  } catch (error) {
    row.status = "error";
    row.error = error instanceof Error ? error.message : String(error);
    await finish();
  }
}

/**
 * The conversion from the cache when the same file was converted with the same sidecar script, the
 * same Python packages and the same Docling options; otherwise converted now and stored.
 */
async function cachedConversion(
  fileHash: string,
  run: () => Promise<MarkdownConversionResult>
): Promise<{ conversion: MarkdownConversionResult; seconds: number; cached: boolean }> {
  const sidecar = await readFile(lab.sidecar);
  const freeze = await readFile(lab.pipFreeze).catch(() => Buffer.from(""));
  const params = {
    cacheVersion,
    sidecarSha256: createHash("sha256").update(sidecar).digest("hex"),
    pythonPackagesSha256: createHash("sha256").update(freeze).digest("hex"),
    maxPages: defaultImportConfig.docling.maxPages,
    profile: "standard"
  };
  const key = createHash("sha256").update(JSON.stringify(params)).digest("hex").slice(0, 16);
  const path = join(lab.cache, `${fileHash}-${key}.json`);
  const cached = await readFile(path, "utf8")
    .then(
      (text) =>
        JSON.parse(text) as {
          cacheVersion: number;
          fileHash: string;
          seconds: number;
          conversion: MarkdownConversionResult;
        }
    )
    .catch(() => null);
  if (cached?.cacheVersion === cacheVersion && cached.fileHash === fileHash)
    return { conversion: cached.conversion, seconds: cached.seconds, cached: true };
  const started = performance.now();
  const result = await run();
  const seconds = Number(((performance.now() - started) / 1000).toFixed(1));
  // The raw Docling document is large and nothing in detection reads it.
  const conversion = { ...result };
  delete conversion.rawStructuredResult;
  await mkdir(lab.cache, { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(
    temporary,
    JSON.stringify({
      cacheVersion,
      fileHash,
      params,
      seconds,
      convertedAt: new Date().toISOString(),
      conversion
    })
  );
  await rename(temporary, path);
  return { conversion, seconds, cached: false };
}

// Last, so every module-level constant above is initialized first.
if (value("--host-convert")) await hostConvert();
else if (value("--one")) await runOne(value("--one")!);
else process.exitCode = await runAll();
