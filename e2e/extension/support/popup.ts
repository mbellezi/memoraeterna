import type { Locale } from "./browser.ts";
import { Cdp, CdpPage } from "./cdp.ts";
import { words } from "./messages.ts";

/** What the popup's page shows, read from its DOM (the words are the person's). */
export interface PopupView {
  chip: { text: string; tone: string } | null;
  pairing: boolean;
  capture: boolean;
  disconnect: boolean;
  status: string;
  alert: string;
  notices: string[];
  link: { href: string; text: string } | null;
  busy: boolean;
  advancedOpen: boolean;
  codeInputType: string;
  /** The popup's body size: the window is as large as this (Chrome caps it at 800 x 600). */
  width: number;
  height: number;
}

const viewScript = `(() => {
  const $ = (id) => document.getElementById(id);
  const root = document.body.getBoundingClientRect();
  return {
    chip: $("connection").hidden ? null : { text: $("connection").textContent, tone: $("connection").dataset.tone },
    pairing: !$("pairing").hidden,
    capture: !$("capture").hidden,
    disconnect: !$("disconnectBox").hidden,
    status: $("status").textContent,
    alert: $("alert").textContent,
    notices: [...$("notices").children].map((item) => item.textContent),
    link: $("open").hidden ? null : { href: $("open").href, text: $("open").textContent },
    busy: $("capturePage").disabled,
    advancedOpen: $("advanced").open,
    codeInputType: $("code").type,
    width: Math.ceil(root.width),
    height: Math.ceil(root.height)
  };
})()`;

export class Popup {
  private constructor(
    private readonly page: CdpPage,
    public readonly locale: Locale
  ) {}

  public static async attach(cdp: Cdp, targetId: string, locale: Locale): Promise<Popup> {
    const popup = new Popup(await CdpPage.attach(cdp, targetId), locale);
    await popup.page.colorScheme("dark");
    return popup;
  }

  /** The product's words for a key, in this popup's language. */
  public words(key: string, ...substitutions: string[]): string {
    return words(this.locale, key, ...substitutions);
  }

  public view(): Promise<PopupView> {
    return this.page.evaluate<PopupView>(viewScript);
  }

  /** The language the page itself resolved (`chrome.i18n.getUILanguage()`). */
  public uiLanguage(): Promise<string> {
    return this.page.evaluate<string>(`chrome.i18n.getUILanguage()`);
  }

  private scheme: "dark" | "light" = "dark";

  /** Emulates the browser's colour scheme (the popup follows `prefers-color-scheme`). */
  public async colorScheme(scheme: "dark" | "light"): Promise<void> {
    this.scheme = scheme;
    await this.page.colorScheme(scheme);
  }

