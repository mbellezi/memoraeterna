import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { PgPool } from "@app/db";
import {
  describeFigures,
  insertFigureNotes,
  withNoteRecords,
  type FigureDescriber,
  type FigureDescribing,
  type FigureNote,
  type KeptCrop
} from "@app/conversion";
import type { ImportConfig } from "@app/domain";

import type { AssetStorageService } from "./asset-storage-service.js";
import { createCropStore, type CropFile } from "./crop-keeper.js";
import type { ExternalPageFetch } from "./source-url-preview.js";
import { readPublicImage, sniffImage, type SniffedImage } from "./web-image-fetch.js";

/** A remote picture in Markdown: group 1 its alt text, group 2 its address, group 3 its title. */
const remoteImagePattern =
  /!\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"([^"\n]*)")?\s*\)/gu;

/** What one page's pictures came to. */
export interface WebImagesKept {
  markdown: string;
  kept: number;
  /** Pictures not kept: refused, too small, of another format, past a limit, or failed. */
  skipped: number;
  described: number;
}

/**
 * The web image keeper (F7, the owner's request of 12-10: "a importação só por URL baixa com
 * limites"): the pictures a page's Markdown links (`![alt](https://…)`) fetched like the page
 * itself (public addresses only, no cookies, bounded in time and size, the format read from the
 * bytes), the ones of a kept format and size stored as crops of the source under a new id, their
 * links pointed at the stored copy (`![alt](memora-asset:<id>)`), and the PNG and JPEG ones
 * described by the writer where it reads images (figure notes). A picture that is not kept keeps
 * its remote link, which the reader shows as its alt text only. Crops no import takes are removed
 * after their lifetime, as a PDF's are.
 *
 * A captured page (the browser extension) may come with pictures the browser read from the page's
 * own site with its session (`supplied`, by address): those bytes are used as they are, never
 * fetched again, and may be any http(s) address; the rest are fetched as above. A capture is not
 * described (`describe: false`): nobody saw it start, so no generative AI runs for it.
 */
