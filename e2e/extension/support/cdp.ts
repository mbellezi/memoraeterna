// A minimal Chrome DevTools Protocol client, for the one thing Playwright cannot reach: the toolbar
// popup that `chrome.action.openPopup()` opens. Playwright does not list that page, but Chrome
// serves it as a normal `page` target on the same debugging port, so it is attached to here and
// driven with real input events (mouse, keys, text) and `Page.captureScreenshot`.
import { readFileSync } from "node:fs";

import WebSocket from "ws";

interface Reply {
  id: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

/** A call that gets no reply in this long is rejected (a stuck browser must not hang the run). */
export const cdpReplyTimeoutMs = 15_000;

export class Cdp {
  private nextId = 0;
  private readonly pending = new Map<number, (reply: Reply) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.on("message", (data: WebSocket.RawData) => {
      const reply = JSON.parse(data.toString()) as Reply;
      const resolve = this.pending.get(reply.id);
      if (resolve) {
        this.pending.delete(reply.id);
        resolve(reply);
      }
    });
  }

  /** Connects to the browser whose profile folder holds `DevToolsActivePort`. */
  public static async connect(userDataDir: string): Promise<Cdp> {
    const file = `${userDataDir}/DevToolsActivePort`;
    let lines: string[] = [];
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        lines = readFileSync(file, "utf8").trim().split("\n");
        if (lines.length >= 2) break;
      } catch {
        /* not written yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (lines.length < 2) throw new Error(`No DevToolsActivePort in ${userDataDir}`);
    const socket = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    return new Cdp(socket);
  }

  public send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = (this.nextId += 1);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: no reply from the browser in ${cdpReplyTimeoutMs} ms`));
      }, cdpReplyTimeoutMs);
      this.pending.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.error) reject(new Error(`${method}: ${reply.error.message}`));
        else resolve((reply.result ?? {}) as T);
      });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  public async targets(): Promise<Array<{ targetId: string; type: string; url: string }>> {
    const { targetInfos } = await this.send<{
      targetInfos: Array<{ targetId: string; type: string; url: string }>;
    }>("Target.getTargets");
    return targetInfos;
  }

  public close(): void {
    this.socket.close();
  }
}

/** One attached page target. */
export class CdpPage {
  public constructor(
    private readonly cdp: Cdp,
    public readonly sessionId: string,
    public readonly targetId: string
  ) {}

  public static async attach(cdp: Cdp, targetId: string): Promise<CdpPage> {
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true
    });
    const page = new CdpPage(cdp, sessionId, targetId);
    // The popup has no OS focus in a headless run: pretend it has, so `:focus-visible` rings paint.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }

  public send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    return this.cdp.send<T>(method, params, this.sessionId);
  }

  /** Evaluates an expression in the page (a promise is awaited) and returns its JSON value. */
  public async evaluate<T>(expression: string): Promise<T> {
    const reply = await this.send<{
      result: { value?: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails)
      throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value as T;
  }

  /** A real mouse click at the centre of the element. */
  public async click(selector: string): Promise<void> {
    const [x, y] = await this.evaluate<[number, number]>(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("no ${selector}"); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`
    );
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1
    });
  }

  /**
   * Focuses the field with a click, selects what it holds (so the text REPLACES it, as when a person
   * selects all and pastes) and inserts the text as typing would (one event).
   */
  public async fill(selector: string, text: string): Promise<void> {
    await this.click(selector);
    await this.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
    await this.send("Input.insertText", { text });
  }

  public async press(
    key: "Tab" | "Enter" | "Space",
    options: { shift?: boolean } = {}
  ): Promise<void> {
    const codes = { Tab: 9, Enter: 13, Space: 32 } as const;
    const text = key === "Enter" ? "\r" : key === "Space" ? " " : undefined;
    const base = {
      key: key === "Space" ? " " : key,
      code: key === "Space" ? "Space" : key,
      windowsVirtualKeyCode: codes[key],
      modifiers: options.shift ? 8 : 0
    };
    await this.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      ...base,
      ...(text ? { text } : {})
    });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  public async colorScheme(scheme: "dark" | "light"): Promise<void> {
    await this.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }]
    });
  }

  /**
   * The page as it is, from its top-left corner, `width` x `height` CSS pixels (inside the viewport),
   * `scale` device pixels each.
   */
  public async screenshot(width: number, height: number, scale: number): Promise<Buffer> {
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      // Beyond the viewport: the page is laid out and drawn afresh for the clip, not read from the
      // last frame the window presented.
      clip: { x: 0, y: 0, width, height, scale }
    });
    return Buffer.from(data, "base64");
  }

  public async close(): Promise<void> {
    await this.cdp.send("Target.closeTarget", { targetId: this.targetId }).catch(() => undefined);
  }
}
