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

/**
 * F7 (the owner's request of 11-29): a person keeps several manual sources as drafts. Each new
 * no-parent composer writes under its own key, `manual:<uuid>`; the one key T239 knew, `none`, stays a
 * manual draft as it is (it is listed and continued like the others), so nothing is migrated.
 */
const manualDraftPrefix = "manual:";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Whether a draft key is a manual source's (no parent): `none` or `manual:<uuid>`. */
export function isManualDraftKey(key: DraftKey): boolean {
  return (
    key === noParentDraftKey ||
    (key.startsWith(manualDraftPrefix) && uuidPattern.test(key.slice(manualDraftPrefix.length)))
  );
}

/** A new manual draft's key. */
export function newManualDraftKey(): DraftKey {
  return `${manualDraftPrefix}${globalThis.crypto.randomUUID()}`;
}

/** The value an import address carries for a manual draft (`import?draft=<value>`): `none` or the uuid. */
export function manualDraftParam(key: DraftKey): string {
  return key === noParentDraftKey ? key : key.slice(manualDraftPrefix.length).toLowerCase();
}

/** The manual draft key an address's `draft=` value names; null for anything else. */
export function manualDraftKeyOf(param: string): DraftKey | null {
  if (param === noParentDraftKey) return param;
  return uuidPattern.test(param) ? `${manualDraftPrefix}${param.toLowerCase()}` : null;
}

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

const draftKeySchema = z.union([
  z.literal(noParentDraftKey),
  z.string().uuid(),
  z.string().refine((key) => isManualDraftKey(key))
]);

const entrySchema = z
  .object({
    key: draftKeySchema,
    draft: z.object(draftShape),
    savedAt: z.string()
  })
  // The no-parent composer writes the kinds an import address may name; a part composer, a part.
  .refine((entry) =>
    (isManualDraftKey(entry.key)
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

/** Moves on every write of the drafts, so a reader can keep what it parsed until the next one. */
let version = 0;
export const draftsVersion = (): number => version;

const listeners = new Set<() => void>();
/** Calls `listener` after every write of the drafts (the Library's and the entry's lists). */
export function onDraftsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

function removeKey(storage: DraftStorage | null): void {
  try {
    storage?.removeItem(draftStorageKey);
  } catch {
    // A storage that cannot be written keeps nothing new either.
  }
  // After the write: a listener reads the drafts as they are now.
  changed();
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
    changed();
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
      .filter((entry) => !isManualDraftKey(entry.key))
      .map((entry) => [entry.key, { ...entry.draft, savedAt: entry.savedAt }])
  );
}

/** One manual source kept as a draft, as the lists show it. */
export interface ManualDraft {
  key: DraftKey;
  kind: SourceItemType;
  title: string;
  savedAt: string;
}

/** The manual drafts that hold something written, the newest first (the entry's and the Library's lists). */
export function manualDrafts(storage: DraftStorage | null = windowStorage()): ManualDraft[] {
  return readDrafts(storage)
    .filter((entry) => isManualDraftKey(entry.key) && draftHasContent(entry.draft))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    .map((entry) => ({
      key: entry.key,
      kind: entry.draft.kind,
      title: entry.draft.title.trim() || entry.draft.fields?.title?.trim() || "",
      savedAt: entry.savedAt
    }));
}

let listed: { version: number; drafts: ManualDraft[] } | null = null;
/** The manual drafts now, parsed once per write (a `useSyncExternalStore` snapshot). */
export function manualDraftsSnapshot(): ManualDraft[] {
  if (listed?.version !== version) {
    const drafts = manualDrafts();
    listed = { version, drafts };
  }
  return listed.drafts;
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
  return writeDraftWithin(draft, key, storage).ok;
}

/**
 * The text all drafts may hold together *(cal.)*: they share the window's storage with the layout
 * and the theme, and each one is already held to `draftMaxTextChars` (1 MB) by its composer.
 */
export const draftTotalMaxTextChars: number = 3 * 1024 * 1024;

/** The text a draft holds: its text and every part's title and text. */
export function draftTextChars(draft: Pick<ComposerDraftValue, "text" | "parts">): number {
  return (
    draft.text.length +
    (draft.parts ?? []).reduce((sum, part) => sum + part.title.length + part.content.length, 0)
  );
}

/** A write, and the other drafts it dropped (oldest first) to stay under the total. */
export interface DraftWrite {
  ok: boolean;
  dropped: Array<{ key: DraftKey; title: string }>;
}

/**
 * The draft keys of the composers open now: the total's bound never drops one of them (two large
 * composers side by side keep each other's text). A composer holds its key while it is mounted.
 */
const openKeys = new Map<DraftKey, number>();

/** Whether a composer holds `key` open now (a list never offers to continue it a second time). */
export const isDraftOpen = (key: DraftKey): boolean => openKeys.has(key);

/** Marks `key` open until the returned function is called. */
export function holdOpenDraft(key: DraftKey): () => void {
  openKeys.set(key, (openKeys.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (openKeys.get(key) ?? 1) - 1;
    if (count > 0) openKeys.set(key, count);
    else openKeys.delete(key);
  };
}

/**
 * Writes one key's draft, keeping the others; when all of them together would pass
 * `draftTotalMaxTextChars`, the oldest other drafts are dropped first, and the result names them
 * (the composer says so). The draft of a composer open now is never dropped: past the bound with
 * only open ones left, the write goes on (each is held to 1 MB) and the storage's own refusal is
 * what says it was not kept. A refused write keeps every draft as it was.
 */
export function writeDraftWithin(
  draft: ComposerDraftValue,
  key: DraftKey = noParentDraftKey,
  storage: DraftStorage | null = windowStorage()
): DraftWrite {
  if (!storage) return { ok: false, dropped: [] };
  const { savedAt, ...content } = draft;
  const entry = entrySchema.safeParse({ key, draft: content, savedAt });
  if (!entry.success) return { ok: false, dropped: [] };
  const others = readDrafts(storage)
    .filter((each) => each.key !== key)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  let total =
    draftTextChars(entry.data.draft) +
    others.reduce((sum, each) => sum + draftTextChars(each.draft), 0);
  const dropped: DraftEntry[] = [];
  const kept = [...others];
  for (const candidate of others) {
    if (total <= draftTotalMaxTextChars) break;
    if (openKeys.has(candidate.key)) continue;
    dropped.push(candidate);
    kept.splice(kept.indexOf(candidate), 1);
    total -= draftTextChars(candidate.draft);
  }
  const ok = store([...kept, entry.data], storage);
  return {
    ok,
    dropped: ok ? dropped.map((each) => ({ key: each.key, title: each.draft.title })) : []
  };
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
