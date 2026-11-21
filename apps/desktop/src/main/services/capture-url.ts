import { networkConfig } from "../config/network.js";

type CaptureIdentityConfig = (typeof networkConfig)["captureIdentity"];

/**
 * The address that identifies a captured page (CHX-1): the same page reached through a link with a
 * tracker, an anchor or a trailing slash is one source. The scheme and host are lower-cased and the
 * default port dropped (as the URL standard writes them), a plain anchor (`#intro`) and the
 * configured tracking parameters are dropped, and a single trailing slash on a path other than the
 * root. A fragment that is the page in a hash-routed app (it starts with `/` or `!`, or holds a
 * `/`: `#/doc/123`, `#!inbox/1`) is kept, with any `#` inside it written `%23`, so a normalised
 * address holds at most one `#` and a selection's identity (`<address>#selection=<id>`, the marker
 * after the last `#`) can never equal a page's. The other parameters keep their order and their
 * exact text. `http` and `https`, and a host with or without `www.`, stay distinct: they can be
 * different pages. An address that is not an absolute http(s) URL is returned as it came.
 *
 * Two limits: sources stored before this rule keep the raw address they were captured with, so a
 * new capture of one matches it only by content; and a video imported earlier by its URL without
 * a `videoId` in its metadata is not matched by the video-id rule of YouTube captures.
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
  url.hash = routeFragment(url.hash.slice(1));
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

/** The fragment kept in the identity: a hash route, never a plain anchor; empty when dropped. */
function routeFragment(fragment: string): string {
  const route = fragment.startsWith("/") || fragment.startsWith("!") || fragment.includes("/");
  return route ? fragment.replace(/#/g, "%23") : "";
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}
