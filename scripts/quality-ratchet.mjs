// Quality ratchet: fails when a tracked metric grows beyond its recorded value.
//
//   node scripts/quality-ratchet.mjs                    check the working tree
//   node scripts/quality-ratchet.mjs --update           lower recorded values that improved
//   node scripts/quality-ratchet.mjs --files <path...>  per-card check: measure only these files
//
// Recorded values live in quality-ratchet.json. `--update` only ever lowers a
// value (or records a metric that has no value yet); it never raises one. A
// metric that grew must be fixed in the code, not recorded. A metric with a
// fixed `budget` (rule lines) is not recorded: it may move freely up to the budget,
// so an essential rule can be added without forcing an unrelated deletion. A metric
// with no recorded value yet is reported (MISSING) and does not fail the run.
//
// `--files` ignores the recorded values: it prints every hit (file:line) of every
// counted metric in the named files and exits 1 when there is any, so a card can prove
// that the files it owns are clean. Metrics with a budget are repo-wide and skipped.
//
// scripts/quality-ratchet-allowlist.json holds reasoned exceptions per metric:
//   { "<metric>": [{ "path": "<repo-relative file>", "reason": "<why>" }] }
// A listed file is not counted by that metric (checked in both modes).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ratchetPath = resolve(root, "quality-ratchet.json");

const usage = "Usage: quality-ratchet.mjs [--update | --files <path...>]";
const args = process.argv.slice(2);
const update = args.includes("--update");
const filesFlag = args.indexOf("--files");
const filesMode = filesFlag !== -1;
const explicitFiles = [];
if (filesMode) {
  for (const arg of args.slice(filesFlag + 1)) {
    if (arg.startsWith("--")) break;
    explicitFiles.push(arg);
  }
}
const unknownArgs = args.filter(
  (arg, index) =>
    arg !== "--update" &&
    arg !== "--files" &&
    !(filesMode && index > filesFlag && index <= filesFlag + explicitFiles.length)
);
if (unknownArgs.length > 0 || (filesMode && (explicitFiles.length === 0 || update))) {
  console.error(
    unknownArgs.length > 0
      ? `Unknown argument: ${unknownArgs.join(" ")}\n${usage}`
      : `--files needs at least one path and cannot be combined with --update.\n${usage}`
  );
  process.exit(2);
}

const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  }
)
  .split("\0")
  .filter((file) => file && existsSync(resolve(root, file)));

// The files a run measures: the whole tree, or the paths named after --files.
const measuredFiles = filesMode
  ? explicitFiles.map((path) => {
      const full = resolve(process.cwd(), path);
      const repoPath = relative(root, full).split("\\").join("/");
      if (repoPath.startsWith("..") || !existsSync(full) || !statSync(full).isFile()) {
        console.error(`--files: not a file inside the repository: ${path}`);
        process.exit(2);
      }
      return repoPath;
    })
  : files;

const extensionOf = (file) => file.slice(file.lastIndexOf("."));
const isTestFile = (file) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/u.test(file) ||
  /(^|\/)(__tests__|__fixtures__|__snapshots__|test-fixtures)\//u.test(file);
const isRenderer = (file) => file.startsWith("apps/desktop/src/renderer/");
const isProductSource = (file) => /^(apps|packages)\/[^/]+\/src\//u.test(file);
const codeExtensions = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);

// Each finder returns the 1-based line of every hit; the count is the number of hits.
const lineStarts = (text) => {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1))
    starts.push(index + 1);
  return starts;
};
const lineAt = (starts, offset) => {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
};
const findMatches = (pattern) => (text) => {
  const starts = lineStarts(text);
  return Array.from(text.matchAll(pattern), (match) => lineAt(starts, match.index));
};
const countLines = (text) => {
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
};

// D19: the plan metric's pattern, unchanged (the "from 1,854" record pins this regex).
const rawPalettePattern =
  /(?<![\w-])(?:text|bg|border|ring|fill|stroke)-(?:slate|cyan|gray)-[0-9]{2,3}/gu;

