import {
  CoverReferenceSchema,
  CreatorRoles,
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
  draftToValues,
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

/** A role written outside the schema's list, read as the role it names (else "contributor"). */
const roleAliases: Readonly<Record<string, Creator["role"]>> = {
  autor: "author",
  autora: "author",
  auteur: "author",
  autore: "author",
  writer: "author",
  editora: "editor",
  éditeur: "editor",
  tradutor: "translator",
  tradutora: "translator",
  traductor: "translator",
  traducteur: "translator",
  organizador: "organizer",
  organizadora: "organizer",
  org: "organizer",
  apresentador: "host",
  canal: "channel"
};

function roleOf(value: unknown): Creator["role"] {
  if (typeof value !== "string") return "author";
  const role = value.trim().toLowerCase();
  if ((CreatorRoles as readonly string[]).includes(role)) return role as Creator["role"];
  return roleAliases[role] ?? "contributor";
}

/** A stored creator the schema accepts: its name kept, its role read, an invalid detail left out. */
function cleanCreator(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const shape = CreatorSchema.shape;
  if (!shape.name.safeParse(value.name).success) return null;
  const creator: Record<string, unknown> = { name: value.name, role: roleOf(value.role) };
  for (const key of ["sortName", "affiliation", "externalIds"] as const)
    if (value[key] !== undefined && shape[key].safeParse(value[key]).success)
      creator[key] = value[key];
  return creator;
}

/** A stored value for one key of the kind's shape, or undefined when the schema refuses it whole. */
function cleanValue(key: string, value: unknown, schema: z.ZodType): unknown {
  if (value === undefined || value === null) return undefined;
  if (key === "creators") {
    if (!Array.isArray(value)) return undefined;
    return value.map(cleanCreator).filter((creator) => creator !== null);
  }
  if (schema.safeParse(value).success) return value;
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
    return CoverReferenceSchema.safeParse(cover).success ? cover : undefined;
  }
  // A list keeps the entries the schema accepts (a tag too long, an empty plan row, go alone).
  if (Array.isArray(value)) {
    const kept = value.filter((entry) => schema.safeParse([entry]).success);
    return kept.length > 0 && schema.safeParse(kept).success ? kept : undefined;
  }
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
  dropped: string[];
} {
  const stored = storedDescriptor(detail);
  const schema = kindSchemas.get(detail.type);
  if (!schema) return { descriptor: { ...stored, type: detail.type }, dropped: [] };
  const shape = schema.shape as unknown as Record<string, z.ZodType>;
  const descriptor: Record<string, unknown> = { type: detail.type };
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(stored)) {
    if (key === "type") continue;
    const field = shape[key];
    const cleaned = field ? cleanValue(key, value, field) : undefined;
    if (cleaned === undefined) {
      if (value !== undefined && value !== null) dropped.push(key);
      continue;
    }
    descriptor[key] = cleaned;
  }
  if (typeof descriptor.title !== "string" || !descriptor.title.trim())
    descriptor.title = detail.title;
  if (descriptor.language === undefined && detail.language) descriptor.language = detail.language;
  if ("parentSourceItemId" in shape && detail.parentSourceItemId)
    descriptor.parentSourceItemId = detail.parentSourceItemId;
  return { descriptor, dropped };
}

/** The form's fields for this source: the registry's "Detalhes" of its kind (T202), title aside. */
export function formFields(detail: SourceDetail): KindField[] {
  return detailFields(detail.type);
}

/** The values a version of the source shows in the form, as the registry names them. */
export function baseValues(detail: SourceDetail): FormValues {
  return {
    // A source with no language in its descriptor shows its own (the column), never "und" over it.
    language: detail.language || "und",
    ...draftToValues(cleanDescriptor(detail).descriptor),
    title: detail.title,
    ...(detail.parentSourceItemId ? { parentSourceItemId: detail.parentSourceItemId } : {})
  };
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
  const provenance: FieldProvenance = {
    ...expandProvenance((isRecord(clean.provenance) ? clean.provenance : {}) as FieldProvenance),
    ...Object.fromEntries(typedNames.map((name) => [name, { source: "manual" as const }]))
  };
  const cover =
    isRecord(clean.cover) && typeof clean.cover.assetId === "string" ? clean.cover.assetId : null;
  const built = buildDescriptor(detail.type, values, cover, provenance);
  if (!built.success) return { ok: false, problem: problemOf(built.error, values) };
  return { ok: true, descriptor: preserveDescriptorDetails(built.data, clean, values) };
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
): { changedAt: string | null } | null {
  if (detail.metadata.summaryStale !== true || hasParts) return null;
  const at = detail.metadata.contentChangedAt;
  return {
    changedAt: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null
  };
}
