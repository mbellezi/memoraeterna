// mock-atlas.html: Map › Atlas (gated preview). 2,401 notes, one hexagon each, laid along a level-4 Gosper curve in
// tree order: every area and every topic is one run of the curve, so each is contiguous by construction, and the same
// tree gives the same map byte for byte. Area names sit inside their area on a halo when they fit, else in the sea
// beside their own coast with a short leader; topic names appear only where they fit; a note new this week is its
// hexagon filled in seq-4 (round 3: no dots, no rings); the session trail and "você está aqui" are placed after the
// labels with collision checks.
import { Board, svgText, htmlText, textWidth, wrap, r1, ratio, de2000, simulate } from "./gen-lib.mjs";
import { rail, topbar, mapHeader, figHeader, tokens } from "./gen-common.mjs";

// [area, [[topic, notes, newThisWeek], …]] in tree order
const AREAS = [
  [
    "Memória e aprendizagem",
    [
      ["Modelos da curva do esquecimento", 120, 9],
      ["Procedimentos experimentais", 96, 0],
      ["Linguagem e memória", 84, 0],
      ["Repetição espaçada", 78, 5],
      ["Prática de recuperação", 62, 4],
      ["Efeito de testagem", 48, 0],
      ["Sono e consolidação", 32, 0],
    ],
  ],
  [
    "Literatura brasileira",
    [
      ["Machado de Assis", 118, 4],
      ["Modernismo de 1922", 86, 0],
      ["Clarice Lispector", 72, 0],
      ["Crônica", 58, 3],
      ["Poesia concreta", 44, 0],
      ["Regionalismo", 32, 0],
    ],
  ],
  [
    "Fermentação e alimentos",
    [
      ["Pão de fermentação natural", 92, 14],
      ["Kombucha e kefir", 64, 9],
      ["Queijos", 58, 5],
      ["Conservas e picles", 48, 3],
      ["Microbiologia da fermentação", 38, 0],
    ],
  ],
  [
    "Música e teoria musical",
    [
      ["Harmonia funcional", 82, 7],
      ["Contraponto", 58, 0],
      ["Bossa nova", 54, 5],
      ["Ritmo e métrica", 40, 0],
      ["Afinação e temperamento", 26, 0],
    ],
  ],
  [
    "Ciência aberta",
    [
      ["Dados FAIR", 64, 6],
      ["Replicação", 58, 3],
      ["Pré-registro", 46, 0],
      ["Revisão por pares", 36, 0],
      ["Acesso aberto", 26, 0],
    ],
  ],
  [
    "Estatística e métodos",
    [
      ["Inferência bayesiana", 66, 5],
      ["Modelos mistos", 52, 0],
      ["Tamanho de efeito", 41, 0],
      ["Poder estatístico", 30, 0],
      ["Visualização de dados", 22, 0],
    ],
  ],
  [
    "Filosofia da mente",
    [
      ["Consciência", 58, 2],
      ["Intencionalidade", 44, 0],
      ["Memória e identidade pessoal", 40, 0],
      ["Cognição corporificada", 30, 0],
      ["Livre-arbítrio", 18, 0],
    ],
  ],
  [
    "História da ciência",
    [
      ["Revolução científica", 52, 0],
      ["Darwin e a evolução", 46, 1],
      ["Psicologia experimental do século XIX", 42, 0],
      ["Instrumentos científicos", 40, 0],
    ],
  ],
  [
    "Nutrição",
    [
      ["Fibras e microbiota", 38, 3],
      ["Proteínas", 26, 0],
      ["Jejum", 20, 0],
      ["Micronutrientes", 16, 0],
    ],
  ],
];
const D = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];
const SQ3 = Math.sqrt(3);
const key = (q, r) => q + "," + r;
const AREA_FONT = { family: "serif", weight: 550, caps: true, tracking: 0.12 };
const TOPIC_FONT = { family: "inter", weight: 400, caps: false, tracking: 0 };

function gosper(level) {
  let s = "A";
  for (let i = 0; i < level; i++) s = s.replace(/[AB]/g, (c) => (c === "A" ? "A-B--B+A++AA+B-" : "+A-BB--B-A++A+B"));
  let q = 0,
    r = 0,
    d = 0;
  const pts = [[0, 0]];
  for (const c of s) {
    if (c === "+") d = (d + 1) % 6;
    else if (c === "-") d = (d + 5) % 6;
    else {
      q += D[d][0];
      r += D[d][1];
      pts.push([q, r]);
    }
  }
  return pts;
}
const rot60 = ([q, r]) => [-r, q + r];
const mirror = ([q, r]) => [r, q];
const hexPath = (cx, cy, R) =>
  [0, 1, 2, 3, 4, 5]
    .map((j) => {
      const a = ((60 * j - 30) * Math.PI) / 180;
      return `${j ? "L" : "M"}${r1(cx + R * Math.cos(a))} ${r1(cy + R * Math.sin(a))}`;
    })
    .join("") + "Z";
const pinPath = (x, y, k = 1) =>
  `M${r1(x)} ${r1(y)}c${-5 * k}${-6 * k} ${-8 * k} ${-9.5 * k} ${-8 * k} ${-13 * k}` +
  `a${8 * k} ${8 * k} 0 0 1 ${16 * k} 0c0 ${3.5 * k} ${-3 * k} ${7 * k} ${-8 * k} ${13 * k}z`;

