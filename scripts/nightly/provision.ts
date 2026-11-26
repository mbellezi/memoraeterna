// Provisioning of the runner worktree (F6 D25, `exit-runs.md` 2 and 7 duty 1; T194b). Every input
// a step of `plan.json` reads is untracked, so it is put into the runner worktree once, by APFS
// clone (`cp -cR`, real folders, never symlinks into the main checkout: `host.ts` sees a process
// only by where its code lies), digested, and written into the provisioning record; each run
// compares the record with what it finds at its start and after its tally (C8), never with
// another run. The run bases are copied, started, migrated with the product's `runMigrations`,
// cleaned of the legacy `Claim` vertices (T210's `cleanupLegacyClaimNodes`), verified, ranker
// re-validated on the provisioned helper (the product's own validation, no app start:
// `ranker-revalidation.ts`, T194c), stopped and digested.
//
//   npx tsx scripts/nightly/provision.ts [--helper-route c|b|a] [--refresh]   provision (duty 1; route c is the default)
//   npx tsx scripts/nightly/provision.ts --check                             compare with the record
//   npx tsx scripts/nightly/provision.ts --dry-run [--helper-route c|b|a]    list every input, fail on a missing one
//
// It runs from the runner worktree (`memoraeterna-f6-nightly`). It never writes `.cache/profiles/*`
// and never starts PostgreSQL there: a base is started only on its clone under the worktree's
// `.cache/f6/scratch/nightly-bases/`. An input it replaces is moved to `~/.Trash`, never deleted.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, readlink, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cleanupLegacyClaimNodes, closePgPool, createPgPool, runMigrations } from "@app/db";

import { mainCheckoutRoot } from "../../e2e/support/slots.ts";
import { profilePaths, startProfileServer } from "../lib/profile-server.ts";
import { realIsAlive } from "./host.ts";
import { defaultLockPath, parseLock, type ReleaseResult } from "./lock.ts";
import { ProvisionError } from "./provision-error.ts";
import {
  assertCloneInsideBases,
  basesRoot,
  holdMachineLock,
  mlxHelperBuildName,
  realRevalidationRuntime,
  revalidateBaseRanker,
  stopPostgresNow,
  type MachineLockHold,
  type RankerPreparation
} from "./ranker-revalidation.ts";
import { readRunPlan, type RunPlan } from "./run.ts";
import { defaultLogDir, startRefusals, type LogLockLiveness } from "./runlog.ts";
import { canonicalJson } from "./verdict.ts";

export { ProvisionError } from "./provision-error.ts";
export {
  basesRoot,
  ggufRuntimeBuildPrefix,
  judgeRankers,
  mlxHelperBuildName,
  mlxHelperBuildPrefix,
  parityClassOf,
  revalidateBaseRanker,
  type RankerPreparation
} from "./ranker-revalidation.ts";

/** v2 (T194c): the helper's bundles and main checkout, and the ranker's build before and after, in the record. */
export const provisioningSchema = "memora-nightly-provisioning/v2";
/** The record, inside the worktree (untracked: `.cache/` is ignored). */
export const provisioningRecordPath = (worktree: string) =>
  join(worktree, ".cache", "f6", "scratch", "provisioning.json");
export const helperBinary = join("native", "mlx-helper", ".build", "release", "memora-mlx-helper");
export const helperMetallib = join("native", "mlx-helper", ".build", "release", "mlx.metallib");
/** The folder the helper and the resource bundles it loads beside itself lie in. */
export const helperRelease = join("native", "mlx-helper", ".build", "release");
/** The resource bundle the helper cannot run without (swift-transformers' Hub: the tokenizer files). */
export const requiredHelperBundle = "swift-transformers_Hub.bundle";
/** The 2026-10-13 `mlx.metallib` the native route clones beside the binary (D25, page 22). */
export const expectedMetallib = { prefix: "b17a6b40", suffix: "eae14" } as const;
export const sidecarVersion = "postgresql-18.4";
/** `.metadata_never_index` keeps Spotlight off the 10-11 GB clones during a timing step (D25). */
export const neverIndexName = ".metadata_never_index";

// ---------------------------------------------------------------------------------------------
// The inputs the plan's steps read.

export type InputKind = "node_modules" | "cassette" | "base" | "tree" | "file" | "files" | "helper";

export interface PlanInput {
  /** The digest key in the provisioning record (`cassette:journeys-f6`, `base:env-g`, …). */
  key: string;
  kind: InputKind;
  /** Where provisioning takes it from, relative to the main checkout (null: built in the worktree). */
  source: string | null;
  /** Where the steps read it, relative to the worktree. */
  target: string;
  /** The steps that read it. */
  readBy: string[];
  files?: readonly string[];
  requiredFiles?: readonly string[];
}

/** The workspaces whose own `node_modules` exist beside the root's (`apps/*`, `packages/*`). */
export function workspaceNodeModules(mainRoot: string): string[] {
  const out = ["node_modules"];
  for (const group of ["apps", "packages"]) {
    let names: string[];
    try {
      names = readdirSync(join(mainRoot, group)).filter((name) => !name.startsWith("."));
    } catch {
      continue;
    }
    for (const name of names.sort())
      if (existsSync(join(mainRoot, group, name, "node_modules")))
        out.push(join(group, name, "node_modules"));
  }
  return out;
}

/**
 * Every input the steps of the plan read, from the plan alone (cassettes and clones each step names,
 * the bases, the plan's `inputs`, the helper, `node_modules`). The dry run checks each exists.
 */
export function planInputs(plan: RunPlan, nodeModules: readonly string[]): PlanInput[] {
  const processSteps = plan.steps.filter((step) => step.kind === "process").map((step) => step.id);
  const inputs: PlanInput[] = nodeModules.map((path) => ({
    key: `node_modules:${path}`,
    kind: "node_modules",
    source: path,
    target: path,
    readBy: processSteps
  }));
  const cassetteReaders = new Map<string, string[]>();
  for (const step of plan.steps) {
    for (const name of step.cassettes ?? [])
      cassetteReaders.set(name, [...(cassetteReaders.get(name) ?? []), step.id]);
    if (step.journeys)
      cassetteReaders.set(step.journeys.cassette, [
        ...(cassetteReaders.get(step.journeys.cassette) ?? []),
        step.id
      ]);
  }
  for (const [name, cassette] of Object.entries(plan.cassettes))
    inputs.push({
      key: `cassette:${name}`,
      kind: "cassette",
      source: join(cassette.root, name),
      target: join(cassette.root, name),
      readBy: cassetteReaders.get(name) ?? []
    });
  const baseReaders = new Map<string, string[]>();
  for (const step of plan.steps)
    for (const base of Object.values(step.clones ?? {}))
      baseReaders.set(base, [...(baseReaders.get(base) ?? []), step.id]);
  for (const [name, base] of Object.entries(plan.bases))
    inputs.push({
      key: `base:${name}`,
      kind: "base",
      source: base.source,
      target: relative("/", join("/", ".cache", "f6", "scratch", "nightly-bases", name)),
      readBy: baseReaders.get(name) ?? []
    });
  for (const input of plan.inputs)
    inputs.push({
      key: `input:${input.id}`,
      kind: input.kind,
      source: input.path,
      target: input.path,
      readBy: [...input.readBy],
      ...(input.files ? { files: input.files } : {}),
      ...(input.requiredFiles ? { requiredFiles: input.requiredFiles } : {})
    });
  inputs.push({
    key: "helper",
    kind: "helper",
    source: null,
    target: helperBinary,
    readBy: ["firstrun", "s0", "tpg", "soak", "j1", "j2", "j5", "jidle", "cmdk"].filter((id) =>
      plan.steps.some((step) => step.id === id)
    )
  });
  return inputs;
}

