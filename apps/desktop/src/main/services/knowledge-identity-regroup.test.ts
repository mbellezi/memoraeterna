import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultIngestionLevers,
  defaultKnowledgeGraphBatching,
  type IdentityGroupLimits
} from "@app/domain";

import {
  defaultIngestionConfig,
  ingestionConfigForRun,
  type IngestionConfig
} from "../config/ingestion-levers.js";
import type { KnowledgeRequestRepositories } from "./__fixtures__/knowledge-request-repositories.js";
import {
  recordKnowledgeRequests,
  type KnowledgeRequestPath
} from "./__fixtures__/knowledge-requests.js";

/**
 * Which identity group each writer gets from the service (F6 T184, D15): the regroup lever widens a
 * remote writer's groups to 48 rows and changes nothing else. The resolvers themselves are covered by
 * `identity-grouping.test.ts`; here they are replaced by recorders of the options the service gives them.
 */

const repositories = vi.hoisted(() => ({ current: null as unknown }));
const given = vi.hoisted(() => ({
  entities: [] as Array<{ group?: unknown; pinned?: boolean }>,
  types: [] as Array<{ group?: unknown; pinned?: boolean }>
}));
vi.mock("@app/db", async (original) => {
  const { knowledgeRequestRepositories: create } =
    await import("./__fixtures__/knowledge-request-repositories.js");
  const mocks = create();
  repositories.current = mocks;
  return {
    ...(await original<typeof import("@app/db")>()),
    createSourceItemRepository: () => mocks.sources,
    createDocumentRepository: () => mocks.documents,
    createChunkRepository: () => mocks.chunks,
    createAtomicNoteRepository: () => mocks.notes,
    createKnowledgeGraphRepository: () => mocks.graph,
    createHierarchicalIngestionRepository: () => mocks.hierarchy,
    createSourceSummaryRepository: () => mocks.summaries,
    createRelationTypeRepository: () => ({ findExact: async () => new Map() }),
    createEntityIdentityRepository: () => ({})
  };
});
vi.mock("./entity-identity-resolution.js", () => ({
  createEntityIdentityResolver: (options: { group?: unknown; pinned?: boolean }) => {
    given.entities.push({ group: options.group, pinned: options.pinned === true });
    return async (batches: unknown) => batches;
  }
}));
vi.mock("./relation-type-resolution.js", async (original) => ({
  ...(await original<typeof import("./relation-type-resolution.js")>()),
  createRelationTypeResolver: (options: { group?: unknown; pinned?: boolean }) => {
    given.types.push({ group: options.group, pinned: options.pinned === true });
    return async (batches: unknown) => batches;
  }
}));

const mocks = () => repositories.current as KnowledgeRequestRepositories;

const regroupOn: IngestionConfig = {
  levers: { ...defaultIngestionLevers, identityRegroup: { enabled: true } },
  batching: defaultKnowledgeGraphBatching
};
const remoteToday: IdentityGroupLimits = { maxRows: 24, maxCharacters: 24_000 };
const remoteRegrouped: IdentityGroupLimits = { maxRows: 48, maxCharacters: 48_000 };
const localToday: IdentityGroupLimits = { maxRows: 12, maxCharacters: 12_000 };

const groupsOn = async (path: KnowledgeRequestPath, ingestionConfig?: IngestionConfig) => {
  given.entities.length = 0;
  given.types.length = 0;
  await recordKnowledgeRequests(mocks(), path, ingestionConfig ? { ingestionConfig } : {});
  return { entities: [...given.entities], types: [...given.types] };
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the identity group a run gives each writer (F6 T184)", () => {
  it.each([
    ["remote", remoteToday],
    ["local", localToday],
    ["unrouted", localToday]
  ] as const)(
    "gives a %s writer today's group with the lever off, stated or by default",
    async (path, expected) => {
      for (const config of [undefined, defaultIngestionConfig]) {
        const { entities, types } = await groupsOn(path, config);
        expect(entities.length).toBeGreaterThan(0);
        for (const call of [...entities, ...types]) expect(call.group).toEqual(expected);
      }
    }
  );

  it("widens a remote writer's groups to 48 rows and 48,000 characters with the lever on", async () => {
    const { entities, types } = await groupsOn("remote", regroupOn);
    expect(entities.length).toBeGreaterThan(0);
    expect(types.length).toBeGreaterThan(0);
    for (const call of [...entities, ...types]) {
      expect(call.group).toEqual(remoteRegrouped);
      expect(call.pinned).toBe(false);
    }
  });

  it.each([
    ["local", localToday],
    ["unrouted", localToday]
  ] as const)("leaves a %s writer's group as it is with the lever on", async (path, expected) => {
    const { entities, types } = await groupsOn(path, regroupOn);
    for (const call of [...entities, ...types]) expect(call.group).toEqual(expected);
  });

  it("leaves the pinned path as recorded with the lever on: today's group, pinned", async () => {
    const { entities, types } = await groupsOn("pinned", regroupOn);
    for (const call of [...entities, ...types]) {
      expect(call.group).toEqual(remoteToday);
      expect(call.pinned).toBe(true);
    }
  });

  it("follows the DEV knob: off, 7000 and 10500 give off, on, on on a remote writer, never on a local one", async () => {
    const config = (value: string) =>
      ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: value }, { isPackaged: false });
    for (const [value, remote] of [
      ["off", remoteToday],
      ["7000", remoteRegrouped],
      ["10500", remoteRegrouped]
    ] as const) {
      const onRemote = await groupsOn("remote", config(value));
      for (const call of [...onRemote.entities, ...onRemote.types])
        expect(call.group).toEqual(remote);
      const onLocal = await groupsOn("local", config(value));
      for (const call of [...onLocal.entities, ...onLocal.types])
        expect(call.group).toEqual(localToday);
    }
  });

  it("ignores the knob in a service given no configuration", async () => {
    vi.stubEnv("MEMORA_GRAPH_WINDOW", "10500");
    const { entities } = await groupsOn("remote");
    for (const call of entities) expect(call.group).toEqual(remoteToday);
  });
});
