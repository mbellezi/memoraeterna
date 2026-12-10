import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pictureLimits } from "./config.js";
import { pagePicturesSchema, readPictureSchema } from "./extract-schema.js";
import { listPicturesInPage, readPictureInPage, type PictureLimits } from "./pictures.js";

const limits: PictureLimits = { ...pictureLimits };
const page = "https://wiki.example.org/brakes/drums";

afterEach(() => vi.unstubAllGlobals());

/**
 * Runs `listPicturesInPage` as Chrome does: its source alone in a fresh scope holding the page's
 * globals. linkedom draws nothing, so each picture's drawn size, state and chosen source come from
 * data attributes, through the same prototype getters the function reads.
 */
function list(html: string, clobber: Record<string, unknown> = {}) {
  const { window, document } = parseHTML(html);
  const proto = window.HTMLImageElement.prototype as object;
  const read = (name: string, parse: (value: string | null) => unknown) =>
    Object.defineProperty(proto, name, {
      get(this: Element) {
        return parse(this.getAttribute(`data-${name.toLowerCase()}`));
      },
      configurable: true
    });
  read("complete", (value) => value !== "no");
  read("naturalWidth", (value) => Number(value ?? 0));
  read("naturalHeight", (value) => Number(value ?? 0));
  read("currentSrc", (value) => value ?? "");
  Object.defineProperty(proto, "src", {
    get(this: Element) {
      return new URL(this.getAttribute("src") ?? "", page).toString();
    },
    configurable: true
  });
  Object.defineProperty(Object.getPrototypeOf(document), "baseURI", {
    get: () => page,
    configurable: true
  });
  for (const [name, value] of Object.entries(clobber))
    Object.defineProperty(document, name, { value, configurable: true });
  const globals = {
    document,
    location: { href: page, origin: new URL(page).origin },
    Document: window.Document,
    Element: window.Element,
    HTMLImageElement: window.HTMLImageElement
  };
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
  const injected = new Function(
    `return (${listPicturesInPage.toString()})`
  )() as typeof listPicturesInPage;
  return pagePicturesSchema.parse(injected(limits));
}

const img = (attributes: string) =>
  `<img ${attributes} data-naturalwidth="800" data-naturalheight="600">`;

describe("the pictures a captured page shows of its own site", () => {
  it("names each one by the source the browser drew, with every address the page gives it", () => {
    const found = list(
      `<html><body><article>
        ${img('src="/media/plan.png" srcset="/media/plan.png 1x, /media/plan@2x.png 2x" data-currentsrc="https://wiki.example.org/media/plan@2x.png"')}
        ${img('src="https://wiki.example.org/media/wear.jpg"')}
      </article></body></html>`
    );
    expect(found).toEqual([
      {
        url: "https://wiki.example.org/media/plan@2x.png",
        aliases: ["https://wiki.example.org/media/plan.png"]
      },
      { url: "https://wiki.example.org/media/wear.jpg", aliases: [] }
    ]);
  });

  it("leaves out other sites, small or unfinished pictures, repeats and anything past the limit", () => {
    const found = list(
      `<html><body>
        ${img('src="https://cdn.example.net/chart.png"')}
        <img src="/media/icon.png" data-naturalwidth="32" data-naturalheight="32">
        ${img('src="/media/loading.png" data-complete="no"')}
        ${img('src="data:image/png;base64,iVBORw0KGgo="')}
        ${img('src="/media/plan.png"')}
        ${img('src="/media/plan.png"')}
        ${Array.from({ length: 40 }, (_, index) => img(`src="/media/${index}.png"`)).join("")}
      </body></html>`
    );
    expect(found[0]).toEqual({ url: "https://wiki.example.org/media/plan.png", aliases: [] });
    expect(found).toHaveLength(limits.maxPictures);
    expect(found.map((picture) => picture.url)).not.toContain("https://cdn.example.net/chart.png");
  });

  it("finds the pictures through the document's prototype, whatever the page shadows", () => {
    const found = list(`<html><body>${img('src="/media/plan.png"')}</body></html>`, {
      querySelectorAll: () => [],
      images: []
    });
    expect(found).toHaveLength(1);
  });
});

describe("one picture read with the browser's session", () => {
  const run = (address: string, answer: () => Response, override: Partial<PictureLimits> = {}) => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      answer()
    );
    vi.stubGlobal("location", { href: page, origin: new URL(page).origin });
    vi.stubGlobal("fetch", fetch);
    const injected = new Function(
      `return (${readPictureInPage.toString()})`
    )() as typeof readPictureInPage;
    return { fetch, result: injected(address, { ...limits, ...override }) };
  };
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it("asks as the page would, with its cookies and from the cache, and hands back base64", async () => {
    const { fetch, result } = run("https://wiki.example.org/media/plan.png", () =>
      Object.defineProperty(
        new Response(png, { headers: { "content-type": "image/png" } }),
        "url",
        { value: "https://wiki.example.org/media/plan.png" }
      )
    );
    expect(readPictureSchema.parse(await result)).toEqual({
      dataBase64: Buffer.from(png).toString("base64"),
      bytes: png.byteLength
    });
    expect(fetch.mock.calls[0]![1]).toMatchObject({
      credentials: "include",
      cache: "force-cache",
      redirect: "follow"
    });
  });

  it("reads nothing of another site, a refusal, a text answer, a redirect away or too many bytes", async () => {
    const at = (url: string, response: Response) =>
      Object.defineProperty(response, "url", { value: url });
    const own = "https://wiki.example.org/media/plan.png";
    expect(
      await run("https://cdn.example.net/plan.png", () => new Response(png)).result
    ).toBeNull();
    expect(await run(own, () => at(own, new Response(png, { status: 403 }))).result).toBeNull();
    expect(
      await run(own, () =>
        at(own, new Response("<html>login</html>", { headers: { "content-type": "text/html" } }))
      ).result
    ).toBeNull();
    expect(
      await run(own, () => at("https://elsewhere.example.net/plan.png", new Response(png))).result
    ).toBeNull();
    expect(
      await run(own, () => at(own, new Response(png)), { maxBytesPerPicture: 4 }).result
    ).toBeNull();
    const refused = run("https://cdn.example.net/plan.png", () => new Response(png));
    await refused.result;
    expect(refused.fetch).not.toHaveBeenCalled();
  });
});