/** Inputs placed as one tree: another input's target may lie inside theirs. */
const enclosingKinds: ReadonlySet<InputKind> = new Set([
  "tree",
  "cassette",
  "node_modules",
  "base"
]);

const strictlyInside = (path: string, folder: string) => {
  const rel = relative(folder, path);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep) && rel !== "..";
};

/**
 * How the inputs are placed (B1), by rule and not by their order: an input whose target lies
 * inside another tree input's target is covered by it (the enclosing clone brings it) when its
 * source lies at the same place inside that input's source, as the golden cassettes
 * (`.cache/golden/cassettes/m2-*`) lie inside `.cache/golden`; any other nesting, or two inputs
 * with one target, is a plan defect. The enclosing inputs are placed first; a covered one is not
 * placed again (its digest is still its own).
 */
export function placementOf(
  inputs: readonly PlanInput[]
): { input: PlanInput; coveredBy: string | null }[] {
  const placed = inputs.filter((input) => input.kind !== "helper");
  const out = placed.map((input) => {
    let coveredBy: PlanInput | null = null;
    for (const other of placed) {
      if (other === input) continue;
      if (other.target === input.target)
        throw new ProvisionError(
          `plan defect: ${input.key} and ${other.key} both place ${input.target}`
        );
      if (!enclosingKinds.has(other.kind) || !strictlyInside(input.target, other.target)) continue;
      const expected = join(other.source as string, relative(other.target, input.target));
      if (input.source !== expected)
        throw new ProvisionError(
          `plan defect: ${input.key} (${input.target}) lies inside ${other.key} (${other.target}) but comes from ${String(input.source)}, not ${expected}`
        );
      // The outermost enclosing input covers it.
      if (coveredBy === null || strictlyInside(coveredBy.target, other.target)) coveredBy = other;
    }
    return { input, coveredBy: coveredBy?.key ?? null };
  });
  return [
    ...out.filter((entry) => entry.coveredBy === null),
    ...out.filter((entry) => entry.coveredBy !== null)
  ];
}

export interface DryRunEntry {
  input: PlanInput;
  /** Absolute path checked. */
  path: string;
  present: boolean;
  detail: string;
}

/**
 * The dry run (spec Tests): every input listed with whether its source is there; fails on a missing
 * one. The helper's line follows the route: (c) needs the main checkout's helper, its metallib and
 * the resource bundle it loads (so a missing main build is said before anything is placed or moved
 * to the Trash); (a) and (b) build in the worktree from its own `native/mlx-helper`.
 */
export function dryRun(
  plan: RunPlan,
  mainRoot: string,
  worktree: string,
  nodeModules: readonly string[],
  exists: (path: string) => boolean = existsSync,
  route: HelperRoute = "c"
): { entries: DryRunEntry[]; missing: DryRunEntry[] } {
  const entries: DryRunEntry[] = [];
  for (const input of planInputs(plan, nodeModules)) {
    if (input.kind === "helper") {
      if (route === "c") {
        const path = join(mainRoot, helperRelease);
        const wanted = [helperBinary, helperMetallib, join(helperRelease, requiredHelperBundle)];
        const absent = wanted.map((file) => join(mainRoot, file)).filter((file) => !exists(file));
        entries.push({
          input,
          path,
          present: absent.length === 0,
          detail:
            absent.length === 0
              ? "route (c): the main checkout's build, cloned (nothing is built)"
              : `route (c) needs the main checkout's build; missing: ${absent.join(", ")}`
        });
        continue;
      }
      const path = join(worktree, "native", "mlx-helper");
      entries.push({
        input,
        path,
        present: exists(join(path, "Package.swift")),
        detail: `route (${route}): built in the worktree from its own native/mlx-helper`
      });
      continue;
    }
    const root = join(mainRoot, input.source as string);
    const wanted =
      input.kind === "files"
        ? (input.files ?? []).map((file) => join(root, file))
        : input.requiredFiles
          ? input.requiredFiles.map((file) => join(root, file))
          : input.kind === "base" && plan.bases[input.key.slice(5)]?.layout === "journeys"
            ? [
                join(root, "base-j.json"),
                join(root, "profiles", "base"),
                join(root, "profiles", "base-empty")
              ]
            : [root];
    const absent = wanted.filter((path) => !exists(path));
    entries.push({
      input,
      path: root,
      present: absent.length === 0,
      detail: absent.length === 0 ? "present" : `missing: ${absent.join(", ")}`
    });
  }
  return { entries, missing: entries.filter((entry) => !entry.present) };
}

// ---------------------------------------------------------------------------------------------
// Digests.

export const sha256 = (bytes: string | Buffer): string =>
  createHash("sha256").update(bytes).digest("hex");

async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolvePromise, rejectPromise) => {
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", rejectPromise)
      .on("end", () => resolvePromise());
  });
  return hash.digest("hex");
}

/** Skipped inside every tree digest: caches a run may write without changing what it measures. */
const skippedNames = new Set([".vite", ".cache"]);

/**
 * A content digest of a tree: its sorted relative paths, each with the sha256 of its bytes (a
 * symlink with its target, never followed). Equal trees give equal digests wherever they lie.
 */
export async function treeDigest(
  root: string,
  skip: ReadonlySet<string> = skippedNames
): Promise<string> {
  const entries: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const names = (await readdir(dir)).sort();
    for (const name of names) {
      if (skip.has(name)) continue;
      const path = join(dir, name);
      const info = await lstat(path);
      const rel = relative(root, path).split(sep).join("/");
      if (info.isSymbolicLink()) entries.push(`L ${rel} -> ${await readlink(path)}`);
      else if (info.isDirectory()) await walk(path);
      else if (info.isFile()) entries.push(`F ${rel} ${await fileSha256(path)}`);
    }
  };
  const info = await lstat(root);
  if (info.isFile()) return fileSha256(root);
  await walk(root);
  return sha256(entries.join("\n"));
}

