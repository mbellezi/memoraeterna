import { z } from "zod";

/**
 * The one connection code a person copies from the desktop into a client (1.1.0): the gateway's
 * address, the client id and the pairing token in one string. It is the versioned prefix followed by
 * the base64url of the JSON of `integrationConnectionSchema`. It holds the pairing token, so it is a
 * secret: the desktop shows it once and never stores it.
 */
export const integrationConnectionCodePrefix = "memora-connect-1.";

/**
 * The longest text read as a code; a real one is under 1 KB (a 512-character token at most). A
 * longer paste is refused before it is decoded.
 */
export const integrationConnectionCodeMaxLength = 4_096;

/**
 * The one address a code names: the gateway listens on 127.0.0.1 only. `localhost` can resolve to
 * `::1` first, and `[::1]` is never bound, so a code naming either could miss the gateway; a person
 * who types `localhost` into a client's address field still reaches it (the gateway accepts that
 * Host, and the client's loopback check accepts it).
 */
export const integrationGatewayHost = "127.0.0.1";

/**
 * Where a client looks for the gateway without a code (1.1.0): the default port, then the next
 * ports in order, which the gateway tries when the default one is taken before any free port.
 * A gateway on a configured or free port outside this range is reached only through its code.
 */
export const integrationGatewayPortRange = { first: 47_831, last: 47_840 } as const;

const loopbackHosts: readonly string[] = ["127.0.0.1", "localhost", "[::1]"];

/**
 * A gateway address a client may send its token to: `http://` on a loopback host with an explicit
 * port, and nothing else (no path, query, fragment or credentials).
 */
export function isLoopbackGatewayUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    loopbackHosts.includes(url.hostname) &&
    url.port !== "" &&
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash
  );
}

export const integrationConnectionSchema = z
  .object({
    v: z.literal(1),
    kind: z.enum(["chrome-extension", "obsidian-plugin"]),
    endpoint: z
      .string()
      .refine(
        (value) =>
          isLoopbackGatewayUrl(value) && new URL(value).hostname === integrationGatewayHost,
        "The endpoint must be http://127.0.0.1 with a port."
      )
      .transform((value) => new URL(value).origin),
    clientId: z.string().uuid(),
    token: z.string().min(32).max(512)
  })
  .strict();
export type IntegrationConnection = z.output<typeof integrationConnectionSchema>;

export function encodeIntegrationConnectionCode(
  connection: Omit<z.input<typeof integrationConnectionSchema>, "v">
): string {
  const parsed = integrationConnectionSchema.parse({ v: 1, ...connection });
  return `${integrationConnectionCodePrefix}${toBase64Url(JSON.stringify(parsed))}`;
}

/**
 * Reads a connection code; surrounding whitespace is ignored. Throws `invalid_connection_code` for
 * anything that is not a complete, valid code of this version, and for any text longer than
 * `integrationConnectionCodeMaxLength` without decoding it.
 */
export function parseIntegrationConnectionCode(code: string): IntegrationConnection {
  if (code.length > integrationConnectionCodeMaxLength) throw new Error("invalid_connection_code");
  const trimmed = code.trim();
  if (!trimmed.startsWith(integrationConnectionCodePrefix))
    throw new Error("invalid_connection_code");
  try {
    return integrationConnectionSchema.parse(
      JSON.parse(fromBase64Url(trimmed.slice(integrationConnectionCodePrefix.length)))
    );
  } catch {
    throw new Error("invalid_connection_code");
  }
}

// btoa and atob work on binary strings; the JSON is UTF-8 encoded first, so any text survives.
function toBase64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_connection_code");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(binary, (character) => character.charCodeAt(0))
  );
}
