// E9's enumeration (F6 D34, T190): every constant of the four groups is listed here with the file
// that uses it, the config key it is read from and the value it has always had. The test reads each
// file: it must name the config key and must no longer hold the literal. A constant added to a config
// module without a line here fails the last test, so the list cannot fall behind the configuration
// (the ratchet metric alone would be satisfied by a constant moved and never read).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultChunkingConfig, defaultImportConfig } from "@app/domain";
import { describe, expect, it } from "vitest";

import { knowledgeConfig } from "./knowledge.js";
import { lifecycleConfig, shutdownStepNames } from "./lifecycle.js";
import { networkConfig } from "./network.js";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const read = (path: string) => readFileSync(`${root}${path}`, "utf8");

const configs: Record<string, unknown> = {
  lifecycle: lifecycleConfig,
  import: defaultImportConfig,
  chunking: defaultChunkingConfig,
  network: networkConfig,
  knowledge: knowledgeConfig
};

const mebibyte = 1024 * 1024;
const main = "apps/desktop/src/main/";
const services = `${main}services/`;

interface Constant {
  /** The constant's name where it used to live. */
  name: string;
  /** Where it is read now. */
  file: string;
  /** The config module and key it comes from: `module.path`. */
  key: string;
  /** Its value, unchanged. */
  value: number;
  /** What the file must now contain, and what it must no longer contain. */
  reads: string;
  literal?: RegExp;
}

const stepValues: Record<(typeof shutdownStepNames)[number], number> = {
  windowAndTray: 2_000,
  serviceStartup: 300_000,
  soakDriver: 10_000,
  integrationGateway: 10_000,
  jobSupervisor: 30_000,
  topicTree: 5_000,
  localModels: 15_000,
  obsidianSync: 15_000,
  questions: 10_000,
  aiRuntime: 15_000,
  settings: 5_000,
  eventBus: 2_000,
  database: 45_000
};

const database = `${services}database-service.ts`;
const ingestion = `${services}ingestion-service.ts`;
const enrichment = `${services}metadata-enrichment-service.ts`;
const preview = `${services}source-url-preview.ts`;
const gateway = `${services}integration-gateway.ts`;
const estimate = "apps/desktop/src/renderer/components/onboarding/import-estimate.ts";

