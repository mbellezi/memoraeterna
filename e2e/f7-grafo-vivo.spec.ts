// F7, the owner's request of 2026-12-10: the first real run of the Map › Grafo's whole-library views
// ("Todos os ramos" and "Globo 3D", the living graph) in the built app, on a clone of BASE-J. Until
// this walk they were proven only on fixtures, a lab page and the screens tool (a fake `window.app`,
// a layout settled on the page thread). Here the read is the real IPC on a real profile, the layout
// is the real Web Worker of the packaged renderer under its content-security policy, and every
// gesture is a real pointer: a note chosen, a note dragged and left in place (kept across a scope
// switch and across a restart), the search, the morph to the globe (one scene, no new read), an orbit,
// a wheel into the ball, a note opened beside the Map and closed, and the branch canvas's own drag.
//
// The search runs only its lexical arms: the lens asks `search.omni` in `full` mode, whose vector arm
// embeds the query, and the cassette holds no query embedding (every recorded embedding is a
// document's). The walk makes no AI call, so main's `search.omni` handler is wrapped for this launch to
// answer in `quick` mode (titles, names and full text, no AI); the query is a word of a note's title.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";

import {
  launchMemora,
  openClone,
  setContentSize,
  waitForDatabase,
  type MemoraSession
} from "./support/app.js";
import { clearIpcTrace, readIpcTrace } from "./support/ipc-trace.js";
import { journeysRun, profileDir } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";
import { surface } from "./support/workspace-steps.js";

const profile = "f7vivo";
const libraryChannel = "app:relations:library";
const omniChannel = "app:search:omni";

/** What the page told while the walk ran: errors, GL lines, CSP refusals, workers. */
interface Watch {
  errors: string[];
  glLines: string[];
  workers: Array<{ url: string; at: number; closedAt: number | null }>;
}

function watch(page: Page, into: Watch) {
  page.on("console", (message) => {
    const text = message.text();
    if (/GL_INVALID|GL ERROR|WebGL:/u.test(text)) into.glLines.push(`${message.type()}: ${text}`);
    if (message.type() === "error") into.errors.push(`console: ${text}`);
  });
  page.on("pageerror", (error) => into.errors.push(`pageerror: ${error.message}`));
  page.on("worker", (worker) => {
    const entry = { url: worker.url(), at: Date.now(), closedAt: null as number | null };
    into.workers.push(entry);
    worker.on("close", () => {
      entry.closedAt = Date.now();
    });
  });
}

/** Records CSP refusals in the page (a worker refused by `worker-src` is reported to its document). */
async function watchCsp(page: Page) {
  await page.evaluate(() => {
    const host = window as unknown as { __vivoCsp?: string[] };
    host.__vivoCsp ??= [];
    document.addEventListener("securitypolicyviolation", (event) => {
      host.__vivoCsp!.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
}

const cspSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __vivoCsp?: string[] }).__vivoCsp ?? []);

/**
 * Wraps main's `search.omni` handler for this launch so it answers in `quick` mode: the lens's `full`
 * request would embed the query (an AI call the cassette does not hold). Electron keeps the invoke
 * handlers in `ipcMain._invokeHandlers`; the wrapper calls the product's own handler.
 */
async function lexicalSearchOnly(electronApp: ElectronApplication) {
  const wrapped = await electronApp.evaluate(({ ipcMain }, channel) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, unknown> })
      ._invokeHandlers;
    const original = handlers?.get(channel) as
      ((event: unknown, ...args: unknown[]) => unknown) | undefined;
    if (!original) return false;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, input: unknown, ...rest: unknown[]) =>
      original(
        event,
        input && typeof input === "object" ? { ...input, mode: "quick" } : input,
        ...rest
      )
    );
    return true;
  }, omniChannel);
  expect(wrapped, "main's search.omni handler could not be wrapped").toBe(true);
}

/** The canvas's pixels once two shots a beat apart are the same. */
async function stableShot(canvas: Locator, what = "the canvas"): Promise<Buffer> {
  let last = await canvas.screenshot();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await canvas.page().waitForTimeout(250);
    const next = await canvas.screenshot();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error(`${what} never settled on one frame (it kept changing for 10 s)`);
}

interface ImageStats {
  /** Mean luminance, 0-255. */
  luminance: number;
  /** Distinct colours, each channel quantized to 16 levels. */
  colours: number;
  /** Mean absolute difference per channel to the first image, 0-255. */
  diff: number;
}

