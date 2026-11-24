import {
  CoverReferenceSchema,
  CreatorSchema,
  SourceDescriptorProvenanceSchema,
  SourceDescriptorSchema,
  type Creator,
  type SourceDescriptor
} from "@app/domain";
import type { MessageKey } from "@app/i18n";
import type { z } from "zod";

import type { EnrichmentCandidate, SourceDetail, SourceEditInput } from "../../../../../shared/ipc";
import {
  buildDescriptor,
  creatorRoleKnown,
  creatorRoleOf,
  draftToValues,
  matchStoredCreators,
  namedCreators,
  normalCreatorName,
  splitCreatorLine,
  expandProvenance,
  isRecord,
  parseCreators,
  preserveDescriptorDetails,
  supportsEnrichment,
  type FieldProvenance,
  type FormValues
} from "../../import/descriptor-values";
import { detailFields, type KindField } from "../../import/field-registry";
import { recordOf } from "../../import/CatalogueBlock";

/**
 * Editing a source where it is shown (D47, T241), as data: what the form holds, what one save
 * sends, how a refused save is recovered field by field, the catalogue's change list and the lines
 * the page says after a save. Nothing here renders or reads the window, so every rule is tested
 * without a renderer.
 *
 * The form holds only what the person typed (`typed`): a value read again from the store is never a
 * pending change, and a field typed back to its read value is forgotten. Each save is one
 * `ingestion.editSource` guarded by the `updatedAt` of the version the edit started from, written as
 * the main process compares it (`toISOString`, to the millisecond; the read may carry microseconds).
 */

/** The stamp a save sends: the read's `updatedAt` as `toISOString` writes it (milliseconds, `Z`). */
export function expectedStamp(updatedAt: string): string {
  return new Date(updatedAt).toISOString();
}

/** The stored descriptor as a record (empty for a source that never had one). */
export function storedDescriptor(detail: SourceDetail): Record<string, unknown> {
  return isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : {};
}

type KindSchema = (typeof SourceDescriptorSchema.options)[number];

const kindSchemas = new Map<string, KindSchema>(
  SourceDescriptorSchema.options.map((schema) => [schema.shape.type.value, schema])
);

/** A stored role read as the schema's role it names (`creatorRoleOf`; else "contributor"). */
function roleOf(value: unknown): Creator["role"] {
  // No role written reads as "author"; a role stored as a number or an entry is not one the app
  // lists, so it reads as "contributor", as its line says (T243 R3).
  return typeof value === "string"
    ? creatorRoleOf(value)
    : value === undefined || blank(value)
      ? "author"
      : "contributor";
}

/**
 * A stored value a save would drop or change (N1, T241 round 3): the page names each one before a
 * save sends it, and the form shows it in its field.
 */
export interface StoredLoss {
  /** The form's name of the field (a page range is its first page), or the stored key. */
  field: string;
  /** The descriptor's own key. */
  key: string;
  /**
   * `invalid`: a value the schema refuses; `overflow`: the entries past a list's cap; `role`: a
   * creator's role the schema does not list, read as "contributor"; `unknown`: a key the kind does
   * not hold; `title`: the stored title, which the save replaces with the source's own; `details`:
   * a creator's sort name and identifiers, when no written creator is that one any more (R2);
   * `carried`: a stored creator's sort name and identifiers the save keeps on a written creator whose
   * name is not the stored one (D1): a typo fixed, or another person; the person checks which;
   * `rewrite`: an identifier the schema rewrites dropping more than its separators or its doi.org /
   * "doi:" prefix (an ISBN stored with "(pbk.)"): an adjustment, with what it becomes in `to`.
   */
  reason: "invalid" | "overflow" | "role" | "unknown" | "title" | "details" | "carried" | "rewrite";
  /** A creator's loss: the creator's name, when the entry has one. */
  subject?: string;
  /** A creator's loss: the creator's place among the stored creators that have a name. */
  at?: number;
  /** `unknown` on a creator: the stored key ("nickname"). */
  detailKey?: string;
  /**
   * `details`: what leaves, as stored key and value ("sortName", "orcid"); `carried`: what stays;
   * `invalid` on a creator entry the save removes whole: the sort name and identifiers it takes along.
   */
  details?: Array<[string, string]>;
  /** `carried`: the stored creator's name the details were written for. */
  from?: string;
  /** `title`: the title the save writes instead; `rewrite`: the value the save writes. */
  to?: string;
  /** The stored value as the page says it (shortened). */
  value: string;
  /** `overflow`: how many entries leave, and the cap the list keeps. */
  count?: number;
  cap?: number;
}

