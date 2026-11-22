import type { SourceItemType } from "@app/domain";

import { isUnset } from "../CatalogueBlock";
import { isContainerType, type FormValues } from "../descriptor-values";
import { carryFields, fieldSpecs, missingRequired, type KindField } from "../field-registry";
import { importKinds } from "../../../route";
import { composerConfig } from "./composer-config";

export { isSaveAnotherKey } from "../import-model";

/**
 * The composer's rules as data (D46, T236): which kinds it writes, the live title, what a save
 * needs, a lone link, the "Detalhes" summary and the carry rule of "Repetir da anterior". Pure: the
 * component reads them, the tests table them.
 */

/**
 * The kinds the composer writes: every kind that needs no parent (BookChapter and DocumentSection
 * are written from their book or paper, D47). The import address names one of these (`kind=`).
 */
export const composerKinds: readonly SourceItemType[] = importKinds;

export function isComposerKind(value: string | undefined): value is SourceItemType {
  return value !== undefined && (composerKinds as readonly string[]).includes(value);
}

/** Where the focus lands when an entry opens the composer on a kind: a link kind starts on its link. */
export const entryFocusOf = (kind: SourceItemType): "text" | "link" =>
  kind === "WebArticle" || kind === "Video" ? "link" : "text";

/**
 * The live title: the text's first non-empty line without a heading's `#`s, trimmed and capped.
 * It reads only up to that line, so a 1 MB text costs what its first line costs.
 */
export function liveTitle(text: string): string {
  let start = 0;
  while (start <= text.length) {
    const end = text.indexOf("\n", start);
    const line = text.slice(start, end === -1 ? text.length : end);
    if (line.trim()) {
      const title = line
        .replace(/^\s{0,3}#{1,6}\s+/u, "")
        .replace(/\s+#+\s*$/u, "")
        .trim();
      if (title.length <= composerConfig.titleMaxLength) return title;
      const cut = title.slice(0, composerConfig.titleMaxLength);
      const space = cut.lastIndexOf(" ");
      return (space > composerConfig.titleMaxLength / 2 ? cut.slice(0, space) : cut).trim();
    }
    if (end === -1) break;
    start = end + 1;
  }
  return "";
}

/** Why the primary rests: nothing to save yet, a required field, or a part without its text. */
export type GateReason = "text" | "fields" | "parts";

export interface SaveGate {
  ready: boolean;
  /** The required fields still empty (the title included). */
  missing: string[];
  reason: GateReason | null;
}

/**
 * What a save needs (D46 "One screen"): text for every kind that is not a container, the kind's
 * required fields (DailyNote's date, which defaults to today, and PeriodicalIssue's publication
 * name), and the title, which the live title gives a text. A container may be saved without text
 * (its record and cover), but parts written one by one each need their title and text.
 */
export function saveGate(input: {
  kind: SourceItemType;
  values: FormValues;
  text: string;
  partsMode?: boolean;
  partsReady?: boolean;
}): SaveGate {
  const container = isContainerType(input.kind);
  const hasText = input.text.trim().length > 0;
  if (!container && !hasText) return { ready: false, missing: [], reason: "text" };
  if (input.partsMode && !input.partsReady) return { ready: false, missing: [], reason: "parts" };
  const missing = missingRequired(input.kind, input.values);
  if (missing.length > 0) return { ready: false, missing, reason: "fields" };
  return { ready: true, missing: [], reason: null };
}

/** The address of a note that is one lone link, offered "Buscar esta página"; null otherwise. */
export function loneLink(text: string): string | null {
  const trimmed = text.trim();
  return /^https?:\/\/[^\s]+$/iu.test(trimmed) ? trimmed : null;
}

const youTubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be"
]);

/** Whether a link is a YouTube video: "Colar link" then switches the chip to Vídeo. */
export function isYouTubeUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return (
      (url.protocol === "https:" || url.protocol === "http:") && youTubeHosts.has(url.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * How many "Detalhes" fields hold a value: typed, from the catalogue or repeated. A default nobody
 * chose (the language left unknown, or the one the composer started with) is not a value (D46's
 * summary: the field-name hint when none is, "{n} preenchidos" once one is).
 */
export function filledDetails(
  fields: readonly KindField[],
  values: FormValues,
  baseline: FormValues
): number {
  return fields.filter(
    (field) =>
      !isUnset(field.name, values[field.name]) &&
      !(field.name === "language" && values.language === baseline.language)
  ).length;
}

/** The last source this composer saved in the session, as "Repetir da anterior" reads it. */
export interface CarrySource {
  title: string;
  /** Its values of the fields the registry marks `carry` (authorship, tags, language, context, the publisher or site name). */
  values: Readonly<Record<string, string>>;
}

/** What "Repetir da anterior" would fill now: the fields and the values it copies. */
export interface CarryPlan {
  fields: string[];
  values: Record<string, string>;
}

/** The carry values a save leaves for the next note, or null when it held none. */
export function carrySourceOf(title: string, values: FormValues): CarrySource | null {
  const names = Object.values(fieldSpecs)
    .filter((field) => field.carry)
    .map((field) => field.name)
    .filter((name) => !isUnset(name, values[name]));
  if (names.length === 0) return null;
  return { title, values: Object.fromEntries(names.map((name) => [name, values[name]!.trim()])) };
}

/**
 * The carry rule (D46, `repeat/notes.md`): from the last source saved here, the kind's carry fields
 * that are empty now and held a value there; a typed value is kept, a field the kind lacks is
 * skipped. Null when there is nothing to repeat (no such source, or no such field), so the action
 * is absent rather than disabled.
 */
export function carryPlan(
  kind: SourceItemType,
  values: FormValues,
  source: CarrySource | null
): CarryPlan | null {
  if (!source) return null;
  const fields = carryFields(kind).filter(
    (name) => isUnset(name, values[name]) && !isUnset(name, source.values[name])
  );
  if (fields.length === 0) return null;
  return { fields, values: Object.fromEntries(fields.map((name) => [name, source.values[name]!])) };
}

/** "Desfazer": empties exactly the fields the repeat filled (the language back to unknown). */
export function undoCarry(values: FormValues, plan: CarryPlan): FormValues {
  return {
    ...values,
    ...Object.fromEntries(plan.fields.map((name) => [name, name === "language" ? "und" : ""]))
  };
}

/** The field names as one list in the person's language ("autoria, tags, idioma e contexto"). */
export function fieldList(locale: string, labels: readonly string[]): string {
  try {
    return new Intl.ListFormat(locale, { type: "conjunction", style: "long" }).format(labels);
  } catch {
    return labels.join(", ");
  }
}

/** A clock time in the person's language ("22:14"), for the draft's "rascunho guardado 22:14". */
export function clockTime(at: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
}

/**
 * When a restored draft was written, as the restore line says it ("de ontem, 22:14"): the day
 * relative to today for the last week, the date beyond it, and always the time.
 */
export function draftWhen(savedAt: string, now: Date, locale: string): string {
  const at = new Date(savedAt);
  if (Number.isNaN(at.getTime())) return "";
  const startOf = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(at) - startOf(now)) / 86_400_000);
  const day =
    days > -7 && days <= 0
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day")
      : new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(at);
  return `${day}, ${clockTime(at, locale)}`;
}
