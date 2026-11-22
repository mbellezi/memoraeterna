import {
  MatchingConfigurationSchema,
  matchingConfigurationsEqual,
  recommendedMatchingConfiguration,
  recommendedMatchingPresetId
} from "@app/domain";
import { normalizeLanguageCode } from "@app/i18n";
import { appSettingsSchema, defaultAppSettings, type AppSettings } from "../../shared/ipc";

/**
 * The repair of a stored app-settings document, one field at a time: a stored value that fails the
 * schema costs only itself, never the whole document, and never moves to a value that is more
 * permissive than the person could have chosen. A read writes nothing: the repaired document is what
 * the read returns, and a save stores it.
 *
 * Which value a repaired field takes, in this order:
 * 1. A named active preset holds the matching values (the effective fields mirror it): the effective
 *    field takes the preset's own value, and the active preset's bad field takes the effective one.
 *    The preset is never rewritten from a repair, so the next read has nothing to reconcile.
 * 2. With the recommended preset in force (or no preset at all) a matching field takes the
 *    recommended value, so a repair never makes the values differ from it and no preset is created.
 * 3. Otherwise a number follows its declared direction (`numericDirections`): on the UNSAFE side of
 *    its range (above for a budget, below for a floor), or when it is no number, it takes the
 *    reference (the recommended value, else the default); on the safe side it is clamped to the bound
 *    it passed; a number with no direction takes the reference whichever side it is on.
 * 4. A field that sends something out of this Mac, keeps complete prompts or lets the AI write more
 *    falls back to OFF (`safeOffFields`); the book provider has no "looks nothing up" value, so
 *    repairing it keeps "auto" and switches the lookups off.
 * 5. The language falls back to the language of the Mac, and the notes' language to the interface's.
 * 6. Anything else takes its default.
 *
 * A problem inside a list removes only that element (a saved import plan, a matching preset); a
 * preset that stays keeps its id and name, and an unknown key (a newer build's) is dropped from the
 * object that holds it, not the object. An active preset id that is invalid or names a preset that
 * is gone selects the preset whose values equal the read values, else none is chosen here and the
 * person's valid values stay as they are; the read then represents them as any document with values
 * and no active preset is (the nameless "Custom settings", or the recommendation when they equal it).
 * Only key paths ever leave this module, never a value.
 */

type Doc = Record<string, unknown>;
type Issue = NonNullable<ReturnType<typeof appSettingsSchema.safeParse>["error"]>["issues"][number];

export interface AppSettingsRepairs {
  /** Key paths of the fields that read as another value; a preset or plan problem names its list. */
  readonly invalid: readonly string[];
  /** Objects that held keys the schema does not know; the keys themselves are never named. */
  readonly unknown: readonly string[];
}

export interface AppSettingsRepair {
  /** The parsed document; null when it could not be repaired (the caller's parse then throws). */
  readonly data: AppSettings | null;
  /** The document as repaired, for that parse. */
  readonly value: unknown;
  readonly repairs: AppSettingsRepairs;
}

/** Which end of a number's range is the conservative one. */
export type SafeDirection = "lower-is-safer" | "higher-is-safer" | "neutral";

/**
 * Every numeric field of the app settings, by its key path, with the direction that is safe: a
 * budget, cap, limit, count or batch size is safer low (less is sent, spent or written); a floor or
 * a threshold is safer high (fewer things pass it); appearance is neutral. A repaired number is
 * clamped only toward the safe end. The settings-repair test fails for a numeric field of the schema
 * that this table does not name.
 */
export const numericDirections: Readonly<Record<string, SafeDirection>> = {
  graphWheelZoomSensitivity: "neutral",
  summaryMinimumWordCount: "higher-is-safer",
  entityIdentitySimilarityThreshold: "higher-is-safer",
  relationTypeSimilarityThreshold: "higher-is-safer",
  "atomicNoteMatchingSettings.maxRerankOutputTokens": "lower-is-safer",
  "canonicalMatchingSettings.relationTypeCandidateLimit": "lower-is-safer",
  "canonicalMatchingSettings.entityCandidateLimit": "lower-is-safer",
  "canonicalMatchingSettings.confirmationBatchSize": "lower-is-safer",
  "canonicalMatchingSettings.confirmationMaxCharacters": "lower-is-safer",
  "sourceRelationSettings.evidenceChunksPerSource": "lower-is-safer",
  "sourceRelationSettings.evidenceMaxCharacters": "lower-is-safer",
  "sourceRelationSettings.summaryMaxCharacters": "lower-is-safer",
  "sourceRelationSettings.maxOutputTokens": "lower-is-safer",
  "sourceRelationSettings.maxRelationsPerPair": "lower-is-safer",
  "sourceRelationSettings.maxInputTokens": "lower-is-safer",
  "sourceRelationSettings.minImportance": "higher-is-safer",
  "sourceRelationSettings.minConfidence": "higher-is-safer"
};