export function createWebImageKeeper(options: {
  getPool: () => PgPool | null;
  userDataPath: string;
  conversionDirectory: string;
  fetchExternalPage: ExternalPageFetch;
  webImages: ImportConfig["webImages"];
  crops: Pick<ImportConfig["crops"], "orphanTtlMs">;
  figureDescriber?: FigureDescriber;
  storage?: AssetStorageService;
}) {
  const store = createCropStore(options);
  const root = resolve(options.conversionDirectory);

  async function keep(
    markdown: string,
    pageUrl: string,
    from: { supplied?: ReadonlyMap<string, Uint8Array>; describe?: boolean } = {}
  ): Promise<WebImagesKept> {
    const unchanged = { markdown, kept: 0, skipped: 0, described: 0 };
    const pool = options.getPool();
    if (!pool) return unchanged;
    const supplied = from.supplied ?? new Map<string, Uint8Array>();
    // HTTPS addresses are fetched; any other is kept only from what the browser supplied.
    const links = remoteLinks(markdown, pageUrl).filter(
      (link) => link.url.startsWith("https:") || supplied.has(link.url)
    );
    if (links.length === 0) return unchanged;
    await store.removeOrphans(pool).catch(() => undefined);
    const wanted = links.slice(0, options.webImages.maxImages);
    let skipped = links.length - wanted.length;
    const directory = resolve(root, `web-images-${randomUUID()}`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    try {
      const referer = `${new URL(pageUrl).origin}/`;
      const fetched: Array<{
        url: string;
        alt: string;
        image: SniffedImage;
        path: string;
        browser: boolean;
      }> = [];
      let totalBytes = 0;
      const queue = wanted.map((link, index) => ({ ...link, index }));
      const worker = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          if (totalBytes >= options.webImages.maxTotalBytes) {
            skipped += 1;
            continue;
          }
          try {
            const given = supplied.get(next.url);
            const maxBytes = Math.min(
              options.webImages.maxBytesPerImage,
              options.webImages.maxTotalBytes - totalBytes
            );
            const { bytes, image } = given
              ? suppliedPicture(given, maxBytes)
              : await readPublicImage(next.url, options.fetchExternalPage, {
                  timeoutMs: options.webImages.fetchTimeoutMs,
                  maxBytes,
                  referer
                });
            totalBytes += bytes.byteLength;
            // Smaller than a picture someone reads: an icon, an avatar, a spacer.
            if (
              image.width < options.webImages.minWidthPixels ||
              image.height < options.webImages.minHeightPixels
            ) {
              skipped += 1;
              continue;
            }
            const path = resolve(
              directory,
              `picture-${String(next.index).padStart(5, "0")}${image.extension}`
            );
            await writeFile(path, bytes, { mode: 0o600 });
            fetched.push({ url: next.url, alt: next.alt, image, path, browser: Boolean(given) });
          } catch {
            skipped += 1;
          }
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.max(1, Math.min(options.webImages.concurrency, queue.length)) },
          () => worker()
        )
      );
      if (fetched.length === 0) return { ...unchanged, skipped };
      // In the order the text shows them.
      fetched.sort((x, y) => x.path.localeCompare(y.path));
      const crops: KeptCrop[] = fetched.map((picture) => ({
        assetId: randomUUID(),
        kind: "picture",
        label: null,
        caption: picture.alt,
        text: "",
        pageNumber: null,
        imagePath: picture.path,
        width: picture.image.width,
        height: picture.image.height
      }));
      let notes = new Map<string, FigureNote>();
      let titles: { description: string; text: string } | null = null;
      let writer: FigureDescribing["writer"] = null;
      if (options.figureDescriber && from.describe !== false) {
        const describing = await options.figureDescriber
          .begin({ data: new Uint8Array(), sourceUrl: pageUrl })
          .catch(() => null);
        if (describing) {
          titles = describing.titles;
          writer = describing.writer;
          notes = await describeFigures(crops, {
            ...describing,
            limit: Math.min(describing.limit, options.webImages.maxDescriptions)
          });
        }
      }
      const noted = withNoteRecords(crops, notes, writer);
      await store.store(
        pool,
        noted.map((crop, index): CropFile => {
          const picture = fetched[index]!;
          return {
            crop,
            mimeType: picture.image.mimeType,
            extension: picture.image.extension,
            originalFileName: `picture${picture.image.extension}`,
            extra: {
              origin: "web",
              url: picture.url,
              ...(picture.browser ? { via: "browser" } : {})
            }
          };
        })
      );
      let text = markdown;
      for (const [index, crop] of crops.entries())
        text = pointAtCrop(text, fetched[index]!.url, pageUrl, crop.assetId);
      if (titles) text = insertFigureNotes(text, notes, titles);
      return {
        markdown: text,
        kept: crops.length,
        skipped,
        described: [...notes.values()].filter((note) => note.kind === "description").length
      };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  return { keep };
}

/** The distinct remote pictures a text links, in order, as absolute http(s) addresses. */
function remoteLinks(markdown: string, pageUrl: string): Array<{ url: string; alt: string }> {
  const seen = new Set<string>();
  const links: Array<{ url: string; alt: string }> = [];
  for (const match of markdown.matchAll(remoteImagePattern)) {
    const url = absolute(match[2]!, pageUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({ url, alt: match[1]!.trim() });
  }
  return links;
}

function absolute(value: string, pageUrl: string): string | null {
  try {
    const url = new URL(value, pageUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A picture the browser supplied: its format read from its bytes, within the page's budget. */
function suppliedPicture(
  bytes: Uint8Array,
  maxBytes: number
): { bytes: Uint8Array; image: SniffedImage } {
  if (bytes.byteLength > maxBytes) throw new Error("errors.ingestion.urlTooLarge");
  const image = sniffImage(bytes);
  if (!image) throw new Error("errors.ingestion.urlUnsupportedContent");
  return { bytes, image };
}

/** Every link to `url` pointed at the stored crop, its alt text kept and its title dropped. */
function pointAtCrop(markdown: string, url: string, pageUrl: string, assetId: string): string {
  return markdown.replace(remoteImagePattern, (link: string, alt: string, target: string) =>
    absolute(target, pageUrl) === url ? `![${alt.trim()}](memora-asset:${assetId})` : link
  );
}
