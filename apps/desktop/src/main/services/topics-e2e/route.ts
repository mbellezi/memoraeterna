// The first-run configuration of the zero-config end-to-end test (F2 T32, Q4): one writer profile
// and the default local embedding model, configured through the same Settings handlers the first
// run uses. Assigning a model to a profile seeds the task and class routes (D18); with no validated
// ranker there is no `class:decide`, so the gate falls back. The calls are the "setup" phase of the
// IPC counters: E6 only forbids Settings calls after it.
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { createAiConfigRepository, createLocalModelRepository } from "@app/db";
import type { PgPool } from "@app/db";
import type { AiCapability } from "@app/domain";

import { ipcChannels } from "../../../shared/ipc.js";
import type { AiProfile, AiProviderConfig, LocalModelView } from "../../../shared/ipc.js";
import type { AiService } from "../ai-service.js";
import type { OpenAiCodexCredential } from "../openai-codex-oauth.js";
import { codexCapabilities, codexCredentialPath, saveCodexProvider } from "./codex-writer.js";
import {
  RecordedRouteSchema,
  UsageError,
  defaultCassetteName,
  routeFileName,
  routeFromFile
} from "./config.js";
import type { E2eConfig, RecordedRoute, RouteSpec, WriterSpec } from "./config.js";
import type { RecordingIpc } from "./ipc-counters.js";

export const writerProfileName = "Writer";
export const embeddingProfileName = "Embedding";

