#!/usr/bin/env node
// Host entry point of the import lab: builds the image and the bundle, and runs every step that
// touches the corpus inside a locked-down container. See scripts/import-lab/README.md.
//
//   node scripts/import-lab/lab.mjs build-image
//   node scripts/import-lab/lab.mjs bundle
//   node scripts/import-lab/lab.mjs fetch [--only id,id]
//   node scripts/import-lab/lab.mjs pin
//   node scripts/import-lab/lab.mjs run [--only id,id | --filter text] [--max-pages n] [--timeout-min n]
//   node scripts/import-lab/lab.mjs digest [--only id,id | --filter text]
//   node scripts/import-lab/lab.mjs score [--min-f1 0.9] [--structures out-<name>]
//   node scripts/import-lab/lab.mjs score --compare out out-<name>   hybrid report
//   node scripts/import-lab/lab.mjs propose [--mode propose|review] [--only id,id | --filter text]
//   node scripts/import-lab/lab.mjs apply --answers answers-<name> [--output out-<name>] [--model label]
//                                         [--mode propose|review]
//   node scripts/import-lab/lab.mjs ceiling [--mode propose|review] [--from gold|auto]   apply + score
//   node scripts/import-lab/lab.mjs shell [-- command args...]
//   node scripts/import-lab/lab.mjs selftest      trusted fixtures: bundle, run (twice), digest, score
//   node scripts/import-lab/lab.mjs parity        the self-test PDF through the host's darwin sidecar
//
// run, digest, score and shell take --selftest to use the self-test corpus, manifest and gold instead.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseLabManifest } from "./src/manifest.ts";

const labSource = dirname(fileURLToPath(import.meta.url));
const root = resolve(labSource, "..", "..");
const labState = join(root, ".cache", "import-lab");
const image = "memora-import-lab:1";
const containerUser = "10001:10001";
const sidecarScript = join(root, "packages", "conversion", "sidecar", "docling_sidecar.py");
// IMPORT_LAB_BUNDLE names another bundle folder under .cache/import-lab (a second bundle while a long
// run still mounts the first one).
const bundleDir = join(labState, bundleFolderName(process.env.IMPORT_LAB_BUNDLE));
const cacheDir = join(labState, "cache");
const corpusPaths = {
  corpus: join(labState, "corpus"),
  out: join(labState, "out"),
  manifest: join(labSource, "manifest.json"),
  gold: join(labSource, "gold")
};
const selftestRoot = join(labState, "selftest");
const selftestPaths = {
  corpus: join(selftestRoot, "corpus"),
  out: join(selftestRoot, "out"),
  manifest: join(selftestRoot, "manifest.json"),
  gold: join(selftestRoot, "gold")
};

const [command, ...rest] = process.argv.slice(2);
const commands = {
  "build-image": buildImage,
  bundle,
  fetch: fetchCorpus,
  pin,
  run: runConversions,
  digest,
  score,
  propose,
  apply: applyAnswers,
  ceiling,
  shell,
  selftest,
  parity
};
if (!command || !(command in commands)) {
  console.error(
    `Usage: node scripts/import-lab/lab.mjs <${Object.keys(commands).join("|")}> [options]`
  );
  process.exit(2);
}
process.exitCode = await commands[command](rest);

// ---------------------------------------------------------------------------------------------

async function buildImage() {
  const context = join(labState, "image-context");
  await rm(context, { recursive: true, force: true });
  await mkdir(join(context, "node-deps"), { recursive: true });
  const sidecarDir = join(root, "packages", "conversion", "sidecar");
  await copyFile(join(labSource, "Dockerfile"), join(context, "Dockerfile"));
  await copyFile(
    join(sidecarDir, "requirements-darwin-arm64.lock"),
    join(context, "requirements-darwin-arm64.lock")
  );
  await copyFile(join(sidecarDir, "runtime-manifest.json"), join(context, "runtime-manifest.json"));
  await copyFile(
    join(labSource, "image", "models-summary.mjs"),
    join(context, "models-summary.mjs")
  );
  const { packageJson, packageLock } = await nodeDependencyLock();
  await writeFile(
    join(context, "node-deps", "package.json"),
    `${JSON.stringify(packageJson, null, 2)}\n`
  );
  await writeFile(
    join(context, "node-deps", "package-lock.json"),
    `${JSON.stringify(packageLock, null, 2)}\n`
  );
  const started = Date.now();
  const code = await docker(["build", "--platform", "linux/arm64", "--tag", image, context]);
  console.log(`docker build exited ${code} after ${Math.round((Date.now() - started) / 1000)} s.`);
  if (code !== 0) return code;
  return verifyImage();
}