/**
 * A stored value as a line says it, whole (T243 R3): a text as written, any other scalar as stored
 * ("18250097", "true"), an entry as its stored keys in quotes with their values (“affiliation”:
 * Universidade de São Paulo; “nickname”: Aninha), nested the same way. Nothing written (blank) is
 * left out. The page cuts a long line itself, with a way to read it whole.
 */
function say(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value))
    return value
      .filter((entry) => !blank(entry))
      .map(say)
      .join("; ");
  if (isRecord(value))
    return Object.entries(value)
      .filter(([, entry]) => !blank(entry))
      .map(([key, entry]) => `“${key}”: ${say(entry)}`)
      .join("; ");
  return String(value);
}

/**
 * Every detail a stored creator entry holds but its name, as stored key and value (T243 R3): what a
 * save that removes the entry whole takes along, each one named. An identifier keeps its own key
 * ("orcid"); `withRole`: the role is named too (the entry leaves, its role with it).
 */
function entryDetails(entry: Record<string, unknown>, withRole: boolean): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(entry)) {
    // A name is the line's own value, or the entry has none; a name stored as a number is a detail.
    if ((key === "name" && typeof value === "string") || blank(value)) continue;
    if (key === "role" && !withRole) continue;
    if (key === "externalIds" && isRecord(value)) {
      for (const [id, each] of Object.entries(value))
        if (!blank(each)) out.push([`externalIds.${id}`, say(each)]);
      continue;
    }
    out.push([key, say(value)]);
  }
  return out;
}

const formName = (key: string) => (key === "pages" ? "pageStart" : key);

/** An entry with nothing written in it (an empty tag, a plan row with no text): it goes unnamed. */
function blank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.every(blank);
  if (isRecord(value)) return Object.values(value).every(blank);
  return false;
}

const creatorKeys = new Set(["name", "role", "sortName", "affiliation", "externalIds"]);

/** A stored creator the schema accepts: its name kept, its role read, an invalid detail left out. */
function cleanCreator(
  value: unknown,
  losses: StoredLoss[],
  at: number | undefined
): Record<string, unknown> | null {
  const shape = CreatorSchema.shape;
  if (!isRecord(value) || !shape.name.safeParse(value.name).success) {
    // A name over the schema's length is said as such (M2); "no name" is for one with no letters.
    const long = isRecord(value) && typeof value.name === "string" && value.name.trim() !== "";
    // The entry leaves whole: its sort name and identifiers go with it, and the line names each one
    // as a valid creator's removal does (T243), never inside a cut stored form.
    const details = isRecord(value) ? entryDetails(value, true) : [];
    losses.push({
      field: "creators",
      key: "creators",
      reason: "invalid",
      value: say(long ? value.name : value),
      ...(long ? { detailKey: "name" } : {}),
      ...(details.length > 0 ? { details } : {})
    });
    return null;
  }
  const subject = String(value.name);
  const place = at === undefined ? {} : { at };
  const role = roleOf(value.role);
  // A role the schema lists under another spelling ("autor") names the same role: no loss.
  // A role stored as something else than a text (T243 R3) is named as stored, too.
  if (
    typeof value.role === "string"
      ? !creatorRoleKnown(value.role)
      : value.role !== undefined && !blank(value.role)
  )
    losses.push({
      field: "creators",
      key: "creators",
      reason: "role",
      value: say(value.role),
      subject,
      ...place
    });
  const creator: Record<string, unknown> = { name: value.name, role };
  // A detail the kind does not hold for a creator (an old "nickname") is named too.
  for (const [key, detail] of Object.entries(value))
    if (!creatorKeys.has(key) && !blank(detail))
      losses.push({
        field: "creators",
        key: "creators",
        reason: "unknown",
        value: say(detail),
        subject,
        detailKey: key,
        ...place
      });
  for (const key of ["sortName", "affiliation", "externalIds"] as const) {
    if (value[key] === undefined) continue;
    if (shape[key].safeParse(value[key]).success) creator[key] = value[key];
    else if (!blank(value[key]))
      losses.push({
        field: "creators",
        key: "creators",
        reason: "invalid",
        value: say(value[key]),
        subject,
        ...place
      });
  }
  return creator;
}

