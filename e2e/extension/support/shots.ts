import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

import type { Locale } from "./browser.ts";
import type { PopupView } from "./popup.ts";
import { cachedChrome, screenshotsDir } from "./run.ts";

export type Theme = "dark" | "light";
export const themes: Theme[] = ["dark", "light"];

export interface Shot {
  locale: Locale;
  theme: Theme;
  state: string;
  file: string;
  /** The popup's size in CSS pixels (the PNG is twice as large). */
  width: number;
  height: number;
  /** The body's own height: more than `height` when Chrome's 600 px cap cuts the window. */
  contentHeight: number;
  /** What the popup said. */
  shows: {
    chip: string | null;
    status: string;
    alert: string;
    notices: string[];
    link: string | null;
  };
}

/** Writes the popup PNGs of one run: `<dir>/<locale>-<theme>/<state>.png`, plus an index and contact sheets. */
export class Shots {
  public readonly dir: string;
  public readonly all: Shot[] = [];

  public constructor(dir = screenshotsDir()) {
    this.dir = dir;
  }

  public write(
    locale: Locale,
    theme: Theme,
    state: string,
    shot: { png: Buffer; width: number; height: number; contentHeight: number },
    view: PopupView
  ): Shot {
    const folder = join(this.dir, `${locale}-${theme}`);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${state}.png`);
    writeFileSync(file, shot.png);
    const entry: Shot = {
      locale,
      theme,
      state,
      file,
      width: shot.width,
      height: shot.height,
      contentHeight: shot.contentHeight,
      shows: {
        chip: view.chip?.text ?? null,
        status: view.status,
        alert: view.alert,
        notices: view.notices,
        link: view.link?.text ?? null
      }
    };
    this.all.push(entry);
    return entry;
  }

  /** `index.json` (what every state shows and its size) and one contact sheet per locale and theme. */
  public async finish(): Promise<void> {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "index.json"), `${JSON.stringify(this.all, null, 2)}\n`);
    // The same cached Chrome for Testing (the new headless mode), no extension: only to lay the PNGs out.
    const browser = await chromium.launch({
      executablePath: cachedChrome,
      headless: false,
      args: ["--headless=new"]
    });
    try {
      for (const locale of new Set(this.all.map((shot) => shot.locale)))
        for (const theme of themes) {
          const shots = this.all.filter((shot) => shot.locale === locale && shot.theme === theme);
          if (shots.length > 0)
            await contactSheet(browser, join(this.dir, `${locale}-${theme}`), shots, theme);
        }
    } finally {
      await browser.close();
    }
  }
}

/** All the popups of one locale and theme on one page, each with its name, for a quick look. */
async function contactSheet(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  folder: string,
  shots: Shot[],
  theme: Theme
): Promise<void> {
  const cells = shots
    .map(
      (shot) =>
        `<figure><img src="${pathToFileURL(shot.file).href}" width="${shot.width}" height="${shot.height}"><figcaption>${shot.state} · ${shot.width}×${shot.height}</figcaption></figure>`
    )
    .join("");
  const page = await browser.newPage({ viewport: { width: 1800, height: 800 } });
  try {
    // A file next to the PNGs (a page set from a string cannot load local images).
    const sheet = join(folder, "_contact-sheet.html");
    writeFileSync(
      sheet,
      `<!doctype html><html><body style="margin:0;padding:20px;background:${theme === "dark" ? "#05080c" : "#c9d1da"};font:12px ui-monospace,monospace;color:${theme === "dark" ? "#9daabd" : "#263140"}">
      <div style="display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start">${cells.replaceAll("<figure>", '<figure style="margin:0">').replaceAll("<figcaption>", '<figcaption style="margin-top:6px">')}</div></body></html>`
    );
    await page.goto(pathToFileURL(sheet).href);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await page.screenshot({ path: join(folder, "_contact-sheet.png"), fullPage: true });
  } finally {
    await page.close();
  }
}