/** The repo lock's subset for the runtime dependencies of @app/conversion, versions unchanged. */
async function nodeDependencyLock() {
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
  const conversion = JSON.parse(
    await readFile(join(root, "packages", "conversion", "package.json"), "utf8")
  );
  const direct = Object.fromEntries(
    Object.entries(conversion.dependencies).filter(([name]) => !name.startsWith("@app/"))
  );
  const packages = lock.packages;
  const resolveFrom = (from, name) => {
    let base = from;
    for (;;) {
      const key = `${base ? `${base}/` : ""}node_modules/${name}`;
      if (packages[key]) return key;
      if (!base) return null;
      const index = base.lastIndexOf("/node_modules/");
      base = index < 0 ? "" : base.slice(0, index);
    }
  };
  const closure = new Map();
  const visit = (key) => {
    if (closure.has(key)) return;
    const entry = packages[key];
    closure.set(key, entry);
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const found = resolveFrom(key, name);
      if (found) visit(found);
    }
  };
  for (const [name, version] of Object.entries(direct)) {
    const key = resolveFrom("", name);
    if (!key || packages[key].version !== version)
      throw new Error(`package-lock.json does not resolve ${name}@${version}.`);
    visit(key);
  }
  const packageJson = { name: "memora-import-lab-deps", private: true, dependencies: direct };
  const packageLock = {
    name: packageJson.name,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: packageJson.name, dependencies: direct },
      ...Object.fromEntries([...closure].sort(([left], [right]) => left.localeCompare(right)))
    }
  };
  return { packageJson, packageLock };
}

/** Prints the image's deviations from the darwin lock and compares its models with the darwin runtime. */
async function verifyImage() {
  const lockText = await readFile(
    join(root, "packages", "conversion", "sidecar", "requirements-darwin-arm64.lock"),
    "utf8"
  );
  const freeze = await capture([
    "run",
    "--rm",
    "--network",
    "none",
    image,
    "cat",
    "/opt/docling/pip-freeze.txt"
  ]);
  const expected = parseRequirements(lockText);
  const installed = parseRequirements(freeze);
  const deviations = [];
  for (const [name, version] of expected) {
    if (installed.get(name) !== version)
      deviations.push(`${name}: lock ${version}, image ${installed.get(name) ?? "missing"}`);
  }
  for (const [name, version] of installed) {
    if (!expected.has(name)) deviations.push(`${name}: not in the lock, image ${version}`);
  }
  console.log(
    deviations.length
      ? `Python deviations from the darwin lock:\n  ${deviations.join("\n  ")}`
      : "Python packages match the darwin lock exactly."
  );
  const summary = JSON.parse(
    await capture([
      "run",
      "--rm",
      "--network",
      "none",
      image,
      "cat",
      "/opt/docling/models-summary.json"
    ])
  );
  const darwinManifest = join(
    root,
    "vendor",
    "sidecars",
    "docling",
    "darwin-arm64",
    "runtime-manifest.json"
  );
  if (!existsSync(darwinManifest)) {
    console.log("No darwin runtime on this machine: models not compared.");
    return 0;
  }
  const darwin = JSON.parse(await readFile(darwinManifest, "utf8"));
  let same = true;
  for (const model of summary.models) {
    const other = darwin.models.find((candidate) => candidate.repository === model.repository);
    const equal =
      other &&
      other.revision === model.revision &&
      other.fileCount === model.fileCount &&
      other.sizeBytes === model.sizeBytes &&
      other.manifestSha256 === model.manifestSha256;
    same &&= Boolean(equal);
    console.log(
      `${equal ? "same" : "DIFFERENT"}  ${model.repository} (${model.fileCount} files, ${model.sizeBytes} bytes)`
    );
  }
  console.log(
    same
      ? "Models are byte-identical to the darwin sidecar's."
      : "Models differ from the darwin sidecar's."
  );
  return 0;
}

