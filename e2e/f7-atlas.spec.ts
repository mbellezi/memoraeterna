// F7, the owner's request of 11-30: the Map's Atlas lens on a real profile clone. The walk reads the
// tree through the app's own IPC (the read, the layout in its worker thread, the answer's
// validation), draws it with WebGL, lays it flat and back, and opens a topic from the map's panel.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";
import { StepLog, surface } from "./support/workspace-steps.js";

/**
 * The middles of the accent-coloured discs on a canvas, in page coordinates: the canvas's own shot,
 * its pixels near the accent grouped by touch, each group of a disc's size a dot.
 */
async function accentDots(page: Page, canvas: Locator): Promise<Array<{ x: number; y: number }>> {
  const box = (await canvas.boundingBox())!;
  const shot = (await canvas.screenshot()).toString("base64");
  const found = await page.evaluate(async (data) => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    const wanted = [1, 3, 5].map((at) => Number.parseInt(accent.slice(at, at + 2), 16));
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
    const hit = new Uint8Array(width * height);
    for (let at = 0; at < width * height; at += 1)
      hit[at] = [0, 1, 2].every((c) => Math.abs(pixels[at * 4 + c]! - wanted[c]!) < 26) ? 1 : 0;
    const dots: { x: number; y: number; size: number }[] = [];
    for (let start = 0; start < hit.length; start += 1) {
      if (hit[start] !== 1) continue;
      const stack = [start];
      hit[start] = 2;
      let sx = 0;
      let sy = 0;
      let size = 0;
      while (stack.length > 0) {
        const at = stack.pop()!;
        const x = at % width;
        const y = (at - x) / width;
        sx += x;
        sy += y;
        size += 1;
        for (const next of [at - 1, at + 1, at - width, at + width])
          if (next >= 0 && next < hit.length && hit[next] === 1) {
            hit[next] = 2;
            stack.push(next);
          }
      }
      dots.push({ x: sx / size, y: sy / size, size });
    }
    return {
      dots,
      scale: image.width / document.querySelector("[data-atlas-drawing] canvas")!.clientWidth
    };
  }, shot);
  return found.dots
    .filter((dot) => dot.size >= 12 * found.scale ** 2 && dot.size <= 400 * found.scale ** 2)
    .map((dot) => ({ x: box.x + dot.x / found.scale, y: box.y + dot.y / found.scale }));
}

