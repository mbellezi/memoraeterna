import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MatchingConfigurationSchema,
  recommendedMatchingConfiguration,
  recommendedMatchingPresetId,
  type MatchingConfiguration
} from "@app/domain";
import { appSettingsSchema, defaultAppSettings, type AppSettings } from "../../shared/ipc";
import { appEventPort } from "./app-events.js";
import { SettingsService, parseSavedAppSettings } from "./settings-service.js";
import { safeOffFields, type AppSettingsRepairs } from "./settings-repair.js";

// T188 R6: a stored field that is invalid reads as a SAFE value, alone, and tells the person.
// Obviously fake values: a stored setting can hold a secret or a path, and none may reach a log,
// an error or the key list.
const secret = "sk-fake-not-a-real-key-0000";
const folder = "/Users/nobody/fake-private-folder";
const stamp = "2026-01-02T03:04:05.000Z";
const recommended = recommendedMatchingConfiguration;
const source = recommended.sourceRelationSettings;

const configuration = (
  source_: Partial<MatchingConfiguration["sourceRelationSettings"]>
): MatchingConfiguration =>
  MatchingConfigurationSchema.parse({
    ...recommended,
    sourceRelationSettings: { ...source, ...source_ }
  });

const idA = "afbec711-07cd-43b1-8088-153df3dc5f73";
const idB = "5c1c7a5e-3a6e-4d8e-9a36-0f8f1f1f6a02";
const idC = "0c0a1f4b-6b1f-4a7e-8d2f-9f4d1b1c7e03";
const nameless = "00000000-0000-4000-8000-000000000001";
const mineA = { id: idA, name: "Mine A", settings: configuration({ maxInputTokens: 10_000 }) };
const mineB = { id: idB, name: "Mine B", settings: configuration({ minConfidence: 0.95 }) };
const mineC = { id: idC, name: "Mine C", settings: configuration({ maxRelationsPerPair: 2 }) };

