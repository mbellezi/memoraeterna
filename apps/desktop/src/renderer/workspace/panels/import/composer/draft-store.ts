import { z } from "zod";
import { SourceItemTypeSchema, type SourceItemType } from "@app/domain";

import { importKinds } from "../../../route";

/**
 * The composer's drafts (D46 "Draft", D47, spec 3.13): one window-storage value per profile,
 * `memora.import.draft`, as the Add mode and the layout are kept (the profile's userData holds the
 * window storage). The version lives in the value, not in the key: a key spelled `.v1` is a versioned
 * setting the settings registry (S/, D17) must list, and this one is window storage the Privacy reset
 * removes. Since T239 (`v: 2`) the value holds one draft per draft key: `none`, the no-parent
 * composer's (its kind inside it, so a kind-chip change never re-keys it), and one per container, the
 * part composer's, keyed by the container's id. Each draft holds what its composer has: the kind, the
 * title (and whether the person wrote it), the text, the link, the "Detalhes" values and a container's
 * parts. The value is read through its schema (an invalid or unreadable value is dropped; T236's
 * one-draft value, `v: 1`, is read once into `none` and written back as `v: 2`), written by each
 * open composer for its own key only (debounced, and at once when it closes), restored whatever the
 * entry, and removed on its save, on a confirmed "Descartar", on read when its parent is gone, and by
 * the Privacy reset. No draft is dropped unasked: there is no count cap. It never holds the edit of
 * an existing source.
 */

export const draftStorageKey = "memora.import.draft";

/** The draft key of the composer with no parent; a part composer's key is its container's id. */
export const noParentDraftKey = "none";
export type DraftKey = string;

const draftVersion = 2;

const textValue = z.string().max(20 * 1024 * 1024);

/** The kinds a part composer writes: a book's chapter, an issue's article, a paper's section. */
const partKinds: readonly SourceItemType[] = [
  "BookChapter",
  "StandaloneArticle",
  "DocumentSection"
];

const draftShape = {
  kind: SourceItemTypeSchema,
  title: z.string().max(2000),
  titleEdited: z.boolean(),
  text: textValue,
  url: z.string().max(4096).optional(),
  fields: z.record(z.string(), z.string().max(20_000)).optional(),
  parts: z
    .array(z.object({ id: z.string(), title: z.string().max(2000), content: textValue }))
    .max(500)
    .optional()
};

const draftKeySchema = z.union([z.literal(noParentDraftKey), z.string().uuid()]);

const entrySchema = z
  .object({
    key: draftKeySchema,
    draft: z.object(draftShape),
    savedAt: z.string()
  })
  // The no-parent composer writes the kinds an import address may name; a part composer, a part.
  .refine((entry) =>
    (entry.key === noParentDraftKey
      ? (importKinds as readonly string[])
      : (partKinds as readonly string[])
    ).includes(entry.draft.kind)
  );

const storedSchema = z.object({
  v: z.literal(draftVersion),
  entries: z.array(entrySchema)
});

/** T236's value: one draft, the no-parent composer's. Read once into `none`. */
const versionOneSchema = z.object({
  v: z.literal(1),
  ...draftShape,
  kind: SourceItemTypeSchema.refine((kind) => (importKinds as readonly string[]).includes(kind)),
  savedAt: z.string()
});

/** One composer's draft, as it opens with it: what it held and when it was kept. */
export type ComposerDraftValue = z.infer<z.ZodObject<typeof draftShape>> & { savedAt: string };
export type DraftEntry = z.infer<typeof entrySchema>;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function windowStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function removeKey(storage: DraftStorage | null): void {
  try {
    storage?.removeItem(draftStorageKey);
  } catch {
    // A storage that cannot be written keeps nothing new either.
  }
}

