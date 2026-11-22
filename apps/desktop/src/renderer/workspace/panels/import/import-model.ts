import type { SourceItemType } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { FormValues } from "./descriptor-values";

/**
 * What the rebuilt import decides without rendering anything (D20): why a file could not be read,
 * which fields an edit changed, what an identifier typed in the catalogue entry is, and the keys
 * the panel answers to.
 */

/** Why a chosen file was not read (frame 2d): each reason says what to do in one line. */
export type ReadError = "damaged" | "unsupported" | "noText" | "tooLarge";

export function readErrorOf(error: unknown): ReadError {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("errors.common.fileTooLarge")) return "tooLarge";
  if (message.includes("errors.common.unsupportedFile")) return "unsupported";
  if (message.includes("errors.ingestion.noText")) return "noText";
  return "damaged";
}

export const readErrorKeys: Readonly<Record<ReadError, MessageKey>> = {
  damaged: "import.readError.damaged",
  unsupported: "import.readError.unsupported",
  noText: "import.readError.noText",
  tooLarge: "import.readError.tooLarge"
};

const comparable = (value: string | undefined) => (value ?? "").trim();

/**
 * The fields an edit changed, in the order given (the form's order): what the dots mark and the
 * footer counts ("2 alterações não salvas: título e tags"), so the two always agree.
 */
export function changedFields(
  initial: FormValues,
  values: FormValues,
  order: readonly string[]
): string[] {
  return order.filter((name) => comparable(initial[name]) !== comparable(values[name]));
}

/** What the catalogue entry holds: an ISBN, a DOI, a link, or words of a title. */
export type CatalogueEntry =
  | { kind: "isbn"; value: string }
  | { kind: "doi"; value: string }
  | { kind: "url"; value: string }
  | { kind: "title"; value: string }
  | { kind: "empty" };

function isbn10Valid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < 10; index += 1) {
    const char = digits[index]!;
    const value = char === "X" || char === "x" ? 10 : Number(char);
    if (Number.isNaN(value) || (value === 10 && index !== 9)) return false;
    sum += value * (10 - index);
  }
  return sum % 11 === 0;
}

function isbn13Valid(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  const sum = [...digits].reduce(
    (total, char, index) => total + Number(char) * (index % 2 === 0 ? 1 : 3),
    0
  );
  return sum % 10 === 0;
}

/**
 * Reads the one entry "Título, ISBN, DOI ou link" (import 4a): a valid ISBN-10 or ISBN-13 (hyphens
 * and spaces allowed, the check digit verified), a DOI ("10.xxxx/…", with or without its
 * `doi.org` address), a web link, else the words of a title.
 */
export function recogniseCatalogueEntry(input: string): CatalogueEntry {
  const value = input.trim();
  if (!value) return { kind: "empty" };
  const doi = value.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i);
  if (doi) return { kind: "doi", value: doi[1]! };
  if (/^https?:\/\/\S+$/i.test(value)) return { kind: "url", value };
  const compact = value.replace(/^isbn[:\s-]*/i, "").replace(/[\s-]/g, "");
  if (/^\d{9}[\dXx]$/.test(compact) && isbn10Valid(compact))
    return { kind: "isbn", value: compact.toUpperCase() };
  if (isbn13Valid(compact)) return { kind: "isbn", value: compact };
  return { kind: "title", value };
}

/** The kind an identifier moves the chip to: an ISBN is a book, a DOI a paper. */
export function kindOfEntry(entry: CatalogueEntry): SourceItemType | null {
  return entry.kind === "isbn" ? "Book" : entry.kind === "doi" ? "AcademicPaper" : null;
}

/** The values an identifier fills before the catalogue answers (the field it is typed into). */
export function valuesOfEntry(entry: CatalogueEntry): FormValues {
  if (entry.kind === "isbn")
    return entry.value.length === 13 ? { isbn13: entry.value } : { isbn10: entry.value };
  if (entry.kind === "doi") return { doi: entry.value };
  if (entry.kind === "url") return { url: entry.value };
  if (entry.kind === "title") return { title: entry.value };
  return {};
}

/** ⌘↵ (Ctrl on other systems) from anywhere in a form, outside an IME composition. */
export function isSubmitKey(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): boolean {
  return (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.isComposing !== true
  );
}

/** ⌘⇧↵ (Ctrl on other systems) outside an IME composition: "Salvar e escrever outra". */
export function isSaveAnotherKey(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): boolean {
  return (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.isComposing !== true
  );
}
