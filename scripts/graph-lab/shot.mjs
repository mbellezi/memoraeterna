// The living graph's capture script: a hidden Electron window (offscreen, never shown, no dock
// icon, never focused) serves the lab through Vite, runs a list of steps and writes PNGs and a JSON
// of measurements to `.cache/f7/graph-lab/<out>/`.
//
//   npx electron scripts/graph-lab/shot.mjs --fixture medium --mode flat --theme dark \
//     --size 1440x900 --steps "wait:rest;shot:rest;select:hub;wait:400;shot:selected" --out name
//
// Steps (separated by ";"):
//   wait:rest | wait:<ms>            the layout at rest and every fade done | a pause
//   shot:<name>                      a PNG of the scene (WebGL and names), device scale 2
//   select:hub|deep|<index>|none     choose a note (fly:… also frames it); deep: near the ball's middle
//   hover:hub|loose|<index>          the pointer rests on a note (real input events); loose: the
//                                    first note without a place
//   pointer:<x>,<y>                  the pointer moves to a point (CSS px)
//   clear                            no note chosen, no area focused
//   fit                              the whole picture framed again (as the lens's "Enquadrar")
//   focus:<area>|none   hint:<area>|none
//   mode:flat|globe   theme:dark|light   names:on|off   reheat
//   filter:suggested=0|orphans=0|…   the lab's filter
//   zoom:<ratio>[,<ms>]              the camera at ratio × the fitted distance (1 fits), eased
//   wheel:<notches>[,<ms>]           real wheel notches at the pointer, + in, − out, ms apart
//   orbit:<azimuth>,<polar>,<ms>     turns the globe by radians over ms
//   press:hub|<index>|<x>,<y>        the left button goes down there
//   move:<dx>,<dy>,<ms>              the pressed pointer travels, one event per frame
//   release                          the button comes up
//   drag:hub|<index>,<dx>,<dy>,<ms>  press, move, release
//   pan:<x>,<y>,<dx>,<dy>,<ms>       Shift held: press at x,y (empty canvas), travel, release
//   ball                             the ball's centre on screen and its radius (px) to the report
//   fill                             how the body fills the free area (`probe.fill`) to the report
//   frames:<n>                       draws n frames (moving or not) and records their times
//   gpu:on|off                       time each frame to the end of the GPU's work
//   eval:<expression>                its value goes to the report (debugging)
//   depth:1|2   spotlight:none   visible:<min degree>|none   display:<key>=<value|on|off>
//   spotlight:<n>[,frame]            a spotlight of n notes spread over the library (framed)
//   spotarea:<area>,<n>[,frame]      a spotlight of a ramo's n best-connected notes (framed)
//   spotpair:<a>,<b>                 the notes bridging two ramos, framed (the lens's pair)
//   hidearea:<area>|none             every note of a ramo filtered out (filter.visible)
//   insets:<top>,<right>,<bottom>,<left>   the bands the host reserves (setInsets)
//   check                            the owner's acceptance check (notes visible, names at mid/near)
//   fling:<dx>,<dy>,<ms>             the pressed pointer travels at an even speed (a flick: no slowing)
//   landing[:<max px>]               once at rest, how far the last pressed note lies from the pointer
//                                    (over <max px>, the run fails)
// A run of two shots or more also writes `sheet.png`, every shot three across.
// Every console line is kept; a WebGL error or warning (`GL_INVALID…`, a driver message, a lost
// context) goes to `report.glErrors` and fails the run (exit code 1): the scene must stay clean.
// Every step that animates (zoom, orbit, move, frames, wait:<ms>) records frame times.
import { app, BrowserWindow } from "electron";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, "../..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const fixture = option("fixture", "tiny");
const mode = option("mode", "flat");
const theme = option("theme", "dark");
const layout = option("layout", "worker");
const [width, height] = option("size", "1440x900").split("x").map(Number);
const steps = option("steps", "wait:rest;shot:rest")
  .split(";")
  .map((step) => step.trim())
  .filter(Boolean);
