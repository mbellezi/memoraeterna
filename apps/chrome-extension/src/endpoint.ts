/**
 * The one address the extension talks to. The gateway listens on 127.0.0.1 only
 * (`integrationGatewayHost`), so the extension accepts exactly `http://127.0.0.1:<port>` with a port
 * from 1 to 65535, in the pasted code, the "Avançado" field, the stored pairing and the fetch choke
 * point. A typed `localhost` is the same machine and is rewritten to 127.0.0.1 first; `[::1]`, port
 * 0, a missing port, credentials, a path, a query, a fragment and any other host are refused.
 */

export const gatewayHostname = "127.0.0.1";

/** The normalised origin (`http://127.0.0.1:47831`), or null when the text is not an accepted address. */
export function normalizeEndpoint(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim().replace(/\/+$/, ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:") return null;
  if (url.hostname === "localhost") url.hostname = gatewayHostname;
  const port = Number(url.port);
  if (
    url.hostname !== gatewayHostname ||
    url.port === "" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    return null;
  return url.origin;
}

/** Whether an origin is already in its normalised form: what the fetch choke point requires. */
export function isGatewayOrigin(origin: string): boolean {
  return normalizeEndpoint(origin) === origin;
}
