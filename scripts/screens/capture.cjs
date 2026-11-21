/* eslint-disable @typescript-eslint/no-require-imports -- Electron loads this file as CommonJS */
"use strict";
// The capture process of the screens tool: a bare offscreen Electron. It has a temporary userData,
// no network, no Memora main process, no database and no model, and it never shows a window
// (`show: false`, offscreen rendering). It loads the fixture bundle, mounts each job (surface, mode,
// theme, width) through `window.__screens.mount`, writes the screenshots and a results file with one
// JSON line per finished job (`{"result": …}`) and per blocked request (`{"blocked": url}`),
// appended as they happen so a capture that is stopped still leaves what it did; it prints one line
// per finished job, which `run.ts` reads as progress. `run.ts` starts it:
// `electron capture.cjs <plan.json>`.
//
// A harness run (`plan.harness`, F6 T201) also writes, per job, the files `run.ts` named in
// `job.files`: the base shot, its vision-filtered copies, and one shot per interaction state, each
// reported as a `{"capture": …}` line; with `plan.determinism` it renders every job twice and reports
// the first place the two differ (`{"determinism": …}`). A plan with `sheets` instead renders the
// contact sheets (HTML pages `run.ts` wrote) to PNG and does nothing else.
const { app, BrowserWindow, nativeImage, session } = require("electron");
const {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const { applyMatrix, countPixelDifferences, firstPixelDifference } = require("./pixels.cjs");

const plan = JSON.parse(readFileSync(process.argv[process.argv.length - 1], "utf8"));
const temporary = mkdtempSync(join(tmpdir(), "memora-screens-"));
app.setPath("userData", join(temporary, "profile"));
app.disableHardwareAcceleration();
// WebGL surfaces (the Map › Grafo canvas, the ego graph) draw on the software rasterizer: with the
// GPU off, Chromium gives WebGL only through SwiftShader, and only when it is allowed explicitly.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");

const jobTimeoutMs = 20000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const emit = (line) => appendFileSync(plan.resultsFile, `${JSON.stringify(line)}\n`);

function createWindow(width) {
  return new BrowserWindow({
    show: false,
    width,
    height: plan.height,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
}

async function blockNetwork() {
  // Nothing leaves the machine: only the bundle's own file and inline data load.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const local = /^(file|data|blob|devtools):/u.test(details.url);
    if (!local) emit({ blocked: details.url.split("?")[0] });
    callback({ cancel: !local });
  });
}

/** Renders the contact sheets `run.ts` wrote (HTML next to the captures) to PNG. */
async function renderSheets() {
  const window = createWindow(plan.sheets[0]?.width ?? 2200);
  for (const sheet of plan.sheets) {
    try {
      window.setContentSize(sheet.width, 900);
      await window.loadFile(sheet.html);
      await window.webContents.executeJavaScript(
        "Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)))"
      );
      const height = await window.webContents.executeJavaScript(
        "Math.ceil(document.documentElement.scrollHeight)"
      );
      window.setContentSize(sheet.width, Math.min(height, 16000));
      await sleep(250);
      window.webContents.invalidate();
      await sleep(150);
      const image = await window.webContents.capturePage();
      mkdirSync(dirname(sheet.png), { recursive: true });
      writeFileSync(sheet.png, image.toPNG());
      emit({ sheet: { png: sheet.png, size: image.getSize() } });
    } catch (error) {
      emit({
        sheet: { png: sheet.png, error: String(error && error.message ? error.message : error) }
      });
    }
  }
  window.destroy();
}

const J = (value) => JSON.stringify(value);

async function run() {
  writeFileSync(plan.resultsFile, "");
  await app.whenReady();
  app.dock?.hide();
  await blockNetwork();
  if (plan.sheets) {
    await renderSheets();
    return;
  }
  const window = createWindow(plan.jobs[0]?.width ?? 1440);
  await window.loadFile(plan.bundle);
  const hasInteractions = plan.jobs.some((job) => (job.files?.interactions ?? []).length > 0);
  if (plan.focus || hasInteractions || plan.reducedMotion) {
    window.webContents.debugger.attach("1.3");
    if (plan.focus || hasInteractions) {
      // A window that is not shown has no focus of its own: let the page believe it has it, so a
      // focused element matches :focus and :focus-visible.
      await window.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {
        enabled: true
      });
    }
    if (plan.reducedMotion) {
      await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }]
      });
    }
  }
  console.log("screens-capture ready");

  /** Mounts the job's surface in the page and returns the page's reading of it. */
  async function mountJob(job, snapshot) {
    const options = plan.harness
      ? {
          variant: job.variant ?? null,
          reducedMotion: Boolean(plan.reducedMotion),
          snapshot,
          planted: Boolean(plan.plant)
        }
      : null;
    return withTimeout(
      window.webContents.executeJavaScript(
        `window.__screens.mount(${J(job.surface)}, ${J(job.mode)}, ${J(job.theme)}${options ? `, ${J(options)}` : ""})`
      ),
      jobTimeoutMs,
      `${job.surface} ${job.mode}`
    );
  }

  /** `--focus`: as the keyboard would, the window has focus and the last input was a key, so a ring shows. */
  async function applyFocus(selector) {
    window.webContents.focus();
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Shift" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Shift" });
    return window.webContents.executeJavaScript(
      `(() => { const el = document.querySelector(${J(selector)}); if (!el) return false; el.focus({ focusVisible: true }); return document.activeElement === el; })()`
    );
  }

  async function shot() {
    await window.webContents.executeJavaScript(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    );
    window.webContents.invalidate();
    await sleep(150);
    return window.webContents.capturePage();
  }

  const modifiersOf = (step) => step.modifiers.map((name) => name.toLowerCase());

  async function runStep(step) {
    if (step.kind === "wait") return sleep(step.ms);
    if (step.kind === "key") {
      window.webContents.focus();
      const event = { keyCode: step.keyCode, modifiers: modifiersOf(step) };
      window.webContents.sendInputEvent({ type: "keyDown", ...event });
      window.webContents.sendInputEvent({ type: "keyUp", ...event });
      return sleep(80);
    }
    const at = await window.webContents.executeJavaScript(
      `(() => { const el = document.querySelector(${J(step.selector)}); if (!el) return null; el.scrollIntoView({ block: "center", inline: "center" }); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`
    );
    if (!at) throw new Error(`${step.kind}: no element matches ${step.selector}`);
    if (step.kind === "focus") {
      if (!(await applyFocus(step.selector)))
        throw new Error(`focus: the element did not take focus: ${step.selector}`);
      return sleep(80);
    }
    window.webContents.sendInputEvent({ type: "mouseMove", x: at.x, y: at.y });
    if (step.kind === "click") {
      window.webContents.sendInputEvent({
        type: "mouseDown",
        x: at.x,
        y: at.y,
        button: "left",
        clickCount: 1
      });
      window.webContents.sendInputEvent({
        type: "mouseUp",
        x: at.x,
        y: at.y,
        button: "left",
        clickCount: 1
      });
    }
    return sleep(120);
  }

  function writeImage(file, image) {
    const path = join(plan.outDirectory, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, image.toPNG());
  }

  /** A PNG through a vision filter: the bitmap's pixels go through the matrix in linear light. */
  function filtered(image, matrix) {
    const size = image.getSize();
    const bitmap = Buffer.from(image.toBitmap());
    if (bitmap.length !== size.width * size.height * 4)
      throw new Error(`bitmap is ${bitmap.length} bytes for a ${size.width}x${size.height} image`);
    applyMatrix(bitmap, matrix, "bgra");
    return nativeImage.createFromBitmap(bitmap, size);
  }

  let done = 0;
  let width = null;
  for (const [index, job] of plan.jobs.entries()) {
    let result;
    try {
      if (job.width !== width) {
        window.setContentSize(job.width, plan.height);
        width = job.width;
        await sleep(150);
      }
      await window.webContents.executeJavaScript(
        "window.__screens.forget && window.__screens.forget()"
      );
      result = await mountJob(job, Boolean(plan.determinism));
      if (plan.focus) {
        const found = await applyFocus(plan.focus);
        if (!found) {
          result.ok = false;
          result.reasons = [...result.reasons, `--focus matched nothing: ${plan.focus}`];
        }
      }
      if (plan.shots) {
        const image = await shot();
        const baseFile = job.files
          ? job.files.base.file
          : `${job.surface}/${job.mode}-${job.theme}-${job.width}${plan.focus ? "-focus" : ""}.png`;
        writeImage(baseFile, image);
        result.screenshot = baseFile;
        result.size = image.getSize();
        if (job.files) {
          emit({
            capture: {
              index,
              kind: plan.focus ? "focus" : "base",
              file: baseFile,
              sidecar: job.files.base.sidecar,
              state: plan.focus ? "focus" : null,
              vision: null,
              size: image.getSize()
            }
          });
          for (const entry of job.files.vision) {
            writeImage(entry.file, filtered(image, plan.filters[entry.filter]));
            emit({
              capture: {
                index,
                kind: "vision",
                file: entry.file,
                sidecar: entry.sidecar,
                state: plan.focus ? "focus" : null,
                vision: entry.filter,
                size: image.getSize(),
                source: baseFile
              }
            });
          }
        }
        if (plan.determinism) {
          const first = Buffer.from(image.toBitmap());
          const second = await mountJob(job, true);
          if (plan.focus) await applyFocus(plan.focus);
          const again = await shot();
          const bitmap = Buffer.from(again.toBitmap());
          const dom = await window.webContents.executeJavaScript("window.__screens.compare()");
          const difference = firstPixelDifference(first, bitmap, image.getSize().width, "bgra");
          emit({
            determinism: {
              index,
              surface: job.surface,
              mode: job.mode,
              theme: job.theme,
              width: job.width,
              variant: job.variant ?? null,
              dom: { same: dom.same, message: dom.message, lines: dom.lines },
              pixels: difference
                ? { ...difference, count: countPixelDifferences(first, bitmap) }
                : null,
              secondOk: second.ok,
              secondReasons: second.reasons,
              timing: [result.timing ?? null, second.timing ?? null],
              same: dom.same && difference === null && second.ok
            }
          });
        }
        for (const state of job.files?.interactions ?? []) {
          const problems = [];
          let stateImage = null;
          try {
            const mounted = await mountJob(job, false);
            if (!mounted.ok)
              problems.push(
                `the surface did not mount for ${state.name}: ${mounted.reasons.join("; ")}`
              );
            for (const step of state.steps)
              await withTimeout(runStep(step), 5000, `${state.name} ${step.kind}`);
            stateImage = await shot();
            writeImage(state.file, stateImage);
          } catch (error) {
            problems.push(String(error && error.message ? error.message : error));
          }
          emit({
            capture: {
              index,
              kind: "interaction",
              file: state.file,
              sidecar: state.sidecar,
              state: state.name,
              steps: state.source,
              vision: null,
              size: stateImage ? stateImage.getSize() : null,
              problems
            }
          });
        }
      }
    } catch (error) {
      result = {
        surface: job.surface,
        mode: job.mode,
        theme: job.theme,
        locale: plan.locale,
        frame: "none",
        state: null,
        ok: false,
        reasons: [String(error && error.message ? error.message : error)],
        fits: [],
        missing: [],
        pageErrors: []
      };
    }
    emit({ result: { ...result, width: job.width }, index });
    done += 1;
    console.log(`screens-capture ${done}/${plan.jobs.length}`);
  }
  window.destroy();
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    rmSync(temporary, { recursive: true, force: true });
    app.exit(process.exitCode ?? 0);
  });
