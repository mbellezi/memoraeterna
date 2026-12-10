import { expect } from "@playwright/test";

import type { LoggedRequest } from "./desktop.ts";
import type { Rig } from "./rig.ts";

/** What a request to the gateway is for. */
export type Kind = "handshake" | "capture" | "health";

export function kindOf(entry: Pick<LoggedRequest, "method" | "path">): Kind {
  if (entry.method === "POST" && entry.path === "/v1/handshake") return "handshake";
  if (
    entry.method === "POST" &&
    /^\/v1\/capture\/(web-page|web-page\/picture|selection|youtube)$/.test(entry.path)
  )
    return "capture";
  if (entry.method === "GET" && entry.path === "/health") return "health";
  throw new Error(
    `The extension sent a request that is none of its three kinds: ${entry.method} ${entry.path}`
  );
}

/**
 * What the browser put on the wire, pinned exactly (from the proxy's record, taken BEFORE the proxy
 * rewrites the Host header for the gateway): every request names `127.0.0.1:<the paired port>` as its
 * Host, and carries this Origin per kind of request, as MEASURED against this Chrome (the extension's
 * service worker, a host the manifest allows): the two POSTs (the handshake and the captures) carry the
 * extension's own origin; the GET health check carries NO Origin header (a simple GET). None carries a
 * cookie. No either/or.
 */
export const originOf: Record<Kind, (rig: Rig) => string | undefined> = {
  handshake: (rig) => rig.browser.origin,
  capture: (rig) => rig.browser.origin,
  health: () => undefined
};

export function expectWire(rig: Rig, entries: LoggedRequest[] = rig.desktop.log): void {
  for (const entry of entries) {
    const label = `${entry.method} ${entry.path}`;
    expect(entry.host, `${label}: Host`).toBe(`127.0.0.1:${rig.desktop.port}`);
    expect(entry.origin, `${label}: Origin`).toBe(originOf[kindOf(entry)](rig));
    expect(entry.headers.cookie === undefined, `${label}: cookie`).toBe(true);
    // The token-less kind carries no credential at all.
    if (kindOf(entry) === "health")
      expect(entry.headers.authorization === undefined, `${label}: authorization`).toBe(true);
  }
}

/** One line per request, without a header, a body or an answer: what a spec may print. */
export function summaryOf(entry: Pick<LoggedRequest, "method" | "path" | "status">): string {
  return `${entry.method} ${entry.path} ${entry.status}`;
}

/** The gateway's log as `summaryOf` lines (a failed assertion on the log must never print a token). */
export function logSummary(rig: Rig): string[] {
  return rig.desktop.log.map(summaryOf);
}

/** Whether a secret appears anywhere in a value (as JSON text): a boolean, so a failure never prints it. */
export function contains(haystack: unknown, secret: string | undefined): boolean {
  // A scan that names a secret that does not exist would pass for nothing: it is an error.
  if (typeof secret !== "string" || secret.length === 0)
    throw new Error("A scan for a secret was asked with a secret that is missing or empty.");
  return JSON.stringify(haystack).includes(secret);
}