function parseRequirements(raw) {
  return new Map(
    raw.split(/\r?\n/).flatMap((line) => {
      const match = line.trim().match(/^([^#=\s]+)==([^\s]+)$/);
      return match ? [[match[1].toLowerCase().replace(/[_.]+/g, "-"), match[2]]] : [];
    })
  );
}

// ---------------------------------------------------------------------------------------------

async function bundle() {
  const { build } = await import("esbuild");
  await rm(bundleDir, { recursive: true, force: true });
  await mkdir(bundleDir, { recursive: true });
  const external = ["pdfjs-dist", "fflate", "linkedom", "zod", "defuddle"].flatMap((name) => [
    name,
    `${name}/*`
  ]);
  await build({
    entryPoints: ["run", "digest", "score", "fetch", "propose", "apply", "compare", "ceiling"].map(
      (name) => join(labSource, "src", `${name}.ts`)
    ),
    outdir: bundleDir,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    tsconfig: join(labSource, "tsconfig.json"),
    external,
    banner: {
      js: 'import { createRequire as __labRequire } from "node:module"; const require = __labRequire(import.meta.url);'
    },
    logLevel: "warning"
  });
  // The detector is the entry file plus its modules; their bytes, in name order, make the hash.
  const detectorRoot = join(root, "packages", "conversion", "src");
  const detectorFiles = [
    join(detectorRoot, "structure-detection.ts"),
    ...(await readdir(join(detectorRoot, "structure")))
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .sort()
      .map((name) => join(detectorRoot, "structure", name))
  ];
  const detector = Buffer.concat(await Promise.all(detectorFiles.map((file) => readFile(file))));
  const info = {
    builtAt: new Date().toISOString(),
    gitHead: git(["rev-parse", "HEAD"]),
    gitDirtyFiles: git(["status", "--porcelain"]).split("\n").filter(Boolean).length,
    structureDetectionSha256: createHash("sha256").update(detector).digest("hex")
  };
  await writeFile(join(bundleDir, "build-info.json"), `${JSON.stringify(info, null, 2)}\n`);
  console.log(
    `Bundled ${relative(root, bundleDir)} (HEAD ${info.gitHead.slice(0, 8)}, ${info.gitDirtyFiles} changed files).`
  );
  return 0;
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------------------------

async function fetchCorpus(args) {
  await readManifest(corpusPaths.manifest);
  await prepare(corpusPaths);
  return docker([
    ...lockdown({ network: true }),
    ...mount(corpusPaths.corpus, "/lab/corpus", false),
    ...mount(corpusPaths.out, "/lab/out", false),
    ...mount(bundleDir, "/lab/bundle", true),
    ...mount(corpusPaths.manifest, "/lab/manifest.json", true),
    image,
    "node",
    "/lab/bundle/fetch.mjs",
    ...args
  ]);
}

async function pin() {
  const manifest = await readManifest(corpusPaths.manifest);
  const reportPath = join(corpusPaths.out, "fetch-report.json");
  const report = JSON.parse(await readFile(reportPath, "utf8"));
  const rows = new Map(report.rows.map((row) => [row.id, row]));
  let pinned = 0;
  let conflicts = 0;
  for (const entry of manifest.entries) {
    const row = rows.get(entry.id);
    if (!row || !["downloaded", "present"].includes(row.status) || !row.sha256) continue;
    if (!entry.sha256) {
      entry.sha256 = row.sha256;
      entry.bytes = row.bytes;
      pinned += 1;
    } else if (entry.sha256 !== row.sha256) {
      conflicts += 1;
      console.log(
        `${entry.id}: pinned ${entry.sha256}, fetched ${row.sha256}; pin left unchanged.`
      );
    } else if (entry.bytes === undefined) entry.bytes = row.bytes;
  }
  parseLabManifest(manifest);
  const prettier = await import("prettier");
  const options = (await prettier.resolveConfig(corpusPaths.manifest)) ?? {};
  const text = await prettier.format(JSON.stringify(manifest), { ...options, parser: "json" });
  await writeFile(corpusPaths.manifest, text);
  console.log(`Pinned ${pinned} entr${pinned === 1 ? "y" : "ies"}; ${conflicts} conflict(s).`);
  return conflicts ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------

function pathsFor(args) {
  const selftestFlag = args.includes("--selftest");
  return {
    paths: selftestFlag ? selftestPaths : corpusPaths,
    args: args.filter((arg) => arg !== "--selftest")
  };
}

async function runConversions(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  return docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    image,
    "node",
    "/lab/bundle/run.mjs",
    ...args
  ]);
}

/** The evidence sheets for writing gold: pure JS over the last run's outputs, no network. */
async function digest(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  return docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    image,
    "node",
    "/lab/bundle/digest.mjs",
    ...args
  ]);
}

async function score(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  const compareAt = args.indexOf("--compare");
  if (compareAt >= 0) {
    // Hybrid report: the heuristics' folder (`out` or out-<name>) against a proposals folder.
    const [heuristics, proposals] = [args[compareAt + 1], args[compareAt + 2]];
    const rest = args.filter((_, index) => index < compareAt || index > compareAt + 2);
    const a = structuresMount(paths, heuristics, "heuristics", { allowOut: true, readOnly: true });
    const b = structuresMount(paths, proposals, "proposals", { allowOut: false, readOnly: true });
    return docker([
      ...lockdown({ network: false }),
      ...analysisMounts(paths),
      ...a.mount,
      ...b.mount,
      image,
      "node",
      "/lab/bundle/compare.mjs",
      "--heuristics",
      a.target,
      "--proposals",
      b.target,
      "--names",
      `${heuristics},${proposals}`,
      ...rest
    ]);
  }
  const structuresAt = args.indexOf("--structures");
  const extra = [];
  let scoreArgs = args;
  if (structuresAt >= 0) {
    const folder = structuresMount(paths, args[structuresAt + 1], "structures", {
      allowOut: false,
      readOnly: false
    });
    extra.push(...folder.mount);
    scoreArgs = [
      ...args.filter((_, index) => index !== structuresAt && index !== structuresAt + 1),
      "--structures",
      folder.target
    ];
  }
  return docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    ...extra,
    image,
    "node",
    "/lab/bundle/score.mjs",
    ...scoreArgs
  ]);
}

