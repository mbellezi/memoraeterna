import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { networkConfig } from "../config/network.js";

export type SourceUrlPreviewError =
  | "errors.ingestion.urlInvalid"
  | "errors.ingestion.urlUnsafe"
  | "errors.ingestion.urlTooManyRedirects"
  | "errors.ingestion.urlAccessDenied"
  | "errors.ingestion.urlNotFound"
  | "errors.ingestion.urlUnsupportedContent"
  | "errors.ingestion.urlTooLarge"
  | "errors.ingestion.urlTimeout"
  | "errors.ingestion.urlFetchFailed";

export type ExternalPageFetch = (url: string, init: RequestInit) => Promise<Response>;

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a !== 0 &&
      a !== 10 &&
      a !== 127 &&
      !(a === 169 && b === 254) &&
      !(a === 192 && [0, 168].includes(b!)) &&
      !(a === 172 && b! >= 16 && b! <= 31) &&
      !(a === 100 && b! >= 64 && b! <= 127) &&
      a! < 224 &&
      !(a === 198 && (b === 18 || b === 19 || b === 51)) &&
      !(a === 203 && b === 0)
    );
  }
  // Only global unicast IPv6; mapped IPv4, loopback and private ranges are excluded.
  return (
    isIP(address) === 6 &&
    /^[23]/i.test(address) &&
    !/^2002:/i.test(address) &&
    !/^2001:(?:db8|0*0|0*2):/i.test(address)
  );
}

export function youtubeIdFromUrl(value: string): string | null {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443"))
    return null;
  const id =
    url.hostname === "youtu.be"
      ? url.pathname.slice(1)
      : ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)
        ? (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)$/)?.[1])
        : null;
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/** Pin DNS results to the HTTPS connection, and revalidate each redirect. */
export async function readPublicHtml(
  value: string,
  fetchExternalPage: ExternalPageFetch
): Promise<{ html: string; url: string }> {
  const { response, url } = await openPublicUrl(value, fetchExternalPage, {
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    timeoutMs: networkConfig.urlPreview.fetchTimeoutMs
  });
  const responseError = sourceUrlResponseError(
    response.status,
    response.headers.get("content-type") ?? undefined
  );
  if (responseError) throw new Error(responseError);
  return {
    html: new TextDecoder().decode(
      await readBoundedBytes(response, networkConfig.urlPreview.bodyMaxBytes)
    ),
    url: url.toString()
  };
}

/**
 * A public HTTPS resource opened without cookies or local credentials: the address must resolve to
 * public addresses only, checked again on every redirect (at most three, each followed by hand).
 * The answer is the final response, its body unread, and the address it came from.
 */
export async function openPublicUrl(
  value: string,
  fetchExternalPage: ExternalPageFetch,
  request: { accept: string; timeoutMs: number; referer?: string },
  redirects = 0
): Promise<{ response: Response; url: URL }> {
  if (redirects > 3) throw new Error("errors.ingestion.urlTooManyRedirects");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("errors.ingestion.urlInvalid");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("errors.ingestion.urlInvalid");
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(url.hostname, { all: true });
  } catch {
    throw new Error("errors.ingestion.urlFetchFailed");
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw new Error("errors.ingestion.urlUnsafe");
  const headers: Record<string, string> = {
    Accept: request.accept,
    "Accept-Language": "en-US,en;q=0.8",
    "User-Agent": chromeUserAgent(),
    ...(request.referer ? { Referer: request.referer } : {})
  };
  let response: Response;
  try {
    response = await fetchExternalPage(url.toString(), {
      method: "GET",
      headers,
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(request.timeoutMs)
    });
  } catch (error) {
    throw new Error(
      error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
        ? "errors.ingestion.urlTimeout"
        : error instanceof Error
          ? knownUrlError(error)
          : "errors.ingestion.urlFetchFailed"
    );
  }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) throw new Error("errors.ingestion.urlFetchFailed");
    return openPublicUrl(
      new URL(location, url).toString(),
      fetchExternalPage,
      request,
      redirects + 1
    );
  }
  return { response, url };
}

export function sourceUrlResponseError(
  statusCode: number | undefined,
  contentType: string | undefined
): SourceUrlPreviewError | null {
  if (statusCode === 401 || statusCode === 403 || statusCode === 429)
    return "errors.ingestion.urlAccessDenied";
  if (statusCode === 404 || statusCode === 410) return "errors.ingestion.urlNotFound";
  if (statusCode !== 200) return "errors.ingestion.urlFetchFailed";
  if (!contentType?.toLowerCase().includes("text/html"))
    return "errors.ingestion.urlUnsupportedContent";
  return null;
}

export function chromeUserAgent(
  platform: NodeJS.Platform = process.platform,
  chromeVersion = process.versions.chrome ?? "140.0.0.0"
): string {
  const platformToken =
    platform === "darwin"
      ? "Macintosh; Intel Mac OS X 10_15_7"
      : platform === "win32"
        ? "Windows NT 10.0; Win64; x64"
        : "X11; Linux x86_64";
  return `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

/** A response's body, refused past `maxBytes` (its declared length first, then as it streams). */
export async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredSize = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredSize) && declaredSize > maxBytes)
    throw new Error("errors.ingestion.urlTooLarge");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new Error("errors.ingestion.urlTooLarge");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function knownUrlError(error: Error): SourceUrlPreviewError {
  return error.message.startsWith("errors.ingestion.")
    ? (error.message as SourceUrlPreviewError)
    : "errors.ingestion.urlFetchFailed";
}