/**
 * The `node_modules` digest (D25): the sorted list of (relative path, `name@version`) of every
 * `package.json` under the trees, not following symbolic links and skipping `.vite/` and `.cache/`.
 */
export async function nodeModulesDigest(
  worktree: string,
  trees: readonly string[]
): Promise<string> {
  const entries: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (skippedNames.has(name)) continue;
      const path = join(dir, name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) await walk(path);
      else if (name === "package.json") {
        let label = "unreadable";
        try {
          const json = JSON.parse(await readFile(path, "utf8")) as {
            name?: unknown;
            version?: unknown;
          };
          label = `${String(json.name ?? "")}@${String(json.version ?? "")}`;
        } catch {
          /* a fixture package.json that is not JSON keeps the label */
        }
        entries.push(`${relative(worktree, path).split(sep).join("/")} ${label}`);
      }
    }
  };
  for (const tree of trees) await walk(join(worktree, tree));
  return sha256(entries.join("\n"));
}

/** Files under the trees modified after `sinceMs` (C8's newer-file scan); `.vite/` and `.cache/` skipped. */
export async function newerFiles(
  worktree: string,
  trees: readonly string[],
  sinceMs: number,
  limit = 50
): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= limit || skippedNames.has(name)) continue;
      const path = join(dir, name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) await walk(path);
      else if (info.mtimeMs > sinceMs + 1000)
        out.push(relative(worktree, path).split(sep).join("/"));
    }
  };
  for (const tree of trees) await walk(join(worktree, tree));
  return out;
}

type LockPackages = Record<
  string,
  { version?: string; resolved?: string; integrity?: string; link?: boolean }
>;

/**
 * The hidden lockfile (`node_modules/.package-lock.json`) against the commit's `package-lock.json`
 * (C8): every package the hidden one lists must be the lockfile's (version, resolved, integrity).
 */
export function hiddenLockfileCheck(
  hiddenText: string | null,
  lockText: string
): { sha256: string; matches: boolean; differences: string[] } {
  if (hiddenText === null)
    return {
      sha256: sha256(""),
      matches: false,
      differences: ["node_modules/.package-lock.json is absent"]
    };
  const differences: string[] = [];
  let hidden: LockPackages;
  let lock: LockPackages;
  try {
    hidden = (JSON.parse(hiddenText) as { packages?: LockPackages }).packages ?? {};
    lock = (JSON.parse(lockText) as { packages?: LockPackages }).packages ?? {};
  } catch {
    return { sha256: sha256(hiddenText), matches: false, differences: ["a lockfile is not JSON"] };
  }
  for (const [path, entry] of Object.entries(hidden)) {
    if (path === "") continue;
    const wanted = lock[path];
    if (wanted === undefined) differences.push(`${path} is not in package-lock.json`);
    else
      for (const field of ["version", "resolved", "integrity"] as const)
        if (entry[field] !== undefined && entry[field] !== wanted[field])
          differences.push(
            `${path}: ${field} ${String(entry[field])}, lockfile ${String(wanted[field])}`
          );
    if (differences.length >= 20) break;
  }
  return { sha256: sha256(hiddenText), matches: differences.length === 0, differences };
}

/** The counted lines under `native/mlx-helper/` the helper is built from (D24: no Tests, no .md). */
export function helperSourceFiles(tracked: readonly string[]): string[] {
  return tracked
    .filter((path) => path.startsWith("native/mlx-helper/"))
    .filter((path) => !path.includes("/Tests/") && !path.endsWith(".md"))
    .sort();
}