/**
 * A folder under .cache/import-lab named on the command line: `answers-<name>` or `out-<name>`
 * (or the run's own `out` where allowed), mounted at /lab/<role>.
 */
function labFolder(paths, name, prefix, { allowOut = false } = {}) {
  if (allowOut && name === "out") return paths.out;
  if (!name || !new RegExp(`^${prefix}-[a-z0-9][a-z0-9-]{0,40}$`).test(name))
    throw new Error(
      `Expected a folder name like ${prefix}-<name> (lower-case letters, digits, dashes).`
    );
  return join(paths === selftestPaths ? selftestRoot : labState, name);
}

function structuresMount(paths, name, role, { allowOut, readOnly }) {
  const source = labFolder(paths, name, "out", { allowOut });
  if (source === paths.out) return { mount: [], target: "/lab/out" };
  if (readOnly && !existsSync(source)) throw new Error(`No folder ${relative(root, source)}.`);
  return { mount: mount(source, `/lab/${role}`, readOnly), target: `/lab/${role}` };
}

/** Model prompts, evidence and the trigger for every document that has run. */
async function propose(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  return docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    image,
    "node",
    "/lab/bundle/propose.mjs",
    ...args
  ]);
}

/** Applies a folder of model answers (answers-<name>/<id>.json) into out-<name>/<id>/structure.json. */
async function applyAnswers(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const answers = labFolder(paths, valueOf("--answers"), "answers");
  if (!existsSync(answers)) throw new Error(`No folder ${relative(root, answers)}.`);
  const output = labFolder(paths, valueOf("--output") ?? "out-proposals", "out");
  await mkdir(output, { recursive: true });
  const rest = args.filter(
    (arg, index) =>
      !["--answers", "--output"].includes(arg) &&
      !["--answers", "--output"].includes(args[index - 1])
  );
  return docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    ...mount(answers, "/lab/answers", true),
    ...mount(output, "/lab/proposals", false),
    image,
    "node",
    "/lab/bundle/apply.mjs",
    "--answers",
    "/lab/answers",
    "--output",
    "/lab/proposals",
    ...rest
  ]);
}

/**
 * The ceiling of the proposal approach: answers mapped from the gold onto each evidence sheet
 * (answers-ceiling), applied into out-ceiling and scored there. `--mode review` uses the review
 * sheets (answers-ceiling-review, out-ceiling-review); `--from auto` the review baseline with no
 * model, the automatic reading returned unchanged (answers-auto, out-auto).
 */
