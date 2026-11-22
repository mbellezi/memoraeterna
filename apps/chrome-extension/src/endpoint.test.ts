import { encodeIntegrationConnectionCode } from "@app/integration-contracts";
import { describe, expect, it } from "vitest";

import { isGatewayOrigin, normalizeEndpoint } from "./endpoint.js";
import { ExtensionError } from "./errors.js";
import { pairingStateOf, settingsFromCode, settingsFromFields } from "./settings.js";
import { clientId, pairingToken } from "./test-support.js";

const codeFor = (
  endpoint: string,
  kind: "chrome-extension" | "obsidian-plugin" = "chrome-extension"
) => encodeIntegrationConnectionCode({ kind, endpoint, clientId, token: pairingToken });

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as ExtensionError).code;
  }
  return "no error";
}

describe("the one address the extension accepts", () => {
  it.each([
    ["http://127.0.0.1:47831", "http://127.0.0.1:47831"],
    ["http://127.0.0.1:1", "http://127.0.0.1:1"],
    ["http://127.0.0.1:65535/", "http://127.0.0.1:65535"],
    ["  http://127.0.0.1:47831//  ", "http://127.0.0.1:47831"],
    ["http://localhost:47832", "http://127.0.0.1:47832"],
    ["http://LOCALHOST:47832/", "http://127.0.0.1:47832"]
  ])("accepts %s as %s", (typed, expected) => {
    expect(normalizeEndpoint(typed)).toBe(expected);
  });

  it.each([
    "http://[::1]:47831",
    "http://127.0.0.1:0",
    "http://127.0.0.1:65536",
    "http://127.0.0.1",
    "http://127.0.0.1:80",
    "https://127.0.0.1:47831",
    "http://127.0.0.2:47831",
    "http://0.0.0.0:47831",
    "http://127.0.0.1.evil.example:47831",
    "http://evil.example:47831",
    "http://user:pw@127.0.0.1:47831",
    "http://127.0.0.1:47831/v1",
    "http://127.0.0.1:47831/?a=1",
    "http://127.0.0.1:47831/#x",
    "javascript:alert(1)",
    "",
    "localhost:47831"
  ])("refuses %s", (typed) => {
    expect(normalizeEndpoint(typed)).toBeNull();
  });

  it("holds the fetch choke point to the normalised form", () => {
    expect(isGatewayOrigin("http://127.0.0.1:47831")).toBe(true);
    expect(isGatewayOrigin("http://localhost:47831")).toBe(false);
    expect(isGatewayOrigin("http://[::1]:47831")).toBe(false);
  });

  it("applies the same rule to a pasted code, the Advanced fields and the stored pairing", () => {
    expect(settingsFromCode(codeFor("http://127.0.0.1:47833")).gatewayBaseUrl).toBe(
      "http://127.0.0.1:47833"
    );
    // The code's own schema refuses localhost and [::1] at encoding; port 0 passes it and is refused here.
    expect(codeOf(() => settingsFromCode(codeFor("http://127.0.0.1:0")))).toBe("endpoint_refused");
    expect(() => codeFor("http://localhost:47831")).toThrow(); // a code never names localhost
    const typed = { clientId, pairingToken };
    expect(
      settingsFromFields({ ...typed, gatewayBaseUrl: "http://localhost:47831" }, null)
    ).toEqual({
      gatewayBaseUrl: "http://127.0.0.1:47831",
      clientId,
      pairingToken
    });
    for (const gatewayBaseUrl of [
      "http://[::1]:47831",
      "http://127.0.0.1:0",
      "https://example.com:1"
    ])
      expect(codeOf(() => settingsFromFields({ ...typed, gatewayBaseUrl }, null))).toBe(
        "endpoint_refused"
      );
    for (const gatewayBaseUrl of ["http://[::1]:47831", "http://127.0.0.1:0", "garbage"])
      expect(pairingStateOf({ gatewayBaseUrl, clientId, pairingToken })).toEqual({
        paired: false,
        endpoint: null,
        port: null,
        clientId: null,
        rejected: false
      });
  });
});
