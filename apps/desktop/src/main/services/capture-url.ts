import { networkConfig } from "../config/network.js";

type CaptureIdentityConfig = (typeof networkConfig)["captureIdentity"];

/**
 * The address that identifies a captured page (CHX-1): the same page reached through a link with a
 * tracker, an anchor or a trailing slash is one source. The scheme and host are lower-cased and the
 * default port dropped (as the URL standard writes them), the fragment and the configured tracking
 * parameters are dropped, and a single trailing slash on a path other than the root. The other
 * parameters keep their order and their exact text. `http` and `https`, and a host with or without
 * `www.`, stay distinct: they can be different pages. An address that is not an absolute http(s)
 * URL is returned as it came.
 */
export function normalizeCaptureUrl(
  address: string,
  config: CaptureIdentityConfig = networkConfig.captureIdentity
): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return address;
  url.hash = "";
  const dropped = new Set(config.droppedQueryParameters);
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((pair) => {
      if (!pair) return false;
      const name = safeDecode(pair.split("=", 1)[0] ?? "").toLowerCase();
      return (
        !dropped.has(name) && !config.droppedQueryPrefixes.some((prefix) => name.startsWith(prefix))
      );
    });
  url.search = kept.length > 0 ? `?${kept.join("&")}` : "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/"))
    url.pathname = url.pathname.slice(0, -1);
  return url.href;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}
