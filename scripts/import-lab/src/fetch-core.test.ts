import { describe, expect, it } from "vitest";

import {
  createPacer,
  downloadEntry,
  isPrivateAddress,
  labUserAgent,
  type FetchDependencies,
  type Fetcher
} from "./fetch-core.ts";

const pdf = new TextEncoder().encode("%PDF-1.4\nfixture\n%%EOF\n");

function dependencies(
  routes: Record<string, () => Response>,
  overrides: Partial<FetchDependencies> = {}
): FetchDependencies & { requested: string[]; agents: string[] } {
  const requested: string[] = [];
  const agents: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    requested.push(url);
    agents.push(init.headers["User-Agent"]!);
    const route = routes[url];
    if (!route) return new Response("missing", { status: 404 });
    return route();
  };
  return {
    fetcher,
    resolve: async () => ["93.184.215.14"],
    pace: async () => undefined,
    limits: { maxBytes: 1024, timeoutMs: 5_000, maxRedirects: 5 },
    ...overrides,
    requested,
    agents
  };
}

const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } });

describe("downloadEntry", () => {
  it("downloads a PDF with the lab's generic User-Agent", async () => {
    const deps = dependencies({ "https://a.example/x.pdf": () => new Response(pdf) });
    const result = await downloadEntry({ url: "https://a.example/x.pdf", format: "pdf" }, deps);
    expect(result.status).toBe("downloaded");
    expect(result.bytes).toEqual(pdf);
    expect(deps.agents).toEqual([labUserAgent]);
  });

  it("follows up to five HTTPS redirects and refuses the sixth", async () => {
    const routes: Record<string, () => Response> = {};
    for (let hop = 0; hop < 6; hop += 1)
      routes[`https://a.example/${hop}`] = redirect(`https://a.example/${hop + 1}`);
    routes["https://a.example/5"] = () => new Response(pdf);
    const five = await downloadEntry(
      { url: "https://a.example/0", format: "pdf" },
      dependencies(routes)
    );
    expect(five.status).toBe("downloaded");
    expect(five.finalUrl).toBe("https://a.example/5");

    routes["https://a.example/5"] = redirect("https://a.example/6");
    routes["https://a.example/6"] = () => new Response(pdf);
    const six = await downloadEntry(
      { url: "https://a.example/0", format: "pdf" },
      dependencies(routes)
    );
    expect(six.status).toBe("too-many-redirects");
  });

  it("refuses plain HTTP, also after a redirect", async () => {
    expect(
      (await downloadEntry({ url: "http://a.example/x.pdf", format: "pdf" }, dependencies({})))
        .status
    ).toBe("insecure-url");
    const deps = dependencies({ "https://a.example/x.pdf": redirect("http://a.example/y.pdf") });
    const result = await downloadEntry({ url: "https://a.example/x.pdf", format: "pdf" }, deps);
    expect(result.status).toBe("insecure-url");
    expect(deps.requested).toEqual(["https://a.example/x.pdf"]);
  });

  it("refuses hosts that resolve to private addresses before asking them", async () => {
    const deps = dependencies(
      { "https://intranet.example/x.pdf": () => new Response(pdf) },
      { resolve: async () => ["93.184.215.14", "10.0.0.5"] }
    );
    const result = await downloadEntry(
      { url: "https://intranet.example/x.pdf", format: "pdf" },
      deps
    );
    expect(result.status).toBe("private-address");
    expect(deps.requested).toEqual([]);
    expect(
      (await downloadEntry({ url: "https://127.0.0.1/x.pdf", format: "pdf" }, dependencies({})))
        .status
    ).toBe("private-address");
  });

  it("enforces the size cap from the header and from the stream", async () => {
    const declared = await downloadEntry(
      { url: "https://a.example/big.pdf", format: "pdf" },
      dependencies({
        "https://a.example/big.pdf": () =>
          new Response(pdf, { headers: { "content-length": "999999" } })
      })
    );
    expect(declared.status).toBe("too-large");
    const streamed = await downloadEntry(
      { url: "https://a.example/big.pdf", format: "pdf" },
      dependencies({
        "https://a.example/big.pdf": () =>
          new Response(new Uint8Array([...pdf, ...new Uint8Array(2000)]))
      })
    );
    expect(streamed.status).toBe("too-large");
  });

  it("refuses bytes that do not start like the format", async () => {
    const html = await downloadEntry(
      { url: "https://a.example/x.pdf", format: "pdf" },
      dependencies({ "https://a.example/x.pdf": () => new Response("<html>paywall</html>") })
    );
    expect(html.status).toBe("bad-magic");
    const epub = await downloadEntry(
      { url: "https://a.example/x.epub", format: "epub" },
      dependencies({ "https://a.example/x.epub": () => new Response(pdf) })
    );
    expect(epub.status).toBe("bad-magic");
  });

  it("reports HTTP errors and time-outs", async () => {
    expect(
      (await downloadEntry({ url: "https://a.example/none.pdf", format: "pdf" }, dependencies({})))
        .status
    ).toBe("http-error");
    const slow = dependencies(
      {},
      {
        fetcher: (_url, init) =>
          new Promise((_resolve, reject) =>
            init.signal.addEventListener("abort", () => reject(new Error("aborted")))
          ),
        limits: { maxBytes: 1024, timeoutMs: 20, maxRedirects: 5 }
      }
    );
    expect(
      (await downloadEntry({ url: "https://a.example/x.pdf", format: "pdf" }, slow)).status
    ).toBe("timeout");
  });
});

describe("isPrivateAddress", () => {
  it("knows loopback, private, link-local and mapped addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "0.0.0.0"
    ])
      expect(isPrivateAddress(address), address).toBe(true);
    for (const address of ["93.184.215.14", "2606:2800:220:1::1"])
      expect(isPrivateAddress(address), address).toBe(false);
  });
});

describe("createPacer", () => {
  it("waits 2-3 s between requests to the same host only", async () => {
    let clock = 0;
    const waits: number[] = [];
    const pace = createPacer(
      2_000,
      3_000,
      () => clock,
      async (ms) => {
        waits.push(ms);
        clock += ms;
      }
    );
    await pace("a.example");
    await pace("b.example");
    clock += 500;
    await pace("a.example");
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(1_500);
    expect(waits[0]).toBeLessThanOrEqual(2_500);
  });
});