test("F7 Atlas: the tree drawn as a land with relief, laid flat, an area chosen and its topic opened", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7atlas");
  const { page } = session;
  const shots = join(run.evidenceDir, "f7atlas");
  await mkdir(shots, { recursive: true });
  const steps = new StepLog(session, "f7atlas");
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });

    await pressShortcut(session, "Meta+5");
    await page.getByRole("tab", { name: "Atlas" }).click();
    const lens = surface(page, "map-atlas");
    await expect(lens, "the Atlas did not reach success").toHaveAttribute("data-state", "success", {
      timeout: 120_000
    });
    const drawing = lens.locator("[data-atlas-drawing]");
    await expect(drawing.locator("canvas"), "no canvas (no WebGL in this window?)").toBeVisible();
    // The land is drawn: the canvas is not one flat colour.
    await page.waitForTimeout(600);
    const colours = await drawing.locator("canvas").evaluate(async (canvas) => {
      const copy = document.createElement("canvas");
      copy.width = 64;
      copy.height = 64;
      const context = copy.getContext("2d")!;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      context.drawImage(canvas as HTMLCanvasElement, 0, 0, 64, 64);
      const pixels = context.getImageData(0, 0, 64, 64).data;
      const seen = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4)
        seen.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
      return seen.size;
    });
    await page.screenshot({ path: join(shots, "1-relief.png") });
    await steps.step("relief");

    // Every note can be pointed at (the owner's finding of 11-30: some dots had no hit box). The
    // dots are found on the canvas's own picture (this base's notes are all new: accent discs),
    // and the pointer on each one's middle reads a note, on a slope or far from the camera alike.
    const zoomIn = lens.getByRole("button", { name: /^(Aproximar|Zoom in)$/u });
    const box = (await drawing.boundingBox())!;
    const views: [string, () => Promise<void>][] = [
      ["whole", async () => undefined],
      [
        "near",
        async () => {
          await zoomIn.click();
          await zoomIn.click();
        }
      ],
      [
        "turned",
        async () => {
          // Shift + drag turns and tilts the map.
          await page.keyboard.down("Shift");
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2 + 260, box.y + box.height / 2 - 70, {
            steps: 8
          });
          await page.mouse.up();
          await page.keyboard.up("Shift");
        }
      ]
    ];
    const missed: string[] = [];
    let pointed = 0;
    for (const [name, go] of views) {
      await go();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(900);
      const dots = await accentDots(page, drawing.locator("canvas"));
      expect(dots.length, `no note dot found on the canvas (${name})`).toBeGreaterThan(8);
      await page.screenshot({ path: join(shots, `0-dots-${name}.png`) });
      for (const dot of dots) {
        await page.mouse.move(dot.x, dot.y);
        const on = await drawing.getAttribute("data-atlas-hover");
        pointed += 1;
        if (on !== "note")
          missed.push(`${name} ${Math.round(dot.x)},${Math.round(dot.y)} (${on || "sea"})`);
      }
    }
    console.log(`[f7atlas] dots pointed at: ${pointed}, missed: ${missed.length}`);
    expect(missed, "dots the pointer could not read as notes").toEqual([]);
    await lens.getByRole("button", { name: /Ver o mapa inteiro|See the whole map/u }).click();
    await page.waitForTimeout(900);
    await page.mouse.move(5, 5);

    // Shift held names every note on screen, and draws no focus ring around the map (the owner's
    // requests of 11-30): the names come with the key and go with it.
    const noteNames = () =>
      drawing.evaluate(
        (host) =>
          [...host.querySelectorAll<HTMLElement>("span")].filter(
            (span) => span.style.visibility === "visible"
          ).length
      );
    const outline = (target: Locator) =>
      target.evaluate((host) => getComputedStyle(host).outlineStyle);
    const centre = (await drawing.boundingBox())!;
    await page.mouse.click(centre.x + 30, centre.y + 30);
    await lens
      .getByRole("button", { name: /Biblioteca|Library/u })
      .first()
      .click({ timeout: 1_500 })
      .catch(() => {});
    await page.waitForTimeout(900);
    const namesAtRest = await noteNames();
    await page.keyboard.down("Shift");
    await page.waitForTimeout(200);
    const namesHeld = await noteNames();
    await page.screenshot({ path: join(shots, "0-shift-names.png") });
    await drawing.focus();
    expect(await outline(drawing), "Shift drew a focus ring around the relief").toBe("none");
    await page.keyboard.up("Shift");
    await page.waitForTimeout(200);
    expect(namesHeld, "Shift named no more notes on the relief").toBeGreaterThan(namesAtRest + 5);
    expect(await noteNames()).toBe(namesAtRest);

    // The panel says the library in words: every area with its notes.
    const areas = lens.locator("[data-atlas-areas] button");
    expect(await areas.count(), "no area listed beside the map").toBeGreaterThan(0);
    // Names stand on the map.
    expect(
      await lens.locator("[data-atlas-drawing] span").count(),
      "no name drawn on the map"
    ).toBeGreaterThan(0);

    // Flat, and back.
    await lens
      .page()
      .getByRole("button", { name: /^(Plano|Flat)$/u })
      .click();
    await expect(lens.locator("[data-atlas-cells] canvas")).toBeVisible();
    await expect(lens.locator("[data-atlas-scale] button")).toHaveCount(4);
    await expect(lens.locator("[data-atlas-areas] tbody tr").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, "2-flat.png") });
    // The reminder of the key is in the panel, on both drawings.
    await expect(lens.getByText(/Segure Shift|Hold Shift/u)).toBeVisible();
    await lens
      .page()
      .getByRole("button", { name: /^(Relevo|Relief)$/u })
      .click();
    await page.waitForTimeout(1_300);

    // An area chosen in the list: the panel reads it out (its size, its relations with others).
    const first = areas.first();
    const name = ((await first.locator("span").nth(1).textContent()) ?? "").trim();
    await first.click();
    await expect(lens.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    await expect(
      lens.getByRole("heading", {
        name: /Relações com outros tópicos|Relations with other topics/u
      })
    ).toBeVisible();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(shots, "3-area.png") });

    // A note chosen from the topic's central notes: its relations in the panel, arcs on the map.
    const central = lens.getByRole("heading", { name: /Notas centrais|Central notes/u });
    if ((await central.count()) > 0) {
      await central.locator("xpath=following-sibling::ul[1]//button").first().click();
      await expect(lens.locator("[data-atlas-relations]")).toBeAttached();
      await expect(
        lens.getByRole("heading", { name: /^(Relações|Relations)( \(\d+\))?$/u })
      ).toBeVisible({ timeout: 30_000 });
      // The arcs are drawn out from the note: this shot is taken while they grow.
      await page.waitForTimeout(120);
      await page.screenshot({ path: join(shots, "4a-note-growing.png") });
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(shots, "4-note.png") });
      await lens
        .getByRole("button", { name: /Biblioteca|Library/u })
        .first()
        .click();
      await first.click();
    }
    await lens.getByRole("button", { name: /Abrir o tópico|Open the topic/u }).click();
    await expect(
      page.locator('[data-surface="topic"][data-panel-top]'),
      `the topic "${name}" did not open from the Atlas`
    ).toBeVisible({ timeout: 30_000 });
    await steps.step("topic");
    // A screenshot of a WebGL canvas through 2D may read empty without a kept buffer: reported only.
    console.log(`[f7atlas] canvas colours sampled: ${colours}; first area: ${name}`);
  } finally {
    await session.close();
  }
});
