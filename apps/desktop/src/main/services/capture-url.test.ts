import { describe, expect, it } from "vitest";

import { normalizeCaptureUrl } from "./capture-url.js";

describe("the address that identifies a captured page (CHX-1)", () => {
  it.each([
    ["drops a plain anchor", "https://example.com/a#part-2", "https://example.com/a"],
    ["drops an empty fragment", "https://example.com/a#", "https://example.com/a"],
    [
      "keeps a hash route that starts with /",
      "https://app.example/#/doc/123",
      "https://app.example/#/doc/123"
    ],
    ["keeps a hashbang route", "https://mail.example/#!inbox/1", "https://mail.example/#!inbox/1"],
    [
      "keeps a fragment that holds a /",
      "https://app.example/#view/1",
      "https://app.example/#view/1"
    ],
    [
      "writes a # inside a kept route as %23",
      "https://app.example/#/doc/1#comments",
      "https://app.example/#/doc/1%23comments"
    ],
    [
      "keeps a route and still drops trackers and the slash",
      "https://App.example/app/?utm_source=x#/doc/9",
      "https://app.example/app#/doc/9"
    ],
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

  it("keeps two documents of a hash-routed app apart", () => {
    expect(normalizeCaptureUrl("https://app.example/#/doc/123")).not.toBe(
      normalizeCaptureUrl("https://app.example/#/doc/456")
    );
  });

  it("leaves a selection's identity unable to collide with a page's or another selection's", () => {
    // A selection's identity is `<normalised address>#selection=<id>` (captureSelection). A
    // normalised address holds at most one `#`, so the marker is always after the last `#`.
    const selection = (address: string, id: string) =>
      `${normalizeCaptureUrl(address)}#selection=${id}`;
    const id = "00000000-0000-4000-8000-0000000000a2";
    const pages = [
      "https://app.example/#/doc/1",
      `https://app.example/#/doc/1#selection=${id}`,
      `https://app.example/#selection=${id}`,
      "https://app.example/"
    ].map((address) => normalizeCaptureUrl(address));
    expect(pages.every((page) => (page.match(/#/g) ?? []).length <= 1)).toBe(true);
    const selections = [
      selection("https://app.example/#/doc/1", id),
      selection("https://app.example/#/doc/2", id),
      selection("https://app.example/", id),
      selection("https://app.example/#/doc/1", "00000000-0000-4000-8000-0000000000a3")
    ];
    // An anchor that only looks like a marker is a plain anchor: that page is the bare address.
    expect(pages[2]).toBe("https://app.example/");
    expect(new Set(selections).size).toBe(selections.length);
    expect(selections.filter((identity) => pages.includes(identity))).toEqual([]);
    expect(selections[0]).toBe(`https://app.example/#/doc/1#selection=${id}`);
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