/** Writes the entries (none: the key goes); false when the storage refused it. */
function store(entries: DraftEntry[], storage: DraftStorage | null): boolean {
  if (!storage) return false;
  if (entries.length === 0) {
    removeKey(storage);
    return true;
  }
  try {
    storage.setItem(draftStorageKey, JSON.stringify({ v: draftVersion, entries }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Every stored draft; none when the value is missing, unreadable or invalid (an invalid one is
 * removed). A value T236 wrote is upgraded once: its draft becomes `none`'s, written back as v2.
 */
export function readDrafts(storage: DraftStorage | null = windowStorage()): DraftEntry[] {
  let raw: string | null;
  try {
    raw = storage?.getItem(draftStorageKey) ?? null;
  } catch {
    return [];
  }
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const current = storedSchema.safeParse(parsed);
  if (current.success) return current.data.entries;
  const older = versionOneSchema.safeParse(parsed);
  if (older.success) {
    // The object schema keeps the draft's own fields (the version and the time are the entry's).
    const draft = z.object(draftShape).parse(older.data);
    const entries: DraftEntry[] = [{ key: noParentDraftKey, draft, savedAt: older.data.savedAt }];
    store(entries, storage);
    return entries;
  }
  removeKey(storage);
  return [];
}

/** The draft of one key (`none` by default), or null. */
export function readDraft(
  key: DraftKey = noParentDraftKey,
  storage: DraftStorage | null = windowStorage()
): ComposerDraftValue | null {
  const entry = readDrafts(storage).find((each) => each.key === key);
  return entry ? { ...entry.draft, savedAt: entry.savedAt } : null;
}

/** The containers that hold a part draft (their "rascunho" mark), with when each was kept. */
export function partDrafts(
  storage: DraftStorage | null = windowStorage()
): Map<string, ComposerDraftValue> {
  return new Map(
    readDrafts(storage)
      .filter((entry) => entry.key !== noParentDraftKey)
      .map((entry) => [entry.key, { ...entry.draft, savedAt: entry.savedAt }])
  );
}

/**
 * Writes one key's draft and leaves the others as they are; false when the storage refused it (the
 * previous value, every key's, stays as it was).
 */
export function writeDraft(
  draft: ComposerDraftValue,
  key: DraftKey = noParentDraftKey,
  storage: DraftStorage | null = windowStorage()
): boolean {
  if (!storage) return false;
  const { savedAt, ...content } = draft;
  const entry = entrySchema.safeParse({ key, draft: content, savedAt });
  if (!entry.success) return false;
  const others = readDrafts(storage).filter((each) => each.key !== key);
  return store([...others, entry.data], storage);
}

/** Removes one key's draft (`none` by default); the others stay. */
export function removeDraft(
  key: DraftKey = noParentDraftKey,
  storage: DraftStorage | null = windowStorage()
): void {
  const entries = readDrafts(storage);
  if (!entries.some((each) => each.key === key)) return;
  // A storage that refuses the write keeps every draft: the others are never dropped for this one.
  store(
    entries.filter((each) => each.key !== key),
    storage
  );
}

/** The Privacy reset: every draft goes. */
export function removeAllDrafts(storage: DraftStorage | null = windowStorage()): void {
  removeKey(storage);
}

/**
 * Whether a draft holds anything a person wrote (an empty composer stores nothing). `baseline` is
 * what the composer opened with (a part's number, pages and inherited fields): a value still equal
 * to it was not written.
 */
export function draftHasContent(
  draft: Omit<ComposerDraftValue, "savedAt">,
  baseline: Readonly<Record<string, string>> = {}
): boolean {
  return Boolean(
    draft.text.trim() ||
    (draft.titleEdited && draft.title.trim()) ||
    draft.url?.trim() ||
    Object.entries(draft.fields ?? {}).some(
      ([name, value]) =>
        value.trim() &&
        value !== baseline[name] &&
        !(name === "language" && value === "und") &&
        name !== "title"
    ) ||
    draft.parts?.some((part) => part.title.trim() || part.content.trim())
  );
}
