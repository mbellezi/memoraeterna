// mock-branch.html: Map › Ramo. One branch as a left-to-right tidy tree with elbow links (no knot at any parent),
// the selected note's path to the root in accent, and its connections as arcs in the right margin. Round 3: the same
// synthetic library as the Árvore and the Grafo; the kind words name each row's role towards "esta nota" (the
// selected row is tagged "esta nota" in the accent, and the phrase repeats it in ink-2); the words stand in a
// right-aligned column next to the arc gutter (leaders under 30 px); the arcs leave the selected row from ports spread over its
// height in the order of their targets; "+k notas ›" in ink, the accent only for the path and the selection.
import { Board, svgText, htmlText, textWidth, wrap, wrapBalanced, baseline, r1, esc } from "./gen-lib.mjs";
import { rail, topbar, mapHeader, figHeader, glyph, button } from "./gen-common.mjs";

const SEL = "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem";
const MEM = "Memória e aprendizagem";
const TREE = {
  t: "root",
  name: MEM,
  notes: 168,
  kids: [
    {
      t: "topic",
      name: "Modelos da curva do esquecimento",
      notes: 46,
      open: true,
      path: true,
      kids: [
        {
          t: "sub",
          name: "Medida de savings",
          notes: 14,
          open: true,
          path: true,
          kids: [
            { t: "note", name: SEL, sel: true },
            { t: "note", name: "Savings superestima a retenção em listas curtas", rel: { kind: "con", sug: true } },
            { t: "more", n: 12 },
          ],
        },
        {
          t: "sub",
          name: "Ajustes exponenciais e de potência",
          notes: 12,
          open: true,
          kids: [
            { t: "note", name: "Curvas de potência ajustam melhor que exponenciais", rel: { kind: "ext" } },
            { t: "note", name: "A economia na reaprendizagem cai rápido nas primeiras horas", rel: { kind: "sup" } },
            { t: "more", n: 10 },
          ],
        },
        {
          t: "sub",
          name: "Replicações de Ebbinghaus",
          notes: 11,
          open: true,
          kids: [
            { t: "note", name: "Ebbinghaus reaprendeu listas de sílabas sem sentido", rel: { kind: "sup" } },
            { t: "note", name: "Replicação de Murre e Dros confirma a curva de 1885", rel: { kind: "sup" } },
            { t: "more", n: 9 },
          ],
        },
        { t: "direct", notes: 9, where: "no tópico" },
      ],
    },
    {
      t: "topic",
      name: "Procedimentos experimentais de memória",
      notes: 38,
      open: true,
      kids: [
        { t: "sub", name: "Sílabas sem sentido", notes: 13, rel: { kind: "dep", n: 2 } },
        { t: "sub", name: "Intervalos de retenção", notes: 11 },
        { t: "direct", notes: 14, where: "no tópico" },
      ],
    },
    { t: "topic", name: "Repetição espaçada", notes: 31, rel: { kind: "ext", n: 1 } },
    { t: "topic", name: "Linguagem e memória", notes: 26, rel: { kind: "sup", n: 1, sug: true } },
    { t: "direct", notes: 27, where: "na área", col: "topic" },
  ],
};
const OUTSIDE = [
  { kind: "exa", title: "Dados FAIR permitem reanalisar as curvas de 1885", path: ["Ciência aberta", "Princípios FAIR para dados"] },
  { kind: "rel", title: "Em “A Cartomante”, Camilo volta a crer no que esquecera", path: ["Literatura brasileira", "Machado de Assis", "A Cartomante"] },
];
// The kind phrase of a row, towards the selected note ("esta nota"); on a collapsed topic, with the count.
const PHRASE = {
  sup: (n) => (n > 1 ? [`${n} apoiam `, "esta nota"] : ["apoia ", "esta nota"]),
  ext: (n) => (n > 1 ? [`${n} estendem `, "esta nota"] : ["estende ", "esta nota"]),
  exa: (n) => (n > 1 ? [`${n} são exemplos `, "desta nota"] : ["é exemplo ", "desta nota"]),
  con: (n) => (n > 1 ? [`${n} contradizem `, "esta nota"] : ["contradiz ", "esta nota"]),
  rel: (n) => [n > 1 ? `${n} relacionadas` : "relacionada", ""],
  dep: (n, collapsed) => ["", "esta nota", collapsed ? ` depende de ${n}` : " depende desta"],
};
const parts = (rel, collapsed) => {
  const p = PHRASE[rel.kind](rel.n ?? 1, collapsed);
  return rel.kind === "dep" ? [p[1], p[2]] : [p[0], p[1]];
};
const phraseW = (rel, collapsed) => {
  const [a, b] = parts(rel, collapsed);
  return textWidth(a + b, 12, { weight: 550 });
};

