/* eslint-disable @typescript-eslint/no-require-imports -- Electron loads this file as CommonJS */
"use strict";
// The Atlas prototype's bare Electron (F6 T228): no Memora process, no database, no model, no
// network, a temporary userData, and no window ever shown. `run.ts` starts it with a plan file:
//  - mode "capture": each SVG is put in a page with the bundled fonts and written to PNG at device
//    ratio 2 (offscreen rendering, software raster, as the screens tool does), plus 2× crops of the
//    map's four quarters;
//  - mode "bench" (bar 5 b): a hidden window draws the level-1 scene on a 1440 × 900 canvas at ratio
//    2 for 65 frames per zoom step, reading one pixel back per frame, and writes the frame times.
const { app, BrowserWindow, session } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");
const { join, dirname } = require("node:path");
const { pathToFileURL } = require("node:url");

const plan = JSON.parse(readFileSync(process.argv[process.argv.length - 1], "utf8"));
app.setPath("userData", plan.userData);
if (plan.mode === "capture") app.disableHardwareAcceleration();

function fontLinks() {
  return plan.fontsCss
    .map((p) => `<link rel="stylesheet" href="${pathToFileURL(p).href}">`)
    .join("");
}

function blockNetwork() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !/^(file|data|blob|devtools):/u.test(details.url) });
  });
}

async function capture() {
  const win = new BrowserWindow({
    show: false,
    x: 0,
    y: 0,
    width: 2880,
    height: 1800,
    useContentSize: true,
    focusable: false,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true
    }
  });
  for (const job of plan.jobs) {
    const svg = readFileSync(job.svg, "utf8");
    const html = join(dirname(job.svg), `${job.svg.split("/").pop()}.html`);
    writeFileSync(
      html,
      `<!doctype html><html><head><meta charset="utf-8">${fontLinks()}` +
        `<style>html,body{margin:0;padding:0;overflow:hidden}body{zoom:2;width:1440px;height:900px}</style>` +
        `</head><body>${svg}</body></html>`
    );
    await win.loadFile(html);
    await win.webContents.executeJavaScript(
      "document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))"
    );
    await new Promise((r) => setTimeout(r, 300));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: 2880, height: 1800 });
    writeFileSync(job.png, image.toPNG());
    if (job.crops) {
      // Quarters of the map box (x 128-960, y 212-864) at the same ratio.
      const quarters = [
        ["nw", 128, 212],
        ["ne", 544, 212],
        ["sw", 128, 538],
        ["se", 544, 538]
      ];
      for (const [label, x, y] of quarters) {
        const crop = await win.webContents.capturePage({
          x: x * 2,
          y: y * 2,
          width: 416 * 2,
          height: 326 * 2
        });
        writeFileSync(job.png.replace(/\.png$/u, `.${label}.png`), crop.toPNG());
      }
    }
    console.info(`[atlas-f6] wrote ${job.png}`);
  }
  win.destroy();
}

async function bench() {
  const win = new BrowserWindow({
    show: false,
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    useContentSize: true,
    focusable: false,
    paintWhenInitiallyHidden: true,
    webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true }
  });
  const sceneJs = join(dirname(plan.out), "bench-scene.js");
  writeFileSync(sceneJs, `window.SCENE = ${readFileSync(plan.scene, "utf8")};`);
  const html = join(dirname(plan.out), "bench.html");
  writeFileSync(
    html,
    `<!doctype html><html><head><meta charset="utf-8">${fontLinks()}` +
      `<style>html,body{margin:0;background:#171e28}</style></head><body>` +
      `<canvas id="c" width="2880" height="1800" style="width:1440px;height:900px"></canvas>` +
      `<script src="${pathToFileURL(sceneJs).href}"></script>` +
      `<script>${readFileSync(join(__dirname, "bench-page.js"), "utf8")}</script></body></html>`
  );
  await win.loadFile(html);
  const result = await win.webContents.executeJavaScript(
    `window.runBench(${JSON.stringify(plan.benchMode ?? "readback")})`
  );
  result.gpu = app.getGPUFeatureStatus();
  result.electron = process.versions.electron;
  writeFileSync(plan.out, JSON.stringify(result, null, 2));
  console.info(
    `[atlas-f6] frames: ${JSON.stringify(result.steps.map((s) => ({ zoom: s.zoom, p95: s.p95 })))}`
  );
  win.destroy();
}

app.whenReady().then(async () => {
  blockNetwork();
  try {
    if (plan.mode === "capture") await capture();
    else await bench();
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
app.on("window-all-closed", () => {});
