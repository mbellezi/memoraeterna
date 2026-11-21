import { describe, expect, it } from "vitest";

import { normalizeCaptureUrl } from "./capture-url.js";

describe("the address that identifies a captured page (CHX-1)", () => {
  it.each([
    ["drops the fragment", "https://example.com/a#part-2", "https://example.com/a"],
    [
      "drops the utm_ parameters",
      "https://example.com/a?utm_source=x&utm_medium=y&UTM_Campaign=z",
      "https://example.com/a"
    ],
    [
      "drops fbclid, gclid, mc_cid and mc_eid, keeping the others in order and as written",
      "https://example.com/a?b=2&fbclid=1&a=%20x&gclid=2&mc_cid=3&mc_eid=4&c",
      "https://example.com/a?b=2&a=%20x&c"
    ],
    ["lower-cases the scheme and host", "HTTPS://Example.COM/Path", "https://example.com/Path"],
    ["drops the default port", "https://example.com:443/a", "https://example.com/a"],
    ["drops the default http port", "http://example.com:80/a", "http://example.com/a"],
    ["keeps another port", "https://example.com:8443/a", "https://example.com:8443/a"],
    ["drops one trailing slash on a path", "https://example.com/a/", "https://example.com/a"],
    ["drops only one trailing slash", "https://example.com/a//", "https://example.com/a/"],
    ["keeps the root's slash", "https://example.com/", "https://example.com/"],
    [
      "drops the slash before a query",
      "https://example.com/a/?q=1&utm_source=x",
      "https://example.com/a?q=1"
    ],
    ["keeps http distinct from https", "http://example.com/a", "http://example.com/a"],
    [
      "keeps www distinct from the bare host",
      "https://www.example.com/a",
      "https://www.example.com/a"
    ],
    ["leaves what is not an http(s) address", "not a url", "not a url"],
    ["leaves another scheme", "file:///Users/a.html#x", "file:///Users/a.html#x"]
  ])("%s", (_rule, address, expected) => {
    expect(normalizeCaptureUrl(address)).toBe(expected);
  });

  it("reads its parameter list from the typed config it is given", () => {
    expect(
      normalizeCaptureUrl("https://example.com/a?ref=1&keep=2&pk_campaign=x", {
        droppedQueryParameters: ["ref"],
        droppedQueryPrefixes: ["pk_"]
      })
    ).toBe("https://example.com/a?keep=2");
  });
});