/** The longest head of `entries` the list's schema accepts (its cap, when the list is over it). */
function headWithin(entries: unknown[], schema: z.ZodType): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (schema.safeParse(entries.slice(0, middle)).success) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Hyphens and dashes (U+2010 to U+2015 and the soft hyphen included), dots and white space: what
 * tells no identifier apart once it is on BOTH sides (a dot the schema keeps is on both and compares
 * equal; one it drops, as in an ISBN typed "978.0.306…", is a separator).
 */
const separators = /[\s.\-\u00ad\u2010-\u2015]/gu;

/**
 * The stored text and the text the schema writes name the same identifier in another spelling: equal
 * once separators, the letters' case (an ISBN's check digit "x") and a leading doi.org URL or "doi:"
 * are taken off both (T243 r3, and its final re-pass).
 */
function sameIdentifier(stored: string, written: string): boolean {
  const bare = (text: string) =>
    text
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "")
      .replace(/^doi:\s*/iu, "")
      .replace(separators, "")
      .toLowerCase();
  return bare(stored) === bare(written);
}

/**
 * A stored value for one key of the kind's shape, or undefined when the schema refuses it whole.
 * What it drops or changes is pushed to `losses`, by name.
 */
function cleanValue(key: string, value: unknown, schema: z.ZodType, losses: StoredLoss[]): unknown {
  if (value === undefined || value === null) return undefined;
  if (key === "creators") {
    if (!Array.isArray(value)) {
      losses.push({ field: "creators", key, reason: "invalid", value: say(value) });
      return undefined;
    }
    // A creator's place counts the stored entries that have a name: the field's lines (R2).
    let named = 0;
    return value
      .map((creator) =>
        cleanCreator(
          creator,
          losses,
          isRecord(creator) && typeof creator.name === "string" ? named++ : undefined
        )
      )
      .filter((creator) => creator !== null);
  }
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    // T243 r3: a text the schema rewrites is unnamed only when the two differ by separators
    // (hyphens, spaces) or by the doi.org / "doi:" prefix; anything else it drops is an adjustment.
    if (
      typeof value === "string" &&
      typeof parsed.data === "string" &&
      !sameIdentifier(value, parsed.data)
    )
      losses.push({ field: formName(key), key, reason: "rewrite", value, to: parsed.data });
    return value;
  }
  if (key === "provenance" && isRecord(value))
    return Object.fromEntries(
      Object.entries(value).filter(
        ([name, entry]) => SourceDescriptorProvenanceSchema.safeParse({ [name]: entry }).success
      )
    );
  if (key === "cover" && isRecord(value)) {
    const shape = CoverReferenceSchema.shape;
    const cover = Object.fromEntries(
      (["assetId", "sourceUrl", "mimeType"] as const).flatMap((name) =>
        value[name] !== undefined && shape[name].safeParse(value[name]).success
          ? [[name, value[name]]]
          : []
      )
    );
    const kept = CoverReferenceSchema.safeParse(cover).success ? cover : undefined;
    if (!kept) losses.push({ field: "cover", key, reason: "invalid", value: say(value) });
    else {
      // T243 R3: a cover the save keeps still names every detail it drops, as stored.
      const dropped = Object.fromEntries(
        Object.entries(value).filter(([name, entry]) => !(name in cover) && !blank(entry))
      );
      if (Object.keys(dropped).length > 0)
        losses.push({ field: "cover", key, reason: "invalid", value: say(dropped) });
    }
    return kept;
  }
  // A list keeps the entries the schema accepts (a tag too long, an empty plan row, go alone), and
  // a list over its cap keeps its first entries up to the cap: only the overflow leaves.
  if (Array.isArray(value)) {
    const kept: unknown[] = [];
    for (const entry of value) {
      if (schema.safeParse([entry]).success) kept.push(entry);
      else if (!blank(entry))
        losses.push({ field: formName(key), key, reason: "invalid", value: say(entry) });
    }
    if (kept.length === 0) return undefined;
    if (schema.safeParse(kept).success) return kept;
    const cap = headWithin(kept, schema);
    const overflow = kept.slice(cap);
    if (cap > 0 && overflow.length > 0)
      losses.push({
        field: formName(key),
        key,
        reason: "overflow",
        // T243 R3: every entry past the cap, not only the first.
        value: overflow.map(say).join("; "),
        count: overflow.length,
        cap
      });
    else losses.push({ field: formName(key), key, reason: "invalid", value: say(value) });
    return cap > 0 ? kept.slice(0, cap) : undefined;
  }
  losses.push({ field: formName(key), key, reason: "invalid", value: say(value) });
  return undefined;
}