/** The route of a recording: the flags, or the route file of a scratch profile. */
export async function resolveRoute(
  config: E2eConfig,
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<RouteSpec> {
  const route = config.route;
  if (!route) throw new UsageError("A recording needs a route");
  let spec: RouteSpec;
  if (route.spec) spec = route.spec;
  else {
    let content: string;
    try {
      content = await read(route.file!);
    } catch {
      throw new UsageError(`The route file ${route.file} could not be read`);
    }
    spec = routeFromFile(content, route.file!, route.embeddingGguf);
  }
  if (spec.writer.kind !== "local" && config.maxTokens === null)
    throw new UsageError(
      "Recording spends a remote route: set --max-tokens (a cap on live tokens)"
    );
  // A route file is held to the flags' rule: the credential never sits in the working tree.
  if (spec.writer.kind === "codex")
    spec = {
      ...spec,
      writer: {
        ...spec.writer,
        credentialFile: codexCredentialPath(spec.writer.credentialFile, config.repositoryRoot)
      }
    };
  if (!spec.embedding.path)
    throw new UsageError(
      "A recording needs the installed embedding model: --embedding-gguf <file>"
    );
  return spec;
}

/** The API key of a remote writer: a file, else the named environment variable; never a flag. */
export async function readApiKey(
  writer: WriterSpec,
  env: Readonly<Record<string, string | undefined>>,
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<string | null> {
  if (writer.kind !== "remote") return null;
  const key = writer.apiKeyFile
    ? (await read(writer.apiKeyFile)).trim()
    : env[writer.apiKeyEnv]?.trim();
  if (!key)
    throw new UsageError(
      `The writer's API key is not set: put it in $${writer.apiKeyEnv}${writer.apiKeyFile ? ` or in ${writer.apiKeyFile}` : ""} ` +
        "(a keyless local server takes any placeholder value)"
    );
  return key;
}

/** What a cassette was recorded with, read next to it. */
export async function readRecordedRoute(
  cassetteDir: string,
  read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")
): Promise<RecordedRoute> {
  const file = join(cassetteDir, routeFileName);
  let content: string;
  try {
    content = await read(file);
  } catch {
    throw new UsageError(
      `${file} is missing: the cassette was not recorded by this harness (record it first)` +
        (basename(cassetteDir) === defaultCassetteName
          ? `; F4's local-writer cassette is readable with --cassette-dir ${join(dirname(cassetteDir), "e2e-plos-f4")}`
          : "")
    );
  }
  const parsed = RecordedRouteSchema.safeParse(JSON.parse(content));
  if (!parsed.success)
    throw new UsageError(`${file} is not a recorded route: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

/**
 * The route of a replay: the recorded one, with placeholder paths (nothing is ever loaded) unless the
 * replay's local misses run live (D41), when the paths of the installed models stand in for them.
 */
export function replayRoute(
  recorded: RecordedRoute,
  modelsDirectory: string,
  paths: { writer?: string | null; embedding?: string | null } = {}
): RouteSpec {
  // A replay never reaches the provider: a remote key and a Codex sign-in are placeholders.
  const writer: WriterSpec =
    recorded.writer.kind === "remote"
      ? {
          ...recorded.writer,
          apiKeyEnv: "MEMORA_E2E_API_KEY"
        }
      : recorded.writer.kind === "codex"
        ? { ...recorded.writer, credentialFile: "replay-placeholder" }
        : {
            ...recorded.writer,
            path: paths.writer ?? join(modelsDirectory, recorded.writer.catalogId)
          };
  return {
    writer,
    embedding: {
      catalogId: recorded.embedding.catalogId,
      path: paths.embedding ?? join(modelsDirectory, `${recorded.embedding.catalogId}.gguf`)
    }
  };
}

/**
 * What a replay needs to run a miss on a local runtime live (`MEMORA_AI_CASSETTE_LOCAL_MISSES=live`, F3
 * D41): the real model of every local runtime the route holds, because the placeholder files of a replay
 * load nothing. The paths mean nothing to a replay that fails on a miss, and a path that does not exist
 * would only have been made an empty file, so both are refused before anything is created.
 */
export function checkReplayModelPaths(
  recorded: RecordedRoute,
  paths: { writer: string | null; embedding: string | null },
  localMisses: "fail" | "live",
  pathExists: (path: string) => boolean
): void {
  if (localMisses === "fail") {
    if (paths.writer !== null || paths.embedding !== null)
      throw new UsageError(
        "--writer-path and --embedding-gguf only apply to a replay that runs its local misses live: " +
          "set MEMORA_AI_CASSETTE_LOCAL_MISSES=live"
      );
    return;
  }
  if (recorded.writer.kind !== "local" && paths.writer !== null)
    throw new UsageError(
      "--writer-path names a local writer, but the cassette was recorded with a remote one"
    );
  const needs: Array<[flag: string, path: string | null, what: string]> = [
    ["--embedding-gguf", paths.embedding, "embedding model"]
  ];
  if (recorded.writer.kind === "local") needs.push(["--writer-path", paths.writer, "local writer"]);
  for (const [flag, path, what] of needs) {
    if (path === null)
      throw new UsageError(
        `MEMORA_AI_CASSETTE_LOCAL_MISSES=live runs a miss on the real model: pass ${flag} <installed ${what}>`
      );
    if (!pathExists(path)) throw new UsageError(`${flag} ${path} does not exist`);
  }
}

export interface SeedResult {
  writer: AiProfile;
  embedding: AiProfile;
  /** Task and class route keys to the profile name they point at. */
  routes: Record<string, string>;
}

/** Marks a catalog model as installed at a path, as a finished download would. */
async function install(
  pool: PgPool,
  models: readonly LocalModelView[],
  catalogId: string,
  path: string
): Promise<LocalModelView> {
  const view = models.find((model) => model.catalogId === catalogId);
  if (!view) throw new UsageError(`The local model catalog has no entry ${catalogId}`);
  await createLocalModelRepository(pool).updateModel(view.id, {
    status: "ready",
    managedPath: path
  });
  return view;
}

/**
 * Configures the writer and the embedding model through the Settings handlers (setup phase) and
 * checks the routes the first-run seeding produced. `apiKey` is only used for a remote writer.
 */
export async function seedFirstRun(input: {
  ipc: RecordingIpc;
  pool: PgPool;
  route: RouteSpec;
  apiKey: string | null;
  /** A Codex writer: the AI service that holds the sign-in, and the credential it leaves. */
  codex?: { service: AiService; credential: OpenAiCodexCredential } | null;
}): Promise<SeedResult> {
  const { ipc, pool, route } = input;
  const embeddingPath = route.embedding.path;
  if (!embeddingPath) throw new UsageError("The embedding model has no path");
  // The catalog sync of the local models (the Settings list), then the "download" of the models.
  const models = await ipc.invoke<LocalModelView[]>(ipcChannels.localModelsList);

  const writerSpec = route.writer;
  let writer: AiProfile;
  if (writerSpec.kind === "remote" || writerSpec.kind === "codex") {
    let provider: AiProviderConfig;
    let capabilities: readonly AiCapability[];
    if (writerSpec.kind === "codex") {
      if (!input.codex) throw new UsageError("The Codex writer has no sign-in");
      // The sign-in the first run's browser step leaves, then the same Settings handlers.
      provider = await saveCodexProvider({
        ipc,
        service: input.codex.service,
        writer: writerSpec,
        credential: input.codex.credential
      });
      capabilities = codexCapabilities;
    } else {
      provider = await ipc.invoke<AiProviderConfig>(ipcChannels.aiProvidersSave, {
        provider: writerSpec.provider,
        displayName: `${writerSpec.provider} ${writerSpec.modelId}`,
        ...(writerSpec.baseUrl ? { baseUrl: writerSpec.baseUrl } : {}),
        apiKey: input.apiKey,
        modelId: writerSpec.modelId,
        capabilities: writerSpec.capabilities
      });
      capabilities = writerSpec.capabilities;
    }
    const created = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesCreate, {
      name: writerProfileName,
      isDefault: true,
      privacyMode: "allow_remote",
      outputLanguage: "ui"
    });
    writer = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesUpdate, {
      id: created.id,
      providerConfigId: provider.id,
      modelId: writerSpec.modelId,
      runtime: "remote",
      capabilities
    });
  } else {
    const view = await install(pool, models, writerSpec.catalogId, writerSpec.path);
    const created = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesCreate, {
      name: writerProfileName,
      isDefault: true,
      privacyMode: "offline_only",
      outputLanguage: "ui"
    });
    writer = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesUpdate, {
      id: created.id,
      localModelId: view.id,
      modelId: view.modelId,
      runtime: view.runtime,
      capabilities: view.capabilities as AiCapability[]
    });
  }

  const embeddingView = await install(pool, models, route.embedding.catalogId, embeddingPath);
  const embeddingCreated = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesCreate, {
    name: embeddingProfileName,
    isDefault: false,
    privacyMode: "offline_only",
    outputLanguage: "ui"
  });
  const embedding = await ipc.invoke<AiProfile>(ipcChannels.aiProfilesUpdate, {
    id: embeddingCreated.id,
    localModelId: embeddingView.id,
    modelId: embeddingView.modelId,
    runtime: embeddingView.runtime,
    capabilities: embeddingView.capabilities as AiCapability[]
  });

  const names = new Map([
    [writer.id, writerProfileName],
    [embedding.id, embeddingProfileName]
  ]);
  const routes = Object.fromEntries(
    (await createAiConfigRepository(pool).listTaskRoutes()).map((entry) => [
      entry.task,
      names.get(entry.profileId) ?? entry.profileId
    ])
  );
  expectRoutes(routes);
  return { writer, embedding, routes };
}

/** The seeding must route what the zero-config flow needs and nothing that needs a ranker. */
export function expectRoutes(routes: Readonly<Record<string, string>>): void {
  const problems: string[] = [];
  const need = (task: string, profile: string) => {
    if (routes[task] !== profile)
      problems.push(`${task} routes to ${routes[task] ?? "nothing"}, not to ${profile}`);
  };
  need("embedding", embeddingProfileName);
  for (const task of [
    "summarization",
    "atomic-note-generation",
    "knowledge-graph-generation",
    "structured-output",
    "class:write-fast"
  ])
    need(task, writerProfileName);
  if (routes["class:decide"] !== undefined)
    problems.push("class:decide is routed, but the zero-config flow has no validated ranker");
  if (problems.length > 0)
    throw new Error(`The first-run seeding did not route the tasks: ${problems.join("; ")}`);
}
