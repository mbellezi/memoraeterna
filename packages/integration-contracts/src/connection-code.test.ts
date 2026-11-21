import { describe, expect, it } from "vitest";

import {
  encodeIntegrationConnectionCode,
  integrationConnectionCodeMaxLength,
  integrationConnectionCodePrefix,
  isLoopbackGatewayUrl,
  parseIntegrationConnectionCode
} from "./index.js";

const clientId = "4b9e88e3-0abc-40ac-969d-8616bf381ce1";
const token = `memora_${"x".repeat(43)}`;

describe("the connection code", () => {
  it("round-trips the endpoint, client id, kind and token behind a versioned prefix", () => {
    const code = encodeIntegrationConnectionCode({
      kind: "chrome-extension",
      endpoint: "http://127.0.0.1:47832/",
      clientId,
      token
    });
    expect(code.startsWith(integrationConnectionCodePrefix)).toBe(true);
    expect(code.slice(integrationConnectionCodePrefix.length)).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(parseIntegrationConnectionCode(`  ${code}\n`)).toEqual({
      v: 1,
      kind: "chrome-extension",
      endpoint: "http://127.0.0.1:47832",
      clientId,
      token
    });
  });

  it("refuses an endpoint off loopback, or with a path, credentials or no port", () => {
    for (const endpoint of [
      "https://127.0.0.1:47831",
      "http://example.com:47831",
      "http://127.0.0.1:47831/v1",
      "http://user:pass@127.0.0.1:47831",
      "http://127.0.0.1"
    ]) {
      expect(isLoopbackGatewayUrl(endpoint), endpoint).toBe(false);
      expect(() =>
        encodeIntegrationConnectionCode({ kind: "obsidian-plugin", endpoint, clientId, token })
      ).toThrow();
    }
    expect(isLoopbackGatewayUrl("http://[::1]:47831")).toBe(true);
    expect(isLoopbackGatewayUrl("http://localhost:47840/")).toBe(true);
  });

  it("names only the address the gateway listens on, 127.0.0.1", () => {
    // A client may send its token to any loopback address a person typed, but a code is made by the
    // desktop for the gateway it runs, which binds 127.0.0.1 only.
    for (const endpoint of ["http://localhost:47831", "http://[::1]:47831"])
      expect(() =>
        encodeIntegrationConnectionCode({ kind: "obsidian-plugin", endpoint, clientId, token })
      ).toThrow();
    const forged = `${integrationConnectionCodePrefix}${btoa(
      JSON.stringify({
        v: 1,
        kind: "chrome-extension",
        endpoint: "http://[::1]:47831",
        clientId,
        token
      })
    ).replace(/=+$/, "")}`;
    expect(() => parseIntegrationConnectionCode(forged)).toThrow("invalid_connection_code");
  });

  it("refuses a text longer than a code can be before decoding it", () => {
    const valid = encodeIntegrationConnectionCode({
      kind: "chrome-extension",
      endpoint: "http://127.0.0.1:47831",
      clientId,
      token
    });
    expect(valid.length).toBeLessThan(1_024);
    const atob = globalThis.atob;
    let decoded = 0;
    globalThis.atob = (value: string) => {
      decoded += 1;
      return atob(value);
    };
    try {
      expect(() =>
        parseIntegrationConnectionCode(valid + "A".repeat(integrationConnectionCodeMaxLength))
      ).toThrow("invalid_connection_code");
      expect(decoded).toBe(0);
      expect(parseIntegrationConnectionCode(valid).clientId).toBe(clientId);
      expect(decoded).toBe(1);
    } finally {
      globalThis.atob = atob;
    }
  });

  it("refuses anything that is not a complete code of this version", () => {
    const valid = encodeIntegrationConnectionCode({
      kind: "obsidian-plugin",
      endpoint: "http://127.0.0.1:47831",
      clientId,
      token
    });
    const body = valid.slice(integrationConnectionCodePrefix.length);
    for (const code of [
      "",
      body,
      `memora-connect-2.${body}`,
      `${integrationConnectionCodePrefix}${body.slice(0, -4)}`,
      `${integrationConnectionCodePrefix}not base64!`,
      `${integrationConnectionCodePrefix}${btoa(JSON.stringify({ v: 1, clientId, token }))}`
    ])
      expect(() => parseIntegrationConnectionCode(code), code).toThrow("invalid_connection_code");
  });
});
