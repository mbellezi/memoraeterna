/**
 * The navigation a PDF or EPUB carries as authored, read without `detectDocumentStructure` so it
 * stays valid evidence for the import lab's gold when the detector changes, and the native entries
 * of the structure reading's evidence sheet (`proposal-input.ts`), the same in the lab and in the
 * app. EPUB: the EPUB 3 navigation document's `toc` entries and the NCX `navPoint`s (each with
 * title, level and href), which of them the OPF declares, and the spine order. PDF: the outline (title, level, destination page when it
 * resolves) and the page count.
 *
 * The limits follow the EPUB reader (`epub.ts`: entry count, entry size, total size, safe archive
 * paths); every list is capped. Nothing a document references is ever fetched: only archive
 * entries are read, and linkedom loads no resource.
 */
import { posix } from "node:path";

import { unzipSync } from "fflate";
import { DOMParser } from "linkedom";
import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

/** The EPUB reader's limits (`epub.ts`) and the lists' own caps. */
export const nativeNavLimits = {
  maxEpubEntries: 4_000,
  maxEpubEntryBytes: 32 * 1024 * 1024,
  maxEpubTotalBytes: 512 * 1024 * 1024,
  maxNavEntries: 5_000,
  maxSpineItems: 5_000,
  maxOutlineEntries: 5_000,
  maxDepth: 32,
  maxTitleChars: 300
} as const;

export interface NativeNavEntry {
  title: string;
  /** 1 for the top of the list. */
  level: number;
  /** Archive path, resolved against the navigation file, with `#fragment` when present. */
  href: string;
}

export interface EpubNativeNav {
  format: "epub";
  opfPath: string;
  /** What the OPF declares: a manifest item with `properties="nav"`, and the spine's `toc` NCX. */
  declared: { nav: string | null; ncx: string | null; ncxFromSpineToc: boolean };
  nav: { entries: NativeNavEntry[]; truncated: number } | null;
  ncx: { entries: NativeNavEntry[]; truncated: number } | null;
  spine: { hrefs: string[]; truncated: number };
  warnings: string[];
}

export interface PdfOutlineNavEntry {
  title: string;
  level: number;
  /** 1-based page of the destination, null when it does not resolve. */
  page: number | null;
}

export interface PdfNativeNav {
  format: "pdf";
  pageCount: number;
  outline: { entries: PdfOutlineNavEntry[]; truncated: number };
  warnings: string[];
}

export type NativeNav = EpubNativeNav | PdfNativeNav | { error: string };

