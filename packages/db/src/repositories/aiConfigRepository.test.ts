import { describe, expect, it } from "vitest";

import { createAiConfigRepository } from "./aiConfigRepository.js";
import type { Queryable } from "./types.js";

const profileRow = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "p",
  description: null,
  isDefault: false,
  outputLanguage: "ui",
  providerConfigId: null,
  localModelId: null,
  modelId: null,
  runtime: null,
  capabilities: [],
  status: "active",
  createdAt: new Date(),
  updatedAt: new Date()
};

/** A database that records every statement with its parameters. */
function recordingDb() {
  const calls: Array<{ sql: string; params: readonly unknown[] }> = [];
  const db = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      calls.push({ sql, params });
      return { rows: [profileRow], rowCount: 1 };
    }
  } as unknown as Queryable;
  return { db, calls };
}

// Migration 0068 drops both columns (F6 D31); F5 T172 had stopped writing them (D8).
describe("the dropped columns privacy_mode and fallback_policy are neither read nor written", () => {
  it("createProfile neither writes nor returns privacy_mode", async () => {
    const { db, calls } = recordingDb();
    const created = await createAiConfigRepository(db).createProfile({ name: "p" });
    const call = calls[0];
    expect(call?.sql).not.toMatch(/privacy_mode/u);
    expect(call?.params).toEqual(["p", null, false, "ui"]);
    expect(created).not.toHaveProperty("privacyMode");
  });

  it("updateProfile and listProfiles do not name privacy_mode", async () => {
    const { db, calls } = recordingDb();
    const repository = createAiConfigRepository(db);
    await repository.updateProfile({ id: profileRow.id, name: "q" });
    await repository.listProfiles();
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) expect(call.sql).not.toMatch(/privacy_mode/u);
  });

  it("cloneProfile copies neither privacy_mode nor fallback_policy", async () => {
    const { db, calls } = recordingDb();
    await createAiConfigRepository(db).cloneProfile(profileRow.id, "copy");
    for (const call of calls) expect(call.sql).not.toMatch(/privacy_mode|fallback_policy/u);
  });

  it("the route of a task does not read privacy_mode", async () => {
    const { db, calls } = recordingDb();
    await createAiConfigRepository(db).getDefaultTask("summarization");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).not.toMatch(/privacy_mode/u);
  });

  it("setProfileTask and seedTaskRoute leave fallback_policy to its default", async () => {
    const { db, calls } = recordingDb();
    const repository = createAiConfigRepository(db);
    await repository.setProfileTask({ profileId: profileRow.id, task: "decide" });
    await repository.seedTaskRoute("class:fast", profileRow.id);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.sql).not.toMatch(/fallback_policy/u);
  });

  it("no other read or write of the profile tables names either column", async () => {
    const { db, calls } = recordingDb();
    const repository = createAiConfigRepository(db);
    await repository.listProfileTasks(profileRow.id);
    await repository.getRoutedLocalModelStatus("summarization");
    await repository.deleteProfile(profileRow.id);
    await repository.setTaskRoute("class:fast", profileRow.id);
    await repository.listTaskRoutes();
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const call of calls) expect(call.sql).not.toMatch(/privacy_mode|fallback_policy/u);
  });
});
