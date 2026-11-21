// mock-diff.html: Caixa de entrada › a structure proposal, with the before/after alluvial on one scale. Moved notes
// are seq-3 ribbons with a 1 px sheet edge, drawn over the quieter stay ribbons (--flow-stay); a renamed topic's
// ribbon has dashed seq-3 edges; "sai" blocks are hatched, the "novo" block is a full block with its own row; every
// right-hand label explains itself and carries a signed Δ with a bar from a zero tick. Round 3: drawn key, 14 px rails.
import { Board, htmlText, svgText, textWidth, wrap, wrapBalanced, r1 } from "./gen-lib.mjs";
import { rail, topbar, button } from "./gen-common.mjs";

const BEFORE = [
  { id: "mod", name: "Modelos da curva do esquecimento", n: 26 },
  { id: "pra", name: "Prática de recuperação", n: 17 },
  { id: "lin", name: "Linguagem e memória", n: 16 },
  { id: "rep", name: "Repetição espaçada", n: 14 },
  { id: "sem", name: "Tópico sem nome", n: 11, leaves: true },
  { id: "efe", name: "Efeito de testagem", n: 6, leaves: true },
];
const AFTER = [
  { id: "mod", name: "Modelos da curva do esquecimento", n: 20, d: -6, why: "6 vão para Medidas de retenção" },
  {
    id: "med",
    name: "Medidas de retenção",
    n: 9,
    d: 9,
    tag: "novo",
    why: "6 de Modelos da curva, 3 de Tópico sem nome",
  },
  { id: "pra", name: "Prática de recuperação", n: 23, d: 6, why: "junta Efeito de testagem, que sai" },
  { id: "lin", name: "Linguagem e memória", n: 16, d: 0, why: "sem mudança" },
  {
    id: "esp",
    name: "Espaçamento e revisão",
    n: 22,
    d: 8,
    tag: "renomeado",
    why: "era Repetição espaçada; +8 de Tópico sem nome",
  },
];
// [from, to, notes, moved?]
const FLOWS = [
  ["mod", "mod", 20, false],
  ["mod", "med", 6, true],
  ["pra", "pra", 17, false],
  ["lin", "lin", 16, false],
  ["rep", "esp", 14, false],
  ["sem", "med", 3, true],
  ["sem", "esp", 8, true],
  ["efe", "pra", 6, true],
];

