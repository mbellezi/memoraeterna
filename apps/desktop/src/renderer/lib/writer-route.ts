import { useEffect, useState } from "react";
import { supportsTask } from "@app/domain";
import type {
  AiConfigurableTask,
  AiProfile,
  AiProfileTask,
  AiProviderConfig,
  AiTaskRoute,
  LocalModelStatusEntry
} from "../../shared/ipc";

/** Generative tasks that full knowledge processing needs; embeddings are a separate route. */
export const writerRouteTasks = [
  "summarization",
  "atomic-note-generation",
  "knowledge-graph-generation"
] as const satisfies readonly AiConfigurableTask[];

export interface WriterRouteInputs {
  profiles: readonly Pick<
    AiProfile,
    "id" | "isDefault" | "status" | "providerConfigId" | "localModelId" | "modelId" | "capabilities"
  >[];
  profileTasks: readonly Pick<AiProfileTask, "profileId" | "task">[];
  routes: readonly AiTaskRoute[];
  providers: readonly Pick<AiProviderConfig, "id" | "secretConfigured">[];
  localModels: readonly Pick<LocalModelStatusEntry, "id" | "status">[];
}

/**
 * Mirrors the main-process route resolution: the task route first, then the default profile. The
 * profile must be active, configure the task, declare the capabilities that serve it (the shared
 * `supportsTask` rule) and reach a model that can run: a provider with a stored secret or a ready
 * local model. Task rows outlive a model change, so a row alone never proves the profile can serve
 * the task.
 */
export function isWriterRouteReady({
  profiles,
  profileTasks,
  routes,
  providers,
  localModels
}: WriterRouteInputs): boolean {
  const defaultProfile = profiles.find((profile) => profile.isDefault);
  return writerRouteTasks.every((task) => {
    const routedProfileId = routes.find((route) => route.task === task)?.profileId;
    const profile = routedProfileId
      ? profiles.find((candidate) => candidate.id === routedProfileId)
      : defaultProfile;
    if (!profile || profile.status !== "active" || profile.modelId === null) return false;
    if (!supportsTask(task, profile.capabilities)) return false;
    const hasModel =
      (profile.providerConfigId !== null &&
        providers.some(
          (provider) => provider.id === profile.providerConfigId && provider.secretConfigured
        )) ||
      (profile.localModelId !== null &&
        localModels.some((model) => model.id === profile.localModelId && model.status === "ready"));
    return (
      hasModel &&
      profileTasks.some((entry) => entry.profileId === profile.id && entry.task === task)
    );
  });
}

/**
 * The model the writing route points at, as Settings names it (the profile's `modelId`): the profile
 * of the first writing task, by the same resolution as `isWriterRouteReady`; null when none is set.
 */
export function writerRouteModelId({
  profiles,
  routes
}: Pick<WriterRouteInputs, "profiles" | "routes">): string | null {
  const task = writerRouteTasks[0];
  const routedProfileId = routes.find((route) => route.task === task)?.profileId;
  const profile = routedProfileId
    ? profiles.find((candidate) => candidate.id === routedProfileId)
    : profiles.find((candidate) => candidate.isDefault);
  return profile?.modelId ?? null;
}

export interface WriterRouteClient {
  listProfiles: () => Promise<AiProfile[]>;
  listProfileTasks: () => Promise<AiProfileTask[]>;
  listTaskRoutes: () => Promise<AiTaskRoute[]>;
  listProviders: () => Promise<AiProviderConfig[]>;
  /** Read-only: it must not synchronize the model catalog. */
  listLocalModelStatuses: () => Promise<LocalModelStatusEntry[]>;
}

export interface WriterRoute {
  ready: boolean;
  /** The model's name when a writing profile is set, ready or not. */
  modelId: string | null;
}

/**
 * The writing route as the settings answer it; it rejects when they cannot be read, for a caller
 * that tells "could not check" from "no writer" (the Source page's "Atualizar notas", T241 N3).
 */
export async function readWriterRoute(client: WriterRouteClient): Promise<WriterRoute> {
  const [profiles, profileTasks, routes, providers] = await Promise.all([
    client.listProfiles(),
    client.listProfileTasks(),
    client.listTaskRoutes(),
    client.listProviders()
  ]);
  const usesLocalModel = profiles.some((profile) => profile.localModelId !== null);
  const localModels = usesLocalModel ? await client.listLocalModelStatuses() : [];
  return {
    ready: isWriterRouteReady({ profiles, profileTasks, routes, providers, localModels }),
    modelId: writerRouteModelId({ profiles, routes })
  };
}

/** Unknown or failing route state is never treated as ready: imports fall back to searchable. */
export async function loadWriterRoute(client: WriterRouteClient): Promise<WriterRoute> {
  try {
    return await readWriterRoute(client);
  } catch {
    return { ready: false, modelId: null };
  }
}

export async function loadWriterRouteReady(client: WriterRouteClient): Promise<boolean> {
  return (await loadWriterRoute(client)).ready;
}

/** `null` while loading; refreshed whenever `active` becomes true so settings changes are seen. */
export function useWriterRoute(active = true): { ready: boolean | null; modelId: string | null } {
  const [route, setRoute] = useState<WriterRoute | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void loadWriterRoute({
      listProfiles: () => window.app.ai.listProfiles(),
      listProfileTasks: () => window.app.ai.listProfileTasks(),
      listTaskRoutes: () => window.app.ai.listTaskRoutes(),
      listProviders: () => window.app.ai.listProviders(),
      listLocalModelStatuses: () => window.app.localModels.statuses()
    }).then((value) => {
      if (live) setRoute(value);
    });
    return () => {
      live = false;
    };
  }, [active]);
  return { ready: route?.ready ?? null, modelId: route?.modelId ?? null };
}

export function useWriterRouteReady(active = true): boolean | null {
  return useWriterRoute(active).ready;
}