// D19: every Tailwind colour family plus white/black, every colour prefix (border sides,
// ring-offset, divide, outline, placeholder, gradient stops, decoration, caret, accent,
// shadow), under any variant prefix (hover:, dark:, md:dark:), with an optional /opacity.
const tailwindFamilies = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone"
].join("|");
const rawColourAllPattern = new RegExp(
  "(?<![\\w-])(?:text|bg|border(?:-[trblxyse])?|ring|ring-offset|fill|stroke|divide|outline|" +
    "placeholder|from|via|to|decoration|caret|accent|shadow)-" +
    `(?:(?:${tailwindFamilies})-[0-9]{2,3}|white|black)(?![\\w-])`,
  "gu"
);

// D34: module-level numeric constants named *Ms|Timeout|Limit|Max|Ttl|Interval|Bytes|Size
// (camelCase) or *_MS|_TIMEOUT|... (UPPER_SNAKE), whose value is a number or arithmetic on
// numbers and other constants.
const tunableName =
  /(?:[a-z0-9](?:Ms|Timeout|Limit|Max|Ttl|Interval|Bytes|Size)|(?:^|_)(?:MS|TIMEOUT|LIMIT|MAX|TTL|INTERVAL|BYTES|SIZE))$/u;
const moduleConstant =
  /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::\s*number\s*)?=\s*([^;\n]*)/gmu;
const numericTokens =
  /^(?:\s|[0-9][0-9_]*(?:\.[0-9_]+)?(?:e[+-]?[0-9]+)?|0x[0-9a-f_]+|[A-Za-z_$][\w$]*|\*\*|[*+\-/%()])+$/iu;