function buildFrame() {
  const board = new Board("Diferença");
  const errs = board.errors;
  // consistency: every number on the page comes from the flows
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  for (const b of BEFORE)
    if (sum(FLOWS.filter((f) => f[0] === b.id).map((f) => f[2])) !== b.n) errs.push("before " + b.id);
  for (const a of AFTER)
    if (sum(FLOWS.filter((f) => f[1] === a.id).map((f) => f[2])) !== a.n) errs.push("after " + a.id);
  const moved = sum(FLOWS.filter((f) => f[3]).map((f) => f[2]));
  const renamed = sum(FLOWS.filter((f) => !f[3] && f[0] !== f[1]).map((f) => f[2]));
  if (moved !== 23 || moved + renamed !== 37) errs.push(`impact numbers: moved ${moved}, new paths ${moved + renamed}`);

  let html = rail(board, "inbox") + topbar(board, { name: "Entrada", pill: "3 decisões esperam", pillState: "warn" });
  // Entrada badge on the rail (F5 §6): count in a filled warning pill
  html += `<div class="abs" style="left:40px;top:239px;width:18px;height:16px;border-radius:8px;background:var(--warning)"></div>`;
  html += htmlText(board, {
    x: 49,
    top: 239,
    text: "3",
    size: 11,
    lh: 16,
    weight: 600,
    color: "--on-solid",
    anchor: "middle",
    id: "badge",
    kind: "free",
  });
  html += list(board);

  // ---- detail sheet
  const S = { x0: 456, y0: 64, x1: 1416, y1: 844 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  const X0 = 488,
    W = 896;
  let y = 88;
  html += htmlText(board, {
    x: X0,
    top: y,
    text: "Risco alto · estrutura · proposta do Jardineiro, ontem",
    size: 12,
    lh: 16,
    color: "--ink-2",
    id: "risk",
  });
  y += 24;
  html += htmlText(board, {
    x: X0,
    top: y,
    text: "Reorganizar Memória e aprendizagem",
    size: 24,
    lh: 32,
    family: "serif",
    weight: 550,
    id: "title",
  });
  y += 34;
  html += htmlText(board, {
    x: X0,
    top: y,
    text: "em Memória e aprendizagem · 6 tópicos antes, 5 depois · 90 notas",
    size: 13,
    lh: 20,
    color: "--ink-3",
    id: "sub",
  });
  y += 28;
  const why =
    "Tópico sem nome mistura medidas de retenção com hábitos de revisão. A proposta cria Medidas de retenção, " +
    "junta a testagem à prática de recuperação e esvazia o tópico sem nome.";
  const ww = wrap(why, W, 16, { family: "serif" }, 2);
  if (ww.cut) errs.push("reason cut");
  ww.lines.forEach(
    (ln, i) =>
      (html += htmlText(board, {
        x: X0,
        top: y + i * 28,
        text: ln,
        size: 16,
        lh: 28,
        family: "serif",
        color: "--ink-2",
        id: "why" + i,
      })),
  );
  y += ww.lines.length * 28 + 18;
  // impact numbers
  const imp = [
    ["37", "notas com caminho novo"],
    ["23", "trocam de tópico"],
    ["1", "tópico novo"],
    ["2", "tópicos saem"],
    ["1", "renomeado"],
    ["0", "conexões perdidas"],
  ];
  let capLines = 1,
    ix = X0;
  imp.forEach(([n, cap], i) => {
    const x = ix;
    ix += Math.max(textWidth(n, 20, { weight: 550 }), textWidth(cap, 12)) + 40;
    html += htmlText(board, { x, top: y, text: n, size: 20, lh: 27, weight: 550, id: "in" + i });
    const cw = wrap(cap, 200, 12, {}, 1);
    capLines = Math.max(capLines, cw.lines.length);
    if (cw.cut) errs.push("impact caption cut: " + cap);
    cw.lines.forEach(
      (ln, j) =>
        (html += htmlText(board, {
          x,
          top: y + 28 + j * 16,
          text: ln,
          size: 12,
          lh: 16,
          color: "--ink-3",
          id: "ic" + i + j,
        })),
    );
  });
  y += 28 + capLines * 16 + 12;
  const def =
    "Caminho novo: a nota passa a ter outro endereço na árvore; 14 das 37 só porque Repetição espaçada vira " +
    "Espaçamento e revisão.";
  const dw = wrap(def, W, 12, {}, 2);
  dw.lines.forEach(
    (ln, i) =>
      (html += htmlText(board, {
        x: X0,
        top: y + i * 16,
        text: ln,
        size: 12,
        lh: 16,
        color: "--ink-3",
        id: "def" + i,
      })),
  );
  y += dw.lines.length * 16 + 22;
  html += htmlText(board, {
    x: X0,
    top: y,
    text: "Antes e depois · mesma escala dos dois lados",
    size: 12,
    lh: 16,
    weight: 550,
    caps: true,
    tracking: 0.06,
    color: "--ink-3",
    id: "ck",
  });
  html += htmlText(board, {
    x: X0 + W,
    top: y,
    text: "Ver como tabela",
    size: 12,
    lh: 16,
    color: "--accent",
    anchor: "end",
    id: "astable",
  });
  y += 24;

  // ---- alluvial geometry
  // round 3: the before-labels take a 200 px column (two lines when needed), the rails are 14 px, the ribbons 348 px
  const LBL_L = X0 + 200,
    LB = LBL_L + 10,
    BW = 14,
    RB = LB + BW + 348,
    LBL_R = RB + BW + 14;
  const DZERO = LBL_R + 96,
    DUNIT = 4,
    DNUM = DZERO + 64,
    RMAX = X0 + W;
  const headTop = y,
    top = y + 24,
    gap = 12,
    bottom = 744;
  const k = Math.min((bottom - top - gap * (BEFORE.length - 1)) / 90, (bottom - top - gap * (AFTER.length - 1)) / 90);
  html += htmlText(board, {
    x: LB + BW,
    top: headTop,
    text: "Antes",
    size: 12,
    lh: 16,
    weight: 550,
    color: "--ink-2",
    anchor: "end",
    id: "hA",
  });
  html += htmlText(board, {
    x: RB,
    top: headTop,
    text: "Depois",
    size: 12,
    lh: 16,
    weight: 550,
    color: "--ink-2",
    id: "hD",
  });
  html += htmlText(board, {
    x: DZERO,
    top: headTop,
    text: "Δ notas",
    size: 12,
    lh: 16,
    weight: 550,
    color: "--ink-2",
    anchor: "middle",
    id: "hDelta",
  });
  const lay = (arr) => {
    let yy = top;
    for (const b of arr) {
      b.y0 = yy;
      b.h = b.n * k;
      b.y1 = yy + b.h;
      yy = b.y1 + gap;
    }
  };
  lay(BEFORE);
  lay(AFTER);
  const bi = Object.fromEntries(BEFORE.map((b, i) => [b.id, i])),
    ai = Object.fromEntries(AFTER.map((a, i) => [a.id, i]));
  // ribbon ends: on each side, flows stacked in the order of the other side's blocks
  const outY = Object.fromEntries(BEFORE.map((b) => [b.id, b.y0])),
    inY = Object.fromEntries(AFTER.map((a) => [a.id, a.y0]));
  const fl = FLOWS.map(([f, t, n, mv]) => ({ f, t, n, mv }));
  for (const b of BEFORE)
    for (const x of fl.filter((q) => q.f === b.id).sort((p, q) => ai[p.t] - ai[q.t])) {
      x.l0 = outY[b.id];
      x.l1 = x.l0 + x.n * k;
      outY[b.id] = x.l1;
    }
  for (const a of AFTER)
    for (const x of fl.filter((q) => q.t === a.id).sort((p, q) => bi[p.f] - bi[q.f])) {
      x.r0 = inY[a.id];
      x.r1 = x.r0 + x.n * k;
      inY[a.id] = x.r1;
    }
  let svg = "";
  const xa = LB + BW,
    xb = RB,
    xm = (xa + xb) / 2;
  // moved: --seq-3 with a 1 px sheet-coloured edge (crossings stay readable); stay: --flow-stay; a renamed topic's
  // notes stay too, but their path changes: the stay ribbon with dashed --seq-3 edges
  const ribbon = (x) => {
    const ren = !x.mv && x.f !== x.t;
    const d =
      `M${xa} ${r1(x.l0)}C${xm} ${r1(x.l0)} ${xm} ${r1(x.r0)} ${xb} ${r1(x.r0)}L${xb} ${r1(x.r1)}` +
      `C${xm} ${r1(x.r1)} ${xm} ${r1(x.l1)} ${xa} ${r1(x.l1)}Z`;
    if (x.mv) return `<path d="${d}" style="fill:var(--seq-3);stroke:var(--raised);stroke-width:1"/>`;
    let out = `<path d="${d}" style="fill:var(--flow-stay)"/>`;
    if (ren)
      out +=
        `<path d="M${xa} ${r1(x.l0 + 0.75)}C${xm} ${r1(x.l0 + 0.75)} ${xm} ${r1(x.r0 + 0.75)} ${xb} ${r1(x.r0 + 0.75)}M${xb} ${r1(x.r1 - 0.75)}` +
        `C${xm} ${r1(x.r1 - 0.75)} ${xm} ${r1(x.l1 - 0.75)} ${xa} ${r1(x.l1 - 0.75)}" style="fill:none;stroke:var(--seq-3);stroke-width:1.5;stroke-dasharray:5 3"/>`;
    return out;
  };
  for (const x of fl.filter((q) => !q.mv)) svg += ribbon(x);
  for (const x of fl.filter((q) => q.mv)) svg += ribbon(x); // moved notes on top: they are the point of the picture
  board.add({ x0: LB, y0: top, x1: RB + BW, y1: bottom }, "mark", "alluvial");
  for (const b of BEFORE)
    svg += b.leaves
      ? `<rect x="${LB + 0.5}" y="${r1(b.y0 + 0.5)}" width="${BW - 1}" height="${r1(b.h - 1)}" style="fill:url(#hatch4);stroke:var(--line);stroke-dasharray:3 2"/>`
      : `<rect x="${LB}" y="${r1(b.y0)}" width="${BW}" height="${r1(b.h)}" rx="1" style="fill:var(--line)"/>`;
  for (const a of AFTER)
    svg +=
      a.tag === "novo"
        ? `<rect x="${RB + 0.75}" y="${r1(a.y0 + 0.75)}" width="${BW - 1.5}" height="${r1(a.h - 1.5)}" rx="1" style="fill:var(--selected);` +
          `stroke:var(--accent);stroke-width:1.5"/>`
        : `<rect x="${RB}" y="${r1(a.y0)}" width="${BW}" height="${r1(a.h)}" rx="1" style="fill:var(--line)"/>`;

  // ---- labels with 1D relaxation; a short elbow leader when a label leaves its block's centre
  const relax = (items) => {
    items.forEach((it) => {
      it.top = (it.b.y0 + it.b.y1) / 2 - it.h / 2;
    });
    for (let i = 1; i < items.length; i++) items[i].top = Math.max(items[i].top, items[i - 1].top + items[i - 1].h + 6);
    const over = items.at(-1).top + items.at(-1).h - (bottom + 8);
    if (over > 0)
      for (let i = items.length - 1; i >= 0; i--) {
        const lim = i === items.length - 1 ? bottom + 8 - items[i].h : items[i + 1].top - 6 - items[i].h;
        items[i].top = Math.min(items[i].top, lim);
      }
    if (items[0].top < top - 8) errs.push("labels do not fit the chart height");
  };
  const left = BEFORE.map((b) => {
    const nl = wrapBalanced(b.name, LBL_L - X0, 13, { weight: 500 }, 2);
    if (nl.cut) errs.push("left label cut: " + b.name);
    return { b, lines: nl.lines, h: 16 * nl.lines.length + 16 };
  });
  relax(left);
  for (const it of left) {
    const b = it.b,
      cy = (b.y0 + b.y1) / 2;
    it.lines.forEach(
      (ln, j) =>
        (html += htmlText(board, {
          x: LBL_L,
          top: it.top + j * 16,
          text: ln,
          size: 13,
          lh: 16,
          weight: 500,
          anchor: "end",
          id: "L" + b.id + j,
          group: "L" + b.id,
        })),
    );
    html += htmlText(board, {
      x: LBL_L,
      top: it.top + 16 * it.lines.length,
      text: b.leaves ? `${b.n} notas · sai` : `${b.n} notas`,
      size: 12,
      lh: 16,
      color: b.leaves ? "--ink-2" : "--ink-3",
      anchor: "end",
      id: "Lm" + b.id,
      group: "L" + b.id,
    });
    const ly = it.top + 8;
    if (Math.abs(ly - cy) > 3) {
      svg +=
        `<path d="M${LBL_L + 2} ${r1(ly)}h3L${LB - 2} ${r1(Math.min(Math.max(ly, b.y0 + 2), b.y1 - 2))}" ` +
        `style="fill:none;stroke:var(--ink-3);stroke-width:1"/>`;
    }
  }
  const right = AFTER.map((a) => {
    const lines = wrap(a.why, RMAX - LBL_R, 12, {}, 2).lines;
    return { b: a, lines, h: 32 + lines.length * 16 };
  });
  relax(right);
  for (const it of right) {
    const a = it.b,
      cy = (a.y0 + a.y1) / 2;
    let x = LBL_R;
    html += htmlText(board, {
      x,
      top: it.top,
      text: a.name,
      size: 13,
      lh: 16,
      weight: 550,
      id: "R" + a.id,
      group: "R" + a.id,
    });
    x += textWidth(a.name, 13, { weight: 550 }) + 8;
    if (a.tag)
      html += htmlText(board, {
        x,
        top: it.top,
        text: a.tag,
        size: 12,
        lh: 16,
        // round 4: "novo" in ink-2 like "renomeado"; the block's accent outline already marks it
        weight: 400,
        color: "--ink-2",
        id: "Rt" + a.id,
        group: "R" + a.id,
      });
    const my = it.top + 16;
    html += htmlText(board, {
      x: LBL_R,
      top: my,
      text: `${a.n} notas`,
      size: 12,
      lh: 16,
      color: "--ink-2",
      id: "Rn" + a.id,
      group: "R" + a.id,
    });
    // Δ: zero tick, bar to the signed length, the signed number (never colour alone)
    svg += `<line x1="${DZERO}" y1="${my + 2}" x2="${DZERO}" y2="${my + 14}" style="stroke:var(--ink-3);stroke-width:1"/>`;
    if (a.d) {
      const bw = Math.abs(a.d) * DUNIT,
        bx = a.d > 0 ? DZERO : DZERO - bw;
      svg += `<rect x="${bx}" y="${my + 4}" width="${bw}" height="8" rx="1" style="fill:var(${a.d > 0 ? "--seq-4" : "--loss-2"})"/>`;
    }
    board.add({ x0: DZERO - 40, y0: my + 2, x1: DZERO + 40, y1: my + 14 }, "mark", "dbar" + a.id, "R" + a.id);
    const ds = a.d > 0 ? "+" + a.d : a.d < 0 ? "−" + Math.abs(a.d) : "0";
    html += htmlText(board, {
      x: DNUM,
      top: my,
      text: ds,
      size: 12,
      lh: 16,
      weight: 550,
      anchor: "end",
      id: "Rd" + a.id,
      group: "R" + a.id,
    });
    it.lines.forEach(
      (ln, j) =>
        (html += htmlText(board, {
          x: LBL_R,
          top: my + 16 + j * 16,
          text: ln,
          size: 12,
          lh: 16,
          color: "--ink-3",
          id: "Rw" + a.id + j,
          group: "R" + a.id,
        })),
    );
    const ly = it.top + 8;
    if (Math.abs(ly - cy) > 3) {
      svg +=
        `<path d="M${RB + BW + 2} ${r1(Math.min(Math.max(ly, a.y0 + 2), a.y1 - 2))}L${LBL_R - 6} ${r1(ly)}h4" ` +
        `style="fill:none;stroke:var(--ink-3);stroke-width:1"/>`;
    }
  }
  html += `<svg width="1440" height="900" role="img" aria-label="Antes e depois de Memória e aprendizagem">${svg}</svg>`;
  // key under the chart: every mark drawn, no lightness words (round 3)
  let kx = X0,
    ks = "";
  const ky = bottom + 16;
  const kw = (text, o = {}) => {
    html += htmlText(board, { x: kx, top: ky, text, size: 12, lh: 16, color: "--ink-3", id: "key" + kx, ...o });
    kx += textWidth(text, 12, { weight: o.weight ?? 400 }) + 16;
  };
  const km = (svgPart, w) => {
    ks += svgPart;
    board.add({ x0: kx, y0: ky + 2, x1: kx + w, y1: ky + 14 }, "mark", "km" + kx);
    kx += w + 6;
  };
  kw("Como ler", { weight: 550, color: "--ink-2" });
  kw("altura = notas, mesma escala ·");
  km(`<rect x="${kx}" y="${ky + 4}" width="18" height="8" rx="1" style="fill:var(--seq-3)"/>`, 18);
  kw("trocam de tópico");
  km(`<rect x="${kx + 0.5}" y="${ky + 4.5}" width="17" height="7" rx="1" style="fill:var(--flow-stay);stroke:var(--thread)"/>`, 18);
  kw("ficam");
  km(
    `<rect x="${kx}" y="${ky + 4}" width="18" height="8" rx="1" style="fill:var(--flow-stay)"/>` +
      `<path d="M${kx} ${ky + 4.75}h18M${kx} ${ky + 11.25}h18" style="stroke:var(--seq-3);stroke-width:1.5;stroke-dasharray:5 3"/>`,
    18,
  );
  kw("ficam, com nome novo");
  km(`<rect x="${kx + 0.5}" y="${ky + 1.5}" width="13" height="13" style="fill:url(#hatch4);stroke:var(--line);stroke-dasharray:3 2"/>`, 14);
  kw("sai");
  km(`<rect x="${kx + 0.75}" y="${ky + 1.75}" width="12.5" height="12.5" rx="1" style="fill:var(--selected);stroke:var(--accent);stroke-width:1.5"/>`, 14);
  kw("novo");
  if (kx - 16 > X0 + W) errs.push("key too long " + kx);
  html += `<svg width="1440" height="900" aria-hidden="true">${ks}</svg>`;

  // ---- sticky action bar
  html += `<div class="hair" style="left:${S.x0}px;top:780px;width:${S.x1 - S.x0}px"></div>`;
  const b1 = button(board, { x: X0, y: 796, text: "Aplicar", kind: "primary", kbd: "A" });
  const b2 = button(board, { x: X0 + b1.w + 8, y: 796, text: "Dispensar", kbd: "X" });
  const b3 = button(board, { x: X0 + b1.w + b2.w + 16, y: 796, text: "Editar nomes antes", kbd: "E" });
  html += b1.html + b2.html + b3.html;
  const nx = X0 + b1.w + b2.w + b3.w + 40;
  const note =
    "Nada muda até você aplicar. Depois, dá para desfazer por 30 dias no histórico de Memória e aprendizagem.";
  const nw = wrap(note, X0 + W - nx, 12, {}, 2);
  if (nw.cut) errs.push("action note cut");
  nw.lines.forEach(
    (ln, i) =>
      (html += htmlText(board, {
        x: nx,
        top: 796 + (nw.lines.length === 1 ? 8 : i * 16),
        text: ln,
        size: 12,
        lh: 16,
        color: "--ink-3",
        id: "an" + i,
      })),
  );
  // ---- key bar
  html += `<div class="hair" style="left:72px;top:860px;width:1368px"></div>`;
  html += htmlText(board, {
    x: 96,
    top: 872,
    text: "↑↓ J K navegar · ↵ abrir · A aceitar · ⌫ remover · X dispensar · E editar · " + "U desfazer · ? atalhos",
    size: 12,
    lh: 16,
    color: "--ink-3",
    id: "keys",
  });
  html += htmlText(board, {
    x: 1416,
    top: 872,
    text: "Atalhos de uma tecla não funcionam dentro de campos de texto.",
    size: 12,
    lh: 16,
    color: "--ink-3",
    anchor: "end",
    id: "keys2",
  });
  return { board, html: `<main class="frame" aria-label="Caixa de entrada">${html}</main>` };
}

// Inbox list: the kind word sits on the title's first line at the right, and the title wraps short of it
function list(board) {
  const x0 = 96,
    x1 = 408;
  let y = 72,
    h = "";
  h += `<div class="vhair" style="left:432px;top:48px;height:812px"></div>`;
  h += htmlText(board, {
    x: x0,
    top: y,
    text: "Caixa de entrada",
    size: 20,
    lh: 27,
    family: "serif",
    weight: 550,
    id: "lt",
  });
  y += 31;
  for (const ln of wrap("3 decisões · bloqueios primeiro, depois da mais arriscada para a menos", x1 - x0, 12, {}, 2)
    .lines) {
    h += htmlText(board, { x: x0, top: y, text: ln, size: 12, lh: 16, color: "--ink-3", id: "ls" + y });
    y += 16;
  }
  const meter = (x, yy, lvl) =>
    [0, 1, 2]
      .map(
        (i) =>
          `<rect x="${x + i * 6}" y="${yy + 4}" width="4" height="8" rx="1" ` +
          `style="fill:var(${i < lvl ? "--warning" : "--rule"})"/>`,
      )
      .join("");
  let svg = "";
  const group = (label, lvl) => {
    y += 20;
    if (lvl) {
      svg += meter(x0, y, lvl);
      board.add({ x0, y0: y + 4, x1: x0 + 16, y1: y + 12 }, "mark", "meter" + y);
    }
    h += htmlText(board, {
      x: x0 + (lvl ? 24 : 0),
      top: y,
      text: label,
      size: 12,
      lh: 16,
      weight: 550,
      color: "--ink-2",
      id: "g" + label,
    });
    y += 24;
  };
  const row = (o) => {
    const kw = textWidth(o.kind, 12) + 12,
      tw = x1 - x0 - (o.kind ? kw : 0);
    const tl = wrap(o.title, tw, 13, { weight: 500 }, 3).lines;
    const top = y,
      hgt = 10 + tl.length * 18 + (o.sub ? 16 : 0) + 16 + 10;
    if (o.sel)
      h +=
        `<div class="abs" style="left:84px;top:${top}px;width:336px;height:${hgt}px;border-radius:8px;` +
        `background:var(--raised);box-shadow:var(--shadow-sheet),inset 2px 0 0 var(--accent)"></div>`;
    let yy = top + 10;
    tl.forEach(
      (ln, i) =>
        (h += htmlText(board, {
          x: x0,
          top: yy + i * 18,
          text: ln,
          size: 13,
          lh: 18,
          weight: 500,
          id: "rt" + top + i,
        })),
    );
    if (o.kind)
      h += htmlText(board, {
        x: x1,
        top: yy + 1,
        text: o.kind,
        size: 12,
        lh: 16,
        color: "--ink-3",
        anchor: "end",
        id: "rk" + top,
      });
    yy += tl.length * 18;
    if (o.sub) {
      h += htmlText(board, { x: x0, top: yy, text: o.sub, size: 12, lh: 16, color: "--ink-2", id: "rs" + top });
      yy += 16;
    }
    h += htmlText(board, { x: x0, top: yy, text: o.meta, size: 12, lh: 16, color: "--ink-3", id: "rm" + top });
    if (o.undo)
      h += htmlText(board, {
        x: x0 + textWidth(o.meta, 12) + 6,
        top: yy,
        text: "↶ Desfazer",
        size: 12,
        lh: 16,
        color: "--accent",
        id: "ru" + top,
      });
    y = top + hgt + 4;
  };
  group("Risco alto", 3);
  row({ title: "Reorganizar Memória e aprendizagem", kind: "estrutura", meta: "37 notas com caminho novo", sel: true });
  group("Risco médio", 2);
  row({
    title: "Duas notas se contradizem sobre savings",
    kind: "conexão",
    sub: "em Modelos da curva do esquecimento",
    meta: "confiança média (64%)",
  });
  group("Risco baixo", 1);
  row({
    title: "Dar nome a Tópico sem nome",
    kind: "estrutura",
    meta: "sugestão: Hábitos de estudo · espera a reorganização",
  });
  group("Resolvidas hoje · dá para desfazer", 0);
  row({ title: "Juntar Fermentação lática e Lactobacilos", kind: "estrutura", meta: "você aplicou ·", undo: true });
  if (y > 852) board.errors.push("inbox list overflows " + y);
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

export function buildDiff() {
  return { frames: [buildFrame()] };
}