async function ceiling(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await readManifest(paths.manifest);
  await prepare(paths);
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const from = valueOf("--from") ?? "gold";
  const mode = valueOf("--mode") ?? (from === "auto" ? "review" : "propose");
  if (!["propose", "review"].includes(mode) || !["gold", "auto"].includes(from))
    throw new Error("ceiling takes --mode propose|review and --from gold|auto.");
  const name = from === "auto" ? "auto" : mode === "review" ? "ceiling-review" : "ceiling";
  const answers = labFolder(paths, `answers-${name}`, "answers");
  await rm(answers, { recursive: true, force: true });
  await mkdir(answers, { recursive: true });
  const built = await docker([
    ...lockdown({ network: false }),
    ...analysisMounts(paths),
    ...mount(answers, "/lab/answers", false),
    image,
    "node",
    "/lab/bundle/ceiling.mjs",
    "--answers",
    "/lab/answers",
    "--mode",
    mode,
    "--from",
    from
  ]);
  if (built !== 0) return built;
  await rm(labFolder(paths, `out-${name}`, "out"), { recursive: true, force: true });
  const applied = await applyAnswers([
    ...rawArgs.filter((arg) => arg === "--selftest"),
    "--answers",
    `answers-${name}`,
    "--output",
    `out-${name}`,
    "--model",
    from === "auto" ? "automatic-reading" : "gold-ceiling",
    "--mode",
    mode
  ]);
  if (applied !== 0) return applied;
  const rest = rawArgs.filter(
    (arg, index) =>
      !["--mode", "--from"].includes(arg) && !["--mode", "--from"].includes(rawArgs[index - 1])
  );
  return score([...rest, "--structures", `out-${name}`]);
}

async function shell(rawArgs) {
  const { paths, args } = pathsFor(rawArgs);
  await prepare(paths);
  const separator = args.indexOf("--");
  const inner = separator >= 0 ? args.slice(separator + 1) : ["bash"];
  const interactive = separator < 0 && process.stdin.isTTY ? ["-it"] : [];
  return docker([
    ...lockdown({ network: false }),
    ...interactive,
    ...analysisMounts(paths),
    image,
    ...inner
  ]);
}

function analysisMounts(paths) {
  return [
    ...mount(paths.corpus, "/lab/corpus", true),
    ...mount(bundleDir, "/lab/bundle", true),
    ...mount(sidecarScript, "/lab/sidecar/docling_sidecar.py", true),
    ...mount(paths.manifest, "/lab/manifest.json", true),
    ...mount(paths.gold, "/lab/gold", true),
    ...mount(paths.out, "/lab/out", false),
    ...mount(cacheDir, "/lab/cache", false)
  ];
}

/** The flags every container of the lab runs with; only `fetch` gets a network. */
function lockdown({ network }) {
  return [
    "run",
    "--rm",
    "--init",
    "--platform",
    "linux/arm64",
    "--network",
    network ? "bridge" : "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    containerUser,
    "--pids-limit",
    "512",
    "--memory",
    "6g",
    "--memory-swap",
    "6g",
    "--cpus",
    "6",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,noexec,size=2g"
  ];
}

function mount(source, target, readOnly) {
  if (source.includes(",")) throw new Error(`Refusing a mount path with a comma: ${source}`);
  return ["--mount", `type=bind,source=${source},target=${target}${readOnly ? ",readonly" : ""}`];
}

function bundleFolderName(value) {
  if (!value) return "bundle";
  if (!/^bundle-[a-z0-9-]{1,40}$/.test(value))
    throw new Error(
      "IMPORT_LAB_BUNDLE must look like bundle-<name> (lower-case letters, digits, dashes)."
    );
  return value;
}

async function prepare(paths) {
  for (const directory of [paths.corpus, paths.out, paths.gold, cacheDir])
    await mkdir(directory, { recursive: true });
  if (!existsSync(join(bundleDir, "run.mjs"))) {
    console.log("No bundle yet: bundling the current working tree.");
    await bundle();
  }
}

async function readManifest(path) {
  return parseLabManifest(JSON.parse(await readFile(path, "utf8")));
}

// ---------------------------------------------------------------------------------------------

