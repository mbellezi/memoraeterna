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
// Every window it makes is pinned before it loads anything (`clock.cjs`, SCLOCK): the page renders at
// one instant, in one time zone and with the plan's locale as its default, whatever the machine's
// calendar, clock, zone or language; the harness re-anchors that clock at every mount.
//
// A harness run (`plan.harness`, F6 T201) also writes, per job, the files `run.ts` named in
// `job.files`: the base shot, its vision-filtered copies, and one shot per interaction state, each
// reported as a `{"capture": …}` line; with `plan.determinism` it renders every job twice and reports
// the first place the two differ (`{"determinism": …}`). A plan with `sheets` instead renders the
// contact sheets (HTML pages `run.ts` wrote) to PNG and does nothing else.
//
// With `plan.contrast` (`--contrast`, F6 T221) it also reads the page in place after each base,
// focus and interaction shot: the sampler's source (`e2e/support/contrast.ts`, shipped by `run.ts`
// as text) runs in the page with its options, drives focus on every tab stop and puts the page back,
// and the reading is written gzipped to its own file, named in the capture line (`contrastFile`),
// for `run.ts` to judge: nothing here judges a colour.
const { app, BrowserWindow, nativeImage, session } = require("electron");
const { gzipSync } = require("node:zlib");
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
const { applyMatrix, comparePixels, inspectCapture } = require("./pixels.cjs");
const { layerProblems, readLayersExpression } = require("./layer-check.cjs");
const { clockProblems, openPinnedWindow } = require("./clock.cjs");

/**
 * The pinned clock as a re-mount read it (the determinism check's second render, an interaction's
 * mount): its problems, as the base mount's are judged in `verify.ts`. A refused mount has no reading.
 */
const clockReasons = (mounted, when) =>
  mounted.rendered
    ? clockProblems(mounted.rendered.clock, plan.locale).map((problem) => `${problem} ${when}`)
    : [];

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

/**
 * Every window of this process, pinned (`clock.cjs`, SCLOCK): the instant, the time zone and the run's
 * locale reach the page before it loads anything, and the DevTools protocol is attached (the focus and
 * motion emulation below use the same session).
 */