/**
 * The stored descriptor as its kind's schema accepts it (B1, T241 round 2), for a save that must
 * not rebuild it (a rename, a text save) and as the ground under a form save: a key outside the
 * kind's shape goes, a creator whose role is not in the list keeps its name with the role it names
 * (else "contributor"), an optional value the schema refuses goes, a list keeps the entries it
 * accepts. Every value the schema accepts stays as it was written. The source's own columns fill
 * what the descriptor lacks: its title, its language, and a part's parent (the column wins, as the
 * part's place is the column's). Nothing here parses the whole: a required value that is missing
 * or refused stays missing, and the save that needs it is refused by name (`descriptorFor`).
 */
export function cleanDescriptor(detail: SourceDetail): {
  descriptor: Record<string, unknown>;
  /** What the cleaning dropped or changed, by name (the title aside: the column holds it). */
  losses: StoredLoss[];
} {
  const stored = storedDescriptor(detail);
  const schema = kindSchemas.get(detail.type);
  if (!schema) return { descriptor: { ...stored, type: detail.type }, losses: [] };
  const shape = schema.shape as unknown as Record<string, z.ZodType>;
  const descriptor: Record<string, unknown> = { type: detail.type };
  const losses: StoredLoss[] = [];
  for (const [key, value] of Object.entries(stored)) {
    if (key === "type") continue;
    const field = shape[key];
    const found: StoredLoss[] = [];
    const cleaned = field ? cleanValue(key, value, field, found) : undefined;
    // The provenance is the app's own record of where each value came from, never the person's;
    // the title is the column's.
    if (key !== "title" && key !== "provenance") {
      if (!field && value !== undefined && value !== null)
        losses.push({ field: key, key, reason: "unknown", value: say(value) });
      else losses.push(...found);
    }
    if (cleaned === undefined) continue;
    descriptor[key] = cleaned;
  }
  if (typeof descriptor.title !== "string" || !descriptor.title.trim())
    descriptor.title = detail.title;
  if (descriptor.language === undefined && detail.language) descriptor.language = detail.language;
  if ("parentSourceItemId" in shape && detail.parentSourceItemId)
    descriptor.parentSourceItemId = detail.parentSourceItemId;
  return { descriptor, losses };
}

/**
 * The stored values a save would drop or change (N1): every loss of the cleaning but those of a
 * field the person typed (what they typed replaces the stored value by their own act).
 */