async function selftest(args) {
  const { buildPaperPdf, buildBookEpub, paperGold, bookGold, fixtureEntries } =
    await import("./src/fixtures.ts");
  for (const directory of [selftestPaths.corpus, selftestPaths.out, selftestPaths.gold])
    await mkdir(directory, { recursive: true });
  const files = { "selftest-paper": buildPaperPdf(), "selftest-book": buildBookEpub() };
  const golds = { "selftest-paper": paperGold, "selftest-book": bookGold };
  const entries = [];
  for (const entry of fixtureEntries) {
    const bytes = files[entry.id];
    await writeFile(join(selftestPaths.corpus, `${entry.id}.${entry.format}`), bytes);
    await writeFile(
      join(selftestPaths.gold, `${entry.id}.json`),
      `${JSON.stringify({ id: entry.id, ...golds[entry.id] }, null, 2)}\n`
    );
    const pages =
      entry.format === "pdf"
        ? Buffer.from(bytes).toString("latin1").split("/Type /Page ").length - 1
        : null;
    entries.push({
      ...entry,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.byteLength,
      pages
    });
  }
  await writeFile(
    selftestPaths.manifest,
    `${JSON.stringify(parseLabManifest({ entries }), null, 2)}\n`
  );
  await bundle();
  for (const attempt of ["first", "second"]) {
    console.log(`\n== selftest run (${attempt}) ==`);
    const code = await runConversions(["--selftest", ...args]);
    if (code !== 0) return code;
  }
  console.log("\n== selftest digest ==");
  const digestCode = await digest(["--selftest"]);
  if (digestCode !== 0) return digestCode;
  console.log("\n== selftest score ==");
  // The self-test proves the lab's plumbing, not the detector: its gold may ask for more than the
  // current heuristics give, so the score's threshold is off here (an invariant issue still fails).
  return score(["--selftest", "--min-f1", "0"]);
}

/** Converts the self-test PDF through the darwin sidecar on the host and diffs it with the container's. */
async function parity() {
  const runtime = join(root, "vendor", "sidecars", "docling", "darwin-arm64");
  const id = "selftest-paper";
  const input = join(selftestPaths.corpus, `${id}.pdf`);
  const containerMarkdown = join(selftestPaths.out, id, "source.md");
  if (!existsSync(join(runtime, "bin", "python3.13")))
    throw new Error("No darwin Docling runtime in vendor/sidecars.");
  if (!existsSync(containerMarkdown)) throw new Error("Run `lab.mjs selftest` first.");
  // Only the generated fixture is ever converted on the host: corpus files stay in the container.
  const manifest = await readManifest(selftestPaths.manifest);
  const entry = manifest.entries.find((candidate) => candidate.id === id);
  const actual = createHash("sha256")
    .update(await readFile(input))
    .digest("hex");
  if (!entry || entry.sha256 !== actual)
    throw new Error("The self-test PDF is not the generated fixture.");
  const work = join(labState, "parity");
  await rm(work, { recursive: true, force: true });
  await mkdir(join(work, "home"), { recursive: true });
  await mkdir(join(work, "tmp"), { recursive: true });
  const hostMarkdown = join(work, `${id}.host.md`);
  const code = await spawnInherit(
    process.execPath,
    [
      join(bundleDir, "run.mjs"),
      "--host-convert",
      input,
      "--python",
      join(runtime, "bin", "python3.13"),
      "--artifacts",
      join(runtime, "artifacts"),
      "--sidecar",
      sidecarScript,
      "--work",
      work,
      "--output",
      hostMarkdown
    ],
    { env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } }
  );
  if (code !== 0) return code;
  const [host, container] = await Promise.all([
    readFile(hostMarkdown),
    readFile(containerMarkdown)
  ]);
  if (Buffer.compare(host, container) === 0) {
    console.log(`Parity: byte-identical Markdown (${host.byteLength} bytes).`);
    return 0;
  }
  console.log(
    `Parity: Markdown differs (host ${host.byteLength} bytes, container ${container.byteLength} bytes).`
  );
  await spawnInherit("diff", ["-u", hostMarkdown, containerMarkdown]);
  return 1;
}

// ---------------------------------------------------------------------------------------------

function docker(args) {
  return spawnInherit("docker", args, { env: process.env });
}

function spawnInherit(executable, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolvePromise(code ?? (signal ? 1 : 0)));
  });
}

function capture(args) {
  return execFileSync("docker", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}