function buildFrame() {
  const board = new Board("Atlas");
  const errs = board.errors;
  let html = rail(board, "map") + topbar(board, { name: "Mapa" });
  html += mapHeader(board, { lens: "Atlas", tabs: ["Árvore", "Ramo", "Grafo", "Atlas"] });
  const S = { x0: 104, y0: 120, x1: 984, y1: 884 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  const total = AREAS.reduce((a, [, ts]) => a + ts.reduce((b, t) => b + t[1], 0), 0);
  const fresh = AREAS.reduce((a, [, ts]) => a + ts.reduce((b, t) => b + t[2], 0), 0);
  if (total !== 2401) errs.push("notes must be 2401, got " + total);
  if (fresh !== 88) errs.push("new notes must be 88, got " + fresh);
  const fh = figHeader(board, {
    x: 128,
    y: 144,
    w: 832,
    kicker: "Atlas · prévia · 2.401 notas em 9 áreas · cada célula é uma nota",
    headline: "Fermentação e alimentos foi a área que mais cresceu: 31 das 88 notas novas da semana",
  });
  html += fh.html;

  // ---- layout: curve order; the lattice orientation (one of 12) that gives the largest cells in the map box
  let pts = gosper(4).slice(0, 2401);
  if (new Set(pts.map(([q, r]) => key(q, r))).size !== 2401) errs.push("Gosper cells repeat");
  const box = { x0: 128, y0: fh.y + 12, x1: 960, y1: S.y1 - 20 };
  let best = null;
  for (let m = 0; m < 2; m++)
    for (let k = 0; k < 6; k++) {
      const p = pts.map((c) => {
        let v = m ? mirror(c) : c;
        for (let i = 0; i < k; i++) v = rot60(v);
        return v;
      });
      const xs = p.map(([q, r]) => q + r / 2),
        ys = p.map(([, r]) => (r * SQ3) / 2);
      const w = Math.max(...xs) - Math.min(...xs) + 1,
        h = Math.max(...ys) - Math.min(...ys) + 2 / SQ3;
      const s = Math.min((box.x1 - box.x0) / w, (box.y1 - box.y0) / h);
      if (!best || s > best.s + 1e-9) best = { p, s, minx: Math.min(...xs), miny: Math.min(...ys), w, h };
    }
  const s = Math.floor(best.s * 10) / 10,
    R = s / SQ3;
  pts = best.p;
  const ox = box.x0 + (box.x1 - box.x0 - best.w * s) / 2 + s / 2 - best.minx * s;
  const oy = box.y0 + (box.y1 - box.y0 - best.h * s) / 2 + R - best.miny * s;
  const cells = pts.map(([q, r], i) => ({ i, q, r, x: ox + s * (q + r / 2), y: oy + (s * r * SQ3) / 2 }));
  const at = new Map(cells.map((c) => [key(c.q, c.r), c]));
  const cellAt = (x, y) => {
    // the hexagon that contains the point (cube rounding), or null in the sea
    const r = (y - oy) / ((s * SQ3) / 2),
      q = (x - ox) / s - r / 2,
      z = -q - r;
    let rq = Math.round(q),
      rr = Math.round(r);
    const rz = Math.round(z);
    const dq = Math.abs(rq - q),
      dr = Math.abs(rr - r),
      dz = Math.abs(rz - z);
    if (dq > dr && dq > dz) rq = -rr - rz;
    else if (dr > dz) rr = -rq - rz;
    return at.get(key(rq, rr)) ?? null;
  };
  const nb = (c, k) => at.get(key(c.q + D[k][0], c.r + D[k][1])) ?? null;

  // ---- runs: area → topics → notes; the newest notes are the last cells of each topic's run
  const areas = [];
  const topics = [];
  let i0 = 0;
  AREAS.forEach(([name, ts], ai) => {
    const a = { ai, name, cells: [], topics: [], notes: 0, fresh: 0 };
    for (const [tn, n, nw] of ts) {
      const t = { ti: topics.length, ai, name: tn, notes: n, fresh: nw, cells: cells.slice(i0, i0 + n) };
      t.cells.forEach((c, j) => {
        c.ai = ai;
        c.ti = t.ti;
        c.isNew = j >= n - nw;
      });
      a.cells.push(...t.cells);
      a.topics.push(t);
      topics.push(t);
      a.notes += n;
      a.fresh += nw;
      i0 += n;
    }
    areas.push(a);
  });

  const adj = areas.map(() => new Set());
  for (const c of cells)
    for (let k = 0; k < 6; k++) {
      const n = nb(c, k);
      if (n && n.ai !== c.ai) adj[c.ai].add(n.ai);
    }
  // ---- lands (round 2): six tints on two lightness levels, prominent (land 1-3) and quiet (land 4-6). Levels come from
  // a maximum cut of the area adjacency graph, so as many neighbours as possible differ by ≥ 1.3:1; an odd cycle of
  // neighbours (here Literatura brasileira touches a ring of seven) forces a few same-level neighbours, and those differ
  // in hue (CIEDE2000 ≥ 9.8 under every vision type) and are always split by the 1.5 px area border. Hue within a level:
  // the assignment (searched exhaustively) with the largest worst-case distance between neighbours, then the most even.
  const edges = [];
  for (const a of areas) for (const j of adj[a.ai]) if (j > a.ai) edges.push([a.ai, j]);
  const nA = areas.length;
  let bestLv = null;
  for (let m = 0; m < 1 << nA; m++) {
    const lv = (i) => (m >> i) & 1;
    const cut = edges.filter(([i, j]) => lv(i) !== lv(j)).length;
    const prom = areas.reduce((acc, a) => acc + (lv(a.ai) ? a.notes : 0), 0);
    if (!bestLv || cut > bestLv.cut || (cut === bestLv.cut && prom < bestLv.prom)) bestLv = { m, cut, prom };
  }
  const level = areas.map((a) => (bestLv.m >> a.ai) & 1);
  const L6 = [1, 2, 3, 4, 5, 6].map((i) => ({ dark: tokens.dark["--land-" + i], light: tokens.light["--land-" + i] }));
  const cvd = (x, y) =>
    Math.min(
      ...["dark", "light"].flatMap((th) =>
        ["normal", "deutan", "protan", "tritan"].map((k) => de2000(simulate(L6[x][th], k), simulate(L6[y][th], k))),
      ),
    );
  const DE = L6.map((_, x) => L6.map((_, y) => (x === y ? 0 : cvd(x, y))));
  const cur = new Array(nA);
  let bestH = null;
  const better = (p, q) => {
    for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - q[i]) > 1e-9) return p[i] > q[i];
    return false;
  };
  (function rec(i) {
    if (i === nA) {
      let minSame = 99,
        minAll = 99;
      for (const [x, y] of edges) {
        if (cur[x] === cur[y]) return;
        const d = DE[cur[x]][cur[y]];
        if (level[x] === level[y]) minSame = Math.min(minSame, d);
        minAll = Math.min(minAll, d);
      }
      // same-level neighbours apart in hue (every within-level pair is ≥ 9.8, so any distinct pair passes), then every
      // neighbour pair (capped at 9.8), then no tint covering much more of the map than the others
      const share = [0, 1, 2, 3, 4, 5].map((t) => areas.reduce((acc, a) => acc + (cur[a.ai] === t ? a.notes : 0), 0));
      const sc = [Math.min(minSame, 9.8), Math.min(minAll, 9.8), -Math.max(...share), new Set(cur).size];
      if (!bestH || better(sc, bestH.sc)) bestH = { sc, land: [...cur] };
      return;
    }
    for (const t of level[i] ? [0, 1, 2] : [3, 4, 5]) {
      cur[i] = t;
      rec(i + 1);
    }
  })(0);
  const land = bestH.land;
  for (const [x, y] of edges) if (land[x] === land[y]) errs.push("neighbours share a land");
  const pairInfo = edges.map(([x, y]) => ({
    x,
    y,
    same: level[x] === level[y],
    rd: ratio(L6[land[x]].dark, L6[land[y]].dark),
    rl: ratio(L6[land[x]].light, L6[land[y]].light),
    de: DE[land[x]][land[y]],
  }));
  for (const q of pairInfo) if (!q.same && (q.rd < 1.3 || q.rl < 1.3)) errs.push("cross-level neighbours under 1.3");
  const landStats = {
    pairs: edges.length,
    crossLevel: pairInfo.filter((q) => !q.same).length,
    crossMin: Math.min(...pairInfo.filter((q) => !q.same).map((q) => Math.min(q.rd, q.rl))),
    same: pairInfo.filter((q) => q.same).map((q) => `${areas[q.x].name}/${areas[q.y].name} ΔE ${q.de.toFixed(1)}`),
    minDE: Math.min(...pairInfo.map((q) => q.de)),
  };
  if (process.env.DEBUG_ATLAS) {
    for (const a of areas)
      console.log(`area ${a.ai} ${a.name} (${a.notes}) level ${level[a.ai] ? "P" : "Q"} land-${land[a.ai] + 1}`);
    console.log(JSON.stringify(landStats));
    console.log(DE.map((row, i) => `land-${i + 1} ` + row.map((v) => v.toFixed(1).padStart(5)).join("")).join("\n"));
  }

  // ---- outlines: chain the boundary edges of a cell set (on a hex lattice every vertex has one successor)
  const vtx = (c, deg) => [c.x + R * Math.cos((deg * Math.PI) / 180), c.y + R * Math.sin((deg * Math.PI) / 180)];
  const vk = ([x, y]) => Math.round(x * 100) + ":" + Math.round(y * 100);
  function outline(cellSet) {
    const next = new Map();
    for (const c of cellSet)
      for (let k = 0; k < 6; k++) {
        const n = nb(c, k);
        if (n && cellSet.has(n)) continue;
        const a = vtx(c, 60 * k - 30),
          b = vtx(c, 60 * k + 30);
        next.set(vk(a), { a, b });
      }
    let d = "";
    const seen = new Set();
    for (const [k0, e0] of next) {
      if (seen.has(k0)) continue;
      let e = e0,
        kk = k0;
      d += `M${r1(e.a[0])} ${r1(e.a[1])}`;
      while (!seen.has(kk)) {
        seen.add(kk);
        d += `L${r1(e.b[0])} ${r1(e.b[1])}`;
        kk = vk(e.b);
        e = next.get(kk);
        if (!e) break;
      }
      d += "Z";
    }
    return d;
  }
  // ---- the island: a coast halo (a 5 px band of --soft and two waterlines at 10 and 16 px), the lands, the cell
  // mesh (1 px gaps in the sheet colour: every hexagon visible), topic hairlines, area borders, the coast line
  const coast = outline(new Set(cells));
  const cst = (w, c) => `<path d="${coast}" style="fill:none;stroke:var(${c});stroke-width:${w};stroke-linejoin:round"/>`;
  let svg =
    `<defs><pattern id="cellgap" width="${s}" height="${r1(s * SQ3)}" x="${r1(ox)}" y="${r1(oy)}" ` +
    `patternUnits="userSpaceOnUse">`;
  for (const [cx, cy] of [
    [0, 0],
    [s, 0],
    [0, s * SQ3],
    [s, s * SQ3],
    [s / 2, (s * SQ3) / 2],
  ])
    svg += `<path d="${hexPath(cx, cy, R)}" style="fill:none;stroke:var(--raised);stroke-width:1"/>`;
  svg += `</pattern></defs>`;
  svg += cst(33, "--rule") + cst(31, "--raised") + cst(21, "--thread") + cst(19, "--raised") + cst(10, "--soft");
  for (const a of areas)
    svg += `<path d="${outline(new Set(a.cells))}" style="fill:var(--land-${land[a.ai] + 1});fill-rule:evenodd"/>`;
  svg += `<path d="${coast}" style="fill:url(#cellgap)"/>`;
  svg += "<!--dots-->";
  let thin = "",
    thick = "";
  for (const c of cells)
    for (let k = 0; k < 3; k++) {
      const n = nb(c, k);
      if (!n || n.ti === c.ti) continue;
      const a = vtx(c, 60 * k - 30),
        b = vtx(c, 60 * k + 30);
      const sg = `M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}`;
      if (n.ai === c.ai) thin += sg;
      else thick += sg;
    }
  svg += `<path d="${thin}" style="fill:none;stroke:var(--line);stroke-width:1;stroke-linecap:round"/>`;
  svg += `<path d="${thick}" style="fill:none;stroke:var(--ink-2);stroke-width:1.5;stroke-linecap:round"/>`;
  svg += `<path d="${coast}" style="fill:none;stroke:var(--ink-2);stroke-width:2;stroke-linejoin:round"/>`;

  // ---- new notes (round 3): the note's own cell filled with --seq-4, the growth hue of every other view; registered
  // so no label lands on one. No note dots: at level 1 the cell is the note.
  const DOTR = 1.4,
    rr = Math.min(R - 1.8, Math.max(3.4, s * 0.32));
  for (const c of cells)
    if (c.isNew) {
      svg += `<path d="${hexPath(c.x, c.y, R - 1)}" style="fill:var(--seq-4)"/>`;
      board.add({ x0: c.x - R + 1, y0: c.y - R + 1, x1: c.x + R - 1, y1: c.y + R - 1 }, "mark", "new" + c.i);
    }

  // ---- helpers for placement
  const depthOrder = (cs) => {
    const set = new Set(cs),
      dep = new Map();
    let front = [];
    for (const c of cs)
      if (
        [0, 1, 2, 3, 4, 5].some((k) => {
          const n = nb(c, k);
          return !n || !set.has(n);
        })
      ) {
        dep.set(c, 1);
        front.push(c);
      }
    while (front.length) {
      const nx = [];
      for (const c of front)
        for (let k = 0; k < 6; k++) {
          const n = nb(c, k);
          if (n && set.has(n) && !dep.has(n)) {
            dep.set(n, dep.get(c) + 1);
            nx.push(n);
          }
        }
      front = nx;
    }
    const mx = cs.reduce((a, c) => a + c.x, 0) / cs.length,
      my = cs.reduce((a, c) => a + c.y, 0) / cs.length;
    return [...cs].sort(
      (a, b) => dep.get(b) - dep.get(a) || Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my),
    );
  };
  const allIn = (bx, test, pad = 2) => {
    for (let x = bx.x0 - pad; x <= bx.x1 + pad + 0.01; x += 3)
      for (let y = bx.y0 - pad / 2; y <= bx.y1 + pad / 2 + 0.01; y += 3)
        if (!test(cellAt(Math.min(x, bx.x1 + pad), Math.min(y, bx.y1 + pad / 2)))) return false;
    return true;
  };
  const free = (bx) =>
    board.boxes.every((o) => o.kind === "free" || !(bx.x0 < o.x1 && o.x0 < bx.x1 && bx.y0 < o.y1 && o.y0 < bx.y1));
  const inBox = (bx) => bx.x0 >= box.x0 && bx.x1 <= box.x1 && bx.y0 >= box.y0 && bx.y1 <= box.y1;
  const segHits = (x1, y1, x2, y2, skip) =>
    board.boxes.some((b) => {
      if (b.kind !== "text" || b.group === skip) return false;
      const xa = b.x0 - 2,
        xb = b.x1 + 2,
        ya = b.y0 - 2,
        yb = b.y1 + 2;
      let t0 = 0,
        t1 = 1;
      const dx = x2 - x1,
        dy = y2 - y1,
        p = [-dx, dx, -dy, dy],
        q = [x1 - xa, xb - x1, y1 - ya, yb - y1];
      for (let j = 0; j < 4; j++) {
        if (p[j] === 0) {
          if (q[j] < 0) return false;
          continue;
        }
        const r = q[j] / p[j];
        if (p[j] < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
      return t0 <= t1;
    });
  const split2 = (name, size, o) => {
    const words = name.split(" ");
    let bw = 1e9,
      out = null;
    for (let j = 1; j < words.length; j++) {
      const l = [words.slice(0, j).join(" "), words.slice(j).join(" ")];
      const w = Math.max(...l.map((t) => textWidth(t, size, o)));
      if (w < bw) {
        bw = w;
        out = l;
      }
    }
    return out;
  };
  const variants = (name, sizes, o, two) =>
    sizes.flatMap((size) => {
      const v = [{ size, lines: [name] }];
      if (two && name.includes(" ") && (o.caps || textWidth(name, size, o) > 80))
        v.push({ size, lines: split2(name, size, o) });
      return v.map((x) => ({
        ...x,
        lh: Math.round(size * 1.3),
        w: Math.max(...x.lines.map((t) => textWidth(t, size, o))),
      }));
    });
  const drawLabel = (v, o, color, anchorX, top, id, halo, align = "middle") => {
    v.lines.forEach(
      (t, j) =>
        (svg += svgText(board, {
          x: anchorX,
          top: top + j * v.lh,
          text: t,
          size: v.size,
          lh: v.lh,
          ...o,
          color,
          anchor: align,
          id: id + j,
          group: id,
          extraStyle: halo
            ? `paint-order:stroke;stroke:var(${halo});stroke-width:${o.caps ? 5 : 4}px;stroke-linejoin:round`
            : "",
        })),
    );
  };
  // inside: the whole label box over its own region, centred on a deep cell
  // share of a box's sample points that fall on cells passing `own`
  const shareOf = (bx, own) => {
    let n = 0,
      k = 0;
    for (let x = bx.x0; x <= bx.x1 + 0.01; x += 3)
      for (let y = bx.y0; y <= bx.y1 + 0.01; y += 3) {
        n++;
        if (own(cellAt(x, y))) k++;
      }
    return k / n;
  };
  // inside: the whole label box over `test` cells (its area), centred on a deep cell of the region; a topic name may
  // cross a topic hairline (never an area border or the coast) if ≥ 60 % of its box lies over its own topic
  function placeInside(region, name, o, sizes, two, test, color, id, own = null, minShare = 1) {
    const order = depthOrder(region.cells).slice(0, 160);
    for (const v of variants(name, sizes, o, two)) {
      const h = v.lh * v.lines.length;
      for (const c of order) {
        const bx = { x0: c.x - v.w / 2, y0: c.y - h / 2, x1: c.x + v.w / 2, y1: c.y + h / 2 };
        if (!inBox(bx) || !allIn(bx, test) || !free(bx)) continue;
        if (own && shareOf(bx, own) < minShare) continue;
        drawLabel(v, o, color, c.x, bx.y0, id, `--land-${land[region.ai] + 1}`);
        if (process.env.DEBUG_ATLAS && o.caps)
          console.log(`area label ${name}: ${v.size}px, ${v.lines.join(" / ")}, box ${r1(bx.x0)},${r1(bx.y0)} ${r1(v.w)}x${h}`);
        return true;
      }
    }
    return false;
  }
  // callout: in the sea beside one of the area's own coast cells, with a leader that crosses only sea
  function placeCallout(a, id) {
    const coast = a.cells.filter((c) => [0, 1, 2, 3, 4, 5].some((k) => !nb(c, k)));
    let pick = null;
    for (const v of variants(a.name, [13, 12], AREA_FONT, true)) {
      const h = v.lh * v.lines.length;
      for (const c of coast) {
        let vx = 0,
          vy = 0;
        for (let k = 0; k < 6; k++)
          if (!nb(c, k)) {
            vx += Math.cos((k * Math.PI) / 3);
            vy += Math.sin((k * Math.PI) / 3);
          }
        const L = Math.hypot(vx, vy);
        if (L < 0.5) continue;
        vx /= L;
        vy /= L;
        for (const off of [22, 34, 48]) {
        const px = c.x + vx * (R + off),
          py = c.y + vy * (R + off);
        let bx, align;
        if (Math.abs(vx) >= 0.45) {
          align = vx > 0 ? "start" : "end";
          bx = vx > 0 ? { x0: px, x1: px + v.w } : { x0: px - v.w, x1: px };
          bx.y0 = py - h / 2;
          bx.y1 = py + h / 2;
        } else {
          align = "middle";
          bx = { x0: px - v.w / 2, x1: px + v.w / 2, y0: vy > 0 ? py : py - h, y1: vy > 0 ? py + h : py };
        }
        if (!inBox(bx) || !free(bx) || !allIn(bx, (x) => x === null, 4)) continue;
        const ex = Math.max(bx.x0, Math.min(c.x, bx.x1)),
          ey = Math.max(bx.y0, Math.min(c.y, bx.y1));
        const len = Math.hypot(ex - c.x, ey - c.y);
        let clear = true;
        for (let t = 0; t <= 1.0001; t += 2 / Math.max(len, 1)) {
          const q = cellAt(c.x + (ex - c.x) * t, c.y + (ey - c.y) * t);
          if (q && q !== c) {
            clear = false;
            break;
          }
        }
        if (!clear || segHits(c.x, c.y, ex, ey)) continue;
        // beside the coast rather than under the map: a callout below the land reads as a caption for the whole map
        // (round 4: a side position always wins over one below, at any leader length)
        const score = len + (v.lines.length - 1) * 6 + (13 - v.size) * 10 + (vy > 0.5 ? 400 : 0);
        if (!pick || score < pick.score) pick = { v, bx, align, c, ex, ey, score };
        }
      }
      // round 4: every variant competes (a two-line name beside the coast beats one line under the map)
    }
    if (!pick) return false;
    const { v, bx, align, c, ex, ey } = pick;
    const ax = align === "start" ? bx.x0 : align === "end" ? bx.x1 : (bx.x0 + bx.x1) / 2;
    drawLabel(v, AREA_FONT, "--ink-1", ax, bx.y0, id, "--raised", align);
    svg +=
      `<line x1="${r1(c.x)}" y1="${r1(c.y)}" x2="${r1(ex)}" y2="${r1(ey)}" style="stroke:var(--ink-2);stroke-width:1"/>`;
    board.line(c.x, c.y, ex, ey, "leader-" + id, id);
    board.add({ x0: c.x - 3, y0: c.y - 3, x1: c.x + 3, y1: c.y + 3 }, "mark", "ldot-" + id, id);
    return true;
  }

  // ---- area names: inside when they fit (largest areas first), else callouts; then topic names that fit
  const callouts = [];
  for (const a of [...areas].sort((p, q) => q.notes - p.notes))
    if (!placeInside(a, a.name, AREA_FONT, [17, 13, 12], true, (c) => c && c.ai === a.ai, "--ink-1", "A" + a.ai))
      callouts.push(a);
  for (const a of callouts) if (!placeCallout(a, "A" + a.ai)) errs.push("area label has no place: " + a.name);
  let named = 0;
  const namedTopics = [];
  for (const t of [...topics].filter((q) => q.notes >= 40).sort((p, q) => q.notes - p.notes))
    if (
      placeInside(t, t.name, TOPIC_FONT, [12], true, (c) => c && c.ai === t.ai, "--ink-1", "T" + t.ti, (c) => c && c.ti === t.ti, 0.6)
    ) {
      named++;
      namedTopics.push(`${t.name} (${t.notes})`);
    }
  if (process.env.DEBUG_ATLAS) console.log("topic names: " + namedTopics.join(" · "));

  // ---- session trail (numbered marks, no connecting line) and the pin, after every label
  const tByName = (n) => topics.find((t) => t.name === n);
  const steps = ["Replicação", "Tamanho de efeito", "Procedimentos experimentais"];
  let tsvg = "";
  steps.forEach((tn, j) => {
    const c = depthOrder(tByName(tn).cells).find((q) =>
      free({ x0: q.x - 10, y0: q.y - 10, x1: q.x + 10, y1: q.y + 10 }),
    );
    if (!c) {
      errs.push("no free cell for trail step " + tn);
      return;
    }
    board.add({ x0: c.x - 9, y0: c.y - 9, x1: c.x + 9, y1: c.y + 9 }, "mark", "trail" + j);
    tsvg += `<circle cx="${r1(c.x)}" cy="${r1(c.y)}" r="8" style="fill:var(--accent);stroke:var(--raised);stroke-width:1.5"/>`;
    tsvg += svgText(board, {
      x: c.x,
      top: c.y - 8,
      text: String(j + 1),
      size: 11,
      lh: 16,
      weight: 600,
      color: "--on-solid",
      anchor: "middle",
      kind: null,
    });
  });
  const lt = "você está aqui",
    lw = textWidth(lt, 12, { weight: 550 }) + 16,
    plh = 24;
  let pin = null;
  for (const c of depthOrder(tByName("Modelos da curva do esquecimento").cells)) {
    const pb = { x0: c.x - 9, y0: c.y - 23, x1: c.x + 9, y1: c.y + 2 };
    if (!free(pb)) continue;
    const offs = [
      [14, -26],
      [-14 - lw, -26],
      [14, -6],
      [-14 - lw, -6],
      [-lw / 2, -54],
      [-lw / 2, 8],
    ];
    const off = offs
      .map(([dx, dy]) => ({ x0: c.x + dx, y0: c.y + dy, x1: c.x + dx + lw, y1: c.y + dy + plh }))
      .find((bx) => inBox(bx) && free(bx) && !(bx.x0 < pb.x1 && pb.x0 < bx.x1 && bx.y0 < pb.y1 && pb.y0 < bx.y1));
    if (!off) continue;
    board.add(pb, "mark", "pin", "pin");
    tsvg +=
      `<path d="${pinPath(c.x, c.y + 1)}" style="fill:var(--accent);stroke:var(--raised);stroke-width:1.5"/>` +
      `<circle cx="${r1(c.x)}" cy="${r1(c.y - 12)}" r="3" style="fill:var(--on-solid)"/>`;
    tsvg +=
      `<rect x="${r1(off.x0)}" y="${r1(off.y0)}" width="${r1(lw)}" height="${plh}" rx="4" style="fill:var(--raised);` +
      `stroke:var(--accent);stroke-width:1"/>`;
    board.add({ ...off }, "mark", "pin-plate", "pin");
    tsvg += svgText(board, {
      x: off.x0 + 8,
      top: off.y0 + 4,
      text: lt,
      size: 12,
      lh: 16,
      weight: 550,
      color: "--accent",
      id: "pin-label",
      group: "pin",
    });
    pin = c;
    break;
  }
  if (!pin) errs.push("no place for the pin");
  svg += tsvg;

  // ---- zoom buttons in a corner of the map box that holds no land and no label
  const corners = [
    [box.x1 - 32, box.y0],
    [box.x1 - 32, box.y1 - 64],
    [box.x0, box.y0],
    [box.x0, box.y1 - 64],
  ];
  const zc = corners.find(([x, y]) => {
    const bx = { x0: x, y0: y, x1: x + 32, y1: y + 64 };
    return free(bx) && allIn(bx, (q) => q === null, 6);
  });
  if (!zc) errs.push("no free corner for the zoom buttons");
  else {
    const [zx, zy] = zc;
    svg +=
      `<rect x="${zx}" y="${zy}" width="32" height="64" rx="6" style="fill:var(--raised);stroke:var(--line)"/>` +
      `<line x1="${zx + 6}" y1="${zy + 32}" x2="${zx + 26}" y2="${zy + 32}" style="stroke:var(--rule)"/>` +
      `<path d="M${zx + 10} ${zy + 16}h12M${zx + 16} ${zy + 10}v12M${zx + 10} ${zy + 48}h12" ` +
      `style="stroke:var(--ink-1);stroke-width:1.5;stroke-linecap:round"/>`;
    board.add({ x0: zx, y0: zy, x1: zx + 32, y1: zy + 64 }, "mark", "zoom");
  }
  // ---- a dot per note (cells are 11 px at level 1, room for a mark); a dot under a label or a trail mark is left out,
  // so lettering never sits on a mark
  const covered = board.boxes.filter((b) => b.kind === "text" || /^(trail|pin)/.test(b.id));
  let dots = "",
    nDots = 0;
  // (round 3: no note dots at level 1; the count stays for the record)
  for (const c of cells) if (!covered.some((b) => c.x > b.x0 - 3 && c.x < b.x1 + 3 && c.y > b.y0 - 3 && c.y < b.y1 + 3)) nDots++;
  svg = svg.replace("<!--dots-->", dots);
  if (process.env.DEBUG_ATLAS)
    console.log(`cell ${s} px, R ${r1(R)}, dots ${nDots} of ${cells.length}, ring r ${r1(rr)}, topic names ${named}`);
  html += `<svg width="1440" height="900" role="img" aria-label="Atlas: 2.401 notas em 9 áreas">${svg}</svg>`;
  html += inspector(board, { areas, named, topics, pin, nb, land, rr, DOTR });
  return {
    board,
    html: `<main class="frame" aria-label="Mapa › Atlas">${html}</main>`,
    info: { s, named, callouts: callouts.map((a) => a.name) },
  };
}

function inspector(board, { areas, named, topics, pin, nb, land, rr, DOTR }) {
  const x = 1008,
    w = 400;
  let y = 128,
    h = "",
    svg = "";
  const t = (o) => (h += htmlText(board, o));
  t({
    x,
    top: y,
    text: "Atlas · prévia",
    size: 12,
    lh: 16,
    weight: 550,
    caps: true,
    tracking: 0.06,
    color: "--ink-3",
    id: "ik",
  });
  y += 24;
  t({ x, top: y, text: "Biblioteca inteira", size: 17, lh: 26, family: "serif", weight: 550, id: "it" });
  y += 26;
  t({
    x,
    top: y,
    text: `2.401 notas · 9 áreas · ${topics.length} tópicos`,
    size: 12,
    lh: 16,
    color: "--ink-3",
    id: "im",
  });
  y += 28;
  // scale ladder
  t({ x, top: y, text: "Escala", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "sh" });
  t({ x: x + w, top: y, text: "+ e − mudam o nível", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "sh2" });
  y += 22;
  const ladder = [
    ["Áreas", `as 9 áreas e ${named} dos ${topics.length} tópicos, os maiores`],
    ["Tópicos", "todos os tópicos"],
    ["Subtópicos", "os subtópicos"],
    ["Notas", "os títulos das notas e as conexões"],
  ];
  ladder.forEach(([name, what], j) => {
    const on = j === 0;
    if (on)
      h +=
        `<div class="selrow" style="left:${x}px;top:${y}px;width:${w}px;height:28px"></div>` +
        `<div class="selbar" style="left:${x}px;top:${y}px;height:28px"></div>`;
    svg += `<circle cx="${x + 18}" cy="${y + 14}" r="9" style="fill:${on ? "var(--accent)" : "none"};stroke:var(${on ? "--accent" : "--line"})"/>`;
    board.add({ x0: x + 9, y0: y + 5, x1: x + 27, y1: y + 23 }, "mark", "lad" + j);
    svg +=
      `<text x="${x + 18}" y="${y + 18}" text-anchor="middle" style="font:600 11px var(--font-ui);` +
      `fill:var(${on ? "--on-solid" : "--ink-2"})">${j + 1}</text>`;
    t({ x: x + 36, top: y + 6, text: name, size: 12, lh: 16, weight: 550, id: "ln" + j });
    t({
      x: x + 36 + textWidth(name, 12, { weight: 550 }) + 8,
      top: y + 6,
      text: what,
      size: 12,
      lh: 16,
      color: on ? "--ink-1" : "--ink-2",
      id: "lw" + j,
    });
    if (36 + textWidth(name, 12, { weight: 550 }) + 8 + textWidth(what, 12) > w)
      board.errors.push("ladder row too wide " + j);
    y += 28;
  });
  y += 14;
  // legend: drawn marks with their words, two columns
  t({ x, top: y, text: "Como ler", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "lgh" });
  y += 22;
  const leg = [
    [
      (a, b) =>
        `<path d="${hexPath(a + 7, b, 7.5)}" style="fill:var(--land-5);stroke:var(--raised)"/>`,
      "uma célula, uma nota",
    ],
    [
      (a, b) =>
        `<path d="${hexPath(a + 7, b, 7.5)}" style="fill:var(--seq-4);stroke:var(--raised)"/>`,
      "nota nova da semana",
    ],
    [
      (a, b) =>
        `<circle cx="${a + 7}" cy="${b}" r="7" style="fill:var(--accent)"/><text x="${a + 7}" y="${b + 3.5}" ` +
        `text-anchor="middle" style="font:600 10px var(--font-ui);fill:var(--on-solid)">1</text>`,
      "trilha desta sessão",
    ],
    [(a, b) => `<path d="${pinPath(a + 7, b + 7, 0.75)}" style="fill:var(--accent)"/>`, "você está aqui"],
    [(a, b) => `<path d="M${a} ${b}h14" style="stroke:var(--ink-2);stroke-width:1.5"/>`, "borda de área"],
    [(a, b) => `<path d="M${a} ${b}h14" style="stroke:var(--line);stroke-width:1"/>`, "borda de tópico"],
  ];
  leg.forEach(([draw, text], j) => {
    const cx = x + (j % 2) * 204,
      cy = y + Math.floor(j / 2) * 22;
    svg += draw(cx, cy + 8);
    board.add({ x0: cx, y0: cy, x1: cx + 14, y1: cy + 16 }, "mark", "lgm" + j);
    t({ x: cx + 22, top: cy, text, size: 12, lh: 16, color: "--ink-2", id: "lg" + j });
    if (22 + textWidth(text, 12) > 196) board.errors.push("legend item too wide: " + text);
  });
  y += 3 * 22 + 8;
  const sent =
    "As áreas seguem a ordem da árvore e as notas de um tópico ficam juntas. A distância entre áreas não mede " +
    "semelhança; as cores só separam vizinhas, e o nome está sempre escrito.";
  const sw = wrap(sent, w, 12, {}, 3);
  if (sw.cut) board.errors.push("honest sentence cut");
  for (const ln of sw.lines) {
    t({ x, top: y, text: ln, size: 12, lh: 18, color: "--ink-2", id: "hs" + y });
    y += 18;
  }
  y += 14;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 14;
  // areas with counts and the week's growth
  t({ x, top: y, text: "Áreas", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "ah" });
  t({ x: x + 262, top: y, text: "notas", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "ah2" });
  t({ x: x + w, top: y, text: "novas", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "ah3" });
  y += 20;
  const maxNew = Math.max(...areas.map((a) => a.fresh));
  for (const a of [...areas].sort((p, q) => q.fresh - p.fresh || q.notes - p.notes)) {
    t({ x, top: y, text: a.name, size: 12, lh: 18, weight: a.fresh === maxNew ? 550 : 400, id: "an" + a.ai });
    t({
      x: x + 262,
      top: y,
      text: a.notes.toLocaleString("pt-BR"),
      size: 12,
      lh: 18,
      color: "--ink-2",
      anchor: "end",
      id: "ac" + a.ai,
    });
    const bw = Math.max(2, Math.round((a.fresh / maxNew) * 80));
    svg += `<rect x="${x + 280}" y="${y + 5}" width="${bw}" height="8" rx="1" style="fill:var(--seq-4)"/>`;
    board.add({ x0: x + 280, y0: y + 5, x1: x + 280 + bw, y1: y + 13 }, "mark", "ab" + a.ai);
    t({ x: x + w, top: y, text: "+" + a.fresh, size: 12, lh: 18, color: "--ink-1", anchor: "end", id: "af" + a.ai });
    y += 19;
  }
  y += 12;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 14;
  // inset: the pin's cell and its six neighbours, as level 4 draws them
  t({ x, top: y, text: "No nível 4, perto de você", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "zh" });
  y += 22;
  const S2 = 28,
    R2 = S2 / Math.sqrt(3),
    cx = x + 50,
    cy = y + 46;
  const big = (dq, dr, c) => {
    const px = cx + S2 * (dq + dr / 2),
      py = cy + (S2 * dr * Math.sqrt(3)) / 2;
    svg += `<path d="${hexPath(px, py, R2)}" style="fill:var(--land-${land[c.ai] + 1});stroke:var(--raised);stroke-width:2"/>`;
    if (c.isNew && c !== pin) svg += `<path d="${hexPath(px, py, R2 - 2)}" style="fill:var(--seq-4)"/>`;
    return [px, py];
  };
  if (pin) {
    [
      [1, 0],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [0, -1],
      [1, -1],
    ].forEach(([dq, dr], k) => {
      const n = nb(pin, k);
      if (n) big(dq, dr, n);
    });
    const [px, py] = big(0, 0, pin);
    svg +=
      `<path d="${pinPath(px, py + 8)}" style="fill:var(--accent)"/><circle cx="${r1(px)}" cy="${r1(py - 5)}" r="3" ` +
      `style="fill:var(--on-solid)"/>`;
    board.add(
      { x0: cx - 1.5 * S2 - 2, y0: cy - S2 * 1.4, x1: cx + 1.5 * S2 + 2, y1: cy + S2 * 1.4 },
      "mark",
      "inset-hex",
    );
  }
  const tx = x + 112;
  let ty = y;
  t({ x: tx, top: ty, text: "A medida de savings estima quanto…", size: 12, lh: 16, weight: 550, id: "z0" });
  ty += 16;
  t({ x: tx, top: ty, text: "você está aqui", size: 12, lh: 16, color: "--accent", id: "z0b" });
  ty += 22;
  for (const s of [
    "Savings superestima listas curtas",
    "O savings vê o que a recordação não vê",
    "Nelson mediu savings sem lembrança",
  ]) {
    t({ x: tx, top: ty, text: s, size: 12, lh: 16, color: "--ink-2", id: "z" + ty });
    ty += 17;
  }
  y = Math.max(cy + S2 * 1.4, ty) + 4;
  if (y > 884) board.errors.push("inspector overflows " + y);
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

export function buildAtlas() {
  const f = buildFrame();
  return { frames: [f] };
}
