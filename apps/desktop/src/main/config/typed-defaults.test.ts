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
  reads: Array<string | RegExp>;
  literal?: RegExp;
}

/** The label each step carries in `index.ts` (its log name). */
const stepLabels: Record<(typeof shutdownStepNames)[number], string> = {
  windowAndTray: "window and tray",
  serviceStartup: "service startup",
  soakDriver: "soak driver and fake providers",
  integrationGateway: "integration gateway",
  jobSupervisor: "job supervisor",
  topicTree: "topic tree",
  localModels: "local models",
  obsidianSync: "Obsidian sync",
  questions: "questions",
  aiRuntime: "AI runtime",
  settings: "settings",
  eventBus: "event bus",
  database: "database"
};

/** `name: "<label>"` then, past any comments, `timeoutMs: budgets.<key>` in the same step object. */
const ownBudget = (step: (typeof shutdownStepNames)[number]) =>
  new RegExp(
    `name: "${stepLabels[step]}",\\s*(?:\\/\\/[^\\n]*\\s*)*timeoutMs: budgets\\.${step},`,
    "u"
  );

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
const cropKeeper = `${services}crop-keeper.ts`;
const figureDescriber = `${services}figure-describer.ts`;
const webImageKeeper = `${services}web-image-keeper.ts`;
const capturedPictures = `${services}captured-pictures.ts`;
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
    reads: [ownBudget(step)]
  })),
  {
    name: "shutdownExitGraceMs",
    file: `${services}application-shutdown.ts`,
    key: "lifecycle.shutdown.exitGraceMs",
    value: 15_000,
    reads: ["lifecycleConfig.shutdown.exitGraceMs"],
    literal: /15_000/u
  },
  {
    name: "database sidecar startupTimeoutMs",
    file: database,
    key: "lifecycle.database.sidecarStartupTimeoutMs",
    value: 30_000,
    reads: ["lifecycleConfig.database.sidecarStartupTimeoutMs"],
    literal: /startupTimeoutMs: 30_000/u
  },
  {
    name: "database sidecar shutdownTimeoutMs",
    file: database,
    key: "lifecycle.database.sidecarShutdownTimeoutMs",
    value: 10_000,
    reads: ["lifecycleConfig.database.sidecarShutdownTimeoutMs"],
    literal: /shutdownTimeoutMs: 10_000/u
  },
  {
    name: "database start deadline",
    file: database,
    key: "lifecycle.database.startDeadlineMs",
    value: 45_000,
    reads: ["lifecycleConfig.database.startDeadlineMs"],
    literal: /45_000/u
  },
  {
    name: "database migrations deadline",
    file: database,
    key: "lifecycle.database.migrationsDeadlineMs",
    value: 30_000,
    reads: ["lifecycleConfig.database.migrationsDeadlineMs"],
    literal: /^\s*30_000,$/mu
  },
  {
    name: "poolCloseTimeoutMs",
    file: database,
    key: "lifecycle.database.poolCloseTimeoutMs",
    value: 10_000,
    reads: ["lifecycleConfig.database.poolCloseTimeoutMs"],
    literal: /const poolCloseTimeoutMs/u
  },
  {
    name: "database pool idleTimeoutMillis",
    file: database,
    key: "lifecycle.database.poolIdleTimeoutMs",
    value: 30_000,
    reads: ["lifecycleConfig.database.poolIdleTimeoutMs"],
    literal: /idleTimeoutMillis: 30_000/u
  },
  {
    name: "database pool connectionTimeoutMillis",
    file: database,
    key: "lifecycle.database.poolConnectionTimeoutMs",
    value: 5_000,
    reads: ["lifecycleConfig.database.poolConnectionTimeoutMs"],
    literal: /connectionTimeoutMillis: 5_000/u
  },

  // Group 2: import and conversion caps, and the chunk size.
  {
    name: "MEMORA_MAX_IMPORT_BYTES default (dialog path)",
    file: ingestion,
    key: "import.maxBytes",
    value: 512 * mebibyte,
    reads: [/importMaxBytes\(/u],
    literal: /512 \* 1024 \* 1024/u
  },
  {
    name: "MEMORA_MAX_IMPORT_BYTES default (drop path)",
    file: `${services}import-drop.ts`,
    key: "import.maxBytes",
    value: 512 * mebibyte,
    reads: [/importMaxBytes\(/u],
    literal: /512 \* 1024 \* 1024/u
  },
  {
    name: "preview length (main)",
    file: ingestion,
    key: "import.previewCharacters",
    value: 20_000,
    reads: ["defaultImportConfig.previewCharacters"],
    literal: /20_000/u
  },
  {
    name: "preview length (import estimate)",
    file: estimate,
    key: "import.previewCharacters",
    value: 20_000,
    reads: ["defaultImportConfig.previewCharacters"],
    literal: /= 20_000/u
  },
  {
    name: "prepared-file cutoff",
    file: ingestion,
    key: "import.preparedFileTtlMs",
    value: 30 * 60_000,
    reads: ["defaultImportConfig.preparedFileTtlMs"],
    literal: /30 \* 60_000/u
  },
  {
    name: "prepared files kept",
    file: ingestion,
    key: "import.preparedFilesMax",
    value: 10,
    reads: ["defaultImportConfig.preparedFilesMax"],
    literal: /size - 10;/u
  },
  {
    name: "docling timeout",
    file: ingestion,
    key: "import.docling.timeoutMs",
    value: 5 * 60_000,
    reads: ["docling.timeoutMs"],
    literal: /5 \* 60_000/u
  },
  {
    name: "docling output cap",
    file: ingestion,
    key: "import.docling.maxOutputBytes",
    value: 256 * mebibyte,
    reads: ["docling.maxOutputBytes"],
    literal: /256 \* 1024 \* 1024/u
  },
  {
    name: "docling pages",
    file: ingestion,
    key: "import.docling.maxPages",
    value: 500,
    reads: ["docling.maxPages"],
    literal: /MAX_PAGES, 500/u
  },
  {
    name: "docling threads",
    file: ingestion,
    key: "import.docling.numThreads",
    value: 4,
    reads: ["docling.numThreads"],
    literal: /NUM_THREADS, 4/u
  },
  {
    name: "formula crops per conversion",
    file: ingestion,
    key: "import.formulaOcr.maxFormulas",
    value: 300,
    reads: ["formulaOcr.maxFormulas"]
  },
  {
    name: "formula crops read at once",
    file: ingestion,
    key: "import.formulaOcr.concurrency",
    value: 4,
    reads: ["formulaOcr.concurrency"]
  },
  {
    name: "picture and table crops per conversion",
    file: cropKeeper,
    key: "import.crops.maxElements",
    value: 500,
    reads: ["crops.maxElements"]
  },
  {
    name: "smallest picture kept (points)",
    file: cropKeeper,
    key: "import.crops.minSidePoints",
    value: 40,
    reads: ["crops.minSidePoints"]
  },
  {
    name: "crop resolution (x 72 dpi)",
    file: cropKeeper,
    key: "import.crops.imagesScale",
    value: 2,
    reads: ["crops.imagesScale"]
  },
  {
    name: "unclaimed crop lifetime",
    file: cropKeeper,
    key: "import.crops.orphanTtlMs",
    value: 24 * 60 * 60_000,
    reads: ["crops.orphanTtlMs"]
  },
  {
    name: "pictures described per conversion",
    file: figureDescriber,
    key: "import.figures.maxDescriptions",
    value: 40,
    reads: ["figures.maxDescriptions"]
  },
  {
    name: "pictures described at once",
    file: figureDescriber,
    key: "import.figures.concurrency",
    value: 3,
    reads: ["figures.concurrency"]
  },
  {
    name: "figure description output (tokens)",
    file: figureDescriber,
    key: "import.figures.maxOutputTokens",
    value: 900,
    reads: ["figures.maxOutputTokens"]
  },
  {
    name: "figure description timeout",
    file: figureDescriber,
    key: "import.figures.callTimeoutMs",
    value: 120_000,
    reads: ["figures.callTimeoutMs"]
  },
  {
    name: "longest figure description (chars)",
    file: figureDescriber,
    key: "import.figures.maxDescriptionChars",
    value: 1_600,
    reads: ["figures.maxDescriptionChars"]
  },
  {
    name: "longest figure read text (chars)",
    file: figureDescriber,
    key: "import.figures.maxTextChars",
    value: 1_200,
    reads: ["figures.maxTextChars"]
  },
  {
    name: "web pictures kept per page",
    file: webImageKeeper,
    key: "import.webImages.maxImages",
    value: 30,
    reads: ["webImages.maxImages"]
  },
  {
    name: "web pictures described per page",
    file: webImageKeeper,
    key: "import.webImages.maxDescriptions",
    value: 12,
    reads: ["webImages.maxDescriptions"]
  },
  {
    name: "web pictures fetched at once",
    file: webImageKeeper,
    key: "import.webImages.concurrency",
    value: 4,
    reads: ["webImages.concurrency"]
  },
  {
    name: "web picture fetch timeout",
    file: webImageKeeper,
    key: "import.webImages.fetchTimeoutMs",
    value: 15_000,
    reads: ["webImages.fetchTimeoutMs"]
  },
  {
    name: "largest web picture (bytes)",
    file: webImageKeeper,
    key: "import.webImages.maxBytesPerImage",
    value: 5 * 1024 * 1024,
    reads: ["webImages.maxBytesPerImage"]
  },
  {
    name: "web pictures per page (bytes)",
    file: webImageKeeper,
    key: "import.webImages.maxTotalBytes",
    value: 40 * 1024 * 1024,
    reads: ["webImages.maxTotalBytes"]
  },
  {
    name: "narrowest web picture kept (px)",
    file: webImageKeeper,
    key: "import.webImages.minWidthPixels",
    value: 160,
    reads: ["webImages.minWidthPixels"]
  },
  {
    name: "shortest web picture kept (px)",
    file: webImageKeeper,
    key: "import.webImages.minHeightPixels",
    value: 100,
    reads: ["webImages.minHeightPixels"]
  },
  {
    name: "captured pictures held (ms)",
    file: capturedPictures,
    key: "import.webImages.heldTtlMs",
    value: 300_000,
    reads: ["webImages.heldTtlMs"]
  },
  {
    name: "captured pictures held (bytes)",
    file: capturedPictures,
    key: "import.webImages.heldMaxBytes",
    value: 80 * 1024 * 1024,
    reads: ["webImages.heldMaxBytes"]
  },
  {
    name: "chapter review: shortest text asked about",
    file: `${services}chapter-review.ts`,
    key: "import.chapterReview.minCharacters",
    value: 60_000,
    reads: ["chapterReview.minCharacters"]
  },
  {
    name: "chapter review: fewest units asked about",
    file: `${services}chapter-review.ts`,
    key: "import.chapterReview.minUnits",
    value: 2,
    reads: ["chapterReview.minUnits"]
  },
  {
    name: "chunk target (conversion)",
    file: "packages/conversion/src/chunking.ts",
    key: "chunking.targetCharacters",
    value: 1_600,
    reads: ["defaultChunkingConfig.targetCharacters"],
    literal: /1_600/u
  },
  {
    name: "chunk maximum (conversion)",
    file: "packages/conversion/src/chunking.ts",
    key: "chunking.maxCharacters",
    value: 2_400,
    reads: ["defaultChunkingConfig.maxCharacters"],
    literal: /2_400/u
  },
  {
    name: "charactersPerChunk (import estimate)",
    file: estimate,
    key: "chunking.targetCharacters",
    value: 1_600,
    reads: ["defaultChunkingConfig.targetCharacters"],
    literal: /1_600/u
  },

  // Group 3: network and enrichment.
  {
    name: "enrichment request timeout",
    file: enrichment,
    key: "network.enrichment.requestTimeoutMs",
    value: 5_000,
    reads: [
      /this\.timeoutMs = options\.timeoutMs \?\?\s+networkConfig\.enrichment\.requestTimeoutMs/u
    ],
    literal: /\?\? 5_000/u
  },
  {
    name: "Open Library request timeout",
    file: enrichment,
    key: "network.enrichment.openLibraryRequestTimeoutMs",
    value: 15_000,
    reads: [
      /this\.options\.timeoutMs \?\?\s+networkConfig\.enrichment\.openLibraryRequestTimeoutMs/u
    ],
    literal: /15_000/u
  },
  {
    name: "Open Library interval",
    file: enrichment,
    key: "network.enrichment.openLibraryIntervalMs",
    value: 1_000,
    reads: ["networkConfig.enrichment.openLibraryIntervalMs"],
    literal: /\?\? 1_000/u
  },
  {
    name: "enrichment cache TTL",
    file: enrichment,
    key: "network.enrichment.cacheTtlMs",
    value: 24 * 60 * 60_000,
    reads: ["networkConfig.enrichment.cacheTtlMs"],
    literal: /24 \* 60 \* 60_000/u
  },
  {
    name: "failed cover preview TTL",
    file: enrichment,
    key: "network.enrichment.failedPreviewTtlMs",
    value: 5 * 60_000,
    reads: ["networkConfig.enrichment.failedPreviewTtlMs"],
    literal: /5 \* 60_000/u
  },
  {
    name: "cover download cap",
    file: enrichment,
    key: "network.enrichment.coverMaxBytes",
    value: 10 * mebibyte,
    reads: ["networkConfig.enrichment.coverMaxBytes"],
    literal: /10 \* 1024 \* 1024/u
  },
  {
    name: "cover preview cap",
    file: enrichment,
    key: "network.enrichment.coverPreviewMaxBytes",
    value: 2 * mebibyte,
    reads: ["networkConfig.enrichment.coverPreviewMaxBytes"],
    literal: /2 \* 1024 \* 1024/u
  },
  {
    name: "cover preview candidates",
    file: enrichment,
    key: "network.enrichment.coverPreviewCandidates",
    value: 5,
    reads: ["networkConfig.enrichment.coverPreviewCandidates"],
    literal: /index >= 5/u
  },
  {
    name: "URL preview fetch timeout",
    file: preview,
    key: "network.urlPreview.fetchTimeoutMs",
    value: 12_000,
    reads: ["networkConfig.urlPreview.fetchTimeoutMs"],
    literal: /12_000/u
  },
  {
    name: "URL preview body cap",
    file: preview,
    key: "network.urlPreview.bodyMaxBytes",
    value: 5 * mebibyte,
    reads: ["networkConfig.urlPreview.bodyMaxBytes"],
    literal: /5 \* 1024 \* 1024/u
  },
  // The gateway reads `this.config`, which is `networkConfig.gateway` unless a test passes its own.
  {
    name: "maxBodyBytes (gateway)",
    file: gateway,
    key: "network.gateway.bodyMaxBytes",
    value: 10 * mebibyte,
    reads: ["options.config ?? networkConfig.gateway", "this.config.bodyMaxBytes"],
    literal: /const maxBodyBytes/u
  },
  {
    name: "sessionLifetimeMs (gateway)",
    file: gateway,
    key: "network.gateway.sessionLifetimeMs",
    value: 24 * 60 * 60 * 1000,
    reads: ["options.config ?? networkConfig.gateway", "this.config.sessionLifetimeMs"],
    literal: /const sessionLifetimeMs/u
  },
  {
    name: "gateway default port",
    file: gateway,
    key: "network.gateway.defaultPort",
    value: 47_831,
    reads: ["this.config.defaultPort"],
    literal: /47_?831/u
  },
  {
    name: "gateway fallback ports",
    file: gateway,
    key: "network.gateway.fallbackPortCount",
    value: 9,
    reads: ["config.fallbackPortCount"]
  },
  {
    name: "gateway session sweep",
    file: gateway,
    key: "network.gateway.sessionSweepIntervalMs",
    value: 60_000,
    reads: ["this.config.sessionSweepIntervalMs"]
  },
  {
    name: "gateway sessions per client",
    file: gateway,
    key: "network.gateway.sessionsPerClientMax",
    value: 8,
    reads: ["this.config.sessionsPerClientMax"]
  },
  {
    name: "gateway failed authentications",
    file: gateway,
    key: "network.gateway.authFailureLimit",
    value: 10,
    reads: ["this.config.authFailureLimit"]
  },
  {
    name: "gateway failed authentication window",
    file: gateway,
    key: "network.gateway.authFailureWindowMs",
    value: 60_000,
    reads: ["this.config.authFailureWindowMs"]
  },
  {
    name: "gateway authentication pause",
    file: gateway,
    key: "network.gateway.authLockoutMs",
    value: 30_000,
    reads: ["this.config.authLockoutMs"]
  },
  {
    name: "gateway remembered failing client ids",
    file: gateway,
    key: "network.gateway.authFailureKeysMax",
    value: 1_000,
    reads: ["this.config.authFailureKeysMax"]
  },
  {
    name: "gateway job poll",
    file: gateway,
    key: "network.gateway.jobPollIntervalMs",
    value: 500,
    reads: ["this.config.jobPollIntervalMs"],
    literal: /scheduleJobPolling\(500\)/u
  },
  {
    name: "gateway followed jobs per session",
    file: gateway,
    key: "network.gateway.followedJobsPerSessionMax",
    value: 200,
    reads: ["this.config.followedJobsPerSessionMax"]
  },
  {
    name: "gateway refused-request log interval",
    file: gateway,
    key: "network.gateway.refusedLogIntervalMs",
    value: 60_000,
    reads: ["this.config.refusedLogIntervalMs"]
  },
  {
    name: "gateway reads that may miss a followed job",
    file: gateway,
    key: "network.gateway.followedJobMissesMax",
    value: 2,
    reads: ["this.config.followedJobMissesMax"]
  },
  {
    name: "YouTube details timeout",
    file: `${services}youtube-service.ts`,
    key: "network.youtube.infoTimeoutMs",
    value: 15_000,
    reads: ["networkConfig.youtube", "this.limits.infoTimeoutMs"]
  },
  {
    name: "YouTube transcript timeout",
    file: `${services}youtube-service.ts`,
    key: "network.youtube.transcriptTimeoutMs",
    value: 15_000,
    reads: ["networkConfig.youtube", "this.limits.transcriptTimeoutMs"]
  },
  {
    name: "YouTube caption tracks",
    file: `${services}youtube-service.ts`,
    key: "network.youtube.captionTracksMax",
    value: 20,
    reads: ["networkConfig.youtube", "this.limits.captionTracksMax"],
    literal: /const captionTracksMax/u
  },
  {
    name: "YouTube caption tracks a transcript is chosen from",
    file: `${services}youtube-service.ts`,
    key: "network.youtube.captionTracksScannedMax",
    value: 200,
    reads: ["networkConfig.youtube", "this.limits.captionTracksScannedMax"]
  },
  {
    name: "YouTube caption tracks fetched",
    file: `${services}youtube-service.ts`,
    key: "network.youtube.captionFetchesMax",
    value: 3,
    reads: ["networkConfig.youtube", "this.limits.captionFetchesMax"]
  },

  // Group 4: knowledge and Obsidian.
  {
    name: "askTimeoutMs",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askTimeoutMs",
    value: 120_000,
    reads: ["knowledgeConfig.askTimeoutMs"],
    literal: /120_000/u
  },
  {
    name: "askRateLimitWait",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askRateLimitWait.maxWaitMs",
    value: 30_000,
    reads: ["knowledgeConfig.askRateLimitWait", "askRateLimitWait.maxWaitMs"],
    literal: /30_000/u
  },
  {
    name: "askRateLimitWait reserve",
    file: `${services}consultation-service.ts`,
    key: "knowledge.askRateLimitWait.reserveMs",
    value: 15_000,
    reads: ["knowledgeConfig.askRateLimitWait", "askRateLimitWait.reserveMs"],
    literal: /15_000/u
  },
  {
    name: "relationMaintenanceIntervalMs",
    file: `${services}job-supervisor.ts`,
    key: "knowledge.relationMaintenanceIntervalMs",
    value: 30_000,
    reads: ["knowledgeConfig.relationMaintenanceIntervalMs"],
    literal: /const relationMaintenanceIntervalMs/u
  },
  ...(
    [
      ["pageTargets", 200, ["config.pageTargets"]],
      ["pageBytes", 4_000_000, ["config.pageBytes"]],
      ["pageMs", 1_000, ["config.pageMs"]],
      ["fileBytes", 2_000_000, ["this.delivery().fileBytes", "obsidianDeliveryConfig.fileBytes"]],
      ["renderBatch", 8, ["config.renderBatch"]],
      ["reportedFailures", 50, ["config.reportedFailures"]]
    ] as const
  ).map(([key, value, sites]): Constant => ({
    name: `Obsidian delivery ${key}`,
    file: `${services}obsidian-wiki-projection.ts`,
    key: `knowledge.obsidianDelivery.${key}`,
    value,
    reads: ["knowledgeConfig.obsidianDelivery", ...sites],
    literal: new RegExp(`^\\s*${key}: [0-9_]+,?$`, "mu")
  })),
  {
    name: "reportedKeptLimit",
    file: `${services}obsidian-wiki-retire.ts`,
    key: "knowledge.obsidianDelivery.reportedKeptLimit",
    value: 200,
    reads: ["knowledgeConfig.obsidianDelivery.reportedKeptLimit"],
    literal: /const reportedKeptLimit/u
  },
  {
    name: "maxInlineAssetBytes",
    file: `${services}knowledge-service.ts`,
    key: "knowledge.maxInlineAssetBytes",
    value: 5 * mebibyte,
    reads: ["knowledgeConfig.maxInlineAssetBytes"],
    literal: /const maxInlineAssetBytes/u
  },
  {
    name: "codex OAuth tokenTimeoutMs",
    file: `${services}openai-codex-oauth.ts`,
    key: "network.codexOAuth.tokenTimeoutMs",
    value: 30_000,
    reads: ["AbortSignal.timeout(networkConfig.codexOAuth.tokenTimeoutMs)"],
    literal: /const tokenTimeoutMs/u
  },
  {
    name: "codex OAuth loginTimeoutMs",
    file: `${services}openai-codex-oauth.ts`,
    key: "network.codexOAuth.loginTimeoutMs",
    value: 5 * 60_000,
    reads: ["networkConfig.codexOAuth.loginTimeoutMs"],
    literal: /const loginTimeoutMs/u
  },
  {
    name: "codex OAuth maximumTokenResponseBytes",
    file: `${services}openai-codex-oauth.ts`,
    key: "network.codexOAuth.tokenResponseMaxBytes",
    value: mebibyte,
    reads: ["networkConfig.codexOAuth.tokenResponseMaxBytes"],
    literal: /const maximumTokenResponseBytes/u
  },
  {
    name: "database pool max",
    file: database,
    key: "lifecycle.database.poolMax",
    value: 5,
    reads: ["lifecycleConfig.database.poolMax"],
    literal: /max: 5,/u
  }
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
    : node !== null && typeof node === "object"
      ? Object.entries(node as Record<string, unknown>).flatMap(([part, child]) =>
          leaves(module, child, [...path, part])
        )
      : // A word list (the capture identity's dropped parameters) holds no number.
        [];

/** What a row requires of the text it is read from: every read present, the old literal gone. */
const holds = (constant: Constant, text: string): boolean =>
  constant.reads.every((read) =>
    typeof read === "string" ? text.includes(read) : read.test(text)
  ) && !(constant.literal?.test(text) ?? false);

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
      const isIndex = constant.file.endsWith("index.ts");
      const text = isIndex ? shutdownBlock() : read(constant.file);
      expect(holds(constant, text)).toBe(true);
      if (isIndex) expect(text).not.toMatch(/timeoutMs: [0-9_]+,/u);
    }
  );

  it("fails a step that reads another step's budget (the rows can fail)", () => {
    const swapped = shutdownBlock()
      .replace("budgets.windowAndTray,", "budgets.__swap__,")
      .replace("budgets.eventBus,", "budgets.windowAndTray,")
      .replace("budgets.__swap__,", "budgets.eventBus,");
    expect(swapped).not.toBe(shutdownBlock());
    const stepRows = constants.filter((constant) => constant.file.endsWith("index.ts"));
    const failing = stepRows.filter((constant) => !holds(constant, swapped)).map((row) => row.key);
    expect(failing.sort()).toEqual([
      "lifecycle.shutdown.stepBudgetsMs.eventBus",
      "lifecycle.shutdown.stepBudgetsMs.windowAndTray"
    ]);
    // A literal put back in a step fails the block's no-literal check.
    expect(shutdownBlock().replace("budgets.topicTree,", "5_000,")).toMatch(/timeoutMs: [0-9_]+,/u);
  });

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