const constants: Constant[] = [
  // Group 1: lifecycle timeouts.
  ...shutdownStepNames.map((step): Constant => ({
    name: `shutdown step budget: ${step}`,
    file: `${main}index.ts`,
    key: `lifecycle.shutdown.stepBudgetsMs.${step}`,
    value: stepValues[step],
    reads: `budgets.${step}`
  })),
  {
    name: "shutdownExitGraceMs",
    file: `${services}application-shutdown.ts`,
    key: "lifecycle.shutdown.exitGraceMs",
    value: 15_000,
    reads: "lifecycleConfig.shutdown.exitGraceMs",
    literal: /15_000/u
  },
  {
    name: "database sidecar startupTimeoutMs",
    file: database,
    key: "lifecycle.database.sidecarStartupTimeoutMs",
    value: 30_000,
    reads: "lifecycleConfig.database.sidecarStartupTimeoutMs",
    literal: /startupTimeoutMs: 30_000/u
  },
  {
    name: "database sidecar shutdownTimeoutMs",
    file: database,
    key: "lifecycle.database.sidecarShutdownTimeoutMs",
    value: 10_000,
    reads: "lifecycleConfig.database.sidecarShutdownTimeoutMs",
    literal: /shutdownTimeoutMs: 10_000/u
  },
  {
    name: "database start deadline",
    file: database,
    key: "lifecycle.database.startDeadlineMs",
    value: 45_000,
    reads: "lifecycleConfig.database.startDeadlineMs",
    literal: /45_000/u
  },
  {
    name: "database migrations deadline",
    file: database,
    key: "lifecycle.database.migrationsDeadlineMs",
    value: 30_000,
    reads: "lifecycleConfig.database.migrationsDeadlineMs",
    literal: /^\s*30_000,$/mu
  },
  {
    name: "poolCloseTimeoutMs",
    file: database,
    key: "lifecycle.database.poolCloseTimeoutMs",
    value: 10_000,
    reads: "lifecycleConfig.database.poolCloseTimeoutMs",
    literal: /const poolCloseTimeoutMs/u
  },
  {
    name: "database pool idleTimeoutMillis",
    file: database,
    key: "lifecycle.database.poolIdleTimeoutMs",
    value: 30_000,
    reads: "lifecycleConfig.database.poolIdleTimeoutMs",
    literal: /idleTimeoutMillis: 30_000/u
  },
  {
    name: "database pool connectionTimeoutMillis",
    file: database,
    key: "lifecycle.database.poolConnectionTimeoutMs",
    value: 5_000,
    reads: "lifecycleConfig.database.poolConnectionTimeoutMs",
    literal: /connectionTimeoutMillis: 5_000/u
  },

  // Group 2: import and conversion caps, and the chunk size.
  {
    name: "MEMORA_MAX_IMPORT_BYTES default (dialog path)",
    file: ingestion,
    key: "import.maxBytes",
    value: 512 * mebibyte,
    reads: "importMaxBytes()",
    literal: /512 \* 1024 \* 1024/u
  },
  {
    name: "MEMORA_MAX_IMPORT_BYTES default (drop path)",
    file: `${services}import-drop.ts`,
    key: "import.maxBytes",
    value: 512 * mebibyte,
    reads: "importMaxBytes",
    literal: /512 \* 1024 \* 1024/u
  },
  {
    name: "preview length (main)",
    file: ingestion,
    key: "import.previewCharacters",
    value: 20_000,
    reads: "defaultImportConfig.previewCharacters",
    literal: /20_000/u
  },
  {
    name: "preview length (import estimate)",
    file: estimate,
    key: "import.previewCharacters",
    value: 20_000,
    reads: "defaultImportConfig.previewCharacters",
    literal: /= 20_000/u
  },
  {
    name: "prepared-file cutoff",
    file: ingestion,
    key: "import.preparedFileTtlMs",
    value: 30 * 60_000,
    reads: "defaultImportConfig.preparedFileTtlMs",
    literal: /30 \* 60_000/u
  },
  {
    name: "prepared files kept",
    file: ingestion,
    key: "import.preparedFilesMax",
    value: 10,
    reads: "defaultImportConfig.preparedFilesMax",
    literal: /size - 10;/u
  },
  {
    name: "docling timeout",
    file: ingestion,
    key: "import.docling.timeoutMs",
    value: 5 * 60_000,
    reads: "docling.timeoutMs",
    literal: /5 \* 60_000/u
  },
  {
    name: "docling output cap",
    file: ingestion,
    key: "import.docling.maxOutputBytes",
    value: 256 * mebibyte,
    reads: "docling.maxOutputBytes",
    literal: /256 \* 1024 \* 1024/u
  },
  {
    name: "docling pages",
    file: ingestion,
    key: "import.docling.maxPages",
    value: 500,
    reads: "docling.maxPages",
    literal: /MAX_PAGES, 500/u
  },
  {
    name: "docling threads",
    file: ingestion,
    key: "import.docling.numThreads",
    value: 4,
    reads: "docling.numThreads",
    literal: /NUM_THREADS, 4/u
  },
  {
    name: "chunk target (conversion)",
    file: "packages/conversion/src/chunking.ts",
    key: "chunking.targetCharacters",
    value: 1_600,
    reads: "defaultChunkingConfig.targetCharacters",
    literal: /1_600/u
  },
  {
    name: "chunk maximum (conversion)",
    file: "packages/conversion/src/chunking.ts",
    key: "chunking.maxCharacters",
    value: 2_400,
    reads: "defaultChunkingConfig.maxCharacters",
    literal: /2_400/u
  },
  {
    name: "charactersPerChunk (import estimate)",
    file: estimate,
    key: "chunking.targetCharacters",
    value: 1_600,
    reads: "defaultChunkingConfig.targetCharacters",
    literal: /1_600/u
  },

  // Group 3: network and enrichment.
  {
    name: "enrichment request timeout",
    file: enrichment,
    key: "network.enrichment.requestTimeoutMs",
    value: 5_000,
    reads: "networkConfig.enrichment.requestTimeoutMs",
    literal: /\?\? 5_000/u
  },
  {
    name: "Open Library request timeout",
    file: enrichment,
    key: "network.enrichment.openLibraryRequestTimeoutMs",
    value: 15_000,
    reads: "networkConfig.enrichment.openLibraryRequestTimeoutMs",
    literal: /15_000/u
  },
  {
    name: "Open Library interval",
    file: enrichment,
    key: "network.enrichment.openLibraryIntervalMs",
    value: 1_000,
    reads: "networkConfig.enrichment.openLibraryIntervalMs",
    literal: /\?\? 1_000/u
  },
  {
    name: "enrichment cache TTL",
    file: enrichment,
    key: "network.enrichment.cacheTtlMs",
    value: 24 * 60 * 60_000,
    reads: "networkConfig.enrichment.cacheTtlMs",
    literal: /24 \* 60 \* 60_000/u
  },
  {
    name: "failed cover preview TTL",
    file: enrichment,
    key: "network.enrichment.failedPreviewTtlMs",
    value: 5 * 60_000,
    reads: "networkConfig.enrichment.failedPreviewTtlMs",
    literal: /5 \* 60_000/u
  },
  {
    name: "cover download cap",
    file: enrichment,
    key: "network.enrichment.coverMaxBytes",
    value: 10 * mebibyte,
    reads: "networkConfig.enrichment.coverMaxBytes",
    literal: /10 \* 1024 \* 1024/u
  },
  {
    name: "cover preview cap",
    file: enrichment,
    key: "network.enrichment.coverPreviewMaxBytes",
    value: 2 * mebibyte,
    reads: "networkConfig.enrichment.coverPreviewMaxBytes",
    literal: /2 \* 1024 \* 1024/u
  },
  {
    name: "cover preview candidates",
    file: enrichment,
    key: "network.enrichment.coverPreviewCandidates",
    value: 5,
    reads: "networkConfig.enrichment.coverPreviewCandidates",
    literal: /index >= 5/u
  },
  {
    name: "URL preview fetch timeout",
    file: preview,
    key: "network.urlPreview.fetchTimeoutMs",
    value: 12_000,
    reads: "networkConfig.urlPreview.fetchTimeoutMs",
    literal: /12_000/u
  },
  {
    name: "URL preview body cap",
    file: preview,
    key: "network.urlPreview.bodyMaxBytes",
    value: 5 * mebibyte,
    reads: "networkConfig.urlPreview.bodyMaxBytes",
    literal: /5 \* 1024 \* 1024/u
  },
  {
    name: "maxBodyBytes (gateway)",
    file: gateway,
    key: "network.gateway.bodyMaxBytes",
    value: 10 * mebibyte,
    reads: "networkConfig.gateway.bodyMaxBytes",
    literal: /const maxBodyBytes/u
  },
  {
    name: "sessionLifetimeMs (gateway)",
    file: gateway,
    key: "network.gateway.sessionLifetimeMs",
    value: 24 * 60 * 60 * 1000,
    reads: "networkConfig.gateway.sessionLifetimeMs",
    literal: /const sessionLifetimeMs/u
  },

  // Group 4: knowledge and Obsidian.
  {
    name: "askTimeoutMs",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askTimeoutMs",
    value: 120_000,
    reads: "knowledgeConfig.askTimeoutMs",
    literal: /120_000/u
  },
  {
    name: "askRateLimitWait",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askRateLimitWait.maxWaitMs",
    value: 30_000,
    reads: "knowledgeConfig.askRateLimitWait",
    literal: /30_000/u
  },
  {
    name: "askRateLimitWait reserve",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askRateLimitWait.reserveMs",
    value: 15_000,
    reads: "knowledgeConfig.askRateLimitWait",
    literal: /15_000/u
  },
  {
    name: "relationMaintenanceIntervalMs",
    file: `${services}job-supervisor.ts`,
    key: "knowledge.relationMaintenanceIntervalMs",
    value: 30_000,
    reads: "knowledgeConfig.relationMaintenanceIntervalMs",
    literal: /const relationMaintenanceIntervalMs/u
  },
  ...(
    [
      ["pageTargets", 200],
      ["pageBytes", 4_000_000],
      ["pageMs", 1_000],
      ["fileBytes", 2_000_000],
      ["renderBatch", 8],
      ["reportedFailures", 50]
    ] as const
  ).map(([key, value]): Constant => ({
    name: `Obsidian delivery ${key}`,
    file: `${services}obsidian-wiki-projection.ts`,
    key: `knowledge.obsidianDelivery.${key}`,
    value,
    reads: "knowledgeConfig.obsidianDelivery",
    literal: new RegExp(`^\\s*${key}: [0-9_]+,?$`, "mu")
  }))
];