// columns: chevron box at COL, name at COL + 22; notes: dot centre at COL.note + 4, text at COL.note + 18
const COL = { root: 128, topic: 268, sub: 436, note: 602 };
const NAMEW = { root: 128, topic: 132, sub: 130 };
const SPINE = { topic: 258, sub: 426, note: 592 };
const WORD_R = 890,
  ARC_X = 914,
  ARC_MAX = 40;
const NOTE_X = COL.note + 18;
const colOf = (nd) => (nd.col ? nd.col : nd.t === "topic" ? "topic" : nd.t === "sub" || nd.t === "direct" ? "sub" : "note");
const SELWORD = "esta nota";
const wordBlockW = (nd) => (nd.sel ? textWidth(SELWORD, 12, { weight: 550 }) : nd.rel ? 16 + phraseW(nd.rel, nd.t !== "note") : 0);

function buildFrame() {
  const board = new Board("Ramo");
  let html = rail(board, "map") + topbar(board, { name: "Mapa" });
  html += mapHeader(board, { lens: "Ramo", scope: `Ramo: ${MEM}` });
  const S = { x0: 104, y0: 120, x1: 984, y1: 884 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  // the headline's numbers come from the tree: connections in view, in collapsed rows, outside the branch
  const all = [];
  (function walk(nd) {
    if (nd.rel) all.push(nd);
    (nd.kids ?? []).forEach(walk);
  })(TREE);
  const inView = all.filter((nd) => nd.t === "note").length,
    inCollapsed = all.filter((nd) => nd.t !== "note").reduce((a, nd) => a + (nd.rel.n ?? 1), 0),
    total = inView + inCollapsed + OUTSIDE.length;
  const nTop = TREE.kids.filter((k) => k.t === "topic").length,
    nSub = TREE.kids.reduce((a, k) => a + (k.kids ?? []).filter((q) => q.t === "sub").length, 0);
  const fh = figHeader(board, {
    x: 128,
    y: 144,
    w: 832,
    kicker: `Ramo · ${MEM} · ${TREE.notes} notas em ${nTop} tópicos e ${nSub} subtópicos`,
    headline: `Esta nota tem ${total} conexões: ${inView} à vista, ${inCollapsed} em tópicos recolhidos e ${OUTSIDE.length} fora deste ramo`,
    standfirst: "A linha destacada liga a nota à raiz; cada arco leva a uma linha que diz o tipo da conexão.",
  });
  html += fh.html;
  const headY = fh.y + 14;
  let svg = "";
  svg += svgText(board, { x: COL.root, top: headY, text: "↑ Árvore inteira", size: 12, lh: 16, color: "--ink-2", id: "up" });
  for (const [k, label, x] of [
    ["topic", "Tópicos", COL.topic + 22],
    ["sub", "Subtópicos", COL.sub + 22],
    ["note", "Notas", NOTE_X],
  ])
    svg += svgText(board, { x, top: headY, text: label, size: 12, lh: 16, weight: 550, color: "--ink-3", id: "h" + k });
  svg += svgText(board, { x: 960, top: headY, text: "Conexões", size: 12, lh: 16, weight: 550, color: "--ink-3", anchor: "end", id: "hrel" });
  svg += `<line x1="128" y1="${headY + 24}" x2="960" y2="${headY + 24}" style="stroke:var(--rule)"/>`;

  // pass 1: measure every row, stack the leaves top-down, centre each open parent on its children
  const top0 = headY + 38;
  let y = top0;
  const rows = [];
  function measure(nd) {
    nd.col = colOf(nd);
    if (nd.t === "more") {
      nd.lines = [`+${nd.n} notas ›`];
      nd.h = 16;
      return;
    }
    if (nd.t === "note") {
      const wt = nd.sel ? 550 : 400,
        max = nd.sel || nd.rel?.sug ? 3 : 2,
        full = WORD_R - NOTE_X;
      // the kind word stands on the row's LAST line, in the right-aligned column: the last line leaves it room
      const tail = wordBlockW(nd) ? wordBlockW(nd) + 18 : 0;
      const o = { weight: wt };
      const sugW = nd.rel?.sug ? textWidth("sugerida", 12) + 18 : 0;
      const fits = (r) =>
        !r.cut &&
        r.lines.length <= max &&
        textWidth(r.lines.at(-1), 12, o) + tail <= full &&
        (!sugW || r.lines.length < 2 || textWidth(r.lines.at(-2), 12, o) + sugW <= full);
      const tw = textWidth(nd.name, 12, o);
      const cands = [wrap(nd.name, full, 12, o, 9)];
      for (let k = 2; k <= max; k++) cands.push(wrapBalanced(nd.name, Math.min(full, (tw / k) * 1.12 + 24), 12, o, k));
      cands.push(wrap(nd.name, full - tail, 12, o, 9));
      const wr = cands.find(fits);
      if (!wr) board.errors.push("note cut: " + nd.name);
      nd.lines = (wr ?? cands[0]).lines;
      nd.h = Math.max(nd.lines.length, nd.rel?.sug && nd.lines.length < 2 ? 2 : 1) * 16;
      return;
    }
    if (nd.t === "direct") {
      nd.lines = [`${nd.notes} notas diretas ${nd.where}`];
      nd.h = 20;
      return;
    }
    const wt = nd.t === "topic" ? 550 : 500;
    if (!nd.open) {
      const room = WORD_R - (COL[nd.col] + 22) - (nd.rel ? wordBlockW(nd) + 16 : 0);
      nd.meta = `${nd.notes} notas`;
      const need = textWidth(nd.name, 13, { weight: wt }) + 8 + textWidth(nd.meta, 12);
      if (need > room) board.errors.push("collapsed row too long: " + nd.name);
      nd.lines = [nd.name];
      nd.h = nd.rel?.sug ? 34 : 20;
      return;
    }
    const wr = wrap(nd.name, NAMEW[nd.col], 13, { weight: wt }, 3);
    if (wr.cut) board.errors.push("name cut: " + nd.name);
    nd.lines = wr.lines;
    nd.meta = `${nd.notes} notas`;
    nd.h = wr.lines.length * 19.5 + 16;
  }
  function stack(nd) {
    measure(nd);
    if (nd.open && nd.kids) {
      nd.kids.forEach((k, i) => {
        if (i) y += k.t === "note" || k.t === "more" ? 6 : 10;
        stack(k);
      });
      const a = nd.kids[0],
        b = nd.kids[nd.kids.length - 1];
      const mid = (a.y + a.anchor + b.y + b.anchor) / 2;
      // the elbow meets the middle of the name block, which is centred on the children
      nd.anchor = (nd.lines.length * 19.5) / 2;
      nd.y = Math.round(mid - nd.anchor);
    } else {
      nd.y = y;
      y += nd.h;
      nd.anchor = nd.col === "note" ? 8 : 10;
    }
    rows.push(nd);
  }
  TREE.kids.forEach((k, i) => {
    if (i) y += 10;
    stack(k);
  });
  const footTop = S.y1 - 24 - 18;
  if (y > footTop - 14) board.errors.push(`tree too tall: ends ${y} > ${footTop - 14}`);
  for (const nd of rows)
    if (nd.open && (nd.y + nd.h > nd.kids.at(-1).y + nd.kids.at(-1).h + 10 || nd.y < nd.kids[0].y - 10))
      board.errors.push("open label overhangs its children: " + nd.name);

  // root, centred on its children
  const fk = TREE.kids[0],
    lk = TREE.kids[TREE.kids.length - 1];
  const rootMid = (fk.y + fk.anchor + lk.y + lk.anchor) / 2;
  const rw = wrap(TREE.name, NAMEW.root, 17, { family: "serif", weight: 550 }, 3);
  const rootTop = Math.round(rootMid - 13);
  rw.lines.forEach(
    (ln, i) =>
      (svg += svgText(board, { x: COL.root, top: rootTop + i * 26, text: ln, size: 17, lh: 26, family: "serif", weight: 550, id: "root" + i, group: "root" })),
  );
  svg += svgText(board, { x: COL.root, top: rootTop + rw.lines.length * 26 + 2, text: `${TREE.notes} notas`, size: 12, lh: 16, color: "--ink-3", id: "rootm", group: "root" });
  const rootEnd = COL.root + textWidth(rw.lines[0], 17, { family: "serif", weight: 550 });

  // elbow links: parent port → spine → each child; the path to the selected note is drawn over in accent
  const seg = (x1, y1, x2, y2, on, id) => {
    svg += `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" style="stroke:var(${on ? "--accent" : "--line"});stroke-width:${on ? 2 : 1}"/>`;
    board.line(x1, y1, x2, y2, id);
  };
  const portOf = (nd) => ({
    x: COL[nd.col] + 22 + Math.max(...nd.lines.map((l) => textWidth(l, 13, { weight: nd.t === "topic" ? 550 : 500 }))) + 4,
    y: nd.y + nd.anchor,
  });
  function link(parent, port, onPath) {
    const kids = parent.kids,
      sx = SPINE[kids[0].col];
    const ys = kids.map((k) => k.y + k.anchor);
    const pathKid = onPath ? kids.find((k) => k.path || k.sel) : null;
    if (port.x < sx) seg(port.x, port.y, sx, port.y, false, "p" + port.y);
    seg(sx, Math.min(port.y, ...ys.filter((_, i) => kids[i].t !== "more")), sx, Math.max(port.y, ...ys.filter((_, i) => kids[i].t !== "more")), false, "s" + sx + port.y);
    kids.forEach((k, i) => {
      const ex = k.col === "note" ? COL.note : COL[k.col];
      if (k.t !== "more") seg(sx, ys[i], ex, ys[i], false, "k" + ys[i]);
    });
    if (pathKid) {
      const py = pathKid.y + pathKid.anchor;
      if (port.x < sx) seg(port.x, port.y, sx, port.y, true, "pa" + port.y);
      seg(sx, port.y, sx, py, true, "sa" + sx);
      seg(sx, py, pathKid.col === "note" ? COL.note : COL[pathKid.col], py, true, "ka" + py);
    }
    kids.forEach((k) => {
      if (k.open && k.kids) link(k, portOf(k), !!(pathKid && k === pathKid));
    });
  }
  link(TREE, { x: rootEnd + 8, y: rootTop + 13 }, true);

  // nodes
  let selRow = null;
  const targets = [];
  const chevron = (x, cyy, open) =>
    `<rect x="${x + 1}" y="${r1(cyy - 8)}" width="16" height="16" rx="4" style="fill:var(--raised);stroke:var(--line)"/>` +
    `<path d="${open ? `M${x + 5} ${r1(cyy - 2)}l4 4 4-4` : `M${x + 7} ${r1(cyy - 4)}l4 4-4 4`}" style="fill:none;stroke:var(--ink-1);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"/>`;
  for (const nd of rows) {
    const x = COL[nd.col];
    if (nd.t === "more") {
      svg += svgText(board, { x: NOTE_X, top: nd.y, text: nd.lines[0], size: 12, lh: 16, color: "--ink-2", id: "more" + nd.y });
      continue;
    }
    if (nd.t === "note") {
      const cy = nd.y + 8;
      if (nd.sel) {
        svg +=
          `<rect x="${COL.note - 6}" y="${nd.y - 6}" width="${WORD_R - COL.note + 12}" height="${nd.h + 12}" rx="4" style="fill:var(--selected)"/>` +
          `<rect x="${COL.note - 6}" y="${nd.y - 6}" width="2" height="${nd.h + 12}" style="fill:var(--accent)"/>`;
        svg += `<circle cx="${COL.note + 4}" cy="${cy}" r="5" style="fill:var(--accent)"/>`;
        selRow = nd;
      } else svg += `<circle cx="${COL.note + 4}" cy="${cy}" r="3" style="fill:var(--ink-2)"/>`;
      board.add({ x0: COL.note - 1, y0: cy - 5, x1: COL.note + 9, y1: cy + 5 }, "mark", "dot" + nd.y);
      const wt = nd.sel ? 550 : 400;
      nd.lines.forEach(
        (ln, i) => (svg += svgText(board, { x: NOTE_X, top: nd.y + i * 16, text: ln, size: 12, lh: 16, weight: wt, id: "n" + nd.y + "-" + i, group: "r" + nd.y })),
      );
      if (nd.rel) targets.push(nd);
      continue;
    }
    const open = nd.open && nd.kids,
      cyy = nd.y + nd.anchor,
      wt = nd.t === "topic" ? 550 : 500;
    if (nd.t === "direct") {
      svg += `<rect x="${x + 1.5}" y="${r1(cyy - 6.5)}" width="13" height="13" rx="3" style="fill:none;stroke:var(--line);stroke-dasharray:2 2"/>`;
      board.add({ x0: x, y0: cyy - 9, x1: x + 18, y1: cyy + 9 }, "mark", "chev" + nd.y);
      svg += svgText(board, { x: x + 22, top: nd.y, text: nd.lines[0], size: 12, lh: 20, color: "--ink-2", id: "t" + nd.y, group: "r" + nd.y });
      continue;
    }
    svg += chevron(x, cyy, !!open);
    board.add({ x0: x, y0: cyy - 9, x1: x + 18, y1: cyy + 9 }, "mark", "chev" + nd.y);
    if (open) {
      nd.lines.forEach(
        (ln, i) => (svg += svgText(board, { x: x + 22, top: nd.y + i * 19.5, text: ln, size: 13, lh: 19.5, weight: wt, id: "t" + nd.y + "-" + i, group: "r" + nd.y })),
      );
      svg += svgText(board, { x: x + 22, top: nd.y + nd.lines.length * 19.5, text: nd.meta, size: 12, lh: 16, color: "--ink-3", id: "m" + nd.y, group: "r" + nd.y });
    } else {
      svg += svgText(board, { x: x + 22, top: nd.y, text: nd.name, size: 13, lh: 20, weight: wt, id: "t" + nd.y, group: "r" + nd.y });
      const end = x + 22 + textWidth(nd.name, 13, { weight: wt });
      svg += svgText(board, { x: end + 8, top: nd.y, text: nd.meta, size: 12, lh: 20, color: "--ink-3", id: "m" + nd.y, group: "r" + nd.y });
      if (nd.rel) targets.push(nd);
    }
  }

  // the connections: the kind phrase in a right-aligned column (glyph, words, "esta nota" in the accent), a short
  // leader to the gutter, and an arc from the selected row, its port chosen in the order of the targets
  // a suggested collapsed topic puts its phrase on a second line, so "sugerida" always stands above the phrase
  const rowY = (nd) => nd.y + (nd.col === "note" ? (nd.lines.length - 1) * 16 + 8 : nd.rel?.sug ? 26 : 10);
  const word = (nd, ty) => {
    const k = nd.rel.kind,
      collapsed = nd.t !== "note";
    const [a, b] = parts(nd.rel, collapsed);
    // the glyph sits by the rendered text: the measured width without its safety margins (round 4)
    const ww = textWidth(a + b, 12, { weight: 550 }) / 1.05;
    const x0 = WORD_R - ww;
    let out = glyph(`g-${k}`, x0 - 16, ty - 6, 12, `--k-${k}`);
    board.add({ x0: x0 - 16, y0: ty - 6, x1: x0 - 4, y1: ty + 6 }, "mark", "wg" + nd.y);
    // round 4: "esta nota" in ink-2 (the accent stays on the selected row's own tag); one <text> with tspans
    const first = k === "dep" ? ["--ink-2", "--k-" + k] : ["--k-" + k, "--ink-2"];
    board.add({ x0, y0: ty - 8, x1: WORD_R, y1: ty + 8 }, "text", "wp" + nd.y, "w" + nd.y);
    const ts = [a, b]
      .map((t, i) => (t ? `<tspan style="fill:var(${first[i]})">${esc(t)}</tspan>` : ""))
      .join("");
    out += `<text x="${WORD_R}" y="${r1(baseline(ty - 8, 16, 12))}" text-anchor="end" xml:space="preserve" style="font:550 12px var(--font-ui);white-space:pre">${ts}</text>`;
    // a suggestion says so on the line above the phrase, always (round 4)
    if (nd.rel.sug) {
      out += svgText(board, { x: WORD_R, top: ty - 24, text: "sugerida", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "ws" + nd.y, group: "w" + nd.y });
      const prevEnd =
        nd.t === "note"
          ? nd.lines.length > 1
            ? NOTE_X + textWidth(nd.lines.at(-2), 12)
            : 0
          : COL[nd.col] + 22 + textWidth(nd.name, 13, { weight: 550 }) + 8 + textWidth(nd.meta, 12);
      if (prevEnd > WORD_R - textWidth("sugerida", 12) - 16) board.errors.push("'sugerida' runs into its row: " + nd.name);
      if (nd.t === "note" && nd.lines.length < 2) board.errors.push("a suggested note needs two lines: " + nd.name);
    }
    // the row's own text must end before the word column
    const textEnd = nd.t === "note" ? NOTE_X + textWidth(nd.lines.at(-1), 12) : nd.rel.sug ? 0 : COL[nd.col] + 22 + textWidth(nd.name, 13, { weight: 550 }) + 8 + textWidth(nd.meta, 12);
    if (textEnd > x0 - 22) board.errors.push("kind word runs into its row: " + (nd.name ?? ""));
    return out;
  };
  const sy0 = selRow.y + (selRow.lines.length - 1) * 16 + 8;
  svg += svgText(board, { x: WORD_R, top: sy0 - 8, text: SELWORD, size: 12, lh: 16, weight: 550, color: "--accent", anchor: "end", id: "w-sel", group: "r" + selRow.y });
  const list = targets.map((t) => ({ t, ty: rowY(t) })).sort((a, b) => a.ty - b.ty);
  // ports over the selected row's height: targets above use the upper ports, those below the lower ones
  const nP = list.length,
    span = Math.min(selRow.h + 4, (nP - 1) * 4);
  const portY = list.map((_, i) => sy0 - span / 2 + (nP > 1 ? (i * span) / (nP - 1) : 0));
  svg += `<path d="M${ARC_X} ${r1(portY[0])}V${r1(portY.at(-1))}" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round"/>`;
  svg += `<line x1="${WORD_R + 6}" y1="${sy0}" x2="${ARC_X - 3}" y2="${sy0}" style="stroke:var(--accent);stroke-width:1"/>`;
  board.line(WORD_R + 6, sy0, ARC_X - 3, sy0, "lead-sel");
  const leaders = [];
  // round 4: each side's arcs fan out (bulge grows >= 5 px with distance), so they never run as one cable
  const bul = list.map(({ ty }, i) => Math.min(ARC_MAX, 10 + 0.12 * Math.abs(ty - portY[i])));
  for (const side of [1, -1]) {
    const idx = list.map((_, i) => i).filter((i) => Math.sign(list[i].ty - sy0) === side || (side === 1 && list[i].ty === sy0));
    idx.sort((a, b) => Math.abs(list[a].ty - sy0) - Math.abs(list[b].ty - sy0));
    for (let j = 1; j < idx.length; j++) bul[idx[j]] = Math.max(bul[idx[j]], bul[idx[j - 1]] + 5);
  }
  board.stats.bulgeMax = Math.max(...bul);
  if (ARC_X + Math.max(...bul) * 0.75 > S.x1 - 14) board.errors.push("arcs leave the sheet " + Math.max(...bul));
  list.forEach(({ t, ty }, i) => {
    const k = t.rel.kind;
    svg += word(t, ty);
    const lx0 = WORD_R + 6,
      lx1 = ARC_X - 4;
    svg += `<line x1="${lx0}" y1="${r1(ty)}" x2="${lx1}" y2="${r1(ty)}" style="stroke:var(--thread);stroke-width:1"/>`;
    board.line(lx0, ty, lx1, ty, "lead" + t.y);
    leaders.push(lx1 - lx0);
    const py = portY[i];
    const b = bul[i];
    svg += `<path d="M${ARC_X} ${r1(py)}C${r1(ARC_X + b)} ${r1(py)} ${r1(ARC_X + b)} ${r1(ty)} ${ARC_X} ${r1(ty)}" style="fill:none;stroke:var(--k-${k});stroke-width:1.5${t.rel.sug ? ";stroke-dasharray:4 3" : ""}"/>`;
    svg += `<circle cx="${ARC_X}" cy="${r1(ty)}" r="2.5" style="fill:var(--k-${k})"/>`;
  });
  board.stats.leaderMax = Math.max(...leaders);

  html += `<svg width="1440" height="900" role="tree" aria-label="Ramo ${MEM}">${svg}</svg>`;
  // "Como ler": the marks drawn
  let kx = 128,
    ks = "";
  const ky = footTop + 8;
  const key = (mark, mw, text) => {
    if (mark) {
      ks += mark(kx, ky);
      board.add({ x0: kx, y0: ky - 8, x1: kx + mw, y1: ky + 8 }, "mark", "key" + kx);
      kx += mw + 6;
    }
    html += htmlText(board, { x: kx, top: footTop, text, size: 12, lh: 16, color: "--ink-3", id: "k" + kx });
    kx += textWidth(text, 12) + 16;
  };
  html += htmlText(board, { x: kx, top: footTop, text: "Como ler", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "kh" });
  kx += textWidth("Como ler", 12, { weight: 550 }) + 14;
  key((x, y) => chevron(x - 1, y, true), 16, "aberto");
  key((x, y) => chevron(x - 1, y, false), 16, "recolhido");
  key((x, y) => `<rect x="${x + 1.5}" y="${y - 6.5}" width="13" height="13" rx="3" style="fill:none;stroke:var(--line);stroke-dasharray:2 2"/>`, 16, "notas diretas");
  key((x, y) => `<path d="M${x} ${y}h18" style="stroke:var(--accent);stroke-width:2"/>`, 18, "caminho até a raiz");
  key(
    (x, y) =>
      `<path d="M${x} ${y - 6}C${x + 10} ${y - 6} ${x + 10} ${y + 6} ${x} ${y + 6}" style="fill:none;stroke:var(--k-sup);stroke-width:1.5"/>` +
      `<path d="M${x + 10} ${y - 6}C${x + 20} ${y - 6} ${x + 20} ${y + 6} ${x + 10} ${y + 6}" style="fill:none;stroke:var(--k-sup);stroke-width:1.5;stroke-dasharray:3 2"/>`,
    20,
    "conexão; tracejada, sugerida",
  );
  if (kx - 16 > 960) board.errors.push("key line too long " + kx);
  html += `<svg width="1440" height="900" aria-hidden="true">${ks}</svg>`;
  html += inspector(board);
  return { board, html: `<main class="frame" aria-label="Mapa › Ramo">${html}</main>` };
}

function inspector(board) {
  const x = 1008,
    w = 400;
  let y = 128,
    h = "";
  const t = (o) => (h += htmlText(board, { ...o, within: { x0: x - 1, y0: 100, x1: x + w + 0.5, y1: 892 } }));
  t({ x, top: y, text: "Nota selecionada", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "ik" });
  y += 24;
  for (const ln of wrap(SEL, w, 17, { family: "serif", weight: 550 }, 3).lines) {
    t({ x, top: y, text: ln, size: 17, lh: 26, family: "serif", weight: 550, id: "it" + y });
    y += 26;
  }
  y += 4;
  for (const ln of wrap(`${MEM} › Modelos da curva do esquecimento › Medida de savings`, w, 12, {}, 2).lines) {
    t({ x, top: y, text: ln, size: 12, lh: 16, color: "--ink-3", id: "ip" + y });
    y += 16;
  }
  y += 14;
  const b1 = button(board, { x, y, text: "Abrir ao lado", kbd: "↵", id: "b1" });
  h += b1.html;
  h += button(board, { x: x + b1.w + 8, y, text: "Centrar no Grafo", kind: "quiet", id: "b2" }).html;
  y += 48;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 16;
  t({ x, top: y, text: "O mesmo ramo em lista", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "lh" });
  t({ x: x + w, top: y, text: "notas", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "lh2" });
  y += 22;
  const rows = [
    [MEM, 168, 0, 550],
    ["Modelos da curva do esquecimento", 46, 1, 550],
    ["Medida de savings", 14, 2, 400, true],
    ["Ajustes exponenciais e de potência", 12, 2, 400],
    ["Replicações de Ebbinghaus", 11, 2, 400],
    ["notas diretas", 9, 2, 400],
    ["Procedimentos experimentais de memória", 38, 1, 550],
    ["Sílabas sem sentido", 13, 2, 400],
    ["Intervalos de retenção", 11, 2, 400],
    ["notas diretas", 14, 2, 400],
    ["Repetição espaçada", 31, 1, 550],
    ["Linguagem e memória", 26, 1, 550],
    ["notas diretas na área", 27, 1, 400],
  ];
  for (const [name, nn, d, wt, sel] of rows) {
    if (sel)
      h += `<div class="selrow" style="left:${x}px;top:${y}px;width:${w}px;height:24px"></div><div class="selbar" style="left:${x}px;top:${y}px;height:24px"></div>`;
    t({ x: x + 8 + d * 14, top: y + 4, text: name, size: 12, lh: 16, weight: wt, color: name.startsWith("notas diretas") ? "--ink-2" : "--ink-1", id: "lr" + name + y });
    if (sel) t({ x: x + 8 + d * 14 + textWidth(name, 12) + 8, top: y + 4, text: "a nota está aqui", size: 12, lh: 16, color: "--accent", id: "lr-here" });
    t({ x: x + w - 4, top: y + 4, text: String(nn), size: 12, lh: 16, color: "--ink-2", anchor: "end", id: "ln" + name + y });
    y += 22;
  }
  y += 10;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 14;
  t({ x, top: y, text: `Fora deste ramo · ${OUTSIDE.length}`, size: 12, lh: 16, weight: 550, color: "--ink-2", id: "oh" });
  y += 22;
  let svg = "";
  const words = { exa: "é exemplo desta nota", rel: "relacionada" };
  for (const o of OUTSIDE) {
    svg += glyph(`g-${o.kind}`, x, y + 2, 12, `--k-${o.kind}`);
    board.add({ x0: x, y0: y + 2, x1: x + 12, y1: y + 14 }, "mark", "og" + o.kind);
    t({ x: x + 20, top: y, text: o.title, size: 12, lh: 16, id: "ot" + o.kind });
    t({ x: x + 20, top: y + 16, text: `${words[o.kind]} · em ${o.path[0]} ↗`, size: 12, lh: 16, color: `--k-${o.kind}`, id: "op" + o.kind });
    y += 38;
  }
  if (y > 884) board.errors.push("inspector overflows " + y);
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

export function buildBranch() {
  return { frames: [buildFrame()] };
}