const out = join(repository, ".cache/f7/graph-lab", option("out", `${fixture}-${mode}-${theme}`));
const extra = option("query", "");

app.setPath("userData", mkdtempSync(join(tmpdir(), "memora-graph-lab-")));

let consoleLines = [];
/** The first note without a place (cluster -1): `hover:loose`, `press:loose`, `drag:loose,…`. */
const looseNote = "window.__lab.data.nodes.findIndex((node) => node.cluster < 0)";
/** A console line that is a WebGL error or warning (Chromium forwards them to the page's console). */
const glProblem =
  /GL_INVALID|GL_OUT_OF_MEMORY|GL Driver Message|WebGL: |\[\.WebGL-|CONTEXT_LOST|context lost/iu;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function summarise(times) {
  if (times.length === 0) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const mean = times.reduce((sum, value) => sum + value, 0) / times.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
  return {
    frames: times.length,
    meanMs: Math.round(mean * 100) / 100,
    p95Ms: Math.round(p95 * 100) / 100
  };
}

async function main() {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: join(here, "vite.config.ts"),
    server: { port: 0, strictPort: false },
    logLevel: "error"
  });
  await server.listen();
  const base = server.resolvedUrls.local[0];
  await app.whenReady();
  app.dock?.hide();
  app.setActivationPolicy?.("accessory");
  const window = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    focusable: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      offscreen: { deviceScaleFactor: 2 },
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true
    }
  });
  window.webContents.setFrameRate(60);
  consoleLines = [];
  window.webContents.on("console-message", (event) => {
    const line = event.message ?? String(event);
    consoleLines.push(line);
  });
  const query = new URLSearchParams({ fixture, mode, theme, strip: "0", layout });
  if (extra) for (const [key, value] of new URLSearchParams(extra)) query.set(key, value);
  await window.loadURL(`${base}?${query}`);
  const page = (code) => window.webContents.executeJavaScript(code, true);
  const ok = await page("window.__lab.ready.then(() => true)");
  if (!ok) throw new Error("the lab did not come to rest");
  mkdirSync(out, { recursive: true });
  const report = {
    fixture,
    mode,
    theme,
    size: `${width}x${height}`,
    devicePixelRatio: await page("devicePixelRatio"),
    steps: []
  };
  let shots = 0;
  const sheet = [];
  let pointer = { x: width / 2, y: height / 2, down: false };
  let modifiers = [];
  const send = (type, x, y) =>
    window.webContents.sendInputEvent({
      type,
      x: Math.round(x),
      y: Math.round(y),
      button: "left",
      clickCount: 1,
      modifiers
    });
  const noteAt = async (which) => {
    const index =
      which === "hub" ? "window.__lab.probe.hub()" : which === "loose" ? looseNote : Number(which);
    return page(`window.__lab.probe.screenOf(${index})`);
  };
  const where = async (spec) => {
    if (spec.includes(",") && !spec.startsWith("hub") && !spec.startsWith("loose")) {
      const [x, y] = spec.split(",").map(Number);
      return { x, y };
    }
    const at = await noteAt(spec);
    if (!at) throw new Error(`note ${spec} is not on screen`);
    return at;
  };
  const measure = async (label, run) => {
    await page("window.__lab.probe.stats(true), 0");
    const started = Date.now();
    await run();
    const stats = await page("window.__lab.probe.stats(true)");
    return {
      label,
      ms: Date.now() - started,
      work: summarise(stats.work),
      intervals: summarise(stats.intervals)
    };
  };
  let pressed = null;
  let gpuTimed = false;
  const indexOf = async (which) =>
    which === "hub"
      ? page("window.__lab.probe.hub()")
      : which === "loose"
        ? page(looseNote)
        : Number(which);
  const travel = async (dx, dy, ms, even = false) => {
    const from = { ...pointer };
    const count = Math.max(1, Math.round(ms / 16));
    for (let k = 1; k <= count; k += 1) {
      const t = k / count;
      // Eased, as a hand moves: slow out, fast through, slow in (a fling: even, to the end).
      const eased = even ? t : t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      pointer = { ...pointer, x: from.x + dx * eased, y: from.y + dy * eased };
      send("mouseMove", pointer.x, pointer.y);
      await sleep(16);
    }
  };

  for (const step of steps) {
    const [name, ...rest] = step.split(":");
    const value = rest.join(":");
    const entry = { step };
    switch (name) {
      case "wait":
        // At rest, the globe's idle turn is held back, so a capture is the picture as it settled.
        if (value === "rest")
          entry.rest = await page(
            "window.__lab.waitRest(60000).then((rest) => (window.__lab.probe.nudge(), rest))"
          );
        else Object.assign(entry, await measure(step, () => sleep(Number(value))));
        break;
      case "shot": {
        shots += 1;
        const dataUrl = await page("window.__lab.probe.capture()");
        const file = join(out, `${String(shots).padStart(2, "0")}-${value}.png`);
        writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
        sheet.push({ name: value, file });
        entry.file = file;
        entry.info = await page("window.__lab.probe.info()");
        break;
      }
      case "select":
      case "fly": {
        const index =
          value === "hub" || value === "deep"
            ? `window.__lab.probe.${value}()`
            : value === "none"
              ? "null"
              : Number(value);
        await page(`window.__lab.graph.select(${index}, { fly: ${name === "fly"} }), 0`);
        break;
      }
      case "hover": {
        const at = await where(value);
        pointer = { ...pointer, x: at.x, y: at.y };
        send("mouseMove", at.x + 1, at.y);
        await sleep(20);
        send("mouseMove", at.x, at.y);
        break;
      }
      case "pointer": {
        const [x, y] = value.split(",").map(Number);
        pointer = { ...pointer, x, y };
        // No button: a move with the left button named reads as a press-and-drag (it would carry
        // the note under the pointer along).
        window.webContents.sendInputEvent({
          type: "mouseMove",
          x: Math.round(x),
          y: Math.round(y)
        });
        break;
      }
      case "fit":
        await page("window.__lab.graph.fit(), 0");
        break;
      case "clear":
        await page("window.__lab.graph.select(null), window.__lab.graph.focusArea(null), 0");
        break;
      case "focus":
        await page(`window.__lab.graph.focusArea(${value === "none" ? "null" : Number(value)}), 0`);
        break;
      case "hint":
        await page(`window.__lab.graph.hintArea(${value === "none" ? "null" : Number(value)}), 0`);
        break;
      case "mode":
        await page(`window.__lab.setMode(${JSON.stringify(value)}), 0`);
        break;
      case "theme":
        await page(`window.__lab.setTheme(${JSON.stringify(value)}), 0`);
        break;
      case "names":
        await page(`window.__lab.graph.nameAll(${value === "on"}), 0`);
        break;
      case "reheat":
        await page("window.__lab.graph.reheat(), 0");
        break;
      case "filter": {
        const [key, flag] = value.split("=");
        await page(`window.__lab.setFilter({ ${JSON.stringify(key)}: ${flag !== "0"} }), 0`);
        break;
      }
      case "zoom": {
        const [ratio, ms = "400"] = value.split(",");
        Object.assign(
          entry,
          await measure(step, async () => {
            await page(`window.__lab.probe.zoomTo(${Number(ratio)}, ${Number(ms)}), 0`);
            await sleep(Number(ms) + 50);
          })
        );
        break;
      }
      case "wheel": {
        const [notches, ms = "60"] = value.split(",").map(Number);
        Object.assign(
          entry,
          await measure(step, async () => {
            for (let k = 0; k < Math.abs(notches); k += 1) {
              // Chromium's wheel delta is positive upward: a positive notch here zooms in.
              window.webContents.sendInputEvent({
                type: "mouseWheel",
                x: Math.round(pointer.x),
                y: Math.round(pointer.y),
                deltaX: 0,
                deltaY: Math.sign(notches) * 100,
                canScroll: true
              });
              await sleep(ms);
            }
            await sleep(400);
          })
        );
        break;
      }
      case "orbit": {
        const [azimuth, polar, ms] = value.split(",").map(Number);
        Object.assign(
          entry,
          await measure(step, () =>
            page(`new Promise((done) => {
              const start = performance.now();
              let last = 0;
              const turn = (time) => {
                const t = Math.min(1, (time - start) / ${ms});
                window.__lab.probe.orbit(${azimuth} * (t - last), ${polar} * (t - last));
                last = t;
                if (t < 1) requestAnimationFrame(turn); else done(true);
              };
              requestAnimationFrame(turn);
            })`)
          )
        );
        break;
      }
      case "press": {
        if (!value.includes(",") || value.startsWith("hub")) pressed = await indexOf(value);
        const at = await where(value);
        pointer = { x: at.x, y: at.y, down: true };
        send("mouseMove", at.x, at.y);
        await sleep(16);
        send("mouseDown", at.x, at.y);
        break;
      }
      case "move":
      case "fling": {
        const [dx, dy, ms] = value.split(",").map(Number);
        Object.assign(entry, await measure(step, () => travel(dx, dy, ms, name === "fling")));
        break;
      }
      case "landing": {
        await page("window.__lab.waitRest(20000)");
        const at = pressed === null ? null : await page(`window.__lab.probe.screenOf(${pressed})`);
        if (!at) throw new Error("landing: no pressed note on screen");
        const gap = Math.hypot(at.x - pointer.x, at.y - pointer.y);
        entry.landing = {
          note: pressed,
          dx: Math.round((at.x - pointer.x) * 100) / 100,
          dy: Math.round((at.y - pointer.y) * 100) / 100,
          gap: Math.round(gap * 100) / 100
        };
        if (value !== "" && gap > Number(value)) report.failed = (report.failed ?? 0) + 1;
        break;
      }
      case "release":
        send("mouseUp", pointer.x, pointer.y);
        pointer = { ...pointer, down: false };
        break;
      case "drag": {
        const [which, dx, dy, ms] = value.split(",");
        pressed = await indexOf(which);
        const at = await where(which);
        pointer = { x: at.x, y: at.y, down: true };
        send("mouseMove", at.x, at.y);
        await sleep(16);
        send("mouseDown", at.x, at.y);
        Object.assign(entry, await measure(step, () => travel(Number(dx), Number(dy), Number(ms))));
        send("mouseUp", pointer.x, pointer.y);
        break;
      }
      case "frames": {
        const count = Number(value);
        Object.assign(
          entry,
          await measure(step, async () => {
            await page("window.__lab.probe.forceFrames(true), 0");
            await page(
              `new Promise((done) => { let k = 0; const tick = () => (++k >= ${count} ? done(true) : requestAnimationFrame(tick)); requestAnimationFrame(tick); })`
            );
            await page("window.__lab.probe.forceFrames(false), 0");
          })
        );
        break;
      }
      case "pan": {
        const [x, y, dx, dy, ms] = value.split(",").map(Number);
        modifiers = ["shift"];
        pointer = { x, y, down: true };
        send("mouseMove", x, y);
        await sleep(16);
        send("mouseDown", x, y);
        Object.assign(entry, await measure(step, () => travel(dx, dy, ms)));
        send("mouseUp", pointer.x, pointer.y);
        modifiers = [];
        await sleep(400);
        break;
      }
      case "depth":
        await page(`window.__lab.graph.setDepth(${Number(value)}), 0`);
        break;
      case "spotlight": {
        const [count, frame] = value.split(",");
        await page(
          `window.__lab.spotlight(${count === "none" ? "null" : Number(count)}, ${frame === "frame"}), 0`
        );
        break;
      }
      case "spotarea": {
        const [area, count, frame] = value.split(",");
        await page(
          `window.__lab.spotlightArea(${Number(area)}, ${Number(count)}, ${frame === "frame"}), 0`
        );
        break;
      }
      case "spotpair": {
        const [a, b] = value.split(",").map(Number);
        await page(`window.__lab.spotlightPair(${a}, ${b}), 0`);
        break;
      }
      case "hidearea":
        await page(`window.__lab.hideArea(${value === "none" ? "null" : Number(value)}), 0`);
        break;
      case "insets": {
        const [top, right, bottom, left] = value.split(",").map(Number);
        await page(`window.__lab.setInsets(${JSON.stringify({ top, right, bottom, left })}), 0`);
        break;
      }
      case "visible":
        await page(`window.__lab.visibleDegree(${value === "none" ? "null" : Number(value)}), 0`);
        break;
      case "display": {
        const [key, raw] = value.split("=");
        const parsed = raw === "on" ? true : raw === "off" ? false : Number(raw);
        await page(
          `window.__lab.setDisplay({ ${JSON.stringify(key)}: ${JSON.stringify(parsed)} }), 0`
        );
        break;
      }
      case "check":
        entry.check = await page("window.__lab.check()");
        if (!entry.check.pass) report.failed = (report.failed ?? 0) + 1;
        break;
      case "ball":
        entry.ball = await page("window.__lab.probe.ballOf()");
        break;
      case "fill":
        entry.fill = await page("window.__lab.probe.fill()");
        break;
      case "eval":
        entry.result = await page(value);
        break;
      case "gpu":
        if (value === "on") gpuTimed = true;
        await page(`window.__lab.probe.measureGpu(${value === "on"}), 0`);
        break;
      default:
        throw new Error(`unknown step ${step}`);
    }
    report.steps.push(entry);
  }
  // A contact sheet of every shot of the run, three across, each labelled: one image to judge a series.
  if (sheet.length > 1) {
    const urls = sheet.map(
      ({ file }) => `data:image/png;base64,${readFileSync(file).toString("base64")}`
    );
    const composed = await page(`(async () => {
      const names = ${JSON.stringify(sheet.map(({ name }) => name))};
      const images = await Promise.all(${JSON.stringify(urls)}.map((url) => new Promise((done) => { const image = new Image(); image.onload = () => done(image); image.src = url; })));
      const across = Math.min(3, images.length);
      const width = 960;
      const height = Math.round((width * images[0].height) / images[0].width);
      const canvas = document.createElement("canvas");
      canvas.width = across * width;
      canvas.height = Math.ceil(images.length / across) * height;
      const context = canvas.getContext("2d");
      images.forEach((image, k) => {
        const x = (k % across) * width;
        const y = Math.floor(k / across) * height;
        context.drawImage(image, x, y, width, height);
        context.strokeStyle = "#888"; context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
        context.font = "600 22px sans-serif"; context.fillStyle = "#f0c419"; context.fillText((k + 1) + " " + names[k], x + 12, y + 30);
      });
      return canvas.toDataURL("image/png");
    })()`);
    writeFileSync(join(out, "sheet.png"), Buffer.from(composed.split(",")[1], "base64"));
  }
  report.events = await page("window.__lab.events.slice(-60)");
  report.console = consoleLines.slice(-40);
  // Any WebGL error or warning fails the run, so one never comes back unseen.
  // (`gpu:on` reads a pixel back each frame on purpose: the driver's stall note is expected there.)
  report.glErrors = consoleLines.filter(
    (line) => glProblem.test(line) && !(gpuTimed && /stall due to ReadPixels/u.test(line))
  );
  if (report.glErrors.length > 0) report.failed = (report.failed ?? 0) + 1;
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        out,
        shots,
        steps: report.steps
          .filter((s) => s.work || s.file || s.ball || s.check || s.landing || s.fill)
          .map((s) => ({
            step: s.step,
            work: s.work,
            intervals: s.intervals,
            info: s.info,
            ball: s.ball,
            fill: s.fill,
            check: s.check,
            landing: s.landing
          })),
        glErrors: report.glErrors.length,
        failed: report.failed ?? 0
      },
      null,
      1
    )
  );
  window.destroy();
  await server.close();
  if (report.failed) process.exitCode = 1;
}

const deadline = setTimeout(() => {
  console.error("graph lab capture timed out");
  app.exit(1);
}, 600_000);
main()
  .catch((error) => {
    console.error(error);
    console.error(consoleLines.slice(-20).join("\n"));
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    app.exit(process.exitCode ?? 0);
  });