/** Luminance, colours and the difference to the first image, decoded in the page. */
async function imageStats(page: Page, images: Buffer[]): Promise<ImageStats[]> {
  return page.evaluate(
    async (data) => {
      const decode = async (b64: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${b64}`;
        await image.decode();
        const board = document.createElement("canvas");
        board.width = image.width;
        board.height = image.height;
        const context = board.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      };
      const all = await Promise.all(data.map(decode));
      const first = all[0]!;
      return all.map((pixels) => {
        let sum = 0;
        let diff = 0;
        const seen = new Set<number>();
        const count = pixels.length / 4;
        for (let at = 0; at < pixels.length; at += 4) {
          const [r, g, b] = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!];
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          seen.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
          if (first.length === pixels.length)
            diff +=
              (Math.abs(r - first[at]!) +
                Math.abs(g - first[at + 1]!) +
                Math.abs(b - first[at + 2]!)) /
              3;
        }
        return { luminance: sum / count, colours: seen.size, diff: diff / count };
      });
    },
    images.map((image) => image.toString("base64"))
  );
}

/**
 * The dots' middles on a canvas shot, largest first, in page coordinates: its bright saturated pixels
 * grouped by touch, and of those groups only the filled discs (see `f7-grafo-keep`'s `dotCentres`).
 */
async function dotCentres(page: Page, canvas: Locator, shot?: Buffer) {
  const box = (await canvas.boundingBox())!;
  const picture = (shot ?? (await canvas.screenshot())).toString("base64");
  const found = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const board = document.createElement("canvas");
    board.width = image.width;
    board.height = image.height;
    const context = board.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const { width, height } = image;
    const coloured = new Uint8Array(width * height);
    for (let at = 0; at < width * height; at += 1) {
      const [r, g, b] = [pixels[at * 4]!, pixels[at * 4 + 1]!, pixels[at * 4 + 2]!];
      coloured[at] = Math.max(r, g, b) > 120 && Math.max(r, g, b) - Math.min(r, g, b) > 40 ? 1 : 0;
    }
    const blobs: Array<{ x: number; y: number; size: number; w: number; h: number }> = [];
    for (let start = 0; start < width * height; start += 1) {
      if (coloured[start] !== 1) continue;
      coloured[start] = 2;
      const queue = [start];
      let sx = 0;
      let sy = 0;
      let [minX, maxX, minY, maxY] = [width, 0, height, 0];
      for (let head = 0; head < queue.length; head += 1) {
        const at = queue[head]!;
        const x = at % width;
        const y = (at - x) / width;
        sx += x;
        sy += y;
        [minX, maxX, minY, maxY] = [
          Math.min(minX, x),
          Math.max(maxX, x),
          Math.min(minY, y),
          Math.max(maxY, y)
        ];
        for (const next of [at - 1, at + 1, at - width, at + width])
          if (
            next >= 0 &&
            next < width * height &&
            Math.abs((next % width) - x) <= 1 &&
            coloured[next] === 1
          ) {
            coloured[next] = 2;
            queue.push(next);
          }
      }
      blobs.push({
        x: sx / queue.length,
        y: sy / queue.length,
        size: queue.length,
        w: maxX - minX + 1,
        h: maxY - minY + 1
      });
    }
    return { width, blobs: blobs.sort((a, b) => b.size - a.size) };
  }, picture);
  const scale = found.width / box.width;
  return found.blobs
    .filter(
      (blob) =>
        blob.w >= 4 * scale &&
        blob.h >= 4 * scale &&
        blob.w <= 48 * scale &&
        Math.max(blob.w, blob.h) <= 1.35 * Math.min(blob.w, blob.h) &&
        blob.size >= 0.6 * blob.w * blob.h
    )
    .map((blob) => ({
      x: Math.round(box.x + blob.x / scale),
      y: Math.round(box.y + blob.y / scale)
    }));
}

/** The note id the lens's hover card names while the pointer rests at a point, or null. */
async function noteUnder(page: Page, lens: Locator, x: number, y: number): Promise<string | null> {
  await page.mouse.move(x, y);
  const card = lens.locator("[data-library-hover]");
  try {
    await expect(card).toHaveCount(1, { timeout: 1_200 });
  } catch {
    return null;
  }
  return card.getAttribute("data-library-hover");
}

/** A note on the living graph's canvas found by its pixels and confirmed by its hover card. */
async function findLivingNote(
  page: Page,
  lens: Locator,
  canvas: Locator,
  avoid: ReadonlySet<string> = new Set()
): Promise<{ x: number; y: number; id: string }> {
  await page.mouse.move(5, 5);
  const shot = await stableShot(canvas);
  const dots = await dotCentres(page, canvas, shot);
  for (const dot of dots.slice(0, 16)) {
    await page.mouse.move(5, 5);
    const id = await noteUnder(page, lens, dot.x, dot.y);
    if (id && !avoid.has(id)) return { ...dot, id };
  }
  throw new Error(`No note found on the living graph by its pixels (${dots.length} dots seen)`);
}

/** The branch canvas's readout heading while it reads a note ("Nota" kicker), or null. */
const readoutNote = (lens: Locator) =>
  lens.evaluate((host) => {
    const heading = host.querySelector("[data-viz-readout] h2");
    const kicker = heading?.previousElementSibling?.textContent ?? "";
    return /^(Nota|Note)$/u.test(kicker.trim()) ? (heading?.textContent ?? null) : null;
  });

/** A real drag: down, `steps` moves over `durationMs`, a rest of `restMs`, up. */
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs: number,
  restMs: number,
  steps = 20
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let at = 1; at <= steps; at += 1) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * at) / steps,
      from.y + ((to.y - from.y) * at) / steps
    );
    await page.waitForTimeout(durationMs / steps);
  }
  await page.waitForTimeout(restMs);
  await page.mouse.up();
}

/** What the read answers, counted as the lens counts it (`buildLibraryModel`). */
async function readLibrary(page: Page) {
  return page.evaluate(async () => {
    const app = (
      window as unknown as {
        app: { relations: { library: (input: object) => Promise<unknown> } };
      }
    ).app;
    const started = performance.now();
    const answer = (await app.relations.library({})) as {
      topics: Array<{ id: string; title: string; areaId: string }>;
      notes: Array<{ id: string; title: string; topicId: string | null }>;
      edges: Array<{ a: string; b: string; suggested: boolean }>;
      truncated: boolean;
    } | null;
    const ms = performance.now() - started;
    if (!answer) return null;
    const bytes = JSON.stringify(answer).length;
    const topics = new Map(answer.topics.map((topic) => [topic.id, topic]));
    const ids = new Set(answer.notes.map((note) => note.id));
    const areaNotes = new Map<string, number>();
    let unplaced = 0;
    for (const note of answer.notes) {
      const topic = note.topicId === null ? undefined : topics.get(note.topicId);
      const area = topic ? topics.get(topic.areaId) : undefined;
      if (topic && area) areaNotes.set(area.id, (areaNotes.get(area.id) ?? 0) + 1);
      else unplaced += 1;
    }
    let edges = 0;
    let suggestions = 0;
    const degree = new Map<string, number>();
    for (const edge of answer.edges) {
      if (!ids.has(edge.a) || !ids.has(edge.b) || edge.a === edge.b) continue;
      edges += 1;
      if (edge.suggested) suggestions += 1;
      degree.set(edge.a, (degree.get(edge.a) ?? 0) + 1);
      degree.set(edge.b, (degree.get(edge.b) ?? 0) + 1);
    }
    const areas = [...areaNotes.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([id, notes]) => ({ title: topics.get(id)!.title, notes }));
    return {
      ms,
      bytes,
      truncated: answer.truncated,
      notes: answer.notes.length,
      connections: edges - suggestions,
      suggestions,
      areas,
      unplaced,
      titles: answer.notes.map((note) => note.title),
      degree: Object.fromEntries(degree)
    };
  });
}

const libraryReads = async (electronApp: ElectronApplication) =>
  ((await readIpcTrace(electronApp))?.entries ?? []).filter(
    (entry) => entry.channel === libraryChannel
  ).length;

const quantile = (values: number[], share: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
};
const round = (value: number) => Math.round(value * 10) / 10;

test("F7 Grafo vivo: the whole library drawn live in the built app, dragged, searched, turned into a globe and back to a branch", async () => {
  test.setTimeout(25 * 60_000);
  const run = journeysRun();
  const shots = join(run.evidenceDir, profile);
  await mkdir(shots, { recursive: true });
  const seen: Watch = { errors: [], glLines: [], workers: [] };
  const metrics: Record<string, unknown> = {};
  const shotPaths: Record<string, string> = {};
  const snap = async (page: Page, name: string) => {
    const path = join(shots, `${name}.png`);
    await page.screenshot({ path });
    shotPaths[name] = path;
  };

  let session: MemoraSession = await openClone(run, profile);
  try {
    let page = session.page;
    watch(page, seen);
    await waitForDatabase(page, 180_000);
    await watchCsp(page);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });

    // 1. Map › Grafo: the "Ver" switch offers three scopes; "Todos os ramos" draws the whole library.
    await pressShortcut(session, "Meta+5");
    await page.getByRole("tab", { name: "Grafo" }).click();
    const scopes = page.locator("[data-map-graph-scope]");
    await expect(scopes.getByRole("button")).toHaveCount(3);
    await expect(scopes.getByRole("button")).toHaveText(["Um ramo", "Todos os ramos", "Globo 3D"]);
    // A new workspace's Map is the Grafo, its first tab, with the whole library as a globe (the
    // owner's request of 2026-12-10); "Um ramo" is one click away.
    await expect(page.getByRole("tab").first()).toHaveText("Grafo");
    await expect(scopes.getByRole("button", { name: "Globo 3D" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(surface(page, "map-globe")).toHaveAttribute("data-state", "success", {
      timeout: 90_000
    });
    await snap(page, "0-default-globe");
    await scopes.getByRole("button", { name: "Um ramo" }).click();
    await expect(surface(page, "map-relations").first()).toHaveAttribute("data-state", "success", {
      timeout: 90_000
    });
    await snap(page, "0-branch");

    // The clock of the first open: a frame loop in the page from the click (rAF deltas, success,
    // the layout's status), and canvas shots polled from here until the picture is drawn.
    await page.evaluate(() => {
      const host = window as unknown as {
        __vivo?: {
          t0: number | null;
          deltas: number[];
          success: number | null;
          runningSeen: number | null;
          runningGone: number | null;
        };
      };
      const state = { t0: null, deltas: [], success: null, runningSeen: null, runningGone: null };
      host.__vivo = state as never;
      document.addEventListener(
        "click",
        (event) => {
          const target = event.target as HTMLElement | null;
          if (state.t0 !== null || !target?.closest("[data-map-graph-scope]")) return;
          state.t0 = performance.now() as never;
          let last = performance.now();
          const tick = (time: number) => {
            (state.deltas as number[]).push(time - last);
            last = time;
            const lens = document.querySelector('[data-surface="map-library"]');
            if (state.success === null && lens?.getAttribute("data-state") === "success")
              state.success = (time - state.t0!) as never;
            const running = document.querySelector("[data-library-running]") !== null;
            if (running && state.runningSeen === null)
              state.runningSeen = (time - state.t0!) as never;
            if (!running && state.runningSeen !== null && state.runningGone === null)
              state.runningGone = (time - state.t0!) as never;
            if (
              time - state.t0! < 3_000 ||
              (state.runningSeen !== null && state.runningGone === null)
            )
              requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        },
        { capture: true }
      );
    });
    await clearIpcTrace(session.electronApp);
    const workersBefore = seen.workers.length;
    const clickedAt = Date.now();
    await scopes.getByRole("button", { name: "Todos os ramos" }).click();
    const lens = surface(page, "map-library");
    const canvasHost = lens.locator("[data-library-canvas]");
    const canvas = canvasHost.locator("canvas").first();
    let firstDrawnMs: number | null = null;
    for (let attempt = 0; attempt < 300 && firstDrawnMs === null; attempt += 1) {
      if ((await canvas.count()) > 0 && (await canvas.isVisible())) {
        const [stats] = await imageStats(page, [await canvas.screenshot()]);
        if (stats!.colours >= 8) firstDrawnMs = Date.now() - clickedAt;
      } else await page.waitForTimeout(30);
    }
    await expect(lens, "the whole-library lens did not reach success").toHaveAttribute(
      "data-state",
      "success",
      { timeout: 90_000 }
    );
    expect(firstDrawnMs, "the living graph never drew a picture").not.toBeNull();
    await expect(
      lens.locator("[data-library-failure]"),
      "the scene reported a failure"
    ).toHaveCount(0);
    // The frame loop ends 3 s after the click (or when the layout stops, if later).
    await page.waitForFunction(
      () => {
        const state = (
          window as unknown as {
            __vivo: { t0: number; runningGone: number | null; runningSeen: number | null };
          }
        ).__vivo;
        return (
          performance.now() - state.t0 > 3_100 &&
          (state.runningSeen === null || state.runningGone !== null)
        );
      },
      null,
      { timeout: 60_000 }
    );
    const clock = await page.evaluate(
      () =>
        (
          window as unknown as {
            __vivo: {
              deltas: number[];
              success: number | null;
              runningSeen: number | null;
              runningGone: number | null;
            };
          }
        ).__vivo
    );
    const deltas = clock.deltas.slice(1);
    metrics.open = {
      successMs: clock.success === null ? null : round(clock.success),
      firstDrawnMs,
      runningSeenMs: clock.runningSeen === null ? null : round(clock.runningSeen),
      runningGoneMs: clock.runningGone === null ? null : round(clock.runningGone),
      frames: deltas.length,
      frameMeanMs: round(deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length)),
      frameP95Ms: round(quantile(deltas, 0.95)),
      frameMaxMs: round(Math.max(0, ...deltas))
    };
    // The layout is the real Worker: one was created for the lens, and it worked ("Organizando…").
    const livingWorkers = seen.workers.slice(workersBefore);
    metrics.workers = livingWorkers.map((worker) => worker.url.replace(/^.*\//u, ""));
    expect(
      livingWorkers.some((worker) => /\/worker-[^/]*\.js$/u.test(worker.url)),
      `no living-graph worker was created (workers: ${livingWorkers.map((w) => w.url).join(", ") || "none"})`
    ).toBe(true);
    expect(
      clock.runningSeen,
      "the layout never said it was at work (no frame came)"
    ).not.toBeNull();
    await expect(lens.locator("[data-library-running]")).toHaveCount(0, { timeout: 60_000 });
    expect(await libraryReads(session.electronApp), "the lens read the library").toBeGreaterThan(0);

    // The canvas is WebGL, drawn in several colours; the identity of both is kept for step 5 and 6.
    const isWebgl = await canvas.evaluate((node) => {
      const gl = (node as HTMLCanvasElement).getContext("webgl2");
      const host = window as unknown as { __vivoGl?: unknown; __vivoCanvas?: unknown };
      host.__vivoGl = gl;
      host.__vivoCanvas = node;
      return gl !== null;
    });
    expect(isWebgl, "the living graph's canvas is not a WebGL2 canvas").toBe(true);

    // The teach strip lies over the canvas's foot and takes the first Esc: put away first.
    const teachDismiss = lens.locator("[data-library-teach-dismiss]").first();
    if ((await teachDismiss.count()) > 0) await teachDismiss.click();
    await page.mouse.move(5, 5);
    const rest = await stableShot(canvas);
    const [restStats] = await imageStats(page, [rest]);
    expect(restStats!.colours, "the canvas is (nearly) one colour").toBeGreaterThan(12);
    await snap(page, "1-library");

    // The headline's counts and the key's ramos are what the real read answers.
    const read = (await readLibrary(page))!;
    expect(read, "relations.library answered null on BASE-J").not.toBeNull();
    metrics.read = {
      ms: round(read.ms),
      bytes: read.bytes,
      notes: read.notes,
      truncated: read.truncated
    };
    // Spaced as the interface spaces a count (a no-break space): read with plain spaces.
    const headline = (
      (await lens.locator("[data-library-host] header h2").textContent()) ?? ""
    ).replace(/\s/gu, " ");
    const number = (value: number) => value.toLocaleString("pt-BR");
    expect(headline).toContain(`${number(read.notes)} nota`);
    expect(headline).toContain(`${number(read.connections)} conex`);
    if (read.suggestions > 0) expect(headline).toContain(`${number(read.suggestions)} sugest`);
    expect(headline).toContain(`${number(read.areas.length)} ramo`);
    const more = lens.locator("[data-library-areas-more]");
    if ((await more.count()) > 0) await more.click();
    const keyRows = await lens
      .locator("[data-library-areas] [data-library-area]")
      .evaluateAll((rows) =>
        rows.map((row) => (row.getAttribute("aria-label") ?? "").replace(/\s/gu, " "))
      );
    const expectedRows = [
      ...read.areas.map((area) => ({ title: area.title, notes: area.notes })),
      ...(read.unplaced > 0 ? [{ title: "Sem lugar", notes: read.unplaced }] : [])
    ];
    expect(keyRows.length, `the key lists ${keyRows.join(" | ")}`).toBe(expectedRows.length);
    expectedRows.forEach((row, at) => {
      const label = keyRows[at]!;
      if (row.title.trim() !== "") expect(label.startsWith(`${row.title}, `), label).toBe(true);
      expect(label, `the key's row ${at}`).toMatch(
        new RegExp(`, ${number(row.notes)} notas?$`, "u")
      );
    });
    metrics.ramos = keyRows;

    // 2. A note chosen with a click: the panel reads it out and the rest of the picture recedes.
    const note = await findLivingNote(page, lens, canvas);
    const noteTitle = (
      await lens.locator("[data-library-hover] span").first().textContent()
    )?.trim();
    await page.mouse.click(note.x, note.y);
    const chosen = lens.locator(`[data-library-note="${note.id}"]`);
    await expect(chosen, "the click did not choose the note").toBeVisible();
    await expect(chosen.locator("h2").first()).toHaveText(noteTitle ?? "");
    // Its connections: the counts line sums to the note's relations in the read, and they are listed.
    const degree = (read.degree as Record<string, number>)[note.id] ?? 0;
    const countsLine = (
      (await chosen.locator("[data-library-note-counts]").textContent()) ?? ""
    ).replace(/\s/gu, " ");
    expect(
      (countsLine.match(/\d+/gu) ?? []).reduce((sum, value) => sum + Number(value), 0),
      `the chosen note's counts "${countsLine}"`
    ).toBe(degree);
    if (degree > 0) await expect(lens.locator("[data-library-connection]").first()).toBeVisible();
    await page.mouse.move(5, 5);
    const chosenShot = await stableShot(canvas);
    await snap(page, "2-chosen");
    const [, chosenStats] = await imageStats(page, [rest, chosenShot]);
    metrics.chosen = {
      title: noteTitle,
      connections: degree,
      luminanceRest: round(restStats!.luminance),
      luminanceChosen: round(chosenStats!.luminance)
    };
    expect(
      chosenStats!.luminance,
      "the picture did not recede around the chosen note"
    ).toBeLessThan(restStats!.luminance);
    await canvasHost.focus();
    await page.keyboard.press("Escape");
    await expect(lens.locator("[data-library-note]"), "Esc did not clear the choice").toHaveCount(
      0
    );

    // 3. A note dragged ~200 px over ~400 ms, held still 150 ms and let go stays where it was left.
    const box = (await canvas.boundingBox())!;
    const held = await findLivingNote(page, lens, canvas);
    const towardMiddle = held.x < box.x + box.width / 2 ? 1 : -1;
    const release = { x: held.x + towardMiddle * 200, y: held.y };
    await drag(page, held, release, 400, 150);
    const pinnedChip = lens.locator('[data-library-chip="pinned"]');
    await expect(pinnedChip).toContainText("1 nota fixada");
    await page.mouse.move(5, 5);
    const pinnedShot = await stableShot(canvas);
    await snap(page, "3-pinned");
    const nearest = (await dotCentres(page, canvas, pinnedShot))
      .map((dot) => Math.hypot(dot.x - release.x, dot.y - release.y))
      .sort((a, b) => a - b)[0];
    metrics.pinOffsetPx = nearest === undefined ? null : round(nearest);
    expect(nearest ?? Infinity, "no dot lies near the point the note was let go").toBeLessThan(8);
    expect(
      await noteUnder(page, lens, release.x, release.y),
      "the note under the release point is not the one dragged"
    ).toBe(held.id);
    await page.mouse.move(5, 5);
    // Kept across a scope switch (the lens is built again and reads its pins back).
    await scopes.getByRole("button", { name: "Um ramo" }).click();
    await expect(surface(page, "map-relations").first()).toHaveAttribute("data-state", "success");
    await expect(lens).toHaveCount(0);
    await page.waitForTimeout(500);
    metrics.livingWorkerClosedOnLeave = livingWorkers.every((worker) => worker.closedAt !== null);
    await scopes.getByRole("button", { name: "Todos os ramos" }).click();
    await expect(lens).toHaveAttribute("data-state", "success", { timeout: 60_000 });
    await expect(pinnedChip, "the pin was lost across a scope switch").toContainText(
      "1 nota fixada"
    );

    // ...and across a restart of the app on the same profile.
    await session.close();
    session = await launchMemora({ run, userDataDir: profileDir(run, profile) });
    page = session.page;
    watch(page, seen);
    await waitForDatabase(page, 180_000);
    await watchCsp(page);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });
    if ((await surface(page, "map-library").count()) === 0) {
      await pressShortcut(session, "Meta+5");
      await page.getByRole("tab", { name: "Grafo" }).click();
      const scopeRow = page.locator("[data-map-graph-scope]");
      const web = scopeRow.getByRole("button", { name: "Todos os ramos" });
      if ((await web.getAttribute("aria-pressed")) !== "true") await web.click();
    }
    const lensAgain = surface(page, "map-library");
    await expect(lensAgain).toHaveAttribute("data-state", "success", { timeout: 90_000 });
    const pinnedAgain = lensAgain.locator('[data-library-chip="pinned"]');
    await expect(pinnedAgain, "the pin was lost across a restart").toContainText("1 nota fixada");
    await snap(page, "3b-pin-after-restart");
    await pinnedAgain.getByRole("button", { name: "Soltar as notas fixadas" }).click();
    await expect(pinnedAgain, "Soltar did not let the note go").toHaveCount(0);

    // From here on the second launch: its lens, canvas and scope switch.
    const live = surface(page, "map-library");
    const liveHost = live.locator("[data-library-canvas]");
    const liveCanvas = liveHost.locator("canvas").first();
    const liveScopes = page.locator("[data-map-graph-scope]");
    const teachAgain = live.locator("[data-library-teach-dismiss]").first();
    if ((await teachAgain.count()) > 0) await teachAgain.click();
    await expect(live.locator("[data-library-running]")).toHaveCount(0, { timeout: 60_000 });

    // 4. The search: a word of a note's title lists its results and holds them up in the picture.
    await lexicalSearchOnly(session.electronApp);
    const word =
      read.titles.flatMap((title) => title.split(/[^\p{L}]+/u)).find((part) => part.length >= 6) ??
      read.titles[0]!.split(/\s+/u)[0]!;
    await page.mouse.move(5, 5);
    const beforeSearch = await stableShot(liveCanvas);
    await live.getByPlaceholder("Buscar notas, tópicos e fontes").fill(word);
    await expect(live.locator('[data-library-results="ready"]')).toBeVisible({ timeout: 30_000 });
    const hits = await live.locator("[data-library-results-list] [data-library-hit]").count();
    expect(hits, `no result for "${word}"`).toBeGreaterThan(0);
    const searchChip = live.locator('[data-library-chip="search"]');
    await expect(searchChip).toContainText(`“${word}”`);
    await expect(searchChip).toContainText(/\d+\sresultados?/u);
    await page.mouse.move(5, 5);
    const searched = await stableShot(liveCanvas);
    await snap(page, "4-search");
    const [beforeStats, searchedStats] = await imageStats(page, [beforeSearch, searched]);
    metrics.search = {
      word,
      hits,
      chip: (await searchChip.textContent())?.trim(),
      luminanceBefore: round(beforeStats!.luminance),
      luminanceSearched: round(searchedStats!.luminance)
    };
    expect(searchedStats!.luminance, "the picture did not recede around the results").toBeLessThan(
      beforeStats!.luminance
    );
    await searchChip.getByRole("button").click();
    await expect(searchChip).toHaveCount(0);
    await expect(live.locator("[data-library-results]")).toHaveCount(0);

    // 5. "Globo 3D": the same lens and canvas morph; the library is not read again.
    await page.evaluate(() => {
      const host = window as unknown as {
        __vivoSection?: Element | null;
        __vivoCanvas?: unknown;
        __vivoGl?: unknown;
      };
      host.__vivoSection = document.querySelector('[data-surface="map-library"]');
      const canvas = document.querySelector("[data-library-canvas] canvas") as HTMLCanvasElement;
      host.__vivoCanvas = canvas;
      host.__vivoGl = canvas.getContext("webgl2");
    });
    await clearIpcTrace(session.electronApp);
    await liveScopes.getByRole("button", { name: "Globo 3D" }).click();
    const globe = surface(page, "map-globe");
    await expect(globe).toHaveAttribute("data-state", "success");
    const sameScene = () =>
      page.evaluate(() => {
        const host = window as unknown as {
          __vivoSection?: Element | null;
          __vivoCanvas?: unknown;
          __vivoGl?: unknown;
        };
        const canvas = document.querySelector("[data-library-canvas] canvas") as HTMLCanvasElement;
        return {
          section: document.querySelector('[data-surface="map-globe"]') === host.__vivoSection,
          canvas: canvas === host.__vivoCanvas,
          gl: canvas?.getContext("webgl2") === host.__vivoGl
        };
      });
    expect(await sameScene(), "the globe is not the same lens and scene").toEqual({
      section: true,
      canvas: true,
      gl: true
    });
    const globeHost = globe.locator("[data-library-canvas]");
    const globeCanvas = globeHost.locator("canvas").first();
    // The globe turns by itself (its first-show turn, then the idle turn once the hand has rested
    // 10 s): a click on empty space is the person's input, which holds it still while the walk looks.
    const gbox = (await globeCanvas.boundingBox())!;
    const empty = { x: gbox.x + 40, y: gbox.y + gbox.height - 40 };
    const holdStill = async () => {
      await page.mouse.click(empty.x, empty.y);
      await page.mouse.move(5, 5);
    };
    await expect(globe.locator("[data-library-running]")).toHaveCount(0, { timeout: 60_000 });
    await page.waitForTimeout(1_500);
    await snap(page, "5-globe");
    expect(await noteUnder(page, globe, empty.x, empty.y)).toBeNull();
    await holdStill();
    const ball = await stableShot(globeCanvas, "the globe");
    expect(await libraryReads(session.electronApp), "the morph read the library again").toBe(0);
    // A drag on empty space turns the ball; the same drag back brings it roughly where it was.
    await drag(page, empty, { x: empty.x + 160, y: empty.y - 20 }, 300, 120, 12);
    await page.mouse.move(5, 5);
    const turned = await stableShot(globeCanvas, "the turned globe");
    await snap(page, "5b-globe-turned");
    await drag(page, { x: empty.x + 160, y: empty.y - 20 }, empty, 300, 120, 12);
    await page.mouse.move(5, 5);
    const back = await stableShot(globeCanvas, "the globe turned back");
    const [, turnedStats, backStats] = await imageStats(page, [ball, turned, back]);
    metrics.orbit = { turnedDiff: round(turnedStats!.diff), backDiff: round(backStats!.diff) };
    expect(turnedStats!.diff, "the drag on empty space did not turn the globe").toBeGreaterThan(1);
    expect(backStats!.diff, "the drag back did not bring the globe back").toBeLessThan(
      turnedStats!.diff / 2
    );
    // The wheel goes into the ball until the lens says so; "Ver o globo inteiro" comes back out.
    const middle = { x: gbox.x + gbox.width / 2, y: gbox.y + gbox.height / 2 };
    const inside = globe.locator("[data-library-inside]");
    let wheels = 0;
    for (; wheels < 80 && (await inside.count()) === 0; wheels += 1) {
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(120);
    }
    metrics.wheelsToInside = wheels;
    await expect(inside, "the wheel never went inside the globe").toBeVisible();
    await expect(inside).toContainText("Dentro do globo");
    await page.mouse.move(5, 5);
    await snap(page, "5c-inside");
    await inside.getByRole("button", { name: "Ver o globo inteiro" }).click();
    await expect(inside).toHaveCount(0, { timeout: 10_000 });
    await page.waitForTimeout(1_000);
    await holdStill();
    await stableShot(globeCanvas, "the globe seen whole again");

    // 6. A double click opens a note beside the Map; closing it gives the same scene back.
    const pinsBefore = await globe.locator('[data-library-chip="pinned"]').count();
    const opened = await findLivingNote(page, globe, globeCanvas);
    await page.mouse.dblclick(opened.x, opened.y);
    await expect(
      page.locator('[data-surface="note"][data-panel-top]'),
      "the double click did not open the note beside the Map"
    ).toBeVisible({ timeout: 30_000 });
    await expect(surface(page, "destination-map-compact")).toBeVisible();
    await snap(page, "6-note-open");
    await page.locator('[data-panel-top] button[aria-label="Fechar painel"]').first().click();
    await expect(page.locator('[data-surface="note"][data-panel-top]')).toHaveCount(0);
    await expect(globe).toHaveAttribute("data-state", "success");
    await expect(liveScopes.getByRole("button", { name: "Globo 3D" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(await sameScene(), "the scene was built again across the note").toEqual({
      section: true,
      canvas: true,
      gl: true
    });
    expect(await globe.locator('[data-library-chip="pinned"]').count()).toBe(pinsBefore);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(800);
    await snap(page, "6b-note-closed");

    // 7. "Um ramo": the branch canvas draws; a note dragged in its notes view offers to let it go.
    await liveScopes.getByRole("button", { name: "Um ramo" }).click();
    const branch = page.locator('[data-surface="map-relations"]:visible');
    await expect(branch).toHaveAttribute("data-state", "success", { timeout: 60_000 });
    const notesView = branch.getByRole("button", { name: "Notas", exact: true });
    if ((await notesView.count()) > 0 && (await notesView.getAttribute("aria-pressed")) !== "true")
      await notesView.click();
    const branchCanvas = branch.locator('[role="application"]');
    await expect(branchCanvas).toBeVisible();
    await page.mouse.move(5, 5);
    await stableShot(branchCanvas, "the branch");
    const branchDots = await dotCentres(page, branchCanvas);
    let grabbed: { x: number; y: number } | null = null;
    for (const dot of branchDots.slice(0, 12)) {
      await page.mouse.move(5, 5);
      await page.mouse.move(dot.x, dot.y);
      const title = await expect
        .poll(() => readoutNote(branch), { timeout: 1_500 })
        .not.toBeNull()
        .then(() => true)
        .catch(() => false);
      if (title) {
        grabbed = dot;
        break;
      }
    }
    expect(
      grabbed,
      `no note found on the branch canvas (${branchDots.length} dots)`
    ).not.toBeNull();
    const bbox = (await branchCanvas.boundingBox())!;
    const toward = grabbed!.x < bbox.x + bbox.width / 2 ? 1 : -1;
    await drag(page, grabbed!, { x: grabbed!.x + toward * 120, y: grabbed!.y + 30 }, 400, 150);
    const unpin = branch.getByRole("button", { name: "Soltar notas fixadas" });
    await expect(unpin, "the branch's drag left no note pinned").toBeVisible();
    await page.mouse.move(5, 5);
    await snap(page, "7-branch-pinned");
    await unpin.click();
    await expect(unpin).toHaveCount(0);

    // The whole walk: no error, no CSP refusal, no GL error (the hit program's INVALID_OPERATION).
    metrics.glLines = seen.glLines.slice(0, 5);
    metrics.glLineCount = seen.glLines.length;
    metrics.errors = seen.errors.slice(0, 10);
    const csp = await cspSeen(page);
    metrics.csp = csp;
    console.log(`[f7vivo] metrics ${JSON.stringify(metrics)}`);
    await writeFile(join(shots, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
    expect(
      seen.glLines.filter((line) => line.includes("GL_INVALID_OPERATION")),
      "GL_INVALID_OPERATION in the console"
    ).toEqual([]);
    expect(seen.glLines, "GL errors in the console").toEqual([]);
    expect(csp, "content-security-policy refusals").toEqual([]);
    expect(seen.errors, "console errors or page errors").toEqual([]);
  } finally {
    await writeFile(join(shots, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`).catch(
      () => undefined
    );
    // The most telling pictures, where the orchestrator reads them.
    const out = join(run.repoRoot, ".cache", "f7", "grafo-vivo");
    await mkdir(out, { recursive: true }).catch(() => undefined);
    for (const name of [
      "1-library",
      "2-chosen",
      "3-pinned",
      "4-search",
      "5-globe",
      "5c-inside",
      "6b-note-closed",
      "7-branch-pinned"
    ])
      if (shotPaths[name])
        await copyFile(shotPaths[name]!, join(out, `${name}.png`)).catch(() => undefined);
    await session.close();
  }
});
