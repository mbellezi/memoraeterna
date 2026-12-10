const coverCache = new Map<string, Promise<string | null>>();

export function loadCoverDataUrl(assetId: string): Promise<string | null> {
  const cached = coverCache.get(assetId);
  if (cached) return cached;
  const loading = window.app.knowledge.getAssetDataUrl(assetId).catch(() => null);
  coverCache.set(assetId, loading);
  return loading;
}

export function coverAssetIdFromMetadata(metadata: Record<string, unknown>): string | null {
  const cover = metadata["cover"];
  if (!cover || typeof cover !== "object") return null;
  const assetId = (cover as Record<string, unknown>)["assetId"];
  return typeof assetId === "string" && assetId.length > 0 ? assetId : null;
}

/** How many stored images the reading keeps decoded as data URLs (the oldest leave first). */
const assetCacheLimit = 64;
const assetCache = new Map<string, Promise<string | null>>();

/**
 * A stored image of a source (a figure, a table or formula crop) by id, as a `data:` URL. A hit is
 * kept for the next time the text is shown; a miss is not (the file may not be stored yet, so the
 * next opening asks again). Never rejects: a failed read is a miss.
 */
export function loadAssetDataUrl(assetId: string): Promise<string | null> {
  const cached = assetCache.get(assetId);
  if (cached) return cached;
  const loading = window.app.knowledge.getAssetDataUrl(assetId).catch(() => null);
  assetCache.set(assetId, loading);
  void loading.then((url) => {
    if (url === null && assetCache.get(assetId) === loading) assetCache.delete(assetId);
  });
  if (assetCache.size > assetCacheLimit) {
    const oldest = assetCache.keys().next().value;
    if (oldest !== undefined) assetCache.delete(oldest);
  }
  return loading;
}

/** Forgets every kept image (a test that mocks the bridge starts clean). */
export function clearAssetDataUrls(): void {
  assetCache.clear();
}
