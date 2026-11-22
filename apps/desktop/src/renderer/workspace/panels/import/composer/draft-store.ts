import { z } from "zod";
import { SourceItemTypeSchema } from "@app/domain";

import { importKinds } from "../../../route";

/**
 * The composer's draft (D46 "Draft", spec 3.13): one window-storage value per profile,
 * `memora.import.draft`, as the Add mode and the layout are kept (the profile's userData holds the
 * window storage). The version lives in the value (`v: 1`), not in the key: a key spelled `.v1` is a
 * versioned setting the settings registry (S/, D17) must list, and this one is window storage the
 * Privacy reset removes. It holds what the open composer has: the kind, the title (and whether the
 * person wrote it), the text, the link, the "Detalhes" values and a container's parts. It is read
 * through its schema (an invalid or unreadable value is dropped), written by the open composer only
 * (debounced, and at once when it closes), restored whatever the entry, and removed on a save, on a
 * confirmed "Descartar" and by the Privacy reset. It never holds the edit of an existing source.
 */

export const draftStorageKey = "memora.import.draft";

const textValue = z.string().max(20 * 1024 * 1024);

export const composerDraftSchema = z.object({
  v: z.literal(1),
  kind: SourceItemTypeSchema.refine((kind) => (importKinds as readonly string[]).includes(kind)),
  title: z.string().max(2000),
  titleEdited: z.boolean(),
  text: textValue,
  url: z.string().max(4096).optional(),
  fields: z.record(z.string(), z.string().max(20_000)).optional(),
  parts: z
    .array(z.object({ id: z.string(), title: z.string().max(2000), content: textValue }))
    .max(500)
    .optional(),
  savedAt: z.string()
});

export type ComposerDraftValue = z.infer<typeof composerDraftSchema>;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function windowStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The stored draft, or null: none, unreadable or invalid (an invalid one is removed). */
export function readDraft(
  storage: DraftStorage | null = windowStorage()
): ComposerDraftValue | null {
  let raw: string | null;
  try {
    raw = storage?.getItem(draftStorageKey) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const draft = composerDraftSchema.safeParse(parsed);
  if (draft.success) return draft.data;
  removeDraft(storage);
  return null;
}

/** Writes the draft; false when the storage refused it (the previous value stays as it was). */
export function writeDraft(
  draft: ComposerDraftValue,
  storage: DraftStorage | null = windowStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftStorageKey, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeDraft(storage: DraftStorage | null = windowStorage()): void {
  try {
    storage?.removeItem(draftStorageKey);
  } catch {
    // A storage that cannot be written keeps nothing new either.
  }
}

/** Whether a draft holds anything a person wrote (an empty composer stores nothing). */
export function draftHasContent(draft: Omit<ComposerDraftValue, "v" | "savedAt">): boolean {
  return Boolean(
    draft.text.trim() ||
    (draft.titleEdited && draft.title.trim()) ||
    draft.url?.trim() ||
    Object.entries(draft.fields ?? {}).some(
      ([name, value]) => value.trim() && !(name === "language" && value === "und")
    ) ||
    draft.parts?.some((part) => part.title.trim() || part.content.trim())
  );
}