/** A stored document whose effective values mirror its active preset, as the service writes it. */
const stored = (
  over: Record<string, unknown> = {},
  active = mineA,
  presets = [mineA, mineB, mineC]
) => ({
  ...defaultAppSettings,
  ...active.settings,
  language: "pt-BR",
  updatedAt: stamp,
  navigationCollapsed: true,
  debugMode: true,
  summaryMinimumWordCount: 77,
  matchingPresets: structuredClone(presets),
  activeMatchingPresetId: active.id,
  ...over
});
/** The stored document with one effective source-relation value replaced. */
const withSource = (value: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  stored({
    sourceRelationSettings: { ...mineA.settings.sourceRelationSettings, ...value },
    ...over
  });

function read(document: unknown, locale?: string) {
  let repairs: AppSettingsRepairs | null = null;
  const settings = parseSavedAppSettings(document, locale, (found) => (repairs = found));
  return { settings, repairs: repairs as AppSettingsRepairs | null };
}
const presetOf = (settings: AppSettings, id: string) =>
  settings.matchingPresets.find((preset) => preset.id === id);

describe("a number out of range or of the wrong type under a named active preset", () => {
  it.each([
    ["too big", 999_999_999],
    ["too small", 0],
    ["a string", secret],
    ["null", null],
    ["not whole", 12_345.5]
  ])("%s: the effective field takes the preset's value and the preset is untouched", (_, bad) => {
    const document = withSource({ maxInputTokens: bad });
    const { settings, repairs } = read(document);
    // 10,000 is what "Mine A" holds: not the default (60,000) and not the bound.
    expect(settings.sourceRelationSettings.maxInputTokens).toBe(10_000);
    expect(presetOf(settings, idA)).toEqual(mineA);
    expect(repairs?.invalid).toContain("sourceRelationSettings.maxInputTokens");
    // Stored as read, the document has nothing left to repair or to reconcile.
    const again = read(JSON.parse(JSON.stringify(settings)));
    expect(again.repairs).toEqual({ invalid: [], unknown: [] });
    expect(presetOf(again.settings, idA)).toEqual(mineA);
    expect(again.settings.sourceRelationSettings.maxInputTokens).toBe(10_000);
  });

  it("repairs a preset's own bad field in place, keeping its name and id", () => {
    const broken = {
      ...mineA,
      settings: {
        ...mineA.settings,
        sourceRelationSettings: {
          ...mineA.settings.sourceRelationSettings,
          maxInputTokens: 999_999_999
        }
      }
    };
    const { settings } = read(stored({}, mineA, [broken, mineB, mineC]));
    // The active preset takes the effective value, which is valid; it is not the default.
    expect(presetOf(settings, idA)).toEqual(mineA);
    const other = {
      ...mineB,
      settings: {
        ...mineB.settings,
        sourceRelationSettings: {
          ...mineB.settings.sourceRelationSettings,
          maxInputTokens: 999_999_999,
          minConfidence: secret
        }
      }
    };
    const second = read(stored({}, mineA, [mineA, other as never, mineC])).settings;
    // A preset that is not active has no mirror: the number is clamped, the string takes the default.
    expect(presetOf(second, idB)).toMatchObject({ id: idB, name: "Mine B" });
    expect(presetOf(second, idB)?.settings.sourceRelationSettings).toMatchObject({
      maxInputTokens: 200_000,
      minConfidence: source.minConfidence
    });
  });
});

describe("a number out of range with no named preset to follow", () => {
  it.each([
    [{ graphWheelZoomSensitivity: 9.5 }, "graphWheelZoomSensitivity", 1.5],
    [{ graphWheelZoomSensitivity: -4 }, "graphWheelZoomSensitivity", 0.5],
    [{ summaryMinimumWordCount: 5_000 }, "summaryMinimumWordCount", 1_000],
    [{ summaryMinimumWordCount: -3 }, "summaryMinimumWordCount", 0],
    [{ summaryMinimumWordCount: 40.9 }, "summaryMinimumWordCount", 40],
    [{ entityIdentitySimilarityThreshold: 7 }, "entityIdentitySimilarityThreshold", 1],
    [{ relationTypeSimilarityThreshold: -7 }, "relationTypeSimilarityThreshold", 0]
  ])("%j is clamped to the bound it passed, not replaced by the default", (over, key, bound) => {
    const { settings, repairs } = read({
      ...stored({}, { ...mineA, id: recommendedMatchingPresetId, settings: recommended }, []),
      ...over
    });
    expect(settings[key as keyof AppSettings]).toBe(bound);
    expect(repairs?.invalid).toContain(key);
  });

  it("clamps a source-relation limit too, before the preset logic keeps it as the person's custom values", () => {
    const { settings } = read(
      stored(
        { sourceRelationSettings: { ...source, minImportance: 5, maxOutputTokens: 1 } },
        { ...mineA, id: recommendedMatchingPresetId, settings: recommended },
        []
      )
    );
    expect(settings.sourceRelationSettings.minImportance).toBe(1);
    expect(settings.sourceRelationSettings.maxOutputTokens).toBe(512);
  });
});

describe("the fields that send something out, spend or let the AI write more fall back OFF", () => {
  it("lists the OFF fields and each is off by default too", () => {
    expect([...safeOffFields].sort()).toEqual([
      "debugFullCapture",
      "debugMode",
      "metadataEnrichmentEnabled",
      "sourceRelationSettings.includeWeakTypes"
    ]);
    expect(defaultAppSettings.metadataEnrichmentEnabled).toBe(true);
  });

  it.each([
    ["metadataEnrichmentEnabled", "no"],
    ["debugMode", "yes"],
    ["debugFullCapture", 1]
  ])("%s with a wrong type reads false, never the permissive default", (key, bad) => {
    const { settings, repairs } = read(
      stored(
        { [key]: bad },
        { ...mineA, id: recommendedMatchingPresetId, settings: recommended },
        []
      )
    );
    expect(settings[key as keyof AppSettings]).toBe(false);
    expect(repairs?.invalid).toContain(key);
  });

  it("includeWeakTypes with a wrong type reads false when no preset holds it", () => {
    const base = stored(
      {},
      { ...mineA, id: recommendedMatchingPresetId, settings: recommended },
      []
    );
    const { settings } = read({
      ...base,
      sourceRelationSettings: { ...source, includeWeakTypes: "true" }
    });
    expect(settings.sourceRelationSettings.includeWeakTypes).toBe(false);
  });

  it("a book provider that is no provider keeps the list's first value and switches the lookups off", () => {
    const { settings, repairs } = read(
      stored({ bookMetadataProvider: "bing", metadataEnrichmentEnabled: true })
    );
    expect(settings.bookMetadataProvider).toBe("auto");
    expect(settings.metadataEnrichmentEnabled).toBe(false);
    expect([...(repairs?.invalid ?? [])].sort()).toEqual([
      "bookMetadataProvider",
      "metadataEnrichmentEnabled"
    ]);
  });

  it("the notes' language follows the interface's, and the interface's the Mac's", () => {
    const { settings } = read(stored({ contentLanguage: secret }));
    expect(settings.language).toBe("pt-BR");
    expect(settings.contentLanguage).toBe("pt-BR");
    const both = read(stored({ contentLanguage: secret, language: folder }), "fr").settings;
    expect(both).toMatchObject({ language: "fr", contentLanguage: "fr" });
  });
});

describe("the direction of every fallback in the schema", () => {
  const plain = stored(
    {},
    { ...mineA, id: recommendedMatchingPresetId, settings: recommended },
    []
  );
  const leaves = (object: Record<string, unknown>, prefix: string): string[] =>
    Object.entries(object).flatMap(([key, value]) =>
      typeof value === "object" && value !== null
        ? leaves(value as Record<string, unknown>, `${prefix}${key}.`)
        : [`${prefix}${key}`]
    );
  const matchingLeaves = leaves(
    {
      atomicNoteMatchingSettings: recommended.atomicNoteMatchingSettings,
      canonicalMatchingSettings: recommended.canonicalMatchingSettings,
      sourceRelationSettings: recommended.sourceRelationSettings
    },
    ""
  );

  it.each(matchingLeaves)(
    "%s with a wrong type reads its recommended value, or false for an OFF field",
    (path) => {
      const [group, leaf] = path.split(".") as [keyof MatchingConfiguration, string];
      const document = structuredClone(plain) as unknown as Record<string, Record<string, unknown>>;
      document[group] = { ...document[group], [leaf]: secret };
      const { settings, repairs } = read(document);
      const expected = safeOffFields.has(path)
        ? false
        : (recommended[group] as Record<string, unknown>)[leaf];
      expect((settings[group] as unknown as Record<string, unknown>)[leaf]).toBe(expected);
      expect(repairs?.invalid).toContain(path);
      expect(JSON.stringify(repairs)).not.toContain(secret);
    }
  );

  it.each(matchingLeaves)(
    "%s under a named preset reads the preset's value, never a more permissive one",
    (path) => {
      const [group, leaf] = path.split(".") as [keyof MatchingConfiguration, string];
      const document = structuredClone(stored()) as unknown as Record<
        string,
        Record<string, unknown>
      >;
      document[group] = { ...document[group], [leaf]: secret };
      const { settings } = read(document);
      expect((settings[group] as unknown as Record<string, unknown>)[leaf]).toBe(
        (mineA.settings[group] as unknown as Record<string, unknown>)[leaf]
      );
      expect(presetOf(settings, idA)).toEqual(mineA);
    }
  );

  it.each([
    ["themeMode", "auto", "dark"],
    ["graphWheelZoomSensitivity", secret, 1],
    ["navigationCollapsed", secret, false],
    ["keepLocalEmbeddingModelsLoaded", secret, true],
    ["summaryMinimumWordCount", secret, 40],
    ["entityIdentitySimilarityThreshold", secret, 0.92],
    ["relationTypeSimilarityThreshold", secret, 0.92],
    ["language", folder, "en"],
    ["updatedAt", "yesterday", new Date(0).toISOString()]
  ])("%s with a wrong value reads %j", (key, bad, expected) => {
    const { settings } = read({ ...plain, [key]: bad });
    expect(settings[key as keyof AppSettings]).toBe(expected);
  });
});

describe("a problem inside a list removes only that element", () => {
  it("keeps the other presets with their ids and names when one is bad", () => {
    const bad = { ...mineB, id: "not-an-id" };
    const { settings, repairs } = read(stored({}, mineA, [mineA, bad, mineC]));
    expect(settings.matchingPresets.filter((preset) => preset.id !== nameless)).toEqual([
      mineA,
      mineC
    ]);
    expect(settings.activeMatchingPresetId).toBe(idA);
    expect(repairs?.invalid).toContain("matchingPresets");
  });

  it("drops the later preset of a repeated id and keeps the first", () => {
    const twin = { ...mineC, id: idA, name: "Twin" };
    const { settings } = read(stored({}, mineA, [mineA, mineB, twin]));
    expect(settings.matchingPresets.map((preset) => [preset.id, preset.name])).toEqual([
      [idA, "Mine A"],
      [idB, "Mine B"]
    ]);
  });

  it("drops an unknown key from the preset's settings, not the preset (a newer build's key)", () => {
    const newer = { ...mineB, settings: { ...mineB.settings, futureOption: folder } };
    const { settings, repairs } = read(stored({}, mineA, [mineA, newer, mineC]));
    expect(settings.matchingPresets.map((preset) => preset.id)).toEqual([idA, idB, idC]);
    expect(presetOf(settings, idB)).toEqual(mineB);
    expect(repairs?.unknown).toEqual(["matchingPresets"]);
    expect(JSON.stringify(repairs)).not.toContain("futureOption");
    const onElement = { ...mineC, futureField: secret };
    expect(
      read(stored({}, mineA, [mineA, mineB, onElement])).settings.matchingPresets
    ).toHaveLength(3);
  });

  it("a name that is no text reads as the nameless preset, keeping the id and the values", () => {
    const { settings } = read(stored({}, mineA, [mineA, { ...mineB, name: 7 } as never, mineC]));
    expect(presetOf(settings, idB)).toEqual({ ...mineB, name: null });
  });

  it("a saved import plan that is bad goes alone", () => {
    const plan = (name: string) => ({ id: idA, name, requestedStages: ["conversion"] });
    const { settings } = read({
      ...stored(),
      processingPresets: [
        plan("Keep"),
        { id: "x", name: secret },
        { ...plan("Also keep"), id: idB }
      ]
    });
    expect(settings.processingPresets?.map((item) => item.name)).toEqual(["Keep", "Also keep"]);
  });

  it("an invalid active id selects the surviving preset whose values equal the read values", () => {
    const { settings, repairs } = read(stored({ activeMatchingPresetId: folder }, mineC));
    expect(settings.activeMatchingPresetId).toBe(idC);
    expect(settings.matchingPresets.map((preset) => preset.id)).toEqual([idA, idB, idC]);
    expect(repairs?.invalid).toContain("activeMatchingPresetId");
    expect(JSON.stringify(repairs)).not.toContain(folder);
  });

  it("else the recommended one, with its values, and never a third nameless preset", () => {
    const odd = {
      ...stored({ activeMatchingPresetId: secret }),
      ...configuration({ maxRelationsPerPair: 9 })
    };
    const { settings } = read(odd);
    expect(settings.activeMatchingPresetId).toBe(recommendedMatchingPresetId);
    expect(settings.matchingPresets.map((preset) => preset.id)).toEqual([idA, idB, idC]);
    expect(MatchingConfigurationSchema.parse(settings)).toEqual(recommended);
  });

  it("an active preset that was dropped is chosen again by the read values", () => {
    const broken = { ...mineB, settings: "gone" };
    const document = stored({}, mineB, [mineA, broken as never, mineC]);
    Object.assign(document, mineA.settings);
    const { settings } = read(document);
    expect(settings.activeMatchingPresetId).toBe(idA);
    expect(settings.matchingPresets.map((preset) => preset.id)).toEqual([idA, idC]);
  });
});

describe("an unknown key in a strict object", () => {
  it("is dropped from that object without naming it, and the siblings stay", () => {
    const { settings, repairs } = read(
      withSource(
        { [`unknown-${secret}`]: folder, maxRelationsPerPair: 2 },
        { [`extra-${secret}`]: folder }
      )
    );
    expect(settings.sourceRelationSettings).toMatchObject({
      maxRelationsPerPair: 2,
      maxInputTokens: 10_000
    });
    expect(repairs?.unknown).toEqual(["sourceRelationSettings"]);
    expect(JSON.stringify(repairs)).not.toContain(secret);
    expect(settings).not.toHaveProperty(`extra-${secret}`);
  });
});

describe("a healthy document is parsed once", () => {
  it("reuses the first parse instead of parsing again", () => {
    const parse = vi.spyOn(appSettingsSchema, "parse");
    const safeParse = vi.spyOn(appSettingsSchema, "safeParse");
    try {
      const { repairs } = read(stored());
      expect(repairs).toEqual({ invalid: [], unknown: [] });
      expect(safeParse).toHaveBeenCalledTimes(1);
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
      safeParse.mockRestore();
    }
  });
});

describe("the service: the log, the key list, no write on a read, and a save", () => {
  const paths: string[] = [];
  afterEach(() => {
    appEventPort.detach();
    vi.unstubAllEnvs();
  });
  async function directory(document: unknown) {
    vi.stubEnv("MEMORA_DATABASE_URL", "");
    const path = await mkdtemp(join(tmpdir(), "memora-repair-"));
    paths.push(path);
    const text = JSON.stringify(document, null, 2);
    await writeFile(join(path, "app-settings.json"), text);
    return { path, text };
  }
  const invalidLine =
    "Stored app settings hold invalid fields that read as a safe value until the next save";
  const unknownLine =
    "Stored app settings hold unknown keys that are left out of what is read until the next save";
  const loggedNothingStored = (warn: ReturnType<typeof vi.fn>) => {
    const everything = JSON.stringify(warn.mock.calls);
    for (const value of [secret, folder]) expect(everything).not.toContain(value);
  };

  it("logs the key once, exposes only key paths, writes nothing, and a save clears and announces", async () => {
    const { path, text } = await directory(
      withSource(
        { maxInputTokens: secret },
        { themeMode: folder, metadataEnrichmentEnabled: secret }
      )
    );
    const warn = vi.fn();
    const published = vi.fn();
    appEventPort.attach({ publish: published });
    const service = new SettingsService(path, { logger: { warn } });
    expect(service.repairedKeys()).toEqual([]);
    const read_ = await service.getApp();
    await service.getApp();
    expect(read_).toMatchObject({ themeMode: "dark", metadataEnrichmentEnabled: false });
    expect(read_.sourceRelationSettings.maxInputTokens).toBe(10_000);
    expect(warn).toHaveBeenCalledTimes(1);
    const [line] = warn.mock.calls[0] as [string];
    expect(line.startsWith(`${invalidLine}: `)).toBe(true);
    expect(
      line
        .slice(invalidLine.length + 2)
        .split(", ")
        .sort()
    ).toEqual(["metadataEnrichmentEnabled", "sourceRelationSettings.maxInputTokens", "themeMode"]);
    expect([...service.repairedKeys()].sort()).toEqual([
      "metadataEnrichmentEnabled",
      "sourceRelationSettings.maxInputTokens",
      "themeMode"
    ]);
    loggedNothingStored(warn);
    expect(JSON.stringify(service.repairedKeys())).not.toContain(secret);
    expect(await readFile(join(path, "app-settings.json"), "utf8")).toBe(text);

    // The next save stores the repaired document, the preset as the person had it.
    await service.updateApp({ navigationCollapsed: false });
    expect(service.repairedKeys()).toEqual([]);
    expect(published).toHaveBeenCalledWith(
      expect.objectContaining({ type: "settings.changed", stores: ["app"] })
    );
    const saved = JSON.parse(await readFile(join(path, "app-settings.json"), "utf8"));
    expect(saved.matchingPresets.find((preset: { id: string }) => preset.id === idA)).toEqual(
      mineA
    );
    expect(saved).toMatchObject({
      themeMode: "dark",
      metadataEnrichmentEnabled: false,
      summaryMinimumWordCount: 77
    });
    const fresh = vi.fn();
    const again = new SettingsService(path, { logger: { warn: fresh } });
    await again.getApp();
    expect(fresh).not.toHaveBeenCalled();
    expect(again.repairedKeys()).toEqual([]);
  });

  it("says the unknown keys in their own line, by the object's key path", async () => {
    const { path } = await directory(withSource({ [`unknown-${secret}`]: folder }));
    const warn = vi.fn();
    await new SettingsService(path, { logger: { warn } }).getApp();
    expect(warn.mock.calls).toEqual([[`${unknownLine}: sourceRelationSettings`]]);
    loggedNothingStored(warn);
  });

  it("writes nothing to the database on a read", async () => {
    const rows = new Map<string, unknown>([
      ["app.preferences", withSource({ maxInputTokens: secret })]
    ]);
    const writes: string[] = [];
    const pool = {
      async query(text: string, values: readonly unknown[] = []) {
        const key = String(values[0]);
        if (/^\s*select/iu.test(text))
          return {
            rows: rows.has(key) ? [{ key, value: rows.get(key), updatedAt: new Date() }] : []
          };
        writes.push(key);
        rows.set(key, structuredClone(values[1]));
        return { rows: [{ key, value: values[1], updatedAt: new Date() }], rowCount: 1 };
      }
    } as never;
    const before = structuredClone(rows.get("app.preferences"));
    const warn = vi.fn();
    const service = new SettingsService(tmpdir(), {
      getDatabasePool: () => pool,
      logger: { warn }
    });
    expect((await service.getApp()).sourceRelationSettings.maxInputTokens).toBe(10_000);
    expect(writes).toEqual([]);
    expect(rows.get("app.preferences")).toEqual(before);
    expect(service.repairedKeys()).toEqual(["sourceRelationSettings.maxInputTokens"]);
    loggedNothingStored(warn);
  });

  it("never puts a stored value in an error either, when the whole document is no object", async () => {
    const rows = new Map<string, unknown>([["app.preferences", secret]]);
    const pool = {
      async query(_text: string, values: readonly unknown[] = []) {
        return {
          rows: [
            { key: String(values[0]), value: rows.get(String(values[0])), updatedAt: new Date() }
          ]
        };
      }
    } as never;
    const failure = await new SettingsService(tmpdir(), { getDatabasePool: () => pool })
      .getApp()
      .then(
        () => null,
        (error: unknown) => error
      );
    expect(failure).toBeInstanceOf(Error);
    expect(String((failure as Error).message)).not.toContain(secret);
  });
});
