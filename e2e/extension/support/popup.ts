import type { Locale } from "./browser.ts";
import { Cdp, CdpPage } from "./cdp.ts";
import { words } from "./messages.ts";

/** What the popup's page shows, read from its DOM (the words are the person's). */
export interface PopupView {
  /** The layout the popup chose: loading, pairing, connected or blocked. */
  layout: string;
  /** The status line under the title: its words, tone and glyph; null when it is not shown. */
  chip: { text: string; tone: string; glyph: string } | null;
  /** The pairing form is shown. */
  pairing: boolean;
  /** The first-run sentence is shown. */
  intro: boolean;
  /** The two capture buttons are shown (enabled or disabled). */
  capture: boolean;
  /** The two capture buttons are shown and disabled (the browser's `disabled`, not only a look). */
  actionsDisabled: boolean;
  /** "Tentar de novo" is shown. */
  retry: boolean;
  /** "Usar outro código" (the "cannot work now" layout's exit) is shown. */
  useOtherCode: boolean;
  /** "Voltar" (the pairing layout opened from the "cannot work now" one) is shown. */
  back: boolean;
  /** The footer's "Desconectar" button is shown. */
  disconnect: boolean;
  /** The footer shows its question instead of the button. */
  confirming: boolean;
  /** What a running task, the slow notice or the success box says. */
  status: string;
  /** The result box's variant when it is shown: success (saved) or info (already there). */
  successVariant: string;
  /** What the error box says (empty when none is shown) and where it sits (its container's id). */
  alert: string;
  alertPlace: string;
  notices: string[];
  link: { href: string; text: string } | null;
  /** A task runs: its progress line is shown. */
  busy: boolean;
  advancedOpen: boolean;
  learnMoreOpen: boolean;
  /** The one line under the buttons. */
  note: string;
  codeInputType: string;
  /** The popup's body size: the window is as large as this (Chrome caps it at 800 x 600). */
  width: number;
  height: number;
}

const viewScript = `(() => {
  const $ = (id) => document.getElementById(id);
  const shown = (id) => { const el = $(id); return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); };
  const root = document.body.getBoundingClientRect();
  const busy = shown("progress") || shown("connecting");
  let status = "";
  if (shown("progress")) status = shown("slowBox") ? $("slow").textContent : $("progressText").textContent;
  else if (shown("connecting")) status = $("connectingText").textContent;
  else if (shown("successBox")) status = $("status").textContent;
  return {
    layout: $("app").dataset.layout,
    chip: shown("connection") ? { text: $("connectionText").textContent, tone: $("connection").dataset.tone, glyph: $("connectionGlyph").getAttribute("href").replace("#glyph-", "") } : null,
    pairing: shown("pairing"),
    intro: shown("intro"),
    capture: shown("actions"),
    actionsDisabled: shown("actions") && $("capturePage").disabled && $("captureSelection").disabled,
    retry: shown("retry"),
    useOtherCode: shown("useOtherCode"),
    back: shown("back"),
    successVariant: shown("successBox") ? $("successBox").dataset.variant : "",
    disconnect: shown("disconnect"),
    confirming: shown("confirmBox"),
    status,
    alert: shown("alertBox") ? $("alert").textContent : "",
    alertPlace: $("alertBox").parentElement.id,
    notices: shown("noticesBox") ? [...$("notices").children].map((item) => item.textContent) : [],
    link: shown("open") ? { href: $("open").href, text: $("open").textContent } : null,
    busy,
    advancedOpen: $("advanced").open,
    learnMoreOpen: $("learnMore").open,
    note: shown("sendNote") ? $("sendNote").textContent : "",
    codeInputType: $("code").type,
    width: Math.ceil(root.width),
    height: Math.ceil(root.height)
  };
})()`;

/**
 * Counts every change of a progress line's visibility, so a task that began and ended between two polls
 * is still seen as having run. Installed once per page; returns the count.
 */
const watchScript = `(() => {
  if (!window.__tasks) {
    window.__tasks = { n: 0 };
    for (const id of ["progress", "connecting"])
      new MutationObserver((records) => { window.__tasks.n += records.length; })
        .observe(document.getElementById(id), { attributes: true, attributeFilter: ["hidden"] });
  }
  return window.__tasks.n;
})()`;

/** A screenshot that could not be taken honestly is an error; this many retakes are made first. */
const maxRetakes = 12;