/**
 * The fields whose repair is OFF: each sends a request off this Mac, keeps complete prompts or lets
 * the AI write weaker relations when on. Their defaults are off as well; the set names the direction
 * so a later default change cannot make a repair more permissive.
 */
export const safeOffFields: ReadonlySet<string> = new Set([
  "metadataEnrichmentEnabled",
  "debugMode",
  "debugFullCapture",
  "sourceRelationSettings.includeWeakTypes"
]);

const maxRounds = 8;
const matchingKeys: ReadonlySet<string> = new Set(Object.keys(MatchingConfigurationSchema.shape));

const isPlainObject = (value: unknown): value is Doc =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>(
    (node, key) =>
      typeof node === "object" && node !== null
        ? (node as Record<PropertyKey, unknown>)[key]
        : undefined,
    root
  );

interface State {
  invalid: Set<string>;
  unknown: Set<string>;
  /** The active id was no valid id: the read picks one when the rest is valid. */
  activeInvalid: boolean;
  /** An element of the presets went away: the active id may name one that is gone. */
  presetsRemoved: boolean;
  notesLanguage: boolean;
}

export function repairAppSettings(
  prepared: unknown,
  locale: string | null | undefined
): AppSettingsRepair {
  const state: State = {
    invalid: new Set(),
    unknown: new Set(),
    activeInvalid: false,
    presetsRemoved: false,
    notesLanguage: false
  };
  const done = (data: AppSettings | null, value: unknown): AppSettingsRepair => ({
    data,
    value,
    repairs: { invalid: [...state.invalid], unknown: [...state.unknown] }
  });
  if (!isPlainObject(prepared)) return done(null, prepared);
  const defaults: Doc = {
    ...defaultAppSettings,
    language: normalizeLanguageCode(locale),
    updatedAt: new Date(0).toISOString()
  };
  let doc: Doc = prepared;
  for (let round = 0; round < maxRounds; round += 1) {
    const result = appSettingsSchema.safeParse(doc);
    if (result.success) {
      const settled = settle(doc, state);
      if (!settled) return done(result.data, doc);
      const again = appSettingsSchema.safeParse(settled);
      return again.success ? done(again.data, settled) : done(null, settled);
    }
    const next = structuredClone(doc);
    if (!applyIssues(next, result.error.issues, state, defaults)) break;
    doc = next;
  }
  return done(null, doc);
}

/**
 * After the document is valid: an active id that is invalid or names a preset that is gone selects
 * the surviving preset whose values equal the read values; none matching, none is active and nothing
 * is created. The notes' language follows the interface's. Null when nothing needed settling.
 */
function settle(valid: Doc, state: State): Doc | null {
  let doc: Doc | null = null;
  const edit = (): Doc => (doc ??= structuredClone(valid));
  const presets = Array.isArray(valid.matchingPresets) ? (valid.matchingPresets as Doc[]) : [];
  const id = valid.activeMatchingPresetId;
  const gone =
    state.presetsRemoved &&
    typeof id === "string" &&
    id !== recommendedMatchingPresetId &&
    !presets.some((preset) => preset.id === id);
  if (state.activeInvalid || gone) {
    const configuration = MatchingConfigurationSchema.parse(valid);
    const same = presets.find((preset) =>
      matchingConfigurationsEqual(MatchingConfigurationSchema.parse(preset.settings), configuration)
    );
    if (same) edit().activeMatchingPresetId = same.id;
    // None matching: no preset is active here, and the ordinary rule of a document with values and
    // no active preset settles it in the same read (the nameless "Custom settings", or the
    // recommendation when the values equal it).
    else delete edit().activeMatchingPresetId;
    state.invalid.add("activeMatchingPresetId");
  }
  if (state.notesLanguage) edit().contentLanguage = normalizeLanguageCode(String(valid.language));
  return doc;
}