/** Reads the native navigation; a failure becomes `{ error }` and never throws. */
export async function readNativeNavigation(
  format: "pdf" | "epub",
  bytes: Uint8Array
): Promise<NativeNav> {
  try {
    return format === "epub"
      ? readEpubNativeNavigation(bytes)
      : await readPdfNativeNavigation(bytes);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// ---------------------------------------------------------------------------------------------
// EPUB

export function readEpubNativeNavigation(data: Uint8Array): EpubNativeNav {
  const warnings: string[] = [];
  const containerPath = "META-INF/container.xml";
  const container = parseXml(decodeEntry(readZipEntries(data, [containerPath]), containerPath));
  const rootfile = container.querySelector("rootfile")?.getAttribute("full-path");
  if (!rootfile) throw new Error("epub_container_missing_rootfile");
  const opfPath = safeArchivePath(rootfile);
  const opf = parseXml(decodeEntry(readZipEntries(data, [opfPath]), opfPath));
  const opfDirectory = posix.dirname(opfPath);

  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of opf.querySelectorAll("manifest item")) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (!id || !href) continue;
    try {
      manifest.set(id, {
        href: resolveArchivePath(opfDirectory, href),
        mediaType: item.getAttribute("media-type") ?? "",
        properties: item.getAttribute("properties") ?? ""
      });
    } catch {
      warnings.push(`unsafe manifest href skipped: ${cut(href, 120)}`);
    }
  }
  const spineIds = [...opf.querySelectorAll("spine itemref")]
    .map((item) => item.getAttribute("idref"))
    .filter((id): id is string => Boolean(id));
  const spineHrefs = spineIds
    .map((id) => manifest.get(id)?.href)
    .filter((href): href is string => Boolean(href));

  const navPath =
    [...manifest.values()].find((item) => item.properties.split(/\s+/).includes("nav"))?.href ??
    null;
  const tocId = opf.querySelector("spine")?.getAttribute("toc") ?? null;
  const ncxFromSpineToc = Boolean(tocId && manifest.get(tocId));
  const ncxPath =
    (tocId ? manifest.get(tocId)?.href : undefined) ??
    [...manifest.values()].find((item) => item.mediaType === "application/x-dtbncx+xml")?.href ??
    null;

  const wanted = [navPath, ncxPath].filter((path): path is string => Boolean(path));
  const files = wanted.length ? readZipEntries(data, wanted) : {};
  const readList = (
    path: string | null,
    reader: (document: XmlDocument, path: string) => Raw[]
  ) => {
    if (!path) return null;
    try {
      const document = parseXml(decodeEntry(files, path));
      return capped(reader(document, path), nativeNavLimits.maxNavEntries);
    } catch (error) {
      warnings.push(
        `${path}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300)
      );
      return null;
    }
  };
  const nav = readList(navPath, readNavDocument);
  const ncx = readList(ncxPath, readNcxDocument);
  const spine = capped(spineHrefs, nativeNavLimits.maxSpineItems);
  return {
    format: "epub",
    opfPath,
    declared: { nav: navPath, ncx: ncxPath, ncxFromSpineToc },
    nav: nav && { entries: nav.items, truncated: nav.truncated },
    ncx: ncx && { entries: ncx.items, truncated: ncx.truncated },
    spine: { hrefs: spine.items, truncated: spine.truncated },
    warnings
  };
}

type XmlDocument = ReturnType<typeof parseXml>;
type Raw = NativeNavEntry;

function readNavDocument(document: XmlDocument, navPath: string): Raw[] {
  const navs = [...document.querySelectorAll("nav")];
  const nav =
    navs.find((element) =>
      (element.getAttribute("epub:type") ?? element.getAttribute("type") ?? "")
        .split(/\s+/)
        .includes("toc")
    ) ?? navs[0];
  if (!nav) return [];
  const output: Raw[] = [];
  const visit = (list: Element, level: number) => {
    if (level > nativeNavLimits.maxDepth) return;
    for (const item of list.children) {
      if (item.localName !== "li") continue;
      const children = [...item.children];
      const anchor = children.find((child) => child.localName === "a");
      const label = anchor ?? children.find((child) => child.localName === "span");
      const nested = children.find((child) => child.localName === "ol");
      if (label)
        output.push({
          title: cleanTitle(label.textContent ?? ""),
          level,
          href: anchor ? resolveHref(posix.dirname(navPath), anchor.getAttribute("href") ?? "") : ""
        });
      if (nested) visit(nested, level + 1);
    }
  };
  const list =
    [...nav.children].find((child) => child.localName === "ol") ?? nav.querySelector("ol");
  if (list) visit(list, 1);
  return output;
}

function readNcxDocument(document: XmlDocument, ncxPath: string): Raw[] {
  const output: Raw[] = [];
  const visit = (points: Element[], level: number) => {
    if (level > nativeNavLimits.maxDepth) return;
    for (const point of points) {
      const children = [...point.children];
      const label = children.find((child) => child.localName === "navLabel");
      const content = children.find((child) => child.localName === "content");
      output.push({
        title: cleanTitle(label?.textContent ?? ""),
        level,
        href: resolveHref(posix.dirname(ncxPath), content?.getAttribute("src") ?? "")
      });
      visit(
        children.filter((child) => child.localName === "navPoint"),
        level + 1
      );
    }
  };
  const navMap = document.querySelector("navMap");
  if (navMap)
    visit(
      [...navMap.children].filter((child) => child.localName === "navPoint"),
      1
    );
  return output;
}

/**
 * Decompresses only the wanted entries, after checking every entry of the archive against the
 * app's limits (count, per-entry size, total size, path traversal).
 */
export function readZipEntries(
  data: Uint8Array,
  wanted: readonly string[]
): Record<string, Uint8Array> {
  const wantedSet = new Set(wanted);
  let count = 0;
  let total = 0;
  return unzipSync(data, {
    filter: (file) => {
      count += 1;
      if (count > nativeNavLimits.maxEpubEntries) throw new Error("epub_entry_limit_exceeded");
      const name = safeArchivePath(file.name);
      if (
        !Number.isSafeInteger(file.originalSize) ||
        file.originalSize < 0 ||
        file.originalSize > nativeNavLimits.maxEpubEntryBytes
      )
        throw new Error("epub_entry_size_limit_exceeded");
      total += file.originalSize;
      if (!Number.isSafeInteger(total) || total > nativeNavLimits.maxEpubTotalBytes)
        throw new Error("epub_total_size_limit_exceeded");
      return wantedSet.has(name);
    }
  });
}

function decodeEntry(entries: Record<string, Uint8Array>, path: string): string {
  const found =
    entries[path] ?? Object.entries(entries).find(([name]) => safeArchivePath(name) === path)?.[1];
  if (!found) throw new Error(`epub_entry_missing:${cut(path, 120)}`);
  return new TextDecoder().decode(found);
}

export function safeArchivePath(value: string): string {
  const normalized = posix.normalize(value.replace(/\\/g, "/"));
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("/") ||
    normalized === ".." ||
    normalized.startsWith("../")
  )
    throw new Error("epub_path_traversal_rejected");
  return normalized;
}

function resolveArchivePath(directory: string, value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // A malformed escape stays as written.
  }
  return safeArchivePath(posix.join(directory === "." ? "" : directory, decoded));
}

/** An href as an archive path plus its fragment; an external or unsafe target is kept as text. */
function resolveHref(directory: string, raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return `external:${cut(value, 200)}`;
  const hash = value.indexOf("#");
  const pathPart = hash >= 0 ? value.slice(0, hash) : value;
  const fragment = hash >= 0 ? value.slice(hash + 1) : null;
  let path: string;
  try {
    path = pathPart ? resolveArchivePath(directory, pathPart) : "";
  } catch {
    return `unsafe:${cut(value, 200)}`;
  }
  return fragment !== null ? `${path}#${cut(fragment, 200)}` : path;
}

function parseXml(value: string) {
  return new DOMParser().parseFromString(value, "text/xml");
}

// ---------------------------------------------------------------------------------------------
// PDF

export async function readPdfNativeNavigation(data: Uint8Array): Promise<PdfNativeNav> {
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: false
  });
  const document = await loadingTask.promise;
  try {
    const warnings: string[] = [];
    const outline = (await document.getOutline()) ?? [];
    const entries: PdfOutlineNavEntry[] = [];
    let seen = 0;
    const visit = async (
      items: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>,
      level: number
    ) => {
      if (level > nativeNavLimits.maxDepth) {
        warnings.push(`outline deeper than ${nativeNavLimits.maxDepth} levels cut`);
        return;
      }
      for (const item of items) {
        seen += 1;
        if (entries.length < nativeNavLimits.maxOutlineEntries) {
          const page = await destinationPage(document, item.dest).catch(() => null);
          entries.push({ title: cleanTitle(item.title ?? ""), level, page });
        }
        if (item.items?.length) await visit(item.items, level + 1);
      }
    };
    await visit(outline, 1);
    return {
      format: "pdf",
      pageCount: document.numPages,
      outline: { entries, truncated: Math.max(0, seen - entries.length) },
      warnings
    };
  } finally {
    await loadingTask.destroy();
  }
}

async function destinationPage(
  document: PDFDocumentProxy,
  destination: string | unknown[] | null
): Promise<number | null> {
  const resolved =
    typeof destination === "string" ? await document.getDestination(destination) : destination;
  const reference = resolved?.[0];
  if (typeof reference === "number") return reference + 1;
  if (reference && typeof reference === "object" && "num" in reference && "gen" in reference)
    return (await document.getPageIndex(reference as { num: number; gen: number })) + 1;
  return null;
}

// ---------------------------------------------------------------------------------------------

function cleanTitle(value: string): string {
  return cut(
    value
      // Outline titles are UTF-16 strings that producers often NUL pad.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
    nativeNavLimits.maxTitleChars
  );
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function capped<T>(items: T[], max: number): { items: T[]; truncated: number } {
  return items.length > max
    ? { items: items.slice(0, max), truncated: items.length - max }
    : { items, truncated: 0 };
}
