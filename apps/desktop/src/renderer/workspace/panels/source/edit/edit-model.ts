import { SourceDescriptorSchema, type SourceDescriptor } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { EnrichmentCandidate, SourceDetail, SourceEditInput } from "../../../../../shared/ipc";
import {
  buildDescriptor,
  draftToValues,
  expandProvenance,
  isRecord,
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

/** The form's fields for this source: the registry's "Detalhes" of its kind (T202), title aside. */
export function formFields(detail: SourceDetail): KindField[] {
  return detailFields(detail.type);
}

/** The values a version of the source shows in the form, as the registry names them. */
export function baseValues(detail: SourceDetail): FormValues {
  return {
    language: "und",
    ...draftToValues(storedDescriptor(detail)),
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

/** One keystroke's effect: a value typed back to the read one is no longer a change. */
export function typeValue(
  base: FormValues,
  typed: FormValues,
  name: string,
  value: string
): FormValues {
  const next = { ...typed };
  if (value === (base[name] ?? "")) delete next[name];
  else next[name] = value;
  return next;
}

/** The fields the person changed, in the form's order. */
export function changedNames(
  base: FormValues,
  typed: FormValues,
  order: readonly string[]
): string[] {
  return order.filter((name) => name in typed && typed[name] !== (base[name] ?? ""));
}

/**
 * The descriptor a save writes. A save that changes only the title or only the text sends the
 * stored descriptor as it is, with the title set (nothing the form does not show is touched); a
 * form save writes the form's fields over the stored descriptor (`preserveDescriptorDetails`), with
 * the provenance of each typed field set to "manual".
 */
export function descriptorFor(
  detail: SourceDetail,
  values: FormValues,
  typedNames: readonly string[]
): { ok: true; descriptor: SourceDescriptor } | { ok: false } {
  const stored = storedDescriptor(detail);
  const formChanged = typedNames.some((name) => name !== "title");
  const title = (values.title ?? detail.title).trim();
  if (!formChanged) {
    const kept = SourceDescriptorSchema.safeParse({ ...stored, title });
    if (kept.success && kept.data.type === detail.type) return { ok: true, descriptor: kept.data };
  }
  const provenance: FieldProvenance = {
    ...expandProvenance((isRecord(stored.provenance) ? stored.provenance : {}) as FieldProvenance),
    ...Object.fromEntries(typedNames.map((name) => [name, { source: "manual" as const }]))
  };
  const cover =
    isRecord(stored.cover) && typeof stored.cover.assetId === "string"
      ? stored.cover.assetId
      : null;
  const built = buildDescriptor(detail.type, values, cover, provenance);
  if (!built.success) return { ok: false };
  return { ok: true, descriptor: preserveDescriptorDetails(built.data, stored, values) };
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

/** How a refused save reads: the version moved, a run started, or something else said by key. */
export type Refusal = "conflict" | "processing" | MessageKey;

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