const pathText = (path: readonly PropertyKey[]): string => path.map(String).join(".");

/** What a repaired leaf is repaired to, and whether the value is the only one the leaf may take. */
interface Reference {
  value: unknown;
  /** A preset (or the recommendation) is in force: the leaf takes `value` whatever went wrong. */
  force: boolean;
}

/** Applies the round's issues to `doc` (a copy); false when nothing could be repaired. */
function applyIssues(doc: Doc, issues: readonly Issue[], state: State, defaults: Doc): boolean {
  const flagged = issues.map((issue) => pathText(issue.path));
  const isFlagged = (path: string): boolean =>
    flagged.some((flag) => path === flag || path.startsWith(`${flag}.`));
  const dropPresets = new Set<number>();
  const dropPlans = new Set<number>();
  const trim = new Map<"matchingPresets" | "processingPresets", number>();
  let dedupe = false;
  let changed = false;

  const presetsOf = (): Doc[] =>
    Array.isArray(doc.matchingPresets) ? (doc.matchingPresets as Doc[]) : [];
  const activeIndex = (): number => {
    const id = doc.activeMatchingPresetId;
    return typeof id === "string"
      ? presetsOf().findIndex(
          (preset, index) => isPlainObject(preset) && preset.id === id && !dropPresets.has(index)
        )
      : -1;
  };
  /** The recommendation is in force: it is the active preset, or there is no preset at all. */
  const recommendedInForce = (): boolean =>
    doc.activeMatchingPresetId === recommendedMatchingPresetId ||
    (doc.activeMatchingPresetId === undefined && presetsOf().length === 0);

  // Pass 1: what removes an element, so the leaves of a surviving preset are repaired knowing it.
  for (const issue of issues) {
    const [list, index, field, ...rest] = issue.path;
    if (typeof index !== "number") continue;
    if (list === "matchingPresets") {
      const own =
        issue.code === "unrecognized_keys" &&
        (field === undefined || (field === "settings" && rest.length === 0));
      const leaf = field === "settings" && rest.length > 0;
      if (!own && !leaf && field !== "name") dropPresets.add(index);
    } else if (list === "processingPresets" && issue.code !== "unrecognized_keys") {
      dropPlans.add(index);
    }
  }

  // Pass 2: everything that stays.
  for (const issue of issues) {
    const path = issue.path;
    if (issue.code === "unrecognized_keys") {
      const target = valueAt(doc, path);
      if (!isPlainObject(target)) continue;
      for (const key of issue.keys) delete target[key];
      state.unknown.add(typeof path[1] === "number" ? String(path[0]) : pathText(path));
      changed = true;
      continue;
    }
    const [head, index, field, ...rest] = path;
    if (head === "matchingPresets" || head === "processingPresets") {
      if (typeof index !== "number") {
        // The list itself, too long or with an id twice: settled after the elements are removed.
        if (Array.isArray(doc[head])) {
          if (issue.code === "too_big") trim.set(head, Number(issue.maximum));
          else if (head === "matchingPresets") dedupe = true;
          state.invalid.add(head);
          changed = true;
        }
        continue;
      }
      if (head === "processingPresets" || dropPresets.has(index)) {
        state.invalid.add(head);
        changed = true;
        continue;
      }
      const preset = presetsOf()[index];
      if (!isPlainObject(preset)) continue;
      state.invalid.add("matchingPresets");
      changed = true;
      if (field === "name") {
        preset.name = null;
        continue;
      }
      const settings = preset.settings;
      if (!isPlainObject(settings) || rest.length === 0) continue;
      const rel = rest.map(String);
      // The active preset's bad leaf takes the effective value, when that one is valid.
      const mirrored =
        preset.id === doc.activeMatchingPresetId && !isFlagged(rel.join("."))
          ? valueAt(doc, rel)
          : undefined;
      const reference: Reference =
        mirrored !== undefined
          ? { value: mirrored, force: true }
          : { value: valueAt(recommendedMatchingConfiguration, rel), force: false };
      repairLeaf(settings, rel, issue, reference, defaults);
      continue;
    }
    if (path.length === 0) continue;
    if (head === "activeMatchingPresetId") {
      delete doc.activeMatchingPresetId;
      state.activeInvalid = true;
      changed = true;
      continue;
    }
    if (head === "contentLanguage") state.notesLanguage = true;
    const rel = path.map(String);
    let reference: Reference = { value: valueAt(defaults, rel), force: false };
    if (matchingKeys.has(rel[0] ?? "")) {
      const holder = activeIndex();
      const named =
        holder >= 0 && !isFlagged(`matchingPresets.${holder}.settings.${rel.join(".")}`)
          ? valueAt(presetsOf()[holder]?.settings, rel)
          : undefined;
      const recommended = valueAt(recommendedMatchingConfiguration, rel);
      if (named !== undefined) reference = { value: named, force: true };
      else reference = { value: recommended, force: recommendedInForce() };
    }
    repairLeaf(doc, rel, issue, reference, defaults, state);
    changed = true;
  }

  if (dropPresets.size > 0) {
    doc.matchingPresets = presetsOf().filter((_, index) => !dropPresets.has(index));
    state.presetsRemoved = true;
    changed = true;
  }
  if (dropPlans.size > 0 && Array.isArray(doc.processingPresets)) {
    doc.processingPresets = doc.processingPresets.filter((_, index) => !dropPlans.has(index));
    changed = true;
  }
  if (dedupe) {
    const seen = new Set<unknown>();
    doc.matchingPresets = presetsOf().filter((preset) => {
      const id = isPlainObject(preset) ? preset.id : undefined;
      if (seen.has(id)) {
        state.presetsRemoved = true;
        return false;
      }
      seen.add(id);
      return true;
    });
  }
  // A list over its maximum keeps its first elements; the maximum is the schema's own.
  for (const [list, maximum] of trim) {
    const items = doc[list];
    if (Array.isArray(items)) items.length = Math.min(items.length, maximum);
  }
  return changed;
}

