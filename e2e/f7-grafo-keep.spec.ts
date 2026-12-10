// F7 trial, the owner's requests of 11-29 on the Map's Grafo: the context panel is left out while the
// Map shows only its own surface; a note opened from the Grafo and closed gives the picture back as
// it was (same layout, zoom and position, nothing read or drawn again); a right click on a note
// centres the Grafo on it, and Esc or the mouse's Back button return to the branch as it was. The
// walk finds a note on the canvas by pointing (the canvas has no DOM for its dots), chooses it, and
// compares the canvas's pixels before and after each round trip.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";
import { expectStack, StepLog, surface } from "./support/workspace-steps.js";

const lenses = (page: Page): Locator => surface(page, "map-relations");
/** The lens on screen: the branch's stays mounted, hidden, beneath a centred note's. */
const shownLens = (page: Page): Locator => page.locator('[data-surface="map-relations"]:visible');
const canvasOf = (page: Page): Locator => shownLens(page).locator('[role="application"]');

/** The canvas's pixels once two shots a beat apart are the same (see J8's `stableShot`). */
async function stableShot(canvas: Locator): Promise<Buffer> {
  let last = await canvas.screenshot();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await canvas.page().waitForTimeout(250);
    const next = await canvas.screenshot();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error("The canvas never settled on one frame (it kept changing for 5 s)");
}

/** The canvas's settled frame equals the reference; else both are kept beside the shots. */
async function expectSameFrame(
  page: Page,
  reference: Buffer,
  shots: string,
  name: string,
  message: string
) {
  const frame = await stableShot(canvasOf(page));
  if (!frame.equals(reference)) {
    await writeFile(join(shots, `${name}-reference.png`), reference);
    await writeFile(join(shots, `${name}-after.png`), frame);
  }
  expect(frame.equals(reference), message).toBe(true);
}

/** The readout's heading while it reads a note ("Nota" kicker), or null. */
const readoutNote = (page: Page) =>
  shownLens(page).evaluate((lens) => {
    const heading = lens.querySelector("[data-viz-readout] h2");
    const kicker = heading?.previousElementSibling?.textContent ?? "";
    return /^(Nota|Note)$/u.test(kicker.trim()) ? (heading?.textContent ?? null) : null;
  });

/**
 * The dots' middles on the canvas, largest first: the canvas's own shot, its bright saturated pixels
 * grouped by touch, and of those groups only the filled discs (a dot fills about 0.78 of its square).
 * At rest a dot wears its topic's colour; its topic's area wears the same hue, darker: a test on
 * saturation alone joined a dot to its area and aimed at the area's middle, which only by chance lay
 * over a note (it failed on the base recorded 2026-12-03). Labels and lines are grey.
 */
async function dotCentres(page: Page): Promise<Array<{ x: number; y: number }>> {
  const canvas = canvasOf(page);
  const box = (await canvas.boundingBox())!;
  const shot = (await canvas.screenshot()).toString("base64");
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
  }, shot);
  const scale = found.width / box.width;
  return found.blobs
    .filter(
      (blob) =>
        blob.w >= 6 * scale &&
        blob.h >= 6 * scale &&
        blob.w <= 48 * scale &&
        Math.max(blob.w, blob.h) <= 1.35 * Math.min(blob.w, blob.h) &&
        blob.size >= 0.6 * blob.w * blob.h
    )
    .map((blob) => ({
      x: Math.round(box.x + blob.x / scale),
      y: Math.round(box.y + blob.y / scale)
    }));
}

/**
 * A point over a note: the pointer rests on each dot (the readout waits 100 ms) until one reads. The
 * picture settles first: a Grafo just opened still eases into place, and a dot read while it moved
 * was some pixels off by the click (2026-12-03: 14 px, the click fell beside the note).
 */
async function findNote(page: Page): Promise<{ x: number; y: number; title: string }> {
  await page.mouse.move(5, 5);
  await stableShot(canvasOf(page));
  const dots = await dotCentres(page);
  for (const dot of dots.slice(0, 12)) {
    await page.mouse.move(5, 5);
    await page.mouse.move(dot.x, dot.y);
    const title = await expect
      .poll(() => readoutNote(page), { timeout: 1_500 })
      .not.toBeNull()
      .then(() => readoutNote(page))
      .catch(() => null);
    if (title) return { ...dot, title };
  }
  throw new Error(`No note found on the canvas by pointing (${dots.length} dots seen)`);
}