export async function helperSourcesDigest(
  worktree: string,
  tracked: readonly string[]
): Promise<string> {
  const lines: string[] = [];
  for (const path of helperSourceFiles(tracked)) {
    let digest: string;
    try {
      digest = await fileSha256(join(worktree, path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      throw new ProvisionError(
        `${join(worktree, path)} is tracked but missing from that working tree: the helper's sources cannot be compared`
      );
    }
    lines.push(`${path} ${digest}`);
  }
  return sha256(lines.join("\n"));
}

/** The `*.bundle` folders beside the helper (resources it loads at run time), sorted; none when the folder is absent. */
export function helperBundleNames(root: string): string[] {
  try {
    return readdirSync(join(root, helperRelease))
      .filter((name) => name.endsWith(".bundle"))
      .sort();
  } catch {
    return [];
  }
}

/** One digest over every resource bundle beside the helper: each bundle's name with its tree digest. */
export async function helperBundlesDigest(
  root: string,
  digest: (key: string, absolutePath: string) => Promise<string>
): Promise<{ sha256: string; names: string[] }> {
  const names = helperBundleNames(root);
  const lines: string[] = [];
  for (const name of names)
    lines.push(`${name} ${await digest("helperBundles", join(root, helperRelease, name))}`);
  return { sha256: sha256(lines.join("\n")), names };
}

// ---------------------------------------------------------------------------------------------
// The provisioning record.

export interface BasePreparation {
  source: string;
  /** The worktree commit the base was prepared at. */
  preparedAt: string;
  digest: string;
  migrations: { before: number | null; after: number | null } | null;
  legacyCleanup: unknown;
  verify: { command: string; ok: boolean; detail: string } | null;
  /**
   * The base's ranker after provisioning (`ranker-revalidation.ts`): `runtimeBuild` is the product's
   * build name its stored validation names (`memora-mlx-helper@sha256:<hex>`), with the build it named
   * before, whether the product's validation ran again, its parity class, pairs and duration.
   */
  ranker: RankerPreparation | null;
  areas: { asked: boolean; detail: string } | null;
}

/** The helper as provisioned: its route, digests, the bundles it loads, and the main checkout it came from. */
export interface HelperRecord {
  route: HelperRoute;
  sha256: string;
  sourcesSha256: string;
  metallibSha256: string;
  /** The resource bundles beside the helper (their digest is `digests.helperBundles`). */
  bundles: string[];
  /** The main checkout at provisioning: its HEAD, and whether its `native/` had no change (porcelain status empty). */
  mainCheckout: { head: string; nativeClean: boolean };
}

export interface ProvisioningRecord {
  schema: typeof provisioningSchema;
  provisionedAt: string;
  commit: string;
  mainCheckout: string;
  worktree: string;
  macosBuild: string;
  node: { path: string; version: string; sha256: string };
  helper: HelperRecord;
  sidecar: string;
  lockfile: { hiddenSha256: string; matchesCommit: boolean };
  /** Every input's digest, by key (`node_modules`, `cassette:<n>`, `base:<n>`, `input:<id>`, `helper`, `metallib`, `helperBundles`). */
  digests: Record<string, string>;
  bases: Record<string, BasePreparation>;
  cassettes: Record<string, string>;
  /** The node_modules trees and sidecar trees the newer-file scan walks. */
  scanned: string[];
}

export function readProvisioningRecord(worktree: string): ProvisioningRecord {
  const path = provisioningRecordPath(worktree);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ProvisionError(
      `${path} is not there or not JSON: provision the runner worktree first (exit-runs.md 7, duty 1: npx tsx scripts/nightly/provision.ts)`
    );
  }
  const record = raw as ProvisioningRecord;
  if (record.schema !== provisioningSchema)
    throw new ProvisionError(`${path} is not a ${provisioningSchema} record`);
  return record;
}

/**
 * C8's base rule (refresh 2026-11-20): every base's ranker validation names the provisioned helper,
 * by the product's build name. It checks the RECORD (what provisioning stored for each base, against
 * the helper the record names), not the bases' databases: a base's rows are read only by
 * provisioning, and the base's digest (`base:<name>`) is what tells a run that a clone changed since.
 */
export function baseHelperProblems(record: ProvisioningRecord): string[] {
  const out: string[] = [];
  const provisioned = mlxHelperBuildName(record.helper.sha256);
  for (const [name, base] of Object.entries(record.bases)) {
    if (base.ranker === null) continue;
    if (base.ranker.runtimeBuild !== provisioned)
      out.push(
        `base ${name}'s ranker validation names ${base.ranker.runtimeBuild.slice(0, 60)}, not the provisioned ${provisioned.slice(0, 37)}: re-provision (duty 1)`
      );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The observation C7 and C8 read (at a run's start and after its tally).

export interface ObservePorts {
  gitHead(cwd: string): string;
  gitStatus(cwd: string): string;
  gitTracked(cwd: string): string[];
  readText(path: string): string | null;
  digest(key: string, absolutePath: string): Promise<string>;
}

export interface Observation {
  head: string;
  statusPorcelain: string;
  newerFiles: string[];
  lockfileSha256: string;
  helperSourcesSha256: string;
  provisioningDigests: Record<string, string>;
}

/** The observation (verdict.ts `observedKeys`) and the C8 problems against the record. */
export async function observe(
  worktree: string,
  record: ProvisioningRecord,
  plan: RunPlan,
  ports: ObservePorts
): Promise<{ observation: Observation; problems: string[] }> {
  const problems: string[] = [];
  const nodeModules = record.scanned.filter((tree) => tree.endsWith("node_modules"));
  const provisioningDigests: Record<string, string> = {};
  for (const input of planInputs(plan, nodeModules)) {
    if (input.kind === "node_modules") continue;
    const key = input.key;
    const path = join(worktree, input.target);
    try {
      provisioningDigests[key] =
        input.kind === "files"
          ? sha256(
              (
                await Promise.all(
                  (input.files ?? []).map(
                    async (file) => `${file} ${await ports.digest(key, join(path, file))}`
                  )
                )
              ).join("\n")
            )
          : await ports.digest(key, path);
    } catch (error) {
      problems.push(`${key}: ${(error as Error).message.split("\n")[0]}`);
      provisioningDigests[key] = sha256(`unreadable ${key}`);
    }
  }
  provisioningDigests.node_modules = await nodeModulesDigest(worktree, nodeModules);
  try {
    provisioningDigests.metallib = await ports.digest("metallib", join(worktree, helperMetallib));
  } catch {
    problems.push("the helper's mlx.metallib is absent");
    provisioningDigests.metallib = sha256("unreadable metallib");
  }
  // The resource bundles the helper loads beside itself (cloned with `.build`): one gone or changed is C8.
  try {
    const bundles = await helperBundlesDigest(worktree, ports.digest);
    provisioningDigests.helperBundles = bundles.sha256;
    if (!bundles.names.includes(requiredHelperBundle))
      problems.push(`the helper's ${requiredHelperBundle} is absent from ${helperRelease}`);
  } catch (error) {
    problems.push(`the helper's resource bundles: ${(error as Error).message.split("\n")[0]}`);
    provisioningDigests.helperBundles = sha256("unreadable helperBundles");
  }
  for (const [key, digest] of Object.entries(record.digests))
    if (provisioningDigests[key] !== digest)
      problems.push(
        `${key}: digest ${provisioningDigests[key]?.slice(0, 12) ?? "absent"}, provisioned ${digest.slice(0, 12)}`
      );
  const hidden = hiddenLockfileCheck(
    ports.readText(join(worktree, "node_modules", ".package-lock.json")),
    ports.readText(join(worktree, "package-lock.json")) ?? "{}"
  );
  if (!hidden.matches)
    problems.push(
      `the hidden lockfile is not the commit's package-lock.json: ${hidden.differences.slice(0, 3).join("; ")}`
    );
  const helperSourcesSha256 = await helperSourcesDigest(worktree, ports.gitTracked(worktree));
  if (helperSourcesSha256 !== record.helper.sourcesSha256)
    problems.push(
      `the helper was built from other sources (${record.helper.sourcesSha256.slice(0, 12)}) than this commit's native/mlx-helper (${helperSourcesSha256.slice(0, 12)}): re-provision (duty 1)`
    );
  problems.push(...baseHelperProblems(record));
  const newer = await newerFiles(worktree, record.scanned, Date.parse(record.provisionedAt));
  return {
    observation: {
      head: ports.gitHead(worktree),
      statusPorcelain: ports.gitStatus(worktree),
      newerFiles: newer,
      lockfileSha256: hidden.sha256,
      helperSourcesSha256,
      provisioningDigests
    },
    problems
  };
}

export function realObservePorts(): ObservePorts {
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    gitHead: (cwd) => git(cwd, ["rev-parse", "HEAD"]).trim(),
    gitStatus: (cwd) => git(cwd, ["status", "--porcelain", "--untracked-files=all"]).trimEnd(),
    gitTracked: (cwd) => git(cwd, ["ls-files"]).split("\n").filter(Boolean),
    readText: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
    digest: (_key, path) => treeDigest(path)
  };
}

// ---------------------------------------------------------------------------------------------
// Provisioning itself (duty 1).

export interface ProvisionPorts extends ObservePorts {
  exists(path: string): boolean;
  /** `cp -cR <from> <to>` (APFS clone; `to` must not exist). */
  clone(from: string, to: string): Promise<void>;
  /** Moves a path to `~/.Trash` (never deleted). */
  trash(path: string): Promise<string>;
  /** Runs a command in the worktree; throws with its output on a non-zero exit. */
  exec(
    command: string,
    args: string[],
    options?: { env?: Record<string, string> }
  ): Promise<string>;
  /** Starts the clone's database, migrates, cleans and verifies it (a sidecar under the worktree). */
  prepareDatabase(clone: string): Promise<{
    migrations: { before: number | null; after: number | null };
    legacyCleanup: unknown;
    verify: { command: string; ok: boolean; detail: string };
  }>;
  /**
   * The base's ranker on the provisioned helper (`ranker-revalidation.ts`): judged as stored; when its
   * validation names another helper build, the product's own validation runs again on the provisioned
   * helper against the clone's database (smoke and 64-pair parity, no app start) and is stored as the
   * app stores it; a failure leaves the row as it was and refuses the base.
   */
  revalidateRanker(clone: string, helperSha256: string): Promise<RankerPreparation>;
  /**
   * Takes the machine lock (`LOCAL_MODEL_BUSY` of the main checkout) for the whole provisioning
   * (`holdMachineLock`): ANY existing line refuses, naming whose it is. The re-validations then run
   * under it (`lockHeldByCaller`); it is given back on every path, a signal included.
   */
  takeMachineLock(): Promise<{ release(): Promise<ReleaseResult> }>;
  /**
   * Why provisioning may not run now: a nightly run holds the machine (its `nightly:` line in
   * `LOCAL_MODEL_BUSY`, a live run without its log line, a held run-log lock, or a run left
   * unrecovered); a provisioning would move the helper and the bases away from a live process.
   */
  runLockProblems(): string[];
  /** The porcelain status of one path of a checkout (untracked files listed). */
  pathStatus(cwd: string, path: string): string;
  /** Asks Areas once on the soak base when its last result qualifies (refresh 2026-11-20) [I]. */
  askAreasOnce(clone: string): Promise<{ asked: boolean; detail: string }>;
  node(): { path: string; version: string };
  macosBuild(): string;
  now(): Date;
  log(message: string): void;
}

export interface ProvisionOptions {
  mainRoot: string;
  worktree: string;
  plan: RunPlan;
  helperRoute: HelperRoute;
  /** Replace inputs already in the worktree (moved to the Trash); without it an existing one refuses. */
  refresh: boolean;
}

const helperBuild = {
  a: { command: "npm", args: ["run", "mlx:build"] },
  b: {
    command: "swift",
    args: [
      "build",
      "-c",
      "release",
      "--build-system",
      "native",
      "--disable-automatic-resolution",
      "--package-path",
      "native/mlx-helper"
    ]
  }
} as const;

/** The helper's build command for routes (a) and (b) (D25); route (c), the default, builds nothing. */
export function helperBuildCommand(route: "a" | "b"): { command: string; args: readonly string[] } {
  return helperBuild[route];
}

/**
 * How the worktree gets its helper. (a) and (b) build it there. (c), the default since the first real provisioning
 * (2026-11-26, D83), builds nothing: the worktree takes a clone of the main checkout's `.build`, and the clone is
 * accepted only when its helper is byte for byte the main checkout's (the binary every base's ranker validation
 * names), its metallib is the 2026-10-13 one and the helper's sources are the same in both trees. Route (b) supposed
 * that `swift build` re-links nothing in a clone at another path; on the real machine it failed, and a helper that
 * did build there would be one no base was validated on.
 */
export type HelperRoute = "a" | "b" | "c";
export const helperRoutes: readonly HelperRoute[] = ["a", "b", "c"];

async function place(
  options: ProvisionOptions,
  ports: ProvisionPorts,
  source: string,
  target: string
) {
  const from = join(options.mainRoot, source);
  const to = join(options.worktree, target);
  if (!ports.exists(from))
    throw new ProvisionError(`${from} is missing: nothing to provision from`);
  if (ports.exists(to)) {
    if (!options.refresh)
      throw new ProvisionError(
        `${to} exists; pass --refresh to replace it (the old one goes to ~/.Trash)`
      );
    ports.log(`moved ${to} to ${await ports.trash(to)}`);
  }
  await mkdir(dirname(to), { recursive: true });
  await ports.clone(from, to);
}

/**
 * Why a provisioning may not start while a nightly run may be live (`run.ts` holds the machine from
 * its claim to its log line): the machine lock names a `nightly:` holder (alive or not: a dead run's
 * line is recovered first, `run.ts recover`), or the run log's start checks (`startRefusals`: a held
 * run-log lock, a live run folder without its log line, an unrecovered one) refuse. Empty: free.
 */
export function runLockRefusals(input: {
  logDir: string;
  lockText: string | null;
  liveness: LogLockLiveness;
}): string[] {
  const out: string[] = [];
  const lock = input.lockText === null ? null : parseLock(input.lockText);
  if (lock?.owner?.startsWith("nightly:"))
    out.push(
      `the machine lock is held by a nightly run (${lock.first.slice(0, 120)}): a provisioning would move the helper and the bases away from it`
    );
  for (const refusal of startRefusals({
    logDir: input.logDir,
    ownRunId: "",
    liveness: input.liveness
  }))
    out.push(`${refusal.condition}: ${refusal.detail}`);
  return out;
}

/**
 * Provisions the worktree: inputs, helper, bases, digests, the record, `.metadata_never_index`.
 * Refuses while a nightly run holds the machine, while ANY line stands in the machine lock (taken
 * once here, right after the run checks, and held until the record is written; given back on every
 * path), a dirty worktree (C7), an input it cannot find (the helper's per route) and, for route (c),
 * a main checkout whose `native/` has changes; every step is logged.
 */
export async function provision(
  options: ProvisionOptions,
  ports: ProvisionPorts
): Promise<ProvisioningRecord> {
  const running = ports.runLockProblems();
  if (running.length > 0)
    throw new ProvisionError(`a nightly run may be live: ${running.join("; ")}`);
  // The machine lock, once, before anything is trashed, cloned or migrated, until the record is written.
  const hold = await ports.takeMachineLock();
  let record: ProvisioningRecord;
  try {
    record = await provisionHeld(options, ports);
  } catch (error) {
    const released = await hold.release().catch((problem: unknown) => String(problem));
    if (released !== "removed")
      ports.log(`the machine lock's release after the refusal read ${released}: look at it`);
    throw error;
  }
  const released = await hold.release();
  if (released !== "removed")
    throw new ProvisionError(
      `the provisioning record is written, but the machine lock's release read ${released}, not removed: look at LOCAL_MODEL_BUSY before anything runs a model`
    );
  return record;
}

/** `provision` under the machine lock. */
async function provisionHeld(
  options: ProvisionOptions,
  ports: ProvisionPorts
): Promise<ProvisioningRecord> {
  const { worktree, plan } = options;
  const status = ports.gitStatus(worktree);
  if (status !== "")
    throw new ProvisionError(`the runner worktree is not clean (C7): ${status.slice(0, 200)}`);
  const commit = ports.gitHead(worktree);
  const nodeModules = workspaceNodeModules(options.mainRoot);
  const dry = dryRun(
    plan,
    options.mainRoot,
    worktree,
    nodeModules,
    ports.exists,
    options.helperRoute
  );
  if (dry.missing.length > 0)
    throw new ProvisionError(
      `missing inputs: ${dry.missing.map((entry) => `${entry.input.key} (${entry.detail})`).join("; ")}`
    );
  // The main checkout the helper comes from: its HEAD and whether native/ has changes there (route (c)
  // takes its build only from a native/ with none: an edited source would leave a binary built from
  // files no commit holds).
  const nativeStatus = ports.pathStatus(options.mainRoot, "native");
  const mainCheckout = {
    head: ports.gitHead(options.mainRoot),
    nativeClean: nativeStatus === ""
  };
  if (options.helperRoute === "c" && !mainCheckout.nativeClean)
    throw new ProvisionError(
      `the main checkout's native/ has changes (${nativeStatus.slice(0, 200)}): route (c) takes its build only from a native/ with none`
    );
  const inputs = planInputs(plan, nodeModules);
  for (const { input, coveredBy } of placementOf(inputs)) {
    if (input.kind === "base") continue;
    if (coveredBy !== null) {
      ports.log(`covered ${input.key}: placed with ${coveredBy}`);
      continue;
    }
    // The runbook's bootstrap clones node_modules first (provision.ts itself runs on them): a tree
    // whose packages are the main checkout's (same paths and name@version) stays as it is.
    if (
      input.kind === "node_modules" &&
      ports.exists(join(worktree, input.target)) &&
      (await nodeModulesDigest(worktree, [input.target])) ===
        (await nodeModulesDigest(options.mainRoot, [input.source as string]))
    ) {
      ports.log(`kept ${input.key}: already the main checkout's packages`);
      continue;
    }
    if (input.kind === "files") {
      for (const file of input.files ?? [])
        await place(options, ports, join(input.source as string, file), join(input.target, file));
    } else await place(options, ports, input.source as string, input.target);
    ports.log(`placed ${input.key}`);
  }

  // The helper: built in the worktree from its own native/** (routes a and b), or the main checkout's build cloned
  // and checked against it (route c). Never linked.
  const build = join(worktree, "native", "mlx-helper", ".build");
  const buildSource = join("native", "mlx-helper", ".build");
  if (options.helperRoute === "c") {
    // Whatever stands there (an earlier attempt's build) is not the main checkout's: it goes, and a fresh clone comes.
    if (ports.exists(build)) ports.log(`moved ${build} to ${await ports.trash(build)}`);
    await place(options, ports, buildSource, buildSource);
    ports.log("the helper by route (c): the main checkout's build, cloned; nothing is built");
  } else {
    if (!ports.exists(build)) await place(options, ports, buildSource, buildSource);
    const route = helperBuildCommand(options.helperRoute);
    ports.log(
      `building the helper by route (${options.helperRoute}): ${route.command} ${route.args.join(" ")}`
    );
    await ports.exec(route.command, [...route.args]);
  }
  if (options.helperRoute === "b") {
    const metallib = join(worktree, helperMetallib);
    if (ports.exists(metallib)) await ports.trash(metallib);
    await ports.clone(join(options.mainRoot, helperMetallib), metallib);
  }
  const helperSha = await ports.digest("helper", join(worktree, helperBinary));
  const metallibSha = await ports.digest("metallib", join(worktree, helperMetallib));
  if (
    options.helperRoute !== "a" &&
    !(
      metallibSha.startsWith(expectedMetallib.prefix) &&
      metallibSha.endsWith(expectedMetallib.suffix)
    )
  )
    throw new ProvisionError(
      `the cloned mlx.metallib is ${metallibSha}, not the 2026-10-13 one (${expectedMetallib.prefix}…${expectedMetallib.suffix}); route (${options.helperRoute}) is valid only with it`
    );
  if (options.helperRoute === "c") {
    const mainHelperSha = await ports.digest("helper", join(options.mainRoot, helperBinary));
    if (helperSha !== mainHelperSha)
      throw new ProvisionError(
        `the cloned helper is ${helperSha}, not the main checkout's ${mainHelperSha}: route (c) takes that binary or nothing`
      );
    const mainBundles = await helperBundlesDigest(options.mainRoot, ports.digest);
    const ownBundles = await helperBundlesDigest(worktree, ports.digest);
    if (mainBundles.sha256 !== ownBundles.sha256)
      throw new ProvisionError(
        `the cloned helper's resource bundles (${ownBundles.names.join(", ") || "none"}) are not the main checkout's (${mainBundles.names.join(", ") || "none"}): route (c) takes the build whole or nothing`
      );
    // This compares the two working trees' tracked files; it cannot prove what the main checkout's
    // binary was built from (the digest above and the bases' validations name the binary itself).
    const mainSourcesSha = await helperSourcesDigest(
      options.mainRoot,
      ports.gitTracked(options.mainRoot)
    );
    const ownSourcesSha = await helperSourcesDigest(worktree, ports.gitTracked(worktree));
    if (mainSourcesSha !== ownSourcesSha)
      throw new ProvisionError(
        `the helper's tracked source files differ between the main checkout's working tree (${mainSourcesSha.slice(0, 12)}) and the worktree's (${ownSourcesSha.slice(0, 12)}): route (c) takes the main checkout's binary only when the two trees hold the same helper sources`
      );
  }
  const bundleNames = helperBundleNames(worktree);
  if (!bundleNames.includes(requiredHelperBundle))
    throw new ProvisionError(
      `the helper's ${requiredHelperBundle} is missing from ${join(worktree, helperRelease)}: the helper cannot load a tokenizer without it`
    );
  const sourcesSha = await helperSourcesDigest(worktree, ports.gitTracked(worktree));

  // The bases: copy, start, migrate, clean, verify, re-validate, stop, digest.
  const bases: Record<string, BasePreparation> = {};
  for (const [name, base] of Object.entries(plan.bases)) {
    const target = join(basesRoot(worktree), name);
    await place(options, ports, base.source, relative(worktree, target));
    let database: Awaited<ReturnType<ProvisionPorts["prepareDatabase"]>> | null = null;
    if (base.layout === "journeys") {
      const record = JSON.parse(ports.readText(join(target, "base-j.json")) ?? "{}") as {
        cassette?: unknown;
      };
      if (record.cassette !== base.cassette)
        throw new ProvisionError(
          `${name}: its base-j.json names ${String(record.cassette)}, not ${base.cassette}`
        );
    } else {
      database = await ports.prepareDatabase(target);
      if (!database.verify.ok)
        throw new ProvisionError(
          `${name}: ${database.verify.command} failed: ${database.verify.detail}`
        );
    }
    const ranker = base.rankerRevalidation ? await ports.revalidateRanker(target, helperSha) : null;
    if (ranker !== null && ranker.runtimeBuild !== mlxHelperBuildName(helperSha))
      throw new ProvisionError(
        `${name}: its ranker validation names ${ranker.runtimeBuild}, not the provisioned helper ${mlxHelperBuildName(helperSha)} (C8)`
      );
    if (ranker !== null && !/^(?:passed|baseline|unchecked)$/u.test(ranker.parity))
      throw new ProvisionError(`${name}: the ranker's parity reads ${String(ranker.parity)}`);
    if (ranker !== null)
      ports.log(
        `${name}: ranker ${ranker.catalogId} on ${ranker.runtimeBuild.slice(0, 37)}… (was ${ranker.runtimeBuildBefore.slice(0, 37)}…), ${ranker.revalidated ? `re-validated in ${ranker.durationMs} ms, ${ranker.pairs ?? 0} pairs` : "not re-run"}, parity ${ranker.parity}`
      );
    const areas = base.areasAsk ? await ports.askAreasOnce(target) : null;
    bases[name] = {
      source: base.source,
      preparedAt: commit,
      digest: await ports.digest(`base:${name}`, target),
      migrations: database?.migrations ?? null,
      legacyCleanup: database?.legacyCleanup ?? null,
      verify: database?.verify ?? null,
      ranker,
      areas
    };
    ports.log(`prepared base ${name}`);
  }
  await writeFile(join(worktree, ".cache", "f6", "scratch", neverIndexName), "");

  const scanned = [...nodeModules, join("vendor", "sidecars")];
  const record: ProvisioningRecord = {
    schema: provisioningSchema,
    provisionedAt: ports.now().toISOString(),
    commit,
    mainCheckout: options.mainRoot,
    worktree,
    macosBuild: ports.macosBuild(),
    node: { ...ports.node(), sha256: await ports.digest("node", ports.node().path) },
    helper: {
      route: options.helperRoute,
      sha256: helperSha,
      sourcesSha256: sourcesSha,
      metallibSha256: metallibSha,
      bundles: bundleNames,
      mainCheckout
    },
    sidecar: sidecarVersion,
    lockfile: { hiddenSha256: "", matchesCommit: false },
    digests: {},
    bases,
    cassettes: {},
    scanned
  };
  const observed = await observe(worktree, record, plan, ports);
  record.digests = observed.observation.provisioningDigests;
  record.lockfile = {
    hiddenSha256: observed.observation.lockfileSha256,
    matchesCommit: !observed.problems.some((problem) => problem.startsWith("the hidden lockfile"))
  };
  if (!record.lockfile.matchesCommit)
    throw new ProvisionError(
      `node_modules is not the commit's package-lock.json: ${observed.problems.filter((p) => p.startsWith("the hidden")).join("; ")}`
    );
  for (const [key, digest] of Object.entries(record.digests))
    if (key.startsWith("cassette:")) record.cassettes[key.slice("cassette:".length)] = digest;
  await mkdir(dirname(provisioningRecordPath(worktree)), { recursive: true });
  await writeFile(provisioningRecordPath(worktree), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** `--check`: the record against the worktree now (the start check C8 without a run). */
export async function check(
  worktree: string,
  plan: RunPlan,
  ports: ObservePorts
): Promise<{ ok: boolean; problems: string[] }> {
  const record = readProvisioningRecord(worktree);
  const { observation, problems } = await observe(worktree, record, plan, ports);
  const all = [...problems];
  if (observation.newerFiles.length > 0)
    all.push(`files newer than the provisioning: ${observation.newerFiles.slice(0, 5).join(", ")}`);
  return { ok: all.length === 0, problems: all };
}

// ---------------------------------------------------------------------------------------------
// The real ports (run at night by the orchestrator; never by the tests).

/**
 * `npm run db:f6-drop:verify -w @app/db -- --profile <clone>` (T241's verifier) reads as the
 * provisioning records it: its last stdout line is `{ok, …}`; a base already past 0068 makes it
 * refuse ("already holds N migrations"), which is no failure here: the drop was verified when that
 * base was migrated, and the verifier exists for bases before it.
 */
export function readDropVerify(
  stdout: string,
  command: string
): { command: string; ok: boolean; detail: string } {
  const last = stdout.trim().split("\n").at(-1) ?? "";
  let json: { ok?: unknown; error?: unknown; gate?: unknown; migrations?: unknown };
  try {
    json = JSON.parse(last) as typeof json;
  } catch {
    return { command, ok: false, detail: `no JSON line: ${last.slice(0, 200)}` };
  }
  if (json.ok === true)
    return {
      command,
      ok: true,
      detail: `verified (gate ${JSON.stringify(json.gate ?? null).slice(0, 120)})`
    };
  const error = String(json.error ?? "failed");
  if (/already holds \d+ migrations/u.test(error))
    return { command, ok: true, detail: `not applicable: ${error.slice(0, 200)}` };
  return { command, ok: false, detail: error.slice(0, 300) };
}

/**
 * The base's database on its clone: T241's drop verifier first (it needs the history before 0068
 * and migrates to it itself), then a server on the clone, the migrations with the seed folder,
 * `cleanupLegacyClaimNodes` (T210), stop.
 */
async function realPrepareDatabase(worktree: string, clone: string) {
  for (const stale of [
    join(clone, "DevToolsActivePort"),
    join(clone, "database", "postgres-data", "postmaster.pid")
  ])
    if (existsSync(stale)) await rename(stale, `${stale}.copied`);
  const command = `npm run db:f6-drop:verify -w @app/db -- --profile ${clone}`;
  let stdout: string;
  try {
    stdout = execFileSync(
      "npm",
      ["run", "--silent", "db:f6-drop:verify", "-w", "@app/db", "--", "--profile", clone],
      { cwd: worktree, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
    );
  } catch (error) {
    // It exits 1 with its JSON line on stdout.
    stdout = String((error as { stdout?: unknown }).stdout ?? "");
  }
  const verify = readDropVerify(stdout, command);
  const server = await startProfileServer(clone, { repoRoot: worktree, allowIncomplete: true });
  const pool = createPgPool({ connectionString: server.connectionString, max: 2 });
  try {
    const count = async () => {
      try {
        return Number(
          (
            await pool.query<{ n: string }>(
              "select count(*)::text as n from drizzle.__drizzle_migrations"
            )
          ).rows[0]?.n
        );
      } catch {
        return null;
      }
    };
    const before = await count();
    // As the app's database service does (database-service.ts): the migrations with the seed folder.
    await runMigrations(pool, join(worktree, "packages", "db", "drizzle"), {
      seedFolder: join(worktree, "packages", "db", "seed")
    });
    const after = await count();
    // T210: right after the migrations, as the app's start does; never throws (its outcome is recorded).
    const legacyCleanup = await cleanupLegacyClaimNodes(pool, { logger: console });
    return { migrations: { before, after }, legacyCleanup, verify };
  } finally {
    await closePgPool(pool).catch(() => undefined);
    await server.stop();
  }
}

/** The last `lines` lines of a command's output, for a refusal (empty when there is none). */
export function outputTail(text: unknown, lines = 25): string {
  const value =
    typeof text === "string" ? text : Buffer.isBuffer(text) ? text.toString("utf8") : "";
  return value.trimEnd().split("\n").slice(-lines).join("\n");
}

/**
 * The refusal of a command that failed (the real `exec` port): its exit status or signal and the
 * tails of its stdout and stderr, so a build's error is never lost (the first provisioning lost
 * `swift build`'s).
 */
export function commandFailure(
  command: string,
  args: readonly string[],
  error: unknown
): ProvisionError {
  const failed = error as {
    status?: number | null;
    signal?: string | null;
    stdout?: unknown;
    stderr?: unknown;
    message?: string;
  };
  const how =
    typeof failed.status === "number"
      ? `exited ${failed.status}`
      : failed.signal
        ? `ended by ${failed.signal}`
        : `failed (${String(failed.message ?? error).split("\n")[0]})`;
  const stdout = outputTail(failed.stdout);
  const stderr = outputTail(failed.stderr);
  return new ProvisionError(
    `${[command, ...args].join(" ")} ${how}` +
      `\n--- stdout (last lines) ---\n${stdout || "(empty)"}` +
      `\n--- stderr (last lines) ---\n${stderr || "(empty)"}`
  );
}

export function realProvisionPorts(worktree: string): ProvisionPorts {
  const observePorts = realObservePorts();
  const log = (message: string) => console.error(`[provision] ${message}`);
  // The provisioning's hold of the machine lock: every re-validation runs under it.
  let hold: MachineLockHold | null = null;
  return {
    ...observePorts,
    exists: existsSync,
    clone: async (from, to) => {
      execFileSync("cp", ["-cR", from, to]);
    },
    trash: async (path) => {
      const target = join(homedir(), ".Trash", `${path.split(sep).at(-1)}-${Date.now()}`);
      await rename(path, target);
      return target;
    },
    exec: async (command, args, options) => {
      try {
        return execFileSync(command, args, {
          cwd: worktree,
          encoding: "utf8",
          maxBuffer: 256 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
          ...(options?.env ? { env: { ...process.env, ...options.env } } : {})
        });
      } catch (error) {
        throw commandFailure(command, args, error);
      }
    },
    prepareDatabase: (clone) => realPrepareDatabase(worktree, clone),
    revalidateRanker: async (clone, helperSha256) => {
      const base = clone.split(sep).at(-1) ?? clone;
      if (hold === null)
        throw new ProvisionError(
          `${base}: a re-validation runs only under the provisioning's machine lock`
        );
      // Before anything is started: the clone lies strictly inside the worktree's bases folder.
      assertCloneInsideBases(worktree, clone);
      const server = await startProfileServer(clone, { repoRoot: worktree, allowIncomplete: true });
      const pool = createPgPool({ connectionString: server.connectionString, max: 4 });
      try {
        return await revalidateBaseRanker(
          base,
          helperSha256,
          realRevalidationRuntime({
            base,
            pool,
            worktree,
            userDataPath: clone,
            lockPath: defaultLockPath(worktree),
            log,
            outerHold: hold,
            stopServerNow: () => stopPostgresNow(profilePaths(server.profileDir).dataDir)
          }),
          { lockHeldByCaller: true }
        );
      } finally {
        await closePgPool(pool).catch(() => undefined);
        await server.stop();
      }
    },
    takeMachineLock: async () => {
      const taken = await holdMachineLock({
        lockPath: defaultLockPath(worktree),
        pid: process.pid,
        log
      });
      hold = taken;
      return {
        release: async () => {
          const result = await taken.release();
          hold = null;
          return result;
        }
      };
    },
    runLockProblems: () =>
      runLockRefusals({
        logDir: defaultLogDir(worktree),
        lockText: observePorts.readText(defaultLockPath(worktree)),
        liveness: { isAlive: realIsAlive }
      }),
    pathStatus: (cwd, path) =>
      execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", path], {
        cwd,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024
      }).trimEnd(),
    askAreasOnce: async () => ({
      asked: false,
      detail: "not asked: the Areas route is not wired [I] (runbook)"
    }),
    node: () => ({ path: process.execPath, version: process.version }),
    macosBuild: () => execFileSync("sw_vers", ["-buildVersion"], { encoding: "utf8" }).trim(),
    now: () => new Date(),
    log
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      check: { type: "boolean" },
      "dry-run": { type: "boolean" },
      refresh: { type: "boolean" },
      "helper-route": { type: "string" }
    },
    strict: true
  });
  const worktree = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const mainRoot = mainCheckoutRoot(worktree);
  const plan = readRunPlan(
    JSON.parse(await readFile(join(worktree, "scripts", "nightly", "plan.json"), "utf8"))
  );
  if (values["dry-run"]) {
    const dryRoute = (values["helper-route"] ?? "c") as HelperRoute;
    if (!helperRoutes.includes(dryRoute)) throw new ProvisionError("--helper-route is a, b or c");
    const result = dryRun(
      plan,
      mainRoot,
      worktree,
      workspaceNodeModules(mainRoot),
      existsSync,
      dryRoute
    );
    for (const entry of result.entries)
      console.info(
        `${entry.present ? "ok     " : "MISSING"} ${entry.input.key.padEnd(34)} ${entry.path}  read by ${entry.input.readBy.join(", ") || "-"}${entry.present && entry.input.kind !== "helper" ? "" : `  (${entry.detail})`}`
      );
    return result.missing.length === 0 ? 0 : 1;
  }
  if (values.check) {
    const result = await check(worktree, plan, realObservePorts());
    for (const problem of result.problems) console.error(`C8: ${problem}`);
    console.info(
      result.ok
        ? "provisioning check: ok"
        : `provisioning check: ${result.problems.length} problem(s)`
    );
    return result.ok ? 0 : 1;
  }
  const route = (values["helper-route"] ?? "c") as HelperRoute;
  if (!helperRoutes.includes(route)) throw new ProvisionError("--helper-route is a, b or c");
  if (resolve(worktree) === resolve(mainRoot))
    throw new ProvisionError(
      "provision.ts runs from the runner worktree, never from the main checkout"
    );
  const record = await provision(
    { mainRoot, worktree, plan, helperRoute: route, refresh: values.refresh === true },
    realProvisionPorts(worktree)
  );
  console.info(
    `provisioned at ${record.provisionedAt}: ${Object.keys(record.digests).length} digests, ${canonicalJson(Object.keys(record.bases))}`
  );
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`[provision] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
  );