export function lossesFor(
  detail: SourceDetail,
  typedNames: readonly string[],
  /** The values the save writes: the creators the person kept (Q1). */
  values: FormValues = {}
): StoredLoss[] {
  const typed = new Set(typedNames);
  if (typed.has("pageEnd")) typed.add("pageStart");
  // A typed creators field still drops what it never showed (Q1): a creator's losses stay named
  // while the person keeps that creator (a role stays named while it is still written as stored);
  // an entry with no valid name was never shown, and stays named. Which line is that creator
  // follows the save (A1, `matchStoredCreators`); a stored creator no line is any more loses all
  // its details, which are named with its name (its role aside: the creator goes).
  const storedCreators = storedDescriptor(detail).creators;
  const cleaned = cleanDescriptor(detail);
  // The pairing reads the creators the save reads (M2): the cleaned ones, so the list never names
  // a detail the save will not carry. `keptAt[i]` is the place among the stored named creators of the
  // i-th cleaned one (a creator whose name the schema refuses is not there: it is named as such).
  const named = namedCreators(storedCreators);
  const keptAt = named.flatMap((creator, at) =>
    CreatorSchema.shape.name.safeParse(creator.name).success ? [at] : []
  );
  const keptCreators = namedCreators(cleaned.descriptor.creators);
  const lines = typed.has("creators")
    ? (values.creators ?? "")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => splitCreatorLine(line, storedCreators))
        .map(({ word, body }) => ({
          word: word?.toLowerCase() ?? null,
          role: word ? creatorRoleOf(word) : ("author" as const),
          name: (body.split("|", 1)[0] ?? "").trim()
        }))
        .filter((line) => line.name)
    : [];
  const places = matchStoredCreators(lines, keptCreators).map((place) =>
    place === null ? null : (keptAt[place] ?? null)
  );
  const keptOf = (at: number) => keptCreators[keptAt.indexOf(at)];
  const lineOf = (loss: StoredLoss) =>
    loss.at === undefined
      ? lines.filter((line) => line.name === loss.subject)
      : lines.filter((_, index) => places[index] === loss.at);
  const kept = (loss: StoredLoss): boolean => {
    if (loss.field !== "creators" || !typed.has("creators")) return !typed.has(loss.field);
    if (loss.subject === undefined) return true;
    if (loss.at !== undefined && !places.includes(loss.at)) return loss.reason !== "role";
    const same = lineOf(loss);
    if (loss.reason === "role")
      return same.some((line) => line.word === loss.value.trim().toLowerCase());
    return same.length > 0;
  };
  const losses = cleaned.losses.filter(kept);
  // A stored creator no written line is any more loses its sort name and identifiers (R2); one
  // whose name the schema refuses is named once, as that entry.
  if (typed.has("creators"))
    named.forEach((creator, at) => {
      if (places.includes(at) || !keptAt.includes(at)) return;
      const details = creatorDetails(creator, false);
      if (details.length === 0) return;
      losses.push({
        field: "creators",
        key: "creators",
        reason: "details",
        value: details.map(([, id]) => id).join(", "),
        subject: String(creator.name),
        at,
        details
      });
    });
  // A written creator that keeps a stored one's details under another name (a near name, or a
  // name's part) is named too (D1): the save keeps them, and the person checks it is that person.
  // The same name in other letters (case, accents, spaces) asks nothing.
  lines.forEach((line, index) => {
    const at = places[index];
    const creator = at === null || at === undefined ? undefined : keptOf(at);
    if (!creator || normalCreatorName(line.name) === normalCreatorName(String(creator.name)))
      return;
    const details = creatorDetails(creator, true);
    if (details.length === 0) return;
    losses.push({
      field: "creators",
      key: "creators",
      reason: "carried",
      value: details.map(([, id]) => id).join(", "),
      subject: line.name,
      from: String(creator.name),
      ...(at === undefined || at === null ? {} : { at }),
      details
    });
  });
  // The stored title gives way to the source's own on any save that does not type it (minor 4).
  const stored = storedDescriptor(detail).title;
  // A title stored as something else than a text (a number) gives way too, named as stored (R3).
  if (
    !typed.has("title") &&
    !blank(stored) &&
    (typeof stored !== "string" || stored.trim() !== detail.title.trim())
  )
    losses.unshift({
      field: "title",
      key: "title",
      reason: "title",
      value: say(stored),
      to: say(detail.title)
    });
  return losses;
}

/**
 * A stored creator's sort name and identifiers, as stored key and value. `valid`: only those the
 * schema keeps (what a save carries); otherwise every one written (what a save drops).
 */
function creatorDetails(creator: Record<string, unknown>, valid: boolean): Array<[string, string]> {
  const shape = CreatorSchema.shape;
  const sortName =
    typeof creator.sortName === "string" &&
    creator.sortName.trim() &&
    (!valid || shape.sortName.safeParse(creator.sortName).success)
      ? [["sortName", creator.sortName] as [string, string]]
      : [];
  const ids =
    isRecord(creator.externalIds) &&
    (!valid || shape.externalIds.safeParse(creator.externalIds).success)
      ? Object.entries(creator.externalIds).flatMap(([key, id]) =>
          typeof id === "string" && id.trim() ? [[key, id] as [string, string]] : []
        )
      : [];
  // T243 R3: a creator no line is any more also takes its affiliation along, named (an invalid one is
  // named on its own line already).
  const affiliation =
    !valid &&
    typeof creator.affiliation === "string" &&
    creator.affiliation.trim() &&
    shape.affiliation.safeParse(creator.affiliation).success
      ? [["affiliation", creator.affiliation] as [string, string]]
      : [];
  return [...sortName, ...ids, ...affiliation];
}