const valueAt = (key: string): unknown => {
  const [module, ...path] = key.split(".");
  return path.reduce<unknown>(
    (node, part) => (node as Record<string, unknown>)[part as string],
    configs[module as string]
  );
};

const leaves = (module: string, node: unknown, path: string[] = []): string[] =>
  typeof node === "number"
    ? [[module, ...path].join(".")]
    : Object.entries(node as Record<string, unknown>).flatMap(([part, child]) =>
        leaves(module, child, [...path, part])
      );

/** The shutdown steps of `index.ts`: the block between the two functions around them. */
const shutdownBlock = () => {
  const text = read(`${main}index.ts`);
  const start = text.indexOf("function shutdownSteps()");
  const end = text.indexOf("function describeAiLanes");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
};

describe("every constant of the four typed-default groups is read from its config module (E9)", () => {
  it.each(constants.map((constant) => [constant.name, constant] as const))(
    "%s",
    (_name, constant) => {
      expect(valueAt(constant.key)).toBe(constant.value);
      const text = constant.file.endsWith("index.ts") ? shutdownBlock() : read(constant.file);
      expect(text).toContain(constant.reads);
      if (constant.literal) expect(text).not.toMatch(constant.literal);
      if (constant.file.endsWith("index.ts")) expect(text).not.toMatch(/timeoutMs: [0-9_]+,/u);
    }
  );

  it("lists every number the five config modules hold", () => {
    const held = Object.entries(configs)
      .flatMap(([module, config]) => leaves(module, config))
      .sort();
    const listed = [...new Set(constants.map((constant) => constant.key))].sort();
    expect(listed).toEqual(held);
  });

  it("keeps the environment out of the domain modules", () => {
    for (const file of ["import-config.ts", "chunking-config.ts"])
      expect(read(`packages/domain/src/${file}`)).not.toMatch(/process\.env/u);
  });

  it("applies the environment only in the main config modules that have an override", () => {
    for (const file of ["lifecycle.ts", "network.ts", "knowledge.ts"])
      expect(read(`${main}config/${file}`)).not.toMatch(/process\.env/u);
    expect(read(`${main}config/import.ts`)).toMatch(/MEMORA_MAX_IMPORT_BYTES/u);
  });
});