const isNumericExpression = (raw) => {
  const value = raw
    .replace(/\/\/.*$/u, "")
    .replace(/\s+as\s+(?:const|number)\s*$/u, "")
    .trim();
  if (value === "" || /[\w$]\s*\(/u.test(value) || /\.[A-Za-z_$]/u.test(value)) return false;
  return /(?<![\w$])[0-9]/u.test(value) && numericTokens.test(value);
};
const findUntypedTunables = (text) => {
  const starts = lineStarts(text);
  const hits = [];
  for (const match of text.matchAll(moduleConstant))
    if (tunableName.test(match[1]) && isNumericExpression(match[2]))
      hits.push(lineAt(starts, match.index));
  return hits;
};
const isConfigModule = (file) =>
  /(^|\/)config\//u.test(file) || /config[^/]*$/iu.test(file.slice(file.lastIndexOf("/") + 1));

// Each metric counts occurrences per file; the total is compared with the record.
const metrics = [
  {
    name: "rawPaletteClasses",
    description: "raw slate/cyan/gray palette classes in renderer TSX (non-test)",
    appliesTo: (file) => isRenderer(file) && file.endsWith(".tsx") && !isTestFile(file),
    find: findMatches(rawPalettePattern)
  },
  {
    name: "rawColourClassesAll",
    description:
      "raw Tailwind colour classes of every family, prefix and variant in renderer TSX (non-test, outside the allowlist; D19)",
    appliesTo: (file) => isRenderer(file) && file.endsWith(".tsx") && !isTestFile(file),
    find: findMatches(rawColourAllPattern)
  },
  {
    name: "arbitraryFontSizes",
    description: "arbitrary text-[Npx] and text-[Nrem] font sizes in renderer sources (non-test)",
    appliesTo: (file) =>
      isRenderer(file) &&
      [".tsx", ".ts", ".css", ".html"].includes(extensionOf(file)) &&
      !isTestFile(file),
    find: findMatches(/text-\[[0-9.]+(?:px|rem)\]/gu)
  },
  {
    name: "windowDialogs",
    description: "window.confirm/alert/prompt calls in the renderer (non-test)",
    appliesTo: (file) =>
      isRenderer(file) && [".tsx", ".ts"].includes(extensionOf(file)) && !isTestFile(file),
    find: findMatches(/(?<![\w$.])(?:window\.)?(?:confirm|alert|prompt)\s*\(/gu)
  },
  {
    name: "rendererSetIntervals",
    description: "setInterval calls in renderer code (non-test)",
    appliesTo: (file) =>
      isRenderer(file) && [".tsx", ".ts"].includes(extensionOf(file)) && !isTestFile(file),
    find: findMatches(/\bsetInterval\s*\(/gu)
  },
  {
    name: "rendererPollLoops",
    description:
      "awaited sleeps in renderer code (non-test): the loop that waits and asks again (F5 D16)",
    appliesTo: (file) =>
      isRenderer(file) && [".tsx", ".ts"].includes(extensionOf(file)) && !isTestFile(file),
    // An awaited `delay(`, `sleep(`, `wait(` or `pause(` call, or an awaited `new Promise` that
    // arms a `setTimeout` with a delay other than the literal 0 (a macrotask yield is not a poll).
    // A regex alone is gameable; the runtime proof (J-idle) is the other half of D16.
    find: findMatches(
      /\bawait\s+(?:delay|sleep|wait|pause)\s*\(|\bawait\s+new\s+Promise\b[^;]*?\bsetTimeout\s*\([^;]*?,(?!\s*0\s*\))[^;)]+\)/gu
    )
  },
  {
    name: "productLinesOver200",
    description: "product code lines longer than 200 characters (apps/*/src, packages/*/src)",
    appliesTo: (file) =>
      isProductSource(file) && codeExtensions.has(extensionOf(file)) && !isTestFile(file),
    find: (text) =>
      text.split("\n").flatMap((line, index) => (line.length > 200 ? [index + 1] : []))
  },
  {
    name: "untypedTunables",
    description:
      "module-level numeric constants named *Ms/Timeout/Limit/Max/Ttl/Interval/Bytes/Size outside config modules, in main and packages/*/src (non-test; D34)",
    appliesTo: (file) =>
      (file.startsWith("apps/desktop/src/main/") || /^packages\/[^/]+\/src\//u.test(file)) &&
      codeExtensions.has(extensionOf(file)) &&
      !isTestFile(file) &&
      !isConfigModule(file),
    find: findUntypedTunables
  },
  {
    name: "ruleLines",
    description: "total lines of RULES.md and rules/**/*.md",
    // 900 while the refactoring phases run (owner 2026-11-11); back to 800 when F7 closes.
    budget: 900,
    appliesTo: (file) => file === "RULES.md" || (file.startsWith("rules/") && file.endsWith(".md")),
    find: (text) => Array.from({ length: countLines(text) }, (_, index) => index + 1)
  }
];

// Reasoned exceptions: { "<metric>": [{ "path": "...", "reason": "..." }] }.
const allowlistPath = resolve(root, "scripts", "quality-ratchet-allowlist.json");
const allowlist = new Map();
if (existsSync(allowlistPath)) {
  const known = new Set(metrics.map((metric) => metric.name));
  const raw = JSON.parse(readFileSync(allowlistPath, "utf8"));
  const problems = [];
  for (const [name, entries] of Object.entries(raw)) {
    if (!known.has(name)) problems.push(`unknown metric "${name}"`);
    else if (!Array.isArray(entries)) problems.push(`"${name}" must be an array`);
    else
      for (const entry of entries) {
        if (
          typeof entry?.path !== "string" ||
          typeof entry?.reason !== "string" ||
          !entry.reason.trim()
        )
          problems.push(`"${name}": every entry needs a "path" and a non-empty "reason"`);
        else if (!files.includes(entry.path))
          problems.push(`"${name}": ${entry.path} is not a file of the repository (stale entry)`);
        else {
          if (!allowlist.has(name)) allowlist.set(name, new Set());
          allowlist.get(name).add(entry.path);
        }
      }
  }
  if (problems.length > 0) {
    console.error(`quality-ratchet-allowlist.json: ${problems.join("; ")}`);
    process.exit(2);
  }
}

const sourceCache = new Map();
const readSource = (file) => {
  if (!sourceCache.has(file)) sourceCache.set(file, readFileSync(resolve(root, file), "utf8"));
  return sourceCache.get(file);
};

const measured = metrics.map((metric) => {
  const byFile = [];
  const hits = [];
  let total = 0;
  for (const file of measuredFiles) {
    if (!metric.appliesTo(file) || allowlist.get(metric.name)?.has(file)) continue;
    const lineNumbers = metric.find(readSource(file));
    if (lineNumbers.length > 0) byFile.push([file, lineNumbers.length]);
    for (const line of lineNumbers) hits.push(`${file}:${line}`);
    total += lineNumbers.length;
  }
  byFile.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { ...metric, total, byFile, hits };
});

if (filesMode) {
  let dirty = false;
  const report = [];
  for (const metric of measured) {
    if (metric.budget !== undefined) continue;
    if (metric.total === 0) {
      report.push(`  ok        ${metric.name}: 0`);
      continue;
    }
    dirty = true;
    report.push(`  HITS      ${metric.name}: ${metric.total}  (${metric.description})`);
    for (const hit of metric.hits) report.push(`              ${hit}`);
  }
  // Wait for stdout to drain: a piped report is cut short by an immediate process.exit().
  process.stdout.write(`${report.join("\n")}\n`, () => {
    if (dirty) console.error("Quality ratchet (--files): the named files still have hits.");
    process.exit(dirty ? 1 : 0);
  });
  await new Promise(() => {});
}

let recorded = {};
if (existsSync(ratchetPath)) {
  recorded = JSON.parse(readFileSync(ratchetPath, "utf8"));
  const known = new Set(metrics.map((metric) => metric.name));
  const stray = Object.keys(recorded).filter((name) => !known.has(name));
  for (const metric of metrics) if (metric.budget !== undefined) delete recorded[metric.name];
  if (stray.length > 0) {
    console.error(`quality-ratchet.json has unknown metrics: ${stray.join(", ")}`);
    process.exit(2);
  }
} else if (!update) {
  console.error("quality-ratchet.json is missing. Run with --update to record the current values.");
  process.exit(2);
}

const next = {};
let failed = false;
let changed = false;
const lines = [];

for (const metric of measured) {
  if (metric.budget !== undefined) {
    if (metric.total > metric.budget) {
      failed = true;
      lines.push(
        `  FAIL      ${metric.name}: ${metric.total} > budget ${metric.budget}  (${metric.description})`
      );
    } else {
      lines.push(`  ok        ${metric.name}: ${metric.total} (budget ${metric.budget})`);
    }
    continue;
  }
  const limit = recorded[metric.name];
  if (limit === undefined) {
    if (update) {
      next[metric.name] = metric.total;
      changed = true;
      lines.push(`  recorded  ${metric.name}: ${metric.total}  (${metric.description})`);
    } else {
      lines.push(
        `  MISSING   ${metric.name}: current ${metric.total}, no recorded value (not a failure; run: npm run ratchet -- --update)`
      );
    }
    continue;
  }
  next[metric.name] = limit;
  if (metric.total > limit) {
    failed = true;
    lines.push(
      `  FAIL      ${metric.name}: ${metric.total} > recorded ${limit}  (${metric.description})`
    );
    for (const [file, count] of metric.byFile.slice(0, 10))
      lines.push(`              ${count}  ${file}`);
  } else if (metric.total < limit) {
    if (update) {
      next[metric.name] = metric.total;
      changed = true;
      lines.push(`  lowered   ${metric.name}: ${limit} -> ${metric.total}`);
    } else {
      lines.push(
        `  improved  ${metric.name}: ${metric.total} < recorded ${limit} (run: npm run ratchet -- --update)`
      );
    }
  } else {
    lines.push(`  ok        ${metric.name}: ${metric.total}`);
  }
}

console.log(lines.join("\n"));

if (update && changed) {
  const ordered = Object.fromEntries(
    metrics
      .filter((metric) => metric.budget === undefined)
      .map((metric) => [metric.name, next[metric.name]])
  );
  writeFileSync(ratchetPath, `${JSON.stringify(ordered, null, 2)}\n`);
  console.log("quality-ratchet.json updated.");
}

if (failed) {
  console.error("Quality ratchet failed: a metric grew beyond its recorded value.");
  process.exitCode = 1;
}