/** A stable name for a set of losses: a save asked over one set is asked again over another (Q3). */
export function lossKey(losses: readonly StoredLoss[]): string {
  return losses
    .map((loss) => `${loss.field}|${loss.reason}|${loss.value}|${loss.subject ?? ""}`)
    .join("\n");
}

/** The form fields a stored value is flagged in (N1 c): what the field shows is not kept as it is. */
export function flaggedFields(detail: SourceDetail): Map<string, StoredLoss> {
  const names = new Set(fieldOrder(detail));
  const flagged = new Map<string, StoredLoss>();
  for (const loss of cleanDescriptor(detail).losses)
    if (names.has(loss.field) && !flagged.has(loss.field)) flagged.set(loss.field, loss);
  return flagged;
}

/** The form's fields for this source: the registry's "Detalhes" of its kind (T202), title aside. */
export function formFields(detail: SourceDetail): KindField[] {
  return detailFields(detail.type);
}

/**
 * What each field becomes when the person leaves it as it is: the stored descriptor as its kind's
 * schema accepts it (`cleanDescriptor`).
 */
export function keptValues(detail: SourceDetail): FormValues {
  return {
    // A source with no language in its descriptor shows its own (the column), never "und" over it.
    language: detail.language || "und",
    ...draftToValues(cleanDescriptor(detail).descriptor),
    title: detail.title,
    ...(detail.parentSourceItemId ? { parentSourceItemId: detail.parentSourceItemId } : {})
  };
}

/**
 * The values a version of the source shows in the form, as the registry names them. A stored value
 * the schema refuses is shown as it is stored, in its field, flagged (N1 c), so the person can
 * correct or clear it; a creator's role is shown as the role it will be read as.
 */
export function baseValues(detail: SourceDetail): FormValues {
  const kept = keptValues(detail);
  const stored = storedDescriptor(detail);
  const shown: FormValues = {};
  for (const loss of flaggedFields(detail).values())
    Object.assign(
      shown,
      draftToValues({
        // T243: an entry with no valid name is never a line ("autor:" with nothing after it): the
        // footer names it, whole, as the entry the save removes.
        [loss.key]:
          loss.key === "creators" && Array.isArray(stored.creators)
            ? stored.creators.filter(
                (creator) =>
                  isRecord(creator) && CreatorSchema.shape.name.safeParse(creator.name).success
              )
            : stored[loss.key]
      })
    );
  // The creators as stored (Q1): a role the list does not hold is shown as written ("ilustrador:
  // Ana"), flagged, never as the role the save would make of it.
  return { ...kept, ...shown };
}

/** The order the form lists its fields in: the title, then the registry's. */
export function fieldOrder(detail: SourceDetail): string[] {
  return ["title", ...formFields(detail).map((field) => field.name)];
}

/** What each field shows: the typed value over the version's own. */
export function shownValues(base: FormValues, typed: FormValues): FormValues {
  return { ...base, ...typed };
}

/**
 * A value as the save reads it: the authors' line as the creators it makes, a list as its entries.
 * "R. Andrade; L. Quispe" typed back over "author: R. Andrade" is the same value, not a change.
 */