function createWindow(width) {
  return openPinnedWindow(BrowserWindow, { width, height: plan.height, locale: plan.locale });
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
  const window = await createWindow(plan.sheets[0]?.width ?? 2200);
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
  const window = await createWindow(plan.jobs[0]?.width ?? 1440);
  await window.loadFile(plan.bundle);
  const hasInteractions = plan.jobs.some((job) => (job.files?.interactions ?? []).length > 0);
  if (plan.focus || hasInteractions || plan.reducedMotion || plan.contrast) {
    if (plan.focus || hasInteractions) {
      // A window that is not shown has no focus of its own: let the page believe it has it, so a
      // focused element matches :focus and :focus-visible. (`--contrast` turns it on only while it
      // reads the page: a focused field's caret blinks in a page that believes it has focus, and a
      // shot taken then would differ from the next one.)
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
  // `--plant capture-crash`: the process dies before its first job (proves a run that has no results says so).
  if ((plan.plants ?? []).includes("capture-crash"))
    throw new Error("planted: the capture process crashed before its first job");

  /** Mounts the job's surface in the page and returns the page's reading of it. */
  async function mountJob(job, snapshot) {
    const options = plan.harness
      ? {
          variant: job.variant ?? null,
          reducedMotion: Boolean(plan.reducedMotion),
          snapshot,
          plants: plan.plants ?? []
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

  /** The page and its content as the page reads them now (the page-overflow check's input; `run.ts` judges it). */
  async function readOverflow() {
    try {
      return await evalJs("window.__screens.overflow()");
    } catch {
      return null;
    }
  }

  const evalJs = (code) => window.webContents.executeJavaScript(code);
  const messageOf = (error) => String(error && error.message ? error.message : error);

  /**
   * `--contrast`: the sampler's reading of the page as it is now, written gzipped beside the run's
   * scratch files. As the keyboard would, the window has focus and the last input was a key, so the
   * focus sweep shows `:focus-visible` rings. Returns the file, or null and a problem for the capture.
   */
  async function readContrast(file, problems) {
    if (!plan.contrast) return null;
    const emulation = (enabled) =>
      window.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled });
    const keepsEmulation = Boolean(plan.focus) || hasInteractions;
    try {
      if (!keepsEmulation) await emulation(true);
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Shift" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Shift" });
      // The transform that built `run.ts` may wrap named functions in a helper the page does not have.
      const samples = await withTimeout(
        evalJs(
          `(() => { var __name = (target) => target; return (${plan.contrast.source})(${J(plan.contrast.limit)}, ${J(plan.contrast.options)}); })()`
        ),
        plan.contrast.timeoutMs,
        `the contrast reading of ${file}`
      );
      const path = join(plan.contrast.directory, `${file.replace(/[\\/]/gu, "__")}.json.gz`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, gzipSync(JSON.stringify(samples)));
      return path;
    } catch (error) {
      problems.push(`the contrast reading failed: ${messageOf(error)}`);
      return null;
    } finally {
      if (!keepsEmulation) await emulation(false).catch(() => undefined);
    }
  }

  /** Uncaught errors the page raised since the mount returned: after it, a surface can still throw. */
  const reported = new Set();
  async function lateErrors(when) {
    const errors = await evalJs("window.__screens.errors ? window.__screens.errors() : []");
    for (const message of errors) reported.add(message);
    return errors.map((message) => `uncaught page error ${when}: ${message}`);
  }

  /** Under `--reduced-motion`: whatever still has a transition or an animation, in the whole body. */
  async function motionProblems(when) {
    if (!plan.reducedMotion) return [];
    const motion = await evalJs("window.__screens.motion()");
    if (motion.transitions + motion.animations === 0) return [];
    return [
      `motion under reduced motion ${when} (${motion.transitions} transitions, ${motion.animations} animations): ${motion.samples.join("; ")}`
    ];
  }

  /** Empty, wrong size, a broken bitmap or a blank page; then the errors and the motion since the mount. */
  async function checkImage(image, job, result, when) {
    const scale = await evalJs("window.devicePixelRatio");
    const problems = inspectCapture({
      empty: image.isEmpty(),
      size: image.getSize(),
      bitmap: image.isEmpty() ? Buffer.alloc(0) : Buffer.from(image.toBitmap()),
      width: job.width,
      height: plan.height,
      scale,
      expectsBlank: Boolean(result.rendered && result.rendered.expectsBlank)
    });
    return [
      ...problems,
      ...(await layoutDefects(when)),
      ...(await layerDefects(when)),
      ...(await lateErrors(when)),
      ...(await motionProblems(when))
    ];
  }

  /** A full window open in the shot: its main figure has a real box and the reading panel is not over it (H2). */
  async function layerDefects(when) {
    return layerProblems(await evalJs(readLayersExpression), when);
  }

  /** A surface that knows its own layout broke says so in `data-layout-defects`; the shot fails. */
  async function layoutDefects(when) {
    const found = await evalJs(
      '[...document.querySelectorAll("[data-layout-defects]")].map((element) => element.getAttribute("data-layout-defects"))'
    );
    return found.map((defects) => `the surface reports layout defects ${when}: ${defects}`);
  }

  /**
   * Parks the pointer outside the page so a plain frame shows no hover left by the previous shot
   * (round 2 of T212): a move to the window's corner, then a leave.
   */
  async function parkPointer() {
    window.webContents.sendInputEvent({ type: "mouseMove", x: 0, y: 0 });
    window.webContents.sendInputEvent({ type: "mouseLeave", x: 0, y: 0 });
    await sleep(60);
  }

  /**
   * An interaction state that comes out byte-identical to its plain frame shows nothing: the steps
   * reached no state, and the shot fails, unless the interaction says `unchanged` (for the job's
   * variant, or for all): a step that changes nothing by design (T212 round 3).
   */
  const expectsChange = (state) => !state.allowUnchanged;

  const modifiersOf = (step) => step.modifiers.map((name) => name.toLowerCase());

  /**
   * One interaction step. A pointer step needs an element with a box that the pointer would reach:
   * a selector that matches nothing, a zero-size box, a hidden element or one covered by another
   * all throw, so the shot never shows a state the steps did not reach.
   */
  async function runStep(step) {
    if (step.kind === "wait") return sleep(step.ms);
    if (step.kind === "key") {
      window.webContents.focus();
      const event = { keyCode: step.keyCode, modifiers: modifiersOf(step) };
      window.webContents.sendInputEvent({ type: "keyDown", ...event });
      window.webContents.sendInputEvent({ type: "keyUp", ...event });
      return sleep(80);
    }
    const reach = step.kind !== "focus";
    const at = await evalJs(
      `(() => {
        const el = document.querySelector(${J(step.selector)});
        if (!el) return { error: "no element matches" };
        // A focus step brings its target to the middle (it is how a frame reaches a section); a click
        // or a hover scrolls only as far as needed, so a target already on screen leaves the page
        // where it is and the frame shows what the click did, not the harness's scroll (T212 round 4).
        const where = ${J(step.kind === "focus" ? "center" : "nearest")};
        el.scrollIntoView({ block: where, inline: where });
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (r.width === 0 || r.height === 0) return { error: "the element has a zero-size box" };
        if (style.display === "none" || style.visibility === "hidden") return { error: "the element is hidden" };
        const x = Math.round(r.x + r.width / 2);
        const y = Math.round(r.y + r.height / 2);
        if (${reach}) {
          const top = document.elementFromPoint(x, y);
          if (!top || !(top === el || el.contains(top)))
            return { error: "the element is covered at " + x + "," + y + " by " + (top ? top.tagName.toLowerCase() + (typeof top.className === "string" && top.className ? "." + top.className.split(" ")[0] : "") : "nothing") };
        }
        return { x, y };
      })()`
    );
    if (at.error) throw new Error(`${step.kind}: ${at.error}: ${step.selector}`);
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

  /**
   * `--determinism`: the second render of the job from scratch, compared with the first by DOM and
   * by pixels. Whatever goes wrong still leaves a line (a failing one), never none.
   */
  async function determinismLine(job, index, result, firstBitmap, width) {
    const line = {
      index,
      surface: job.surface,
      mode: job.mode,
      theme: job.theme,
      width: job.width,
      variant: job.variant ?? null
    };
    try {
      const second = await mountJob(job, true);
      if (plan.focus) await applyFocus(plan.focus);
      const again = await shot();
      const secondProblems = await checkImage(again, job, second, "in the second render");
      const bitmap = Buffer.from(again.toBitmap());
      const dom = await evalJs("window.__screens.compare()");
      // Near-equal (at most 64 pixels, each within 1 per channel: antialiasing) counts as the same
      // render, and is reported as such; anything beyond fails.
      const compared = comparePixels(firstBitmap, bitmap, width, "bgra");
      const difference = compared.difference;
      const secondReasons = [
        ...second.reasons,
        ...secondProblems,
        ...clockReasons(second, "in the second render")
      ];
      return {
        ...line,
        dom: { same: dom.same, message: dom.message, lines: dom.lines },
        pixels: difference
          ? {
              ...difference,
              count: compared.count,
              maxDelta: compared.maxDelta,
              nearEqual: compared.nearEqual
            }
          : null,
        secondOk: secondReasons.length === 0,
        secondReasons,
        timing: [result.timing ?? null, second.timing ?? null],
        same: dom.same && (difference === null || compared.nearEqual) && secondReasons.length === 0
      };
    } catch (error) {
      return {
        ...line,
        dom: {
          same: false,
          message: `the determinism check could not run: ${messageOf(error)}`,
          lines: [0, 0]
        },
        pixels: null,
        secondOk: false,
        secondReasons: [messageOf(error)],
        timing: [result.timing ?? null, null],
        same: false
      };
    }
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
      await evalJs("window.__screens.forget && window.__screens.forget()");
      reported.clear();
      // The pointer a previous job's hover left over the page would hover the new mount.
      if (plan.shots) await parkPointer();
      result = await mountJob(job, Boolean(plan.determinism));
      if (plan.focus) {
        const found = await applyFocus(plan.focus);
        if (!found) {
          result.ok = false;
          result.reasons = [...result.reasons, `--focus matched nothing: ${plan.focus}`];
        }
      }
      if (plan.shots) {
        await parkPointer();
        const image = await shot();
        const baseOverflow = plan.harness ? await readOverflow() : null;
        const baseBitmap = image.isEmpty() ? null : Buffer.from(image.toBitmap());
        const baseFile = job.files
          ? job.files.base.file
          : `${job.surface}/${job.mode}-${job.theme}-${job.width}${plan.focus ? "-focus" : ""}.png`;
        writeImage(baseFile, image);
        result.screenshot = baseFile;
        result.size = image.getSize();
        // Only a harness run judges the image and what the page did after the mount.
        const baseProblems = plan.harness
          ? await checkImage(image, job, result, "after the shot")
          : [];
        // After every other reading of the base state: the focus sweep puts the page back, but last.
        const baseContrast =
          plan.harness && plan.contrast ? await readContrast(baseFile, baseProblems) : null;
        if (job.files) {
          emit({
            capture: {
              index,
              kind: plan.focus ? "focus" : "base",
              file: baseFile,
              sidecar: job.files.base.sidecar,
              state: plan.focus ? "focus" : null,
              vision: null,
              size: image.getSize(),
              overflow: baseOverflow,
              contrastFile: baseContrast,
              problems: baseProblems
            }
          });
          const usable =
            !image.isEmpty() &&
            Buffer.from(image.toBitmap()).length ===
              image.getSize().width * image.getSize().height * 4;
          for (const entry of job.files.vision) {
            const problems =
              baseProblems.length > 0
                ? [`the base capture it derives from has problems: ${baseProblems.join("; ")}`]
                : [];
            if (usable) writeImage(entry.file, filtered(image, plan.filters[entry.filter]));
            else problems.push("not written: the base capture has no usable bitmap");
            emit({
              capture: {
                index,
                kind: "vision",
                file: entry.file,
                sidecar: entry.sidecar,
                state: plan.focus ? "focus" : null,
                vision: entry.filter,
                size: image.getSize(),
                source: baseFile,
                overflow: baseOverflow,
                contrastFile: baseContrast,
                problems
              }
            });
          }
        }
        if (plan.determinism)
          emit({
            determinism: await determinismLine(
              job,
              index,
              result,
              image.isEmpty() ? Buffer.alloc(0) : Buffer.from(image.toBitmap()),
              image.getSize().width
            )
          });
        for (const state of job.files?.interactions ?? []) {
          const problems = [];
          let stateImage = null;
          let stateOverflow = null;
          let stateContrast = null;
          try {
            await parkPointer();
            const mounted = await mountJob(job, false);
            problems.push(...clockReasons(mounted, `in the mount for ${state.name}`));
            if (!mounted.ok)
              problems.push(
                `the surface did not mount for ${state.name}: ${mounted.reasons.join("; ")}`
              );
            for (const [number, step] of state.steps.entries()) {
              await withTimeout(runStep(step), 5000, `${state.name} ${step.kind}`);
              problems.push(
                ...(await motionProblems(
                  `after step ${number + 1} (${step.kind}) of ${state.name}`
                ))
              );
            }
            stateImage = await shot();
            stateOverflow = plan.harness ? await readOverflow() : null;
            writeImage(state.file, stateImage);
            problems.push(...(await checkImage(stateImage, job, mounted, `in ${state.name}`)));
            if (plan.contrast) stateContrast = await readContrast(state.file, problems);
            if (
              expectsChange(state) &&
              baseBitmap !== null &&
              !stateImage.isEmpty() &&
              Buffer.from(stateImage.toBitmap()).equals(baseBitmap)
            )
              problems.push(
                `${state.name} is byte-identical to its plain frame: the steps changed nothing on screen`
              );
          } catch (error) {
            problems.push(messageOf(error));
            // A step that threw in the page is the more useful news than the step that stopped.
            problems.push(...(await lateErrors(`in ${state.name}`)));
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
              overflow: stateOverflow,
              contrastFile: stateContrast,
              problems: [...new Set(problems)]
            }
          });
        }
      }
      if (plan.harness) {
        // Errors thrown late in the job (a timer after the last mount's check) that no capture reported.
        const all = await evalJs("window.__screens.jobErrors ? window.__screens.jobErrors() : []");
        const missed = all.filter((message) => !reported.has(message));
        if (missed.length > 0) {
          result.ok = false;
          result.pageErrors = [...(result.pageErrors ?? []), ...missed];
          result.reasons = [
            ...result.reasons,
            ...missed.map((message) => `uncaught page error late in the job: ${message}`)
          ];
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
        reasons: [messageOf(error)],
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
