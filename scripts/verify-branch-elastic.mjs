import { app, BrowserWindow } from "electron";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The elastic branch in a real WebGL window (F7, the owner's request of 2026-12-10): the Map › Grafo
 * notes view of the density-100 branch (100 notes, topics' hulls and bands, named notes), drawn by
 * the app's own `RelationsCanvas` in a hidden offscreen Electron window that never takes the focus.
 * A real pointer drag (DOM mouse events through Sigma's own captor and picking) pulls the
 * best-connected note; the frames before, during, just after the release, at rest, and after
 * "Soltar notas fixadas" are written as PNGs to `.cache/f7/branch-elastic/` with the numbers read
 * in the page. The net runs on the page's main thread with the same physics as the worker (a data:
 * page cannot start the module worker). No profile, database or preload is loaded.
 *
 *   npx electron scripts/verify-branch-elastic.mjs [--light]
 */

app.setPath("userData", mkdtempSync(join(tmpdir(), "memora-branch-elastic-")));
const repository = fileURLToPath(new URL("..", import.meta.url));
const renderer = join(repository, "apps/desktop/src/renderer");
const relations = (file) => join(renderer, "workspace/destinations/map/relations", file);
const out = join(repository, ".cache/f7/branch-elastic");
const theme = process.argv.includes("--light") ? "light" : "dark";
const size = { width: 1180, height: 760 };

const entry = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createTranslator } from "@app/i18n";
import ${JSON.stringify(join(renderer, "styles.css"))};
import { buildDensity } from ${JSON.stringify(join(repository, "scripts/screens/fixtures/density.ts"))};
import { toBranchResult, densityScopeId } from ${JSON.stringify(relations("__fixtures__/density-fixtures.ts"))};
import { buildBranchModel } from ${JSON.stringify(relations("branch-model.ts"))};
import { RelationsCanvas } from ${JSON.stringify(relations("RelationsCanvas.tsx"))};
import { settledLayout } from ${JSON.stringify(relations("screen-fixtures.ts"))};
import { createLivingPhysics } from ${JSON.stringify(join(renderer, "components/graph/living/physics.ts"))};

/** The worker's net on the page's thread: a tick every 16 ms while it moves, a frame for each. */
function animatedLayout(init, onFrame) {
  const physics = createLivingPhysics(init);
  const positions = new Float32Array(init.count * 3);
  let timer = null;
  let killed = false;
  let held = false;
  const emit = (running) => {
    physics.positions(positions);
    onFrame({ positions, alpha: physics.alpha(), running, pinned: physics.pinned() });
  };
  const run = () => {
    if (timer !== null || killed) return;
    timer = setInterval(() => {
      const rest = physics.tick();
      window.__elastic.ticks += 1;
      emit(!rest || held);
      if (rest && !held) {
        clearInterval(timer);
        timer = null;
        window.__elastic.restAt = performance.now();
      }
    }, 16);
  };
  queueMicrotask(() => !killed && emit(false));
  return {
    setForces(forces) { physics.setForces(forces); run(); },
    reheat() { physics.reheat(); run(); },
    grab(i, x, y, z) { held = true; physics.grab(i, x, y, z); run(); },
    drag(i, x, y, z) { physics.drag(i, x, y, z); run(); },
    release(i, v, pin) { held = false; physics.release(i, v, pin); window.__elastic.releasedAt = performance.now(); run(); },
    unpin(i) { physics.unpin(i); run(); },
    pause() {},
    kill() { killed = true; if (timer !== null) clearInterval(timer); }
  };
}

const t = createTranslator("pt-BR");
const input = buildDensity("density-100", "pt-BR");
const { result } = toBranchResult(input, "pt-BR");
const model = buildBranchModel(result, { scope: { kind: "topic", id: densityScopeId }, colourDepth: 1, t });

window.__elastic = {
  ticks: 0,
  restAt: null,
  releasedAt: null,
  selected: [],
  opened: [],
  mount() {
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:0;top:0;width:${size.width}px;height:${size.height}px;display:flex;";
    host.className = "bg-background";
    document.body.appendChild(host);
    createRoot(host).render(createElement(RelationsCanvas, {
      t, model, wheelZoomSensitivity: 1, view: "notes", onViewChange: () => {},
      onOpenNote: (id) => window.__elastic.opened.push(id),
      onUnavailable: () => { window.__elastic.unavailable = true; },
      onSelect: (item) => window.__elastic.selected.push(item),
      createLayout: settledLayout, createElastic: animatedLayout,
      className: "flex-1"
    }));
  },
  /** The best-connected note and two of its neighbours. */
  hub() {
    const near = new Map();
    for (const edge of model.edges) {
      near.set(edge.a, (near.get(edge.a) ?? new Set()).add(edge.b));
      near.set(edge.b, (near.get(edge.b) ?? new Set()).add(edge.a));
    }
    const [id, around] = [...near].sort((a, b) => b[1].size - a[1].size)[0];
    const second = new Set([...around].flatMap((n) => [...near.get(n)]));
    const far = model.nodes.map((node) => node.id).filter((n) => n !== id && !around.has(n) && !second.has(n));
    return { id, around: [...around], far };
  },
  at(id) {
    const sigma = window.__sigma;
    // The graph's own place (Sigma's display data is normalised only inside a render).
    const point = sigma.graphToViewport(sigma.getGraph().getNodeAttributes(id));
    const box = sigma.getContainer().getBoundingClientRect();
    return { x: box.left + point.x, y: box.top + point.y };
  },
  mouse(type, at, extra = {}) {
    const target = window.__sigma.getCanvases().mouse;
    target.dispatchEvent(new MouseEvent(type, { clientX: at.x, clientY: at.y, button: 0, buttons: type === "mouseup" ? 0 : 1, bubbles: true, cancelable: true, ...extra }));
  },
  places(ids) { return Object.fromEntries(ids.map((id) => [id, window.__elastic.at(id)])); },
  unpinButton() { return [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === t("mapRelations.controls.unpin")) ?? null; },
  live() { return document.querySelector("[role=status]")?.textContent ?? ""; }
};
`;

/** The canvas's Sigma, kept on the page so the script can find a note on the screen. */
const sigmaSpy = {
  name: "branch-elastic-sigma-spy",
  enforce: "pre",
  async resolveId(id, importer) {
    if (id === "branch-elastic-entry" || id.endsWith("/branch-elastic-entry"))
      return "\0branch-elastic-entry";
    if (id === "sigma" && importer !== "\0sigma-spy") return "\0sigma-spy";
    return null;
  },
  load(id) {
    if (id === "\0branch-elastic-entry") return entry;
    if (id === "\0sigma-spy")
      return `import Sigma from ${JSON.stringify(join(repository, "node_modules/sigma/dist/sigma.esm.js"))};
export default class SpySigma extends Sigma { constructor(...args) { super(...args); window.__sigma = this; } }`;
    return null;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function verify() {
  let window;
  const deadline = setTimeout(() => {
    console.error("Branch elastic verification timed out");
    app.exit(1);
  }, 120_000);
  try {
    console.log("Building the canvas bundle...");
    const bundle = await build({
      configFile: false,
      logLevel: "warn",
      root: repository,
      esbuild: { jsx: "automatic" },
      define: { "process.env.NODE_ENV": '"production"' },
      resolve: {
        alias: {
          "@app/i18n": join(repository, "packages/i18n/src/index.ts"),
          "@app/domain": join(repository, "packages/domain/src/index.ts"),
          "@app/integration-contracts": join(
            repository,
            "packages/integration-contracts/src/index.ts"
          ),
          "@desktop": join(repository, "apps/desktop/src")
        }
      },
      build: {
        write: false,
        minify: false,
        cssCodeSplit: false,
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
        lib: { entry: "branch-elastic-entry", name: "BranchElastic", formats: ["iife"] },
        rollupOptions: {
          onwarn(warning, warn) {
            if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
          }
        }
      },
      plugins: [tailwindcss(), sigmaSpy]
    });
    const items = (Array.isArray(bundle) ? bundle[0] : bundle).output;
    const code = items.find((item) => item.type === "chunk")?.code;
    const css = items
      .filter((item) => item.type === "asset" && item.fileName.endsWith(".css"))
      .map((item) => String(item.source))
      .join("\n");
    if (!code) throw new Error("Missing bundle");
    const page = join(mkdtempSync(join(tmpdir(), "memora-branch-elastic-page-")), "index.html");
    const safe = (text, closing) => text.replaceAll(closing, closing.replace("</", "<\\/"));
    writeFileSync(
      page,
      `<!doctype html><html lang="pt-BR" class="${theme}"><head><meta charset="utf-8"><style>${safe(css, "</style")}</style></head>` +
        `<body style="margin:0"><script>${safe(code, "</script")}</script></body></html>`
    );
    await app.whenReady();
    app.dock?.hide();
    window = new BrowserWindow({
      show: false,
      focusable: false,
      width: size.width,
      height: size.height,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true }
    });
    window.webContents.setFrameRate(60);
    let latest = null;
    window.webContents.on("paint", (_event, _dirty, image) => {
      latest = image;
    });
    await window.loadFile(page);
    const run = (source) => window.webContents.executeJavaScript(source);
    mkdirSync(out, { recursive: true });
    const shot = async (name, settle = 120) => {
      await sleep(settle);
      window.webContents.invalidate();
      await sleep(80);
      if (!latest) throw new Error("No frame was painted");
      const file = join(out, `${theme}-${name}.png`);
      writeFileSync(file, latest.toPNG());
      return file;
    };
    await run("window.__elastic.mount()");
    await sleep(2500);
    const { id, around, far } = await run("window.__elastic.hub()");
    const watch = [id, ...around, ...far];
    const places = () => run(`window.__elastic.places(${JSON.stringify(watch)})`);
    const before = await places();
    const files = [await shot("1-before")];
    const from = before[id];
    // A real drag: down on the note, 26 moves of a frame each, then up and the click the browser sends.
    await run(`window.__elastic.mouse("mousedown", ${JSON.stringify(from)})`);
    const path = [];
    for (let step = 1; step <= 26; step += 1) {
      const at = { x: from.x + step * 9, y: from.y - step * 4 };
      path.push(at);
      await run(`window.__elastic.mouse("mousemove", ${JSON.stringify(at)})`);
      await sleep(16);
      if (step === 18) files.push(await shot("2-during", 0));
    }
    const during = await places();
    const end = path.at(-1);
    await run(
      `window.__elastic.mouse("mouseup", ${JSON.stringify(end)}); window.__elastic.mouse("click", ${JSON.stringify(end)})`
    );
    files.push(await shot("3-released-200ms", 200));
    const justAfter = await places();
    files.push(await shot("4-rest", 4500));
    const rest = await places();
    const state = await run(
      "({ selected: window.__elastic.selected.length, opened: window.__elastic.opened.length, button: !!window.__elastic.unpinButton(), live: window.__elastic.live(), restAfterRelease: window.__elastic.restAt && window.__elastic.releasedAt ? window.__elastic.restAt - window.__elastic.releasedAt : null })"
    );
    await run("window.__elastic.unpinButton()?.click()");
    files.push(await shot("5-freeing-250ms", 250));
    // The freed note's way home, read along its pull: a swing goes past home (a negative reading).
    const pull = { x: rest[id].x - before[id].x, y: rest[id].y - before[id].y };
    const pullLength = Math.hypot(pull.x, pull.y) || 1;
    const homeward = [];
    for (let sample = 0; sample < 30; sample += 1) {
      const at = (await places())[id];
      homeward.push(
        Math.round(
          (((at.x - before[id].x) * pull.x + (at.y - before[id].y) * pull.y) / pullLength) * 10
        ) / 10
      );
      await sleep(50);
    }
    files.push(await shot("5-freed", 2500));
    const freed = await places();
    const move = (a, b) => Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 10) / 10;
    console.log(
      JSON.stringify(
        {
          theme,
          note: id,
          pointerTravel: move(end, from),
          noteBehindPointer: move(during[id], path.at(-1)),
          neighbours: around.length,
          farNotes: far.length,
          neighboursDuring: around.slice(0, 3).map((n) => move(during[n], before[n])),
          farDuringMax: Math.max(0, ...far.map((n) => move(during[n], before[n]))),
          farAfter200msMax: Math.max(0, ...far.map((n) => move(justAfter[n], before[n]))),
          farAtRestMax: Math.max(0, ...far.map((n) => move(rest[n], before[n]))),
          noteAfterRelease: move(justAfter[id], before[id]),
          noteAtRest: move(rest[id], before[id]),
          neighboursAtRest: around.slice(0, 3).map((n) => move(rest[n], before[n])),
          noteFreed: move(freed[id], before[id]),
          freedPath: homeward,
          freedSwingPastHome: Math.max(0, -Math.min(...homeward)),
          allFreedMax: Math.max(...watch.map((n) => move(freed[n], before[n]))),
          ...state,
          files
        },
        null,
        2
      )
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    clearTimeout(deadline);
    window?.destroy();
    app.exit(process.exitCode ?? 0);
  }
}

void verify();