  /**
   * A popup window that was resized keeps drawing stale pixels (a repeat of its top) in the new area
   * until something repaints all of it; a change of colour scheme does, so the opposite scheme is
   * applied and the wanted one put back.
   */
  private async repaint(): Promise<void> {
    await this.page.colorScheme(this.scheme === "dark" ? "light" : "dark");
    await new Promise((resolve) => setTimeout(resolve, 200));
    await this.page.colorScheme(this.scheme);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  /** Polls the view until `done` is true; the last view is in the error when it never is. */
  public async waitFor(done: (view: PopupView) => boolean, timeoutMs = 15_000): Promise<PopupView> {
    const until = Date.now() + timeoutMs;
    let view = await this.view();
    while (!done(view)) {
      if (Date.now() > until)
        throw new Error(`The popup never reached the state; it shows ${JSON.stringify(view)}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      view = await this.view();
    }
    return view;
  }

  /**
   * The popup after it has loaded: its saved pairing read and, when paired, the `/health` and session
   * check answered (the chip no longer says "Checking…"), and the view unchanged for a moment.
   */
  public async settled(): Promise<PopupView> {
    const checking = this.words("stateChecking");
    await this.waitFor((view) => (view.pairing || view.capture) && view.chip?.text !== checking);
    let previous = JSON.stringify(await this.view());
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const current = JSON.stringify(await this.view());
      if (current === previous) break;
      previous = current;
    }
    return this.view();
  }

  /** Pastes a connection code into the code field and presses "Connect"; returns after the answer. */
  public async connectWithCode(code: string): Promise<PopupView> {
    await this.page.fill("#code", code);
    await this.page.click("#connect");
    return this.afterTask();
  }

  public async capturePage(): Promise<PopupView> {
    await this.page.click("#capturePage");
    return this.afterTask();
  }

  public async captureSelection(): Promise<PopupView> {
    await this.page.click("#captureSelection");
    return this.afterTask();
  }

  /** Starts a capture without waiting for its end (for the "working" states). */
  public async startCapture(mode: "page" | "selection"): Promise<void> {
    await this.page.click(mode === "page" ? "#capturePage" : "#captureSelection");
  }

  public async disconnect(): Promise<PopupView> {
    await this.page.click("#disconnect");
    return this.afterTask();
  }

  public click(selector: string): Promise<void> {
    return this.page.click(selector);
  }

  public fill(selector: string, text: string): Promise<void> {
    return this.page.fill(selector, text);
  }

  public press(key: "Tab" | "Enter" | "Space", options: { shift?: boolean } = {}): Promise<void> {
    return this.page.press(key, options);
  }

  public evaluate<T>(expression: string): Promise<T> {
    return this.page.evaluate<T>(expression);
  }

  /** After a click: the controller has started its task and finished it (nothing "working" is shown). */
  private async afterTask(): Promise<PopupView> {
    // `busy` is set while the task runs; the task may already be over by the first look.
    await new Promise((resolve) => setTimeout(resolve, 150));
    return this.waitFor((view) => !view.busy, 150_000);
  }

  /**
   * The popup as the person sees it. A popup window follows its content's height a moment late and
   * Chrome caps it at 600 px, so the shot waits for the window to be as tall as the content (or 600)
   * and takes what the window shows; `height` is that, `contentHeight` the body's own.
   */
  public async screenshot(
    scale = 2
  ): Promise<{ png: Buffer; width: number; height: number; contentHeight: number }> {
    await this.page.evaluate(`window.scrollTo(0, 0)`);
    let view = await this.view();
    let window = await this.page.evaluate<number>(`innerHeight`);
    for (let attempt = 0; attempt < 30 && window < Math.min(view.height, 600) - 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      view = await this.view();
      window = await this.page.evaluate<number>(`innerHeight`);
    }
    // The window has its size, but its surface may still be a stale, shorter one for a while: the shot
    // then repeats the top of the page where the surface ends. A shot with that repeat is thrown away
    // and taken again after a repaint (the check is `repeatsItsTop`).
    const height = Math.min(Math.max(view.height, 1), window);
    let png: Buffer | null = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (attempt > 0 && attempt % 2 === 0) await this.repaint();
      png = await this.page.screenshot(view.width, height, scale);
      if (!(await this.repeatsItsTop(png))) break;
    }
    if (png === null) throw new Error("no popup shot was taken");
    return { png, width: view.width, height, contentHeight: view.height };
  }

  /**
   * Whether the picture shows the page's title row a second time further down, or text cut at its bottom
   * edge, which no popup does (a popup ends in its padding): the decoded PNG is read on a canvas inside
   * the popup page itself.
   */
  private async repeatsItsTop(png: Buffer): Promise<boolean> {
    return this.page.evaluate<boolean>(`(async () => {
      const image = new Image();
      image.src = "data:image/png;base64,${png.toString("base64")}";
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const W = image.width, H = image.height;
      const data = context.getImageData(0, 0, W, H).data;
      // The title's glyph rows (24 px of picture) hold ink; a repeat is looked for from a third of the way down.
      const top = 38, rows = 24;
      let ink = 0;
      for (let y = top; y < top + rows; y += 1)
        for (let x = 0; x < W; x += 1) {
          const at = (y * W + x) * 4, base = (5 * W + x) * 4;
          if (Math.abs(data[at] - data[base]) + Math.abs(data[at + 1] - data[base + 1]) + Math.abs(data[at + 2] - data[base + 2]) > 60) ink += 1;
        }
      // A popup ends in its own padding: ink in the last rows is text cut by a stale, shorter surface.
      for (let y = H - 6; y < H; y += 1)
        for (let x = 0; x < W; x += 1) {
          const at = (y * W + x) * 4, base = (5 * W + x) * 4;
          if (Math.abs(data[at] - data[base]) + Math.abs(data[at + 1] - data[base + 1]) + Math.abs(data[at + 2] - data[base + 2]) > 60) return true;
        }
      if (ink < 100) return false;
      for (let shift = Math.floor(H * 0.3); shift + top + rows <= H; shift += 1) {
        let wrong = 0;
        for (let y = top; y < top + rows && wrong < 40; y += 3)
          for (let x = 0; x < W; x += 2) {
            const a = (y * W + x) * 4, b = ((y + shift) * W + x) * 4;
            if (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) > 30) wrong += 1;
          }
        if (wrong < 40) return true;
      }
      return false;
    })()`);
  }

  public close(): Promise<void> {
    return this.page.close();
  }
}
