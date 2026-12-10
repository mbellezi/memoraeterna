// The pages the extension captures: served on an ephemeral 127.0.0.1 port, one process per spec.
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { crc32, deflateSync } from "node:zlib";

/** Markers that must reach the gateway (visible) or must never (secrets). */
export const markers = {
  visible: "VISIBLE-ARTICLE-TEXT",
  visibleSecond: "The keeper read the tide tables aloud to nobody in particular.",
  secrets: [
    "HIDDEN-CSRF-INPUT-7b21",
    "PASSWORD-VALUE-5c9d",
    "INPUT-VALUE-3e44",
    "TEXTAREA-SECRET-8a10",
    "INLINE-SCRIPT-TOKEN-9f3a",
    "CSRF-META-TOKEN-0123456789abcdef0123456789",
    "ONCLICK-MARKER",
    "COMMENT-MARKER",
    "NOSCRIPT-MARKER"
  ]
} as const;

const article = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>The Lighthouse Keeper's Almanac</title>
  <meta name="description" content="A short essay about tides.">
  <meta name="author" content="A. Writer">
  <meta name="csrf-token" content="CSRF-META-TOKEN-0123456789abcdef0123456789">
  <style>body { font: 16px sans-serif; } .secret { display: none; }</style>
  <script>window.__secret = "INLINE-SCRIPT-TOKEN-9f3a";</script>
</head>
<body>
  <main>
    <article>
      <h1>The Lighthouse Keeper's Almanac</h1>
      <p id="first">${markers.visible}: every evening ${markers.visibleSecond}</p>
      <p id="second">By midnight the lamp had turned four thousand times, and the sea kept its own counsel until morning.</p>
      <!-- COMMENT-MARKER -->
      <noscript>NOSCRIPT-MARKER</noscript>
      <form action="/login" method="post" autocomplete="off">
        <input type="hidden" name="csrf" value="HIDDEN-CSRF-INPUT-7b21">
        <input type="password" name="pw" value="PASSWORD-VALUE-5c9d">
        <input type="text" name="q" value="INPUT-VALUE-3e44">
        <textarea name="note">TEXTAREA-SECRET-8a10</textarea>
        <button type="button" onclick="alert('ONCLICK-MARKER')">Go</button>
      </form>
    </article>
  </main>
</body>
</html>`;

const frames = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Page with frames</title></head>
<body>
  <p id="top">Top paragraph, nothing selected here.</p>
  <iframe id="same" src="/frame-inner" width="500" height="120"></iframe>
</body></html>`;

const frameInner = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Inner</title></head>
<body><p id="inner">Inside the frame: a sentence that is selected for the capture.</p></body></html>`;

/** A frame the extension cannot script: a sandboxed one has an opaque origin. */
const sandboxed = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Page with a sandboxed frame</title></head>
<body>
  <p>Top paragraph, nothing selected here.</p>
  <iframe id="box" sandbox="allow-scripts" width="500" height="120"
    srcdoc="<p id='inner'>Sealed inside a sandboxed frame.</p>"></iframe>
</body></html>`;

const plain = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

/** An SVG document has no `body`: the extractor reads it as a page it cannot read safely. */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="10" y="30">An image, not a page</text></svg>`;

/** Selects the contents of an element, as a person dragging over it would; returns the selected text. */
export async function selectContents(
  target: { evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R> },
  selector: string
): Promise<string> {
  return target.evaluate((css: string) => {
    const element = document.querySelector(css);
    if (!element) throw new Error(`no ${css}`);
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return selection?.toString() ?? "";
  }, selector);
}

/** Selects a phrase inside an element's first text node. */
export async function selectPhrase(
  target: { evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R> },
  selector: string,
  phrase: string
): Promise<string> {
  return target.evaluate(
    (arg: { css: string; phrase: string }) => {
      const element = document.querySelector(arg.css);
      const node = element?.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) throw new Error(`no text in ${arg.css}`);
      const start = (node.textContent ?? "").indexOf(arg.phrase);
      if (start < 0) throw new Error(`no ${arg.phrase}`);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + arg.phrase.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return selection?.toString() ?? "";
    },
    { css: selector, phrase }
  );
}

/** A real PNG of one colour, so Chrome draws it at its size (F7: a page's pictures). */
export function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

/** A page with a picture only its session may read, an icon, and a picture of another site. */
const gallery = (elsewhere: string) =>
  plain(
    "A gallery behind a session",
    [
      "<article><h1>Drum brakes in the fleet</h1>",
      ...Array.from(
        { length: 5 },
        (_, index) =>
          `<p>Paragraph ${index}: how the fleet's drum brakes wear and when their shoes are changed.</p>`
      ),
      '<figure><img src="/media/private.png" alt="Wear by month"><figcaption>Wear.</figcaption></figure>',
      '<p><img src="/media/icon.png" alt="icon"> A note with an icon.</p>',
      `<figure><img src="${elsewhere}" alt="Elsewhere"><figcaption>Open.</figcaption></figure>`,
      "<p>The last paragraph closes the page with a word on the next inspection.</p></article>"
    ].join("\n")
  );

