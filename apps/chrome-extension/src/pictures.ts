import type { pictureLimits } from "./config.js";

export type PictureLimits = { -readonly [K in keyof typeof pictureLimits]: number };

/** A picture the page shows, as the page names it. */
export interface PagePicture {
  /** The address the browser drew it from (its chosen source, else its `src`). */
  url: string;
  /** Every address it names: `src`, the chosen source, the `srcset` candidates. */
  aliases: string[];
}

/** A picture's bytes, read as the page would read them, in base64. */
export interface ReadPicture {
  dataBase64: string;
  bytes: number;
}

/**
 * Runs INSIDE the page, injected on demand by `chrome.scripting.executeScript({ func, args })`, like
 * `extractPageInPage` (so it uses nothing outside itself): the pictures of the page's OWN site
 * (same origin as the page) that the page has drawn at least `minWidth` x `minHeight`, in document
 * order, at most `maxPictures`. A picture on another site is left to the desktop, which fetches it
 * without cookies. The document's own properties are not trusted (a page can shadow them): its
 * pictures are found through `Document.prototype` and read through `HTMLImageElement.prototype`.
 */
export function listPicturesInPage(limits: PictureLimits): PagePicture[] {
  const descriptor = (proto: object | null, name: string): PropertyDescriptor | undefined => {
    for (let at = proto; at; at = Object.getPrototypeOf(at) as object | null) {
      const found = Object.getOwnPropertyDescriptor(at, name);
      if (found) return found;
    }
    return undefined;
  };
  const get = (target: object, proto: object, name: string): unknown => {
    try {
      return descriptor(proto, name)?.get?.call(target);
    } catch {
      return undefined;
    }
  };
  const attribute = (element: Element, name: string): string => {
    try {
      const value = Element.prototype.getAttribute.call(element, name) as unknown;
      return typeof value === "string" ? value : "";
    } catch {
      return "";
    }
  };
  let origin = "";
  let base = "";
  try {
    origin = location.origin;
    base = String(get(document, Document.prototype, "baseURI") ?? location.href);
  } catch {
    return [];
  }
  const resolve = (value: string): string | null => {
    // An empty address resolves to the page itself: it names no picture.
    if (!value.trim()) return null;
    try {
      const url = new URL(value.trim(), base);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      return url.origin === origin ? url.toString() : null;
    } catch {
      return null;
    }
  };
  let images: unknown;
  try {
    images = (
      descriptor(Document.prototype, "querySelectorAll")?.value as
        ((selector: string) => unknown) | undefined
    )?.call(document, "img");
  } catch {
    return [];
  }
  const list = Array.from((images ?? []) as ArrayLike<unknown>);
  const pictures: PagePicture[] = [];
  const seen = new Set<string>();
  for (const image of list) {
    if (pictures.length >= limits.maxPictures) break;
    if (!(image instanceof HTMLImageElement)) continue;
    const proto = HTMLImageElement.prototype;
    if (get(image, proto, "complete") !== true) continue;
    const width = Number(get(image, proto, "naturalWidth"));
    const height = Number(get(image, proto, "naturalHeight"));
    if (!(width >= limits.minWidth && height >= limits.minHeight)) continue;
    const chosen = String(get(image, proto, "currentSrc") ?? "");
    const source = String(get(image, proto, "src") ?? "");
    const url = resolve(chosen) ?? resolve(source);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const candidates = attribute(image, "srcset")
      .split(",")
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? "");
    const aliases: string[] = [];
    for (const value of [source, attribute(image, "src"), ...candidates]) {
      const alias = value ? resolve(value) : null;
      if (alias && alias !== url && !aliases.includes(alias) && aliases.length < limits.maxAliases)
        aliases.push(alias);
    }
    pictures.push({ url, aliases });
  }
  return pictures;
}

/**
 * Runs INSIDE the page (self-contained, as above): one picture of the page's own site read as the
 * page reads it, with the browser's session (`credentials: "include"`), from the browser's cache
 * when it holds it. The address is checked again here: only the page's origin. Bounded in time and
 * size; anything else (a refusal, a redirect to another site, a text answer) is `null`.
 */
export async function readPictureInPage(
  address: string,
  limits: PictureLimits
): Promise<ReadPicture | null> {
  let url: URL;
  try {
    url = new URL(address);
    if (url.origin !== location.origin) return null;
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.readTimeoutMs);
  try {
    const response = await fetch(url.toString(), {
      credentials: "include",
      cache: "force-cache",
      redirect: "follow",
      signal: controller.signal
    });
    if (!response.ok || !response.body) return null;
    if (new URL(response.url || url.toString()).origin !== location.origin) return null;
    if ((response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/")) return null;
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > limits.maxBytesPerPicture) return null;
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limits.maxBytesPerPicture) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      parts.push(value);
    }
    if (size === 0) return null;
    let binary = "";
    for (const part of parts)
      for (let start = 0; start < part.byteLength; start += 0x8000)
        binary += String.fromCharCode(...part.subarray(start, start + 0x8000));
    return { dataBase64: btoa(binary), bytes: size };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