function normalised(name: string, value: string): string {
  if (name === "creators")
    return JSON.stringify(
      parseCreators(value).map((creator) => [creator.name, creator.role, creator.affiliation ?? ""])
    );
  if (name === "tags" || name === "subjects" || name === "keywords")
    return value
      .split(/\n|,/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join("\n");
  return value.trim();
}

const sameValue = (name: string, a: string, b: string) =>
  a === b || normalised(name, a) === normalised(name, b);

/** One keystroke's effect: a value typed back to the read one is no longer a change. */
export function typeValue(
  base: FormValues,
  typed: FormValues,
  name: string,
  value: string
): FormValues {
  const next = { ...typed };
  if (sameValue(name, value, base[name] ?? "")) delete next[name];
  else next[name] = value;
  return next;
}

/** The fields the person changed, in the form's order. */
export function changedNames(
  base: FormValues,
  typed: FormValues,
  order: readonly string[]
): string[] {
  return order.filter(
    (name) => name in typed && !sameValue(name, typed[name] ?? "", base[name] ?? "")
  );
}

/** Why a save cannot be sent: the field by its form name, and whether it is missing or refused. */
export interface SaveProblem {
  field: string;
  reason: "required" | "invalid";
}

/** The form's name of the field a schema issue is about (a page range is its first page). */
function problemOf(error: z.ZodError, values: Record<string, unknown>): SaveProblem {
  const issue = error.issues[0];
  const key =
    issue?.code === "unrecognized_keys"
      ? (issue.keys[0] ?? "title")
      : typeof issue?.path[0] === "string"
        ? issue.path[0]
        : "title";
  const field = key === "pages" ? "pageStart" : key;
  const value = values[field] ?? values[key];
  const missing = value === undefined || (typeof value === "string" && value.trim() === "");
  return { field, reason: missing ? "required" : "invalid" };
}

/**
 * The descriptor a save writes (B1, T241 round 2). A rename or a text save never rebuilds it: it
 * sends the stored descriptor as its kind's schema accepts it (`cleanDescriptor`), with the title
 * set, so every untouched value goes back as it was written (a contents plan, a URL-only cover, a
 * creator's sort name, a tag holding a comma, the provenance). A form save writes the form's fields
 * over that same descriptor (`preserveDescriptorDetails`), with the provenance of each typed field
 * set to "manual". A descriptor the schema still refuses is never sent: the save is refused, by the
 * field's name.
 */
export function descriptorFor(
  detail: SourceDetail,
  values: FormValues,
  typedNames: readonly string[]
): { ok: true; descriptor: SourceDescriptor } | { ok: false; problem: SaveProblem } {
  const clean = cleanDescriptor(detail).descriptor;
  const formChanged = typedNames.some((name) => name !== "title");
  const title = (values.title ?? detail.title).trim();
  if (!formChanged) {
    const kept = SourceDescriptorSchema.safeParse({ ...clean, title });
    return kept.success
      ? { ok: true, descriptor: kept.data }
      : { ok: false, problem: problemOf(kept.error, { ...clean, title }) };
  }
  // A field the person left as it is writes what is kept of it (N1): a stored value the schema
  // refuses, shown in its field, never goes out as it is (the save names it first).
  const kept = keptValues(detail);
  const written: FormValues = { ...values };
  for (const [name, loss] of flaggedFields(detail)) {
    const pages = loss.key === "pages";
    if (typedNames.includes(name) || (pages && typedNames.includes("pageEnd"))) continue;
    for (const field of pages ? ["pageStart", "pageEnd"] : [name]) {
      const value = kept[field];
      if (value === undefined) delete written[field];
      else written[field] = value;
    }
  }
  const provenance: FieldProvenance = {
    ...expandProvenance((isRecord(clean.provenance) ? clean.provenance : {}) as FieldProvenance),
    ...Object.fromEntries(typedNames.map((name) => [name, { source: "manual" as const }]))
  };
  const cover =
    isRecord(clean.cover) && typeof clean.cover.assetId === "string" ? clean.cover.assetId : null;
  // An untouched list is kept as stored (`preserveDescriptorDetails`); the build only needs it to
  // count as many entries: an entry holding a comma ("Rio, RJ") must not split into two there, or a
  // list kept at its cap would build one over it.
  const forBuild: FormValues = { ...written };
  for (const key of ["tags", "subjects", "keywords"])
    if (!typedNames.includes(key) && Array.isArray(clean[key]))
      forBuild[key] = (clean[key] as unknown[])
        .map((entry) => String(entry).replaceAll(",", " "))
        .join(", ");
  const built = buildDescriptor(
    detail.type,
    forBuild,
    cover,
    provenance,
    storedDescriptor(detail).creators
  );
  if (!built.success) return { ok: false, problem: problemOf(built.error, written) };
  return { ok: true, descriptor: preserveDescriptorDetails(built.data, clean, written) };
}

/** One save's request: the descriptor, and the text only when it is what changed. */
export function saveInput(
  detail: SourceDetail,
  descriptor: SourceDescriptor,
  text?: string
): SourceEditInput {
  return {
    sourceItemId: detail.id,
    expectedUpdatedAt: expectedStamp(detail.updatedAt),
    descriptor,
    ...(text === undefined
      ? {}
      : { content: { documentId: detail.documents[0]?.id ?? null, markdown: text } })
  };
}

/** The text a source holds of its own (its first document), or null when it has none. */
export function ownText(detail: SourceDetail): string | null {
  return detail.documents[0]?.canonicalMarkdown ?? null;
}

/**
 * How a refused save reads: the version moved, a run started, a field the schema refuses (never
 * sent, M4), or something else said by key.
 */
export type Refusal = "conflict" | "processing" | MessageKey | { problem: SaveProblem };

/**
 * "Recarregar e manter minhas mudanças" on the form (D47, the living book's recovery): the newer
 * version becomes the base; each typed field stays typed unless the newer version already holds
 * the same value; a field the other side changed too is ringed, and its newer value is said under
 * it ("Na versão mais nova: …"). The others keep their plain dot.
 */
export function reloadKeeping(input: {
  before: FormValues;
  fresh: FormValues;
  typed: FormValues;
}): { typed: FormValues; ringed: string[] } {
  const typed: FormValues = {};
  const ringed: string[] = [];
  for (const [name, value] of Object.entries(input.typed)) {
    const newer = input.fresh[name] ?? "";
    if (value === newer) continue;
    typed[name] = value;
    if (newer !== (input.before[name] ?? "")) ringed.push(name);
  }
  return { typed, ringed };
}

/**
 * The text's own recovery: the person's text stays, the newer version is the base, and the page
 * says the save will replace the newer text only when the other side changed it.
 */
export function reloadText(input: { before: string; fresh: string; mine: string }): {
  text: string | null;
  overNewer: boolean;
} {
  if (input.mine === input.fresh) return { text: null, overNewer: false };
  return { text: input.mine, overNewer: input.fresh !== input.before };
}

/** One row of "Buscar no catálogo": a field whose record value differs from the form's. */
export interface CatalogueChange {
  name: string;
  from: string;
  to: string;
  /** The person typed this field in this edit: it starts unticked (D47). */
  typed: boolean;
}

/** The fields the catalogue's record may change: the form's own, never the title or a parent. */
export function catalogueChanges(input: {
  candidate: EnrichmentCandidate;
  fields: readonly KindField[];
  shown: FormValues;
  typed: FormValues;
}): { changes: CatalogueChange[]; same: string[] } {
  const record = recordOf(input.candidate).values;
  const changes: CatalogueChange[] = [];
  const same: string[] = [];
  for (const field of input.fields) {
    const to = (record[field.name] ?? "").trim();
    if (!to || (field.name === "language" && to === "und")) continue;
    const from = input.shown[field.name] ?? "";
    if (from.trim() === to) same.push(field.name);
    else changes.push({ name: field.name, from, to, typed: field.name in input.typed });
  }
  return { changes, same };
}

/** What a lookup sends for this source: its identifier when it has one, else its title. */
export function lookupQuery(
  detail: SourceDetail,
  shown: FormValues
): { kind: "isbn" | "doi" | "title"; value: string } | null {
  if (!supportsEnrichment(detail.type)) return null;
  const isbn = (shown.isbn13 || shown.isbn10 || "").replace(/[^0-9Xx]/gu, "");
  if (isbn) return { kind: "isbn", value: isbn };
  const doi = (shown.doi ?? "").trim();
  if (doi) return { kind: "doi", value: doi };
  const title = (shown.title ?? detail.title).trim();
  return title ? { kind: "title", value: title } : null;
}

/**
 * The persistent line (D47): a source without parts whose text changed and whose notes were not
 * made again yet ("Texto alterado em 15/11; …"). It reads the source's own marks: `summaryStale`
 * says the notes and summary still follow the earlier text, `contentChangedAt` when it changed. A
 * source with parts has its own line (the summary is older than its parts).
 */
export function staleText(
  detail: SourceDetail,
  hasParts: boolean
): { changedAt: string | null; textPending: boolean } | null {
  if (detail.metadata.summaryStale !== true || hasParts) return null;
  const at = detail.metadata.contentChangedAt;
  const changedAt = typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null;
  // T243 R6: main marks a summary stale for two causes: the text saved (`contentChangedAt`, with
  // the mark, sourceEditingRepository) or a part changed under it (the ancestors' mark,
  // `markAncestorSummariesStale`, which writes no date). Only the first leaves a text to supersede:
  // a change no summary was made after. The mark alone, or a change older than the newest summary,
  // is the ancestors' cause.
  const textPending =
    changedAt !== null &&
    !detail.summaries.some((summary) => Date.parse(summary.generatedAt) >= Date.parse(changedAt));
  return { changedAt, textPending };
}