export class Fixtures {
  private server: Server | null = null;
  public port = 0;
  /**
   * The gallery's session (F7): set by `/gallery` as an HttpOnly cookie, which no script of the page
   * can read; `/media/private.png` answers only a request that carries it.
   */
  public readonly session = randomBytes(18).toString("hex");
  public readonly media = {
    private: solidPng(400, 300, [200, 40, 40]),
    icon: solidPng(32, 32, [40, 40, 200]),
    open: solidPng(420, 280, [40, 160, 40])
  };
  /** Every request for a gallery picture, and whether it carried the session. */
  public readonly mediaRequests: Array<{ path: string; withSession: boolean }> = [];
  /** The page's content type and body, by path (specs may add their own). */
  public readonly routes = new Map<string, { type: string; body: string }>([
    ["/article", { type: "text/html; charset=utf-8", body: article }],
    ["/article-again", { type: "text/html; charset=utf-8", body: article }],
    ["/frames", { type: "text/html; charset=utf-8", body: frames }],
    ["/frame-inner", { type: "text/html; charset=utf-8", body: frameInner }],
    ["/sandboxed", { type: "text/html; charset=utf-8", body: sandboxed }],
    ["/svg", { type: "image/svg+xml", body: svg }],
    [
      "/large",
      {
        type: "text/html; charset=utf-8",
        body: plain(
          "A very long page",
          Array.from(
            { length: 900 },
            (_, index) => `<p>Paragraph ${index}: ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`
          ).join("\n")
        )
      }
    ],
    [
      "/plain",
      {
        type: "text/html; charset=utf-8",
        body: plain("A plain page", "<p>Nothing to select until a test selects it.</p>")
      }
    ],
    [
      "/hang",
      {
        type: "text/html; charset=utf-8",
        body: plain(
          "A page whose capture never comes back",
          "<p>This capture is held by the desktop.</p>"
        )
      }
    ]
  ]);

  public async start(): Promise<void> {
    const server = createServer((request, response) => {
      const path = (request.url ?? "/").split("?")[0] ?? "/";
      if (path === "/gallery") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "set-cookie": `memora_fixture_session=${this.session}; HttpOnly; SameSite=Strict; Path=/`
        });
        response.end(gallery(`http://elsewhere.example:${this.port}/media/open.png`));
        return;
      }
      if (path.startsWith("/media/")) {
        const name = path.slice("/media/".length).replace(/\.png$/u, "") as keyof Fixtures["media"];
        const withSession = (request.headers.cookie ?? "").includes(
          `memora_fixture_session=${this.session}`
        );
        this.mediaRequests.push({ path, withSession });
        if (!(name in this.media) || (name === "private" && !withSession)) {
          response.writeHead(403, { "content-type": "text/plain" }).end("forbidden");
          return;
        }
        response.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
        response.end(this.media[name]);
        return;
      }
      const route = this.routes.get(path);
      if (!route) {
        // A video page, whatever its path: the same markup (the host name carries the YouTube shape).
        if ((request.url ?? "").startsWith("/watch")) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          response.end(plain("A video - YouTube", "<p>A video page.</p>"));
          return;
        }
        response.writeHead(404, { "content-type": "text/plain" }).end("not found");
        return;
      }
      response.writeHead(200, { "content-type": route.type });
      response.end(route.body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.server = server;
    this.port = (server.address() as { port: number }).port;
    // A page whose frame is on another host (`localhost`) than the extension's one permission.
    this.routes.set("/xframe", {
      type: "text/html; charset=utf-8",
      body: frames.replace('src="/frame-inner"', `src="http://localhost:${this.port}/frame-inner"`)
    });
  }

  public url(path: string, host = "127.0.0.1"): string {
    return `http://${host}:${this.port}${path}`;
  }

  public async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server)
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
  }
}