/** The repaired number: toward the safe end of its range only, else the reference. */
function repairedNumber(
  dotted: string,
  stored: unknown,
  issue: Issue,
  reference: unknown,
  fallback: unknown
): unknown {
  const direction = numericDirections[dotted];
  const anchor = typeof reference === "number" ? reference : fallback;
  if (typeof stored !== "number" || !Number.isFinite(stored)) return anchor;
  // The safe side is clamped to the bound it passed; the unsafe side (and a field with no declared
  // direction) takes the reference.
  if (issue.code === "too_small" && issue.inclusive)
    return direction === "lower-is-safer" || direction === "neutral"
      ? Number(issue.minimum)
      : anchor;
  if (issue.code === "too_big" && issue.inclusive)
    return direction === "higher-is-safer" || direction === "neutral"
      ? Number(issue.maximum)
      : anchor;
  if (issue.code === "invalid_type" && issue.expected === "int")
    return direction === "higher-is-safer"
      ? Math.ceil(stored)
      : direction === "lower-is-safer"
        ? Math.floor(stored)
        : direction === "neutral"
          ? Math.round(stored)
          : anchor;
  return anchor;
}

/** Puts the repaired value of one leaf of `container`; `state` is given for the document's own fields. */
function repairLeaf(
  container: Doc,
  rel: readonly string[],
  issue: Issue,
  reference: Reference,
  defaults: Doc,
  state?: State
): void {
  const key = rel[rel.length - 1];
  const parent = valueAt(container, rel.slice(0, -1));
  if (key === undefined || !isPlainObject(parent)) return;
  const stored = parent[key];
  const dotted = rel.join(".");
  const fallback = valueAt(defaults, rel);
  let value: unknown;
  if (reference.force && reference.value !== undefined) value = structuredClone(reference.value);
  else if (safeOffFields.has(dotted)) value = false;
  else if (dotted in numericDirections)
    value = repairedNumber(dotted, stored, issue, reference.value, fallback);
  else if (dotted === "bookMetadataProvider" && state) {
    // No provider value looks nothing up: the lookups are switched off until the person chooses.
    value = "auto";
    (container as Doc).metadataEnrichmentEnabled = false;
    state.invalid.add("metadataEnrichmentEnabled");
  } else value = structuredClone(reference.value ?? fallback);
  if (value === undefined) delete parent[key];
  else parent[key] = value;
  if (state) state.invalid.add(dotted);
}