export interface PopupShot {
  png: Buffer;
  width: number;
  height: number;
  contentHeight: number;
  /** How many times the picture was taken (more than one: a stale surface was thrown away). */
  attempts: number;
}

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
   * The popup after it has OPENED: the popup says so itself (`#app[data-opened]`, set when its saved
   * pairing was read and, for a paired one, the `/health` check and the one confirmation were
   * answered), and its view then holds still for a moment.
   */
  public async settled(): Promise<PopupView> {
    const until = Date.now() + 30_000;
    while (
      !(await this.page.evaluate<boolean>(
        `document.getElementById("app").dataset.opened === "true"`
      ))
    ) {
      if (Date.now() > until) throw new Error("The popup never finished opening");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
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
    return this.task(() => this.page.click("#connect"));
  }

  public capturePage(): Promise<PopupView> {
    return this.task(() => this.page.click("#capturePage"));
  }

  public captureSelection(): Promise<PopupView> {
    return this.task(() => this.page.click("#captureSelection"));
  }

  /** Starts a capture without waiting for its end (for the "working" states). */
  public async startCapture(mode: "page" | "selection"): Promise<void> {
    await this.page.click(mode === "page" ? "#capturePage" : "#captureSelection");
  }

  /** "Usar outro código" (the "cannot work now" layout's exit): the pairing layout opens. */
  public async useAnotherCode(): Promise<PopupView> {
    await this.page.click("#useOtherCode");
    return this.waitFor((view) => view.layout === "pairing");
  }

  /** "Voltar": back to the layout the person came from. */
  public async back(): Promise<PopupView> {
    await this.page.click("#back");
    return this.waitFor((view) => view.layout !== "pairing");
  }

  /** "Desconectar", then its inline confirmation: returns when the disconnection is over. */
  public async disconnect(): Promise<PopupView> {
    await this.askDisconnect();
    return this.task(() => this.page.click("#confirmDisconnect"));
  }

  /** Presses "Desconectar": the footer asks first, nothing is forgotten yet. */
  public async askDisconnect(): Promise<PopupView> {
    await this.page.click("#disconnect");
    return this.waitFor((view) => view.confirming);
  }

  public async cancelDisconnect(): Promise<PopupView> {
    await this.page.click("#cancelDisconnect");
    return this.waitFor((view) => !view.confirming);
  }

  /** "Tentar de novo": returns when its check is over (the button is enabled again). */
  public async retryCheck(): Promise<PopupView> {
    await this.page.click("#retry");
    await this.page.evaluate(`new Promise((resolve) => setTimeout(resolve, 50))`);
    return this.waitFor(
      (view) => !view.retry || !view.chip || view.chip.glyph !== "dot" || view.layout !== "blocked",
      30_000
    );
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

  /**
   * A click that starts a task, and the wait for the task's OWN end: the popup's progress line was seen
   * (a watcher counts its changes, so a task that is over between two polls still counts) and is gone.
   */
  private async task(click: () => Promise<void>, timeoutMs = 150_000): Promise<PopupView> {
    const before = await this.page.evaluate<number>(watchScript);
    await click();
    const until = Date.now() + timeoutMs;
    for (;;) {
      const seen = await this.page.evaluate<number>(watchScript);
      const view = await this.view();
      if (seen > before && !view.busy) return view;
      if (Date.now() > until)
        throw new Error(`The popup's task never ended; it shows ${JSON.stringify(view)}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /**
   * The popup as the person sees it. A popup window follows its content's height a moment late and
   * Chrome caps it at 600 px, so the shot waits for the window to be as tall as the content (or 600)
   * and takes what the window shows; `height` is that, `contentHeight` the body's own. A window that
   * never reaches its height, or a picture that still repeats its top after every retake, is an ERROR
   * (a shot that cannot be trusted is not taken); `attempts` says how many pictures were taken.
   */
  public async screenshot(scale = 2): Promise<PopupShot> {
    await this.page.evaluate(`window.scrollTo(0, 0)`);
    let view = await this.view();
    let window = await this.page.evaluate<number>(`innerHeight`);
    for (let attempt = 0; window < Math.min(view.height, 600) - 3; attempt += 1) {
      if (attempt >= 30)
        throw new Error(
          `The popup window never reached its content's height (window ${window}px, content ${view.height}px)`
        );
      await new Promise((resolve) => setTimeout(resolve, 100));
      view = await this.view();
      window = await this.page.evaluate<number>(`innerHeight`);
    }
    // The window has its size, but its surface may still be a stale, shorter one for a while: the shot
    // then repeats the top of the page where the surface ends. A shot with that repeat is thrown away
    // and taken again after a repaint (the check is `repeatsItsTop`).
    const height = Math.min(Math.max(view.height, 1), window);
    for (let attempt = 1; attempt <= maxRetakes; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (attempt > 2 && attempt % 2 === 1) await this.repaint();
      const png = await this.page.screenshot(view.width, height, scale);
      if (!(await this.repeatsItsTop(png)))
        return { png, width: view.width, height, contentHeight: view.height, attempts: attempt };
    }
    throw new Error(
      `No trustworthy popup picture after ${maxRetakes} retakes: every one repeated its top or was cut at its bottom edge`
    );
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
