// Bar 5 (b) page script (loaded inline by electron.cjs): draws the level-1 scene on a 1440 × 900
// canvas at ratio 2, at zoom 1, 2, 4 and 8, 65 frames per step along a fixed pan path, each frame
// read back by one pixel so the drawing has completed. Dark theme colours (tokens.css, design §3.4).
/* global window, document, requestAnimationFrame */
(function () {
  const S = window.SCENE;
  const lands = ["#6a4335", "#265451", "#51476c", "#463a1c", "#13414b", "#373d37"];
  const colours = {
    sheet: "#171e28",
    none: "#202b39",
    fresh: "#22a7b8",
    thin: "#7a899f",
    thick: "#b6c3d3",
    text: "#e4eaf2"
  };
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d", { alpha: false });
  const R = S.pitch / Math.sqrt(3);
  const hx = [0, 1, 2, 3, 4, 5].map((j) => Math.cos(((60 * j - 30) * Math.PI) / 180));
  const hy = [0, 1, 2, 3, 4, 5].map((j) => Math.sin(((60 * j - 30) * Math.PI) / 180));
  const byFill = new Map();
  const fresh = [];
  for (const c of S.cells) {
    if (!byFill.has(c.fill)) byFill.set(c.fill, []);
    byFill.get(c.fill).push(c);
    if (c.fresh) fresh.push(c);
  }
  const fills = [...byFill.keys()].sort((a, b) => a - b);

  function hexes(list, radius, cx, cy, hw, hh) {
    ctx.beginPath();
    let n = 0;
    for (const c of list) {
      if (Math.abs(c.x - cx) > hw + radius || Math.abs(c.y - cy) > hh + radius) continue;
      ctx.moveTo(c.x + radius * hx[0], c.y + radius * hy[0]);
      for (let j = 1; j < 6; j += 1) ctx.lineTo(c.x + radius * hx[j], c.y + radius * hy[j]);
      ctx.closePath();
      n += 1;
    }
    return n;
  }
  function segments(list, cx, cy, hw, hh) {
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 4) {
      const x = list[i];
      const y = list[i + 1];
      if (Math.abs(x - cx) > hw + 2 || Math.abs(y - cy) > hh + 2) continue;
      ctx.moveTo(x, y);
      ctx.lineTo(list[i + 2], list[i + 3]);
    }
  }
  function frame(zoom, cx, cy) {
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = colours.sheet;
    ctx.fillRect(0, 0, 1440, 900);
    ctx.setTransform(2 * zoom, 0, 0, 2 * zoom, 2 * (720 - cx * zoom), 2 * (450 - cy * zoom));
    const hw = 720 / zoom;
    const hh = 450 / zoom;
    let drawn = 0;
    for (const f of fills) {
      ctx.fillStyle = f < 0 ? colours.none : lands[f];
      drawn += hexes(byFill.get(f), R - 0.5 / zoom, cx, cy, hw, hh);
      ctx.fill();
    }
    ctx.fillStyle = colours.fresh;
    hexes(fresh, R - 1 / zoom, cx, cy, hw, hh);
    ctx.fill();
    ctx.lineCap = "round";
    ctx.strokeStyle = colours.thin;
    ctx.lineWidth = 1 / zoom;
    segments(S.thin, cx, cy, hw, hh);
    ctx.stroke();
    ctx.strokeStyle = colours.thick;
    ctx.lineWidth = 1.5 / zoom;
    segments(S.thick, cx, cy, hw, hh);
    ctx.stroke();
    ctx.lineWidth = 2 / zoom;
    ctx.beginPath();
    let start = true;
    for (let i = 0; i < S.coast.length;) {
      if (Number.isNaN(S.coast[i])) {
        start = true;
        i += 1;
        continue;
      }
      if (start) ctx.moveTo(S.coast[i], S.coast[i + 1]);
      else ctx.lineTo(S.coast[i], S.coast[i + 1]);
      start = false;
      i += 2;
    }
    ctx.stroke();
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = colours.text;
    for (const l of S.labels) {
      const x = (l.x - cx) * zoom + 720;
      const y = (l.y - cy) * zoom + 450;
      if (x < -400 || x > 1840 || y < -40 || y > 940) continue;
      ctx.font = l.font;
      ctx.textAlign = l.align;
      ctx.fillText(l.text, x, y);
    }
    if (readback) ctx.getImageData(0, 0, 1, 1);
    return drawn;
  }
  let readback = true;
  // mode "readback" is the gated measure; "record" (no readback: the time to issue the drawing) and
  // "raf" (one frame per animation frame, the interval between frames) are diagnostics only.
  window.runBench = async function (mode = "readback") {
    readback = mode === "readback";
    await document.fonts.ready;
    const steps = [];
    for (const zoom of [1, 2, 4, 8]) {
      const a = zoom === 1 ? [524, 518] : [300, 350];
      const b = zoom === 1 ? [564, 558] : [790, 730];
      const times = [];
      let cells = 0;
      for (let k = 0; k < 65; k += 1) {
        const t = k / 64;
        if (mode === "raf") {
          const t0 = await new Promise((r) => requestAnimationFrame(r));
          cells = frame(zoom, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
          const t1 = await new Promise((r) => requestAnimationFrame(r));
          times.push(t1 - t0);
          continue;
        }
        const t0 = performance.now();
        cells = frame(zoom, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
        times.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0));
      }
      const kept = times.slice(5);
      const sorted = [...kept].sort((x, y) => x - y);
      steps.push({
        zoom,
        frames: kept.length,
        cellsLastFrame: cells,
        median: sorted[Math.floor(sorted.length / 2)],
        p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
        max: sorted[sorted.length - 1],
        warmup: times.slice(0, 5),
        times: kept
      });
    }
    return { mode, steps, cells: S.cells.length };
  };
})();