test("F7 Grafo: the panel left out, the picture kept across a note, a right click centres, Esc and Back return", async () => {
  test.setTimeout(20 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7grafo");
  const { page } = session;
  const shots = join(run.evidenceDir, "f7grafo");
  await mkdir(shots, { recursive: true });
  const steps = new StepLog(session, "f7grafo");
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });

    // Map > Grafo, on the largest area (the lens's own choice when the Map is opened without one).
    await pressShortcut(session, "Meta+5");
    await page.getByRole("tab", { name: "Grafo" }).click();
    // The Grafo opens on the whole library as a globe (the owner's request of 2026-12-10): this
    // journey reads one branch.
    await page.locator("[data-map-graph-scope]").getByRole("button", { name: "Um ramo" }).click();
    await expect(lenses(page), "the Grafo did not reach success").toHaveAttribute(
      "data-state",
      "success",
      { timeout: 90_000 }
    );
    await expect(canvasOf(page), "no canvas (no WebGL in this window?)").toBeVisible();
    await steps.step("grafo");

    // 1. Nothing open beside the Map: the context panel is left out.
    await expect(
      page.locator('[data-surface="context-panel"]'),
      "the context panel shows beside a Map with nothing open"
    ).toHaveCount(0);

    // A note chosen with a click, the pointer then moved off the canvas: the reference frame.
    const note = await findNote(page);
    await page.mouse.click(note.x, note.y);
    await page.mouse.move(5, 5);

    const reference = await stableShot(canvasOf(page));
    await page.screenshot({ path: join(shots, "1-reference.png") });

    // 2. A double click opens the note beside the Map; closing it gives the same picture back.
    await page.mouse.dblclick(note.x, note.y);
    await expect(
      page.locator('[data-surface="note"][data-panel-top]'),
      "the double click did not open the note beside the Map"
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.locator('[data-surface="context-panel"]'),
      "the context panel did not come back with the note"
    ).toHaveCount(1);
    const lensBefore = await lenses(page).elementHandle();
    await page.locator('[data-panel-top] button[aria-label="Fechar painel"]').first().click();
    await expect(page.locator('[data-surface="note"][data-panel-top]')).toHaveCount(0);
    await page.mouse.move(5, 5);
    expect(
      await page.evaluate(
        (before) => before === document.querySelector('[data-surface="map-relations"]'),
        lensBefore
      ),
      "the Grafo was built again after the note closed"
    ).toBe(true);
    await expectSameFrame(
      page,
      reference,
      shots,
      "note",
      "the Grafo's picture changed across the note (layout, zoom or position)"
    );
    await steps.step("note-round-trip");

    // 3. A right click on the note centres the Grafo on it; Esc returns to the branch as it was.
    await page.mouse.click(note.x, note.y, { button: "right" });
    await expectStack(
      page,
      "map",
      (stack) => decodeURIComponent(stack.root).includes("scope=memora://note/"),
      "the right click centred the Grafo on a note"
    );
    await expect(shownLens(page)).toHaveCount(1);
    await page.screenshot({ path: join(shots, "2-centred.png") });
    await page.keyboard.press("Escape");
    await expectStack(
      page,
      "map",
      (stack) => !decodeURIComponent(stack.root).includes("scope=memora://note/"),
      "Esc returned to the branch"
    );
    await page.mouse.move(5, 5);
    await expectSameFrame(
      page,
      reference,
      shots,
      "esc",
      "the branch's picture changed across Esc (layout, zoom, position or the chosen note)"
    );
    await steps.step("centre-esc");

    // 4. Again, and the mouse's Back button returns.
    await page.mouse.click(note.x, note.y, { button: "right" });
    await expectStack(
      page,
      "map",
      (stack) => decodeURIComponent(stack.root).includes("scope=memora://note/"),
      "the second right click centred the Grafo"
    );
    const cdp = await page.context().newCDPSession(page);
    for (const type of ["mousePressed", "mouseReleased"] as const)
      await cdp.send("Input.dispatchMouseEvent", {
        type,
        x: 400,
        y: 400,
        button: "back",
        buttons: type === "mousePressed" ? 8 : 0,
        clickCount: 1
      });
    await expectStack(
      page,
      "map",
      (stack) => !decodeURIComponent(stack.root).includes("scope=memora://note/"),
      "the mouse's Back returned to the branch"
    );
    await page.mouse.move(5, 5);
    await expectSameFrame(
      page,
      reference,
      shots,
      "back",
      "the branch's picture changed across Back"
    );
    await page.screenshot({ path: join(shots, "3-back.png") });
    await steps.step("centre-back");
  } finally {
    await session.close();
  }
});
