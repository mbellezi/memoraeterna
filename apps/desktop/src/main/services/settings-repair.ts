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
 * 2. A number out of range is clamped to the bound it passed (never replaced by the default); a
 *    number that is not whole is rounded down.
 * 3. A field that sends something out of this Mac, spends, or lets the AI write more falls back to
 *    its OFF value (`safeOffFields`); the book provider has no "looks nothing up" value, so repairing
 *    it keeps the first value of the list ("auto") and switches the lookups off.
 * 4. The language falls back to the language of the Mac, and the notes' language to the interface's.
 * 5. Anything else takes its default.
 *
 * A problem inside a list removes only that element (a saved import plan, a matching preset); a
 * preset that stays keeps its id and name, and an unknown key (a newer build's) is dropped from the
 * object that holds it, not the object. Only key paths ever leave this module, never a value.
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
const listCap = 50;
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
  const repairs = (): AppSettingsRepairs => ({
    invalid: [...state.invalid],
    unknown: [...state.unknown]
  });
  if (!isPlainObject(prepared)) return { data: null, value: prepared, repairs: repairs() };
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
      if (!settled) return { data: result.data, value: doc, repairs: repairs() };
      doc = settled;
      const again = appSettingsSchema.safeParse(doc);
      return again.success
        ? { data: again.data, value: doc, repairs: repairs() }
        : { data: null, value: doc, repairs: repairs() };
    }
    const next = structuredClone(doc);
    if (!applyIssues(next, result.error.issues, state, defaults)) break;
    doc = next;
  }
  return { data: null, value: doc, repairs: repairs() };
}

/**
 * After the document is valid: an active id that no longer names a preset selects the surviving
 * preset whose values equal the read values, else the recommended one (and its values); the notes'
 * language follows the interface's. Null when nothing needed settling.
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
    else {
      Object.assign(edit(), structuredClone(recommendedMatchingConfiguration), {
        activeMatchingPresetId: recommendedMatchingPresetId
      });
    }
    state.invalid.add("activeMatchingPresetId");
  }
  if (state.notesLanguage) edit().contentLanguage = normalizeLanguageCode(String(valid.language));
  return doc;
}

const pathText = (path: readonly PropertyKey[]): string => path.map(String).join(".");

/** Applies the round's issues to `doc` (a copy); false when nothing could be repaired. */
function applyIssues(doc: Doc, issues: readonly Issue[], state: State, defaults: Doc): boolean {
  const flagged = issues.map((issue) => pathText(issue.path));
  const isFlagged = (path: string): boolean =>
    flagged.some((flag) => path === flag || path.startsWith(`${flag}.`));
  const dropPresets = new Set<number>();
  const dropPlans = new Set<number>();
  const trim = new Set<"matchingPresets" | "processingPresets">();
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
          if (issue.code === "too_big") trim.add(head);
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
      const active = preset.id === doc.activeMatchingPresetId;
      const rel = rest.map(String);
      const reference = active && !isFlagged(rel.join(".")) ? valueAt(doc, rel) : undefined;
      repairLeaf(settings, rel, issue, reference, defaults, doc, false, state);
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
    const holder = activeIndex();
    const reference =
      holder >= 0 &&
      matchingKeys.has(rel[0] ?? "") &&
      !isFlagged(`matchingPresets.${holder}.settings.${rel.join(".")}`)
        ? valueAt(presetsOf()[holder]?.settings, rel)
        : undefined;
    repairLeaf(doc, rel, issue, reference, defaults, doc, true, state);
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
  for (const list of trim) {
    const items = doc[list];
    if (Array.isArray(items)) items.length = Math.min(items.length, listCap);
  }
  return changed;
}

/** Puts the repaired value of one leaf of `container`; `effective` marks the document's own fields. */
function repairLeaf(
  container: Doc,
  rel: readonly string[],
  issue: Issue,
  reference: unknown,
  defaults: Doc,
  doc: Doc,
  effective: boolean,
  state: State
): void {
  const key = rel[rel.length - 1];
  const parent = valueAt(container, rel.slice(0, -1));
  if (key === undefined || !isPlainObject(parent)) return;
  const stored = parent[key];
  const dotted = rel.join(".");
  const number = typeof stored === "number" && Number.isFinite(stored);
  let value: unknown;
  if (reference !== undefined) value = structuredClone(reference);
  else if (number && issue.code === "too_small" && issue.inclusive) value = Number(issue.minimum);
  else if (number && issue.code === "too_big" && issue.inclusive) value = Number(issue.maximum);
  else if (number && issue.code === "invalid_type" && issue.expected === "int")
    value = Math.floor(stored);
  else if (safeOffFields.has(dotted)) value = false;
  else if (dotted === "bookMetadataProvider" && effective) {
    // No provider value looks nothing up: the lookups are switched off until the person chooses.
    value = "auto";
    doc.metadataEnrichmentEnabled = false;
    state.invalid.add("metadataEnrichmentEnabled");
  } else value = structuredClone(valueAt(defaults, rel));
  if (value === undefined) delete parent[key];
  else parent[key] = value;
  if (effective) state.invalid.add(dotted);
}
