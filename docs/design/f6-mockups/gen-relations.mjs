// mock-relations.html: Map › Grafo centred on a note (11 and 40 neighbours) and the context panel's Grafo tab.
// Round 3: one mark per neighbour (a kind disc with its glyph at ≤ 12; an 8 px dot at 13-40), every dot exactly on its
// confidence ring (crowding is resolved along the ring, never across it), no spokes at density except the selected one,
// solid --thread leaders, a centre card that never cuts ("Você está aqui · esta nota"), balanced label wrapping, meta
// lines that name the leaf topic (omitted for the centre's own topic) or the other branch's area, and light-only band
// steps. Every name on the dial and in the inspector comes from the same neighbour record.
import { Board, svgText, htmlText, textWidth, wrap, wrapBalanced, wrapFirst, r1, esc } from "./gen-lib.mjs";
import { rail, topbar, mapHeader, figHeader, glyph, button } from "./gen-common.mjs";

// One template with a plural rule (D-V12): the kind words of the glossary, with the verb in the count's number.
const KIND = {
  sup: { g: "g-sup", one: "apoia esta nota", many: "apoiam esta nota" },
  ext: { g: "g-ext", one: "estende esta nota", many: "estendem esta nota" },
  exa: { g: "g-exa", one: "é exemplo desta nota", many: "são exemplos desta nota" },
  dep: { g: "g-dep", one: "esta nota depende de", many: "esta nota depende de" },
  rel: { g: "g-rel", one: "relacionada", many: "relacionadas" },
  con: { g: "g-con", one: "contradiz esta nota", many: "contradizem esta nota" },
};
// the panel's chips: the shortest form that still reads as a sentence about this note
const CHIP = {
  sup: (n) => (n === 1 ? "1 apoia" : `${n} apoiam`),
  ext: (n) => (n === 1 ? "1 estende" : `${n} estendem`),
  exa: (n) => (n === 1 ? "1 é exemplo" : `${n} são exemplos`),
  dep: (n) => `depende de ${n}`,
  rel: (n) => (n === 1 ? "1 relacionada" : `${n} relacionadas`),
  con: (n) => (n === 1 ? "1 contradiz" : `${n} contradizem`),
};
// round 4: "esta nota depende de 5" (no separator inside the phrase), every other kind "apoiam esta nota · 4"
const head = (k, n) => (k === "dep" ? `${KIND[k].one} ${n}` : `${n === 1 ? KIND[k].one : KIND[k].many} · ${n}`);
const ORDER = ["sup", "ext", "exa", "dep", "rel", "con"]; // clockwise from 12 o'clock
const BANDS = { alta: 0, média: 1, baixa: 2 };
const MEM = "Memória e aprendizagem",
  MOD = "Modelos da curva do esquecimento",
  PROC = "Procedimentos experimentais de memória";
// the centre note and its place (the same synthetic library as the Árvore and the Ramo)
const CENTER = {
  title: "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem",
  path: [MEM, MOD, "Medida de savings"],
};
const n = (kind, title, band, path, o = {}) => ({ kind, title, band, path, sug: !!o.sug, pct: o.pct ?? null, ...o });
const N11 = [
  n("sup", "Ebbinghaus reaprendeu listas de sílabas sem sentido", "alta", [MEM, MOD, "Replicações de Ebbinghaus"], {
    pct: 91,
  }),
  n("sup", "A economia na reaprendizagem cai rápido nas primeiras horas", "alta", [
    MEM,
    MOD,
    "Ajustes exponenciais e de potência",
  ], { pct: 88, kept: "você manteve em 3 nov.", quote: "“No dia seguinte, reaprender a lista exigiu um terço a menos de repetições.”" }),
  n("sup", "Replicação de Murre e Dros confirma a curva de 1885", "média", [MEM, MOD, "Replicações de Ebbinghaus"]),
  n("sup", "Reaprender é mais rápido mesmo sem lembrança consciente", "baixa", [MEM, "Linguagem e memória"], {
    sug: true,
  }),
  n("ext", "Curvas de potência ajustam melhor que exponenciais", "média", [
    MEM,
    MOD,
    "Ajustes exponenciais e de potência",
  ]),
  n("ext", "Espaçar revisões aproveita a economia residual", "média", [MEM, "Repetição espaçada"]),
  n("exa", "Dados FAIR permitem reanalisar as curvas de 1885", "baixa", ["Ciência aberta", "Princípios FAIR para dados"], {
    sug: true,
  }),
  n("dep", "Sílabas sem sentido controlam o conhecimento prévio", "alta", [MEM, PROC, "Sílabas sem sentido"]),
  n("dep", "Critério de domínio: duas repetições sem erro", "baixa", [MEM, PROC, "Sílabas sem sentido"]),
  n("rel", "Em “A Cartomante”, Camilo volta a crer no que esquecera", "média", [
    "Literatura brasileira",
    "Machado de Assis",
    "A Cartomante",
  ]),
  n("con", "Savings superestima a retenção em listas curtas", "média", [MEM, MOD, "Medida de savings"], { sug: true }),
];
const N40 = [
  ...[
    ["Ebbinghaus reaprendeu listas de sílabas sem sentido", "alta"],
    ["A economia na reaprendizagem cai rápido nas primeiras horas", "alta"],
    ["Replicação de Murre e Dros confirma a curva de 1885", "média"],
    ["Nelson mediu savings em itens que ninguém lembrava", "alta"],
    ["A medida independe do material aprendido", "média"],
    ["Replicações online reproduzem a economia de 1885", "alta"],
    ["Listas longas geram mais economia por item", "média"],
    ["Savings aparece até 30 dias depois da lista", "média"],
    ["Savings é robusto em línguas sem relação com o alemão", "média"],
    ["Savings cresce com o número de repetições iniciais", "média"],
    ["Reaprender é mais rápido mesmo sem lembrança consciente", "baixa", 1],
    ["Pacientes amnésicos ainda mostram economia ao reaprender", "baixa"],
    ["A economia aparece também em tarefas motoras", "baixa", 1],
  ].map(([t, b, s]) => n("sup", t, b, [MEM], { sug: !!s })),
  ...[
    ["Medidas indiretas detectam memória que a recordação não vê", "alta"],
    ["Curvas de potência ajustam melhor que exponenciais", "média"],
    ["Espaçar revisões aproveita a economia residual", "média"],
    ["Reaprender fortalece o traço mais que estudar de novo", "média"],
    ["Savings orienta o intervalo da próxima revisão", "média"],
    ["A lei de Jost decorre da economia desigual", "baixa"],
    ["A economia prevê o esquecimento de longo prazo", "baixa"],
  ].map(([t, b]) => n("ext", t, b, [MEM])),
  ...[
    ["Reaprender a tocar uma peça depois de anos", "média"],
    ["Voltar a falar a língua da infância", "média"],
    ["Reaprender o caminho de casa após uma mudança", "baixa"],
    ["Dados FAIR permitem reanalisar as curvas de 1885", "baixa", 1],
  ].map(([t, b, s]) => n("exa", t, b, [MEM], { sug: !!s })),
  ...[
    ["Sílabas sem sentido controlam o conhecimento prévio", "alta"],
    ["Critério de domínio: duas repetições sem erro", "média"],
    ["Listas equivalentes em dificuldade", "média"],
    ["Controle da ordem de apresentação", "baixa"],
    ["Medir o tempo de cada sessão", "baixa"],
  ].map(([t, b]) => n("dep", t, b, [MEM])),
  ...[
    ["Em “A Cartomante”, Camilo volta a crer no que esquecera", "média"],
    ["Linguagem e memória em falantes de herança", "média"],
    ["Repetição espaçada no ensino de música", "média"],
    ["Fermentação lática como saber transmitido de novo", "baixa"],
    ["Hábitos de estudo de estudantes de medicina", "baixa"],
    ["Memória coletiva e reaprendizagem de tradições", "baixa"],
    ["O Alienista e a memória da vila de Itaguaí", "baixa"],
    ["O esquecimento em Borges e a memória total de Funes", "baixa"],
  ].map(([t, b]) => n("rel", t, b, [MEM])),
  ...[
    ["Reconhecimento mede outra coisa que a economia", "média"],
    ["Savings superestima a retenção em listas curtas", "média", 1],
    ["A curva de 1885 não vale para material com sentido", "baixa", 1],
  ].map(([t, b, s]) => n("con", t, b, [MEM], { sug: !!s })),
];

function sortN(list) {
  return ORDER.flatMap((k) =>
    list
      .filter((x) => x.kind === k)
      .sort((a, b) => BANDS[a.band] - BANDS[b.band] || a.title.localeCompare(b.title, "pt-BR")),
  );
}
function splitColumns(list) {
  // kinds in clockwise order fill the right column until it holds at least half; the rest go left (bottom to top)
  const right = [],
    left = [];
  let inRight = 0;
  const groups = ORDER.map((k) => list.filter((x) => x.kind === k)).filter((g) => g.length);
  for (const g of groups) {
    if (inRight < list.length / 2) {
      right.push(g);
      inRight += g.length;
    } else left.push(g);
  }
  return { right, left: left.reverse() };
}
// the leaf topic of a neighbour, or the other branch's area; nothing when it shares the centre's topic
const sameTopic = (it) => it.path.join("›") === CENTER.path.join("›");
const crossOf = (it) => it.path[0] !== CENTER.path[0];
function metaOf(it) {
  const place = sameTopic(it) ? null : crossOf(it) ? `↗ ${it.path[0]}` : `em ${it.path.at(-1)}`;
  return [it.sug ? "sugerida" : null, place].filter(Boolean).join(" · ");
}

export const DIAL = {
  full: { R: { alta: 128, média: 164, baixa: 200 }, zones: [146, 182], disc: 212, arcR: 217, RL: 230, DOT: 8 },
  dense: { R: { alta: 112, média: 144, baixa: 176 }, zones: [128, 160], disc: 188, arcR: 194, RL: 210, DOT: 4 },
  arcW: 6,
  corridor: 64,
  card: { w: 136, h: 60, rx: 14 },
};
const FN = /^(a|o|as|os|à|ao|de|da|do|das|dos|e|em|no|na|nos|nas|um|uma|que|com|por|para|se|sem)$/i;
// a cut never ends on a function word: "Savings cresce com o…" becomes "Savings cresce…"
function trimCut(line) {
  if (!line.endsWith("…")) return line;
  const words = line.slice(0, -1).split(" ");
  while (words.length > 1 && FN.test(words.at(-1))) words.pop();
  return words.join(" ") + "…";
}
const wordsIn = (line) => line.replace(/…$/, "").split(" ").filter(Boolean).length;
const bandBg = (r, zones) => (r <= zones[0] ? "--band-1" : r <= zones[1] ? "--band-2" : "--raised");
function segX(a, b) {
  // proper intersection of two segments (shared end points excluded)
  const d = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const [p1, p2] = a,
    [p3, p4] = b;
  const d1 = d(p3, p4, p1),
    d2 = d(p3, p4, p2),
    d3 = d(p1, p2, p3),
    d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
// the kind disc (≤ 12 neighbours): the dot is the glyph. Decided: a filled disc with the glyph knocked out in the sheet
// colour; suggested: the same disc hollow, a 2 px ring in the kind hue and the glyph in the hue.
function kindDisc(x, y, k, sug, bg, r = 8) {
  const gs = r * 1.25;
  return sug
    ? `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r - 1}" style="fill:var(${bg});stroke:var(--k-${k});stroke-width:2"/>` +
        glyph(KIND[k].g, x - gs / 2, y - gs / 2, gs, `--k-${k}`)
    : `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r}" style="fill:var(--k-${k})"/>` +
        glyph(KIND[k].g, x - gs / 2, y - gs / 2, gs, "--raised");
}
function dial(board, { cx, cy, gTop, gBottom, xL, xR, list, dense, selected }) {
  const G = dense ? DIAL.dense : DIAL.full;
  const { R, zones, disc, arcR, RL, DOT } = G;
  const { arcW, corridor } = DIAL;
  const CW = DIAL.card.w,
    CH = DIAL.card.h,
    CR = DIAL.card.rx;
  const cardEdge = (c, sn) => {
    const hx = CW / 2,
      hy = CH / 2;
    let t = Math.min(Math.abs(hx / c), Math.abs(hy / sn));
    const px = Math.abs(t * c),
      py = Math.abs(t * sn);
    if (px > hx - CR && py > hy - CR) {
      const ux = Math.abs(c),
        uy = Math.abs(sn),
        qx = hx - CR,
        qy = hy - CR;
      const b = ux * qx + uy * qy,
        cc = qx * qx + qy * qy - CR * CR;
      t = b + Math.sqrt(Math.max(0, b * b - cc));
    }
    return t;
  };
  const lineH = dense ? 16 : 19.5,
    size = dense ? 12 : 13,
    headH = 16,
    gapHead = dense ? 2 : 4,
    gapItem = dense ? 1 : 10,
    gapGroup = dense ? 9 : 16;
  const WMIN = Math.floor(Math.min(xR - (cx + RL), cx - RL - xL)),
    WMAX = dense ? 244 : 224;
  const stats = { WMIN, cx, cy };
  let s = "";
  // ---- the disc: three bands (alta --band-1, média --band-2, baixa the sheet), a hairline on each band centre
  s += `<circle cx="${cx}" cy="${cy}" r="${disc}" style="fill:var(--raised);stroke:var(--thread);stroke-width:1"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${zones[1]}" style="fill:var(--band-2)"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${zones[0]}" style="fill:var(--band-1)"/>`;
  for (const r of Object.values(R))
    s += `<circle cx="${cx}" cy="${cy}" r="${r}" style="fill:none;stroke:var(--thread);stroke-width:1"/>`;
  board.add({ x0: cx - CW / 2 - 6, y0: cy - CH / 2 - 6, x1: cx + CW / 2 + 6, y1: cy + CH / 2 + 6 }, "mark", "card");
  // ---- labels first: blocks per column, wrapped (balanced), stacked, then pulled in to the circle RL
  const { right, left } = splitColumns(list);
  const blocksOf = (groups) => {
    const bl = [];
    for (const g of groups) {
      bl.push({ type: "head", kind: g[0].kind, count: g.length, h: headH, gapBefore: 0, gapAfter: 0 });
      g.forEach((it, j) => bl.push({ type: "item", it, w: WMIN, gapBefore: j === 0 ? gapHead : gapItem, gapAfter: 0 }));
      bl[bl.length - 1].gapAfter = gapGroup;
    }
    bl[bl.length - 1].gapAfter = 0;
    return bl;
  };
  const measure = (b) => {
    if (b.type !== "item") return;
    const opts = { weight: b.it === selected ? 550 : 400 };
    if (!dense) {
      const t = wrapBalanced(b.it.title, b.w, size, opts, 3);
      b.cut = t.cut;
      b.lines = t.lines;
      const m = metaOf(b.it);
      const mm = !m
        ? null
        : textWidth(m, 12) <= b.w
          ? { lines: [m], cut: false }
          : m.includes(" · ") && m.split(" · ").every((p) => textWidth(p, 12) <= b.w)
            ? { lines: m.split(" · "), cut: false }
            : wrapBalanced(m, b.w, 12, {}, 2);
      b.cut = b.cut || !!mm?.cut;
      b.meta = mm?.lines ?? [];
      b.h = b.lines.length * lineH + b.meta.length * 16;
      return;
    }
    // density: one line when the title is whole, or when a cut keeps five words or more; else two balanced lines
    const one = wrap(b.it.title, b.w, size, opts, 1);
    const oneLine = trimCut(one.lines[0]);
    if (!b.force2 && (!one.cut || wordsIn(oneLine) >= 5 || b.force1)) {
      b.lines = [oneLine];
    } else {
      const two = wrapBalanced(b.it.title, b.w, size, opts, 2);
      b.lines = two.lines.map(trimCut);
    }
    b.meta = [];
    b.h = b.lines.length * lineH;
  };
  const position = (bl, side) => {
    const total = bl.reduce((a, b) => a + b.gapBefore + b.h + b.gapAfter, 0);
    let y = Math.max(gTop, Math.min(gBottom - total, Math.round(cy - total / 2)));
    for (const b of bl) {
      y += b.gapBefore;
      b.top = y;
      y += b.h + b.gapAfter;
      const y0 = b.top,
        y1 = b.top + b.h;
      const dmin = y0 <= cy && cy <= y1 ? 0 : Math.min(Math.abs(y0 - cy), Math.abs(y1 - cy));
      const xoff = Math.max(corridor, Math.sqrt(Math.max(0, RL * RL - dmin * dmin)));
      b.x = side === "R" ? cx + xoff : cx - xoff;
      b.avail = side === "R" ? xR - b.x : b.x - xL;
      b.side = side;
    }
    return total;
  };
  const columns = [
    [blocksOf(right), "R"],
    [blocksOf(left), "L"],
  ];
  for (const [bl, side] of columns) {
    bl.forEach(measure);
    position(bl, side);
    for (let k = 0; k < 10; k++) {
      let changed = false;
      for (const b of bl)
        if (b.type === "item") {
          const w = Math.min(WMAX, Math.floor(b.avail));
          if (w !== b.w) {
            b.w = w;
            changed = true;
          }
        }
      bl.forEach(measure);
      let total = position(bl, side);
      // too tall: two-line titles fall back to one line, the weakest first (baixa, then média), longest first
      while (total > gBottom - gTop) {
        const two = bl
          .filter((b) => b.type === "item" && b.lines.length > 1 && !b.force1)
          .sort((p, q) => BANDS[q.it.band] - BANDS[p.it.band] || q.it.title.length - p.it.title.length);
        if (!two.length) break;
        two[0].force1 = true;
        measure(two[0]);
        total = position(bl, side);
      }
      if (!changed) break;
    }
    // room left: cut one-line titles take a second line, the strongest first (alta, then média), in label order
    let total0 = position(bl, side);
    for (const b of bl.filter((q) => q.type === "item" && q.lines.length === 1 && q.lines[0].endsWith("…"))
      .sort((p, q) => (wordsIn(p.lines[0]) >= 5) - (wordsIn(q.lines[0]) >= 5) || BANDS[p.it.band] - BANDS[q.it.band])) {
      if (!dense) break;
      b.force2 = true;
      measure(b);
      const t = position(bl, side);
      if (t > gBottom - gTop) {
        b.force2 = false;
        measure(b);
      } else total0 = t;
    }
    const total = position(bl, side);
    for (const b of bl) if (b.type === "item" && !dense && b.cut) board.errors.push("label cut in full mode: " + b.it.title);
    if (total > gBottom - gTop) board.errors.push(`column ${side} too tall: ${total} in ${gBottom - gTop}`);
    stats["col" + side] = total;
  }
  const items = columns.flatMap(([bl]) => bl);
  // ---- rays from the label anchors; each dot starts on its band's ring at its ray's angle
  const geo = [];
  for (const b of items.filter((b) => b.type === "item")) {
    const ax = b.side === "R" ? b.x - 6 : b.x + 6,
      ay = b.top + lineH / 2;
    const th = Math.atan2(ay - cy, ax - cx);
    geo.push({ b, ax, ay, th, a: th, r: R[b.it.band] });
  }
  // crowding is resolved ALONG the ring, never across it: every dot's centre stays on its band's ring. The dots of a
  // column, in label order, are relaxed in angle (1-D) so that two dots on one ring keep 2·DOT + 4 px of arc, and two
  // dots on different rings keep DOT + 5 px at the outer ring (an inner dot's leader then clears the outer dot)
  const outerOf = (g) => (g.b.it === selected ? DOT + 4 : DOT);
  for (const side of ["R", "L"]) {
    const arr = geo.filter((g) => g.b.side === side).sort((p, q) => p.th - q.th);
    const need = (p, q) =>
      p.r === q.r ? (outerOf(p) + outerOf(q) + 4) / p.r : (Math.max(outerOf(p), outerOf(q)) + 5) / Math.max(p.r, q.r);
    for (let it = 0; it < 400; it++) {
      let moved = false;
      for (let i = 0; i + 1 < arr.length; i++) {
        const gap = arr[i + 1].a - arr[i].a,
          d = need(arr[i], arr[i + 1]);
        if (gap < d - 1e-6) {
          const push = (d - gap) / 2;
          arr[i].a -= push;
          arr[i + 1].a += push;
          moved = true;
        }
      }
      // two dots on one ring that are not consecutive in the column (a run of another band between them)
      for (let i = 0; i < arr.length; i++)
        for (let j = i + 2; j < arr.length && j < i + 6; j++)
          if (arr[i].r === arr[j].r && arr[j].a - arr[i].a < need(arr[i], arr[j])) {
            const push = (need(arr[i], arr[j]) - (arr[j].a - arr[i].a)) / 2;
            arr[i].a -= push;
            arr[j].a += push;
            moved = true;
          }
      if (!moved) break;
    }
  }
  for (const g of geo) {
    g.x = cx + g.r * Math.cos(g.a);
    g.y = cy + g.r * Math.sin(g.a);
  }
  let minDot = 1e9,
    maxShift = 0;
  for (let i = 0; i < geo.length; i++) {
    maxShift = Math.max(maxShift, Math.abs(geo[i].a - geo[i].th) * geo[i].r);
    for (let j = i + 1; j < geo.length; j++) {
      const d = Math.hypot(geo[i].x - geo[j].x, geo[i].y - geo[j].y);
      minDot = Math.min(minDot, d);
      if (d < 2 * DOT + 2) board.errors.push(`dots touch: ${geo[i].b.it.title} / ${geo[j].b.it.title} (${d.toFixed(1)})`);
    }
  }
  stats.minDot = minDot;
  stats.maxShiftAlongRing = maxShift;
  // ---- sectors: each kind's arc runs to the midpoints with its neighbours (clockwise angle from 12 o'clock)
  const cw = (th) => ((((th * 180) / Math.PI + 90) % 360) + 360) % 360;
  const PAD = 5,
    GAP = 1.2;
  const arcPath = (r, a0, a1) => {
    const p = (a) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)];
    const [x0, y0] = p(a0),
      [x1, y1] = p(a1);
    return `M${r1(x0)} ${r1(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${r1(x1)} ${r1(y1)}`;
  };
  let arcs = "";
  stats.arcs = [];
  for (const side of ["R", "L"]) {
    const arr = geo.filter((g) => g.b.side === side).map((g) => ({ g, a: cw(g.a) }));
    arr.sort((p, q) => p.a - q.a);
    for (const k of ORDER) {
      const idx = arr.map((p, i) => (p.g.b.it.kind === k ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) continue;
      const i0 = idx[0],
        i1 = idx[idx.length - 1];
      const a0 = i0 > 0 ? (arr[i0].a + arr[i0 - 1].a) / 2 + GAP : arr[i0].a - PAD;
      const a1 = i1 < arr.length - 1 ? (arr[i1].a + arr[i1 + 1].a) / 2 - GAP : arr[i1].a + PAD;
      arcs += `<path d="${arcPath(arcR, a0, a1)}" style="fill:none;stroke:var(--k-${k});stroke-width:${arcW}"/>`;
      stats.arcs.push(`${k}${side} ${(a1 - a0).toFixed(0)}°`);
    }
  }
  // ---- leaders (1 px solid --thread, under the arcs), spokes (≤ 12, or the selected one), marks
  const bandW = { alta: 2.5, média: 2, baixa: 1.5 };
  let leaders = "",
    spokes = "",
    marks = "";
  const segs = [];
  stats.spokeMin = 1e9;
  for (const g of geo) {
    const it = g.b.it,
      c = Math.cos(g.a),
      sn = Math.sin(g.a),
      sel = it === selected;
    const outer = outerOf(g);
    // leader: from just outside the dot (or the selection ring) to the label's anchor
    const lx0 = g.x + (outer + 3) * c,
      ly0 = g.y + (outer + 3) * sn;
    const len = Math.hypot(g.ax - lx0, g.ay - ly0);
    if (len > 4) {
      // round 4: at 13-40 the leader is the only tie between a dot and its label: --leader (>= 2:1 on every band)
      leaders += `<line x1="${r1(lx0)}" y1="${r1(ly0)}" x2="${r1(g.ax)}" y2="${r1(g.ay)}" style="stroke:var(${dense ? "--leader" : "--thread"});stroke-width:1"/>`;
      board.line(lx0, ly0, g.ax, g.ay, "leader:" + it.title, "lab:" + it.title);
      segs.push({ p: [[lx0, ly0], [g.ax, g.ay]], it, g });
    }
    g.leader = len;
    if (!dense || sel) {
      const t0 = cardEdge(c, sn) + 4,
        tEnd = g.r - outer - 2;
      stats.spokeMin = Math.min(stats.spokeMin, tEnd - t0);
      const dash = it.sug ? ";stroke-dasharray:6 4" : "";
      spokes += `<line x1="${r1(cx + t0 * c)}" y1="${r1(cy + t0 * sn)}" x2="${r1(cx + tEnd * c)}" y2="${r1(cy + tEnd * sn)}" style="stroke:var(${sel ? "--accent" : "--line"});stroke-width:${sel ? 2.5 : bandW[it.band]}${dash}"/>`;
      board.line(cx + t0 * c, cy + t0 * sn, cx + tEnd * c, cy + tEnd * sn, "spoke:" + it.title, "lab:" + it.title);
    }
    const bg = bandBg(g.r, zones);
    board.add(
      { x0: g.x - outer - 1, y0: g.y - outer - 1, x1: g.x + outer + 1, y1: g.y + outer + 1 },
      "mark",
      "dot:" + it.title,
      "lab:" + it.title,
    );
    if (sel)
      marks +=
        `<circle cx="${r1(g.x)}" cy="${r1(g.y)}" r="${DOT + 3}" style="fill:var(${bg});stroke:var(--accent);stroke-width:2"/>`;
    if (!dense) marks += kindDisc(g.x, g.y, it.kind, it.sug, bg, DOT);
    else
      marks += it.sug
        ? `<circle cx="${r1(g.x)}" cy="${r1(g.y)}" r="${DOT - 0.5}" style="fill:var(${bg});stroke:var(--k-${it.kind});stroke-width:1.75"/>`
        : `<circle cx="${r1(g.x)}" cy="${r1(g.y)}" r="${DOT}" style="fill:var(--k-${it.kind})"/>`;
  }
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++)
      if (segX(segs[i].p, segs[j].p)) board.errors.push(`leaders cross: ${segs[i].it.title} / ${segs[j].it.title}`);
  // a leader may not pass over another neighbour's dot
  for (const sg of segs)
    for (const g of geo) {
      if (g === sg.g) continue;
      const [[x1, y1], [x2, y2]] = sg.p;
      const t = Math.max(0, Math.min(1, ((g.x - x1) * (x2 - x1) + (g.y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
      if (Math.hypot(x1 + t * (x2 - x1) - g.x, y1 + t * (y2 - y1) - g.y) < DOT + 1)
        board.errors.push(`leader over a dot: ${sg.it.title} / ${g.b.it.title}`);
    }
  s += leaders + arcs + spokes + marks;
  // ---- the centre card: "Você está aqui" and "esta nota" (the full title is the headline right above)
  s += `<rect x="${cx - CW / 2 - 6}" y="${cy - CH / 2 - 6}" width="${CW + 12}" height="${CH + 12}" rx="${CR + 6}" style="fill:var(--selected)"/>`;
  s += `<rect x="${cx - CW / 2}" y="${cy - CH / 2}" width="${CW}" height="${CH}" rx="${CR}" style="fill:var(--raised);stroke:var(--accent);stroke-width:2"/>`;
  s += svgText(board, {
    x: cx,
    top: cy - CH / 2 + 11,
    text: "Você está aqui",
    size: 12,
    lh: 16,
    weight: 550,
    caps: true,
    tracking: 0.06,
    color: "--accent",
    anchor: "middle",
    id: "card-k",
    kind: "free",
    within: { x0: cx - CW / 2 + 6, y0: cy - CH / 2, x1: cx + CW / 2 - 6, y1: cy + CH / 2 },
  });
  s += svgText(board, {
    x: cx,
    top: cy - CH / 2 + 29,
    text: "esta nota",
    size: 16,
    lh: 21,
    family: "serif",
    weight: 550,
    anchor: "middle",
    id: "card-t",
    kind: "free",
    within: { x0: cx - CW / 2 + 6, y0: cy - CH / 2, x1: cx + CW / 2 - 6, y1: cy + CH / 2 },
  });
  // ---- ring words at 12 o'clock, on knock-outs of their band. The axis name: with ≤12 conexões the outermost word
  // carries it ("confiança baixa"), since a kind header can sit level with the disc top; at density, where leaders
  // cross 12 o'clock, it stands alone above the disc, clear of the headers.
  if (dense)
    s += svgText(board, {
      x: cx,
      top: cy - disc - 30,
      text: "confiança",
      size: 12,
      lh: 16,
      weight: 550,
      color: "--ink-3",
      anchor: "middle",
      id: "ring-h",
    });
  for (const [w, r] of Object.entries(R)) {
    const word = !dense && w === "baixa" ? "confiança baixa" : w;
    const tw = textWidth(word, 12) + 10;
    s += `<rect x="${r1(cx - tw / 2)}" y="${cy - r - 8}" width="${r1(tw)}" height="16" rx="3" style="fill:var(${bandBg(r, zones)})"/>`;
    s += svgText(board, { x: cx, top: cy - r - 8, text: word, size: 12, lh: 16, color: "--ink-2", anchor: "middle", id: "ring-" + w });
  }
  // ---- labels
  for (const b of items) {
    const rightSide = b.side === "R";
    const x = b.x,
      anchor = rightSide ? "start" : "end";
    if (b.type === "head") {
      const label = head(b.kind, b.count);
      const tw = textWidth(label, 12, { weight: 550 });
      if (tw + 18 > b.avail) board.errors.push("kind header too wide: " + label);
      const gx = rightSide ? x : x - tw - 18;
      s += glyph(KIND[b.kind].g, gx, b.top + 2, 12, `--k-${b.kind}`);
      s += svgText(board, {
        x: rightSide ? x + 18 : x,
        top: b.top,
        text: label,
        size: 12,
        lh: 16,
        weight: 550,
        color: `--k-${b.kind}`,
        anchor,
        id: "head-" + b.kind + b.side,
      });
      board.add({ x0: gx, y0: b.top + 2, x1: gx + 12, y1: b.top + 14 }, "free", "hg");
      continue;
    }
    const it = b.it,
      sel = it === selected;
    if (sel)
      s += `<rect x="${r1(rightSide ? x - 5 : x + 3)}" y="${b.top}" width="2" height="${b.h}" rx="1" style="fill:var(--accent)"/>`;
    b.lines.forEach((ln, i) => {
      s += svgText(board, {
        x,
        top: b.top + i * lineH,
        text: ln,
        size,
        lh: lineH,
        weight: sel ? 550 : 400,
        anchor,
        id: "t:" + it.title + i,
        group: "lab:" + it.title,
        within: { x0: xL, y0: gTop, x1: xR, y1: gBottom },
      });
    });
    b.meta.forEach((ln, i) => {
      s += svgText(board, {
        x,
        top: b.top + b.lines.length * lineH + i * 16,
        text: ln,
        size: 12,
        lh: 16,
        color: crossOf(it) && !sameTopic(it) ? "--ink-2" : "--ink-3",
        anchor,
        id: "m:" + it.title + i,
        group: "lab:" + it.title,
        within: { x0: xL, y0: gTop, x1: xR, y1: gBottom },
      });
    });
  }
  // statistics for the record
  const lens = geo.map((g) => g.leader).sort((a, b) => a - b);
  stats.leaderMax = lens.at(-1);
  stats.leaderMed = lens[Math.floor(lens.length / 2)];
  const its = items.filter((b) => b.type === "item");
  stats.lines = its.map((b) => b.lines.length + b.meta.length);
  stats.cut = its.filter((b) => b.lines.at(-1).endsWith("…")).length;
  stats.cutWordsMin = Math.min(99, ...its.filter((b) => b.lines.at(-1).endsWith("…")).map((b) => wordsIn(b.lines.join(" "))));
  stats.twoLine = its.filter((b) => b.lines.length === 2).length;
  stats.widths = [Math.min(...its.map((b) => b.w)), Math.max(...its.map((b) => b.w))];
  stats.oneWordLast = its.filter((b) => b.lines.length > 1 && wordsIn(b.lines.at(-1)) === 1).length;
  if (process.env.DEBUG_DIAL) {
    console.log(JSON.stringify(stats));
    for (const b of its) console.log(`${b.side} w${b.w} ${b.lines.join(" | ")}${b.meta.length ? " || " + b.meta.join(" | ") : ""}`);
  }
  return { svg: s, geo, items, stats };
}

// Inspector, 11 neighbours: the selected neighbour (every field from its record), then the list twin, titles whole.
function inspector11(board, list, sel) {
  const x = 1008,
    w = 400,
    X1 = x + w;
  let y = 128;
  let h = "",
    svg = "";
  const T = (o) => (h += htmlText(board, { ...o, within: { x0: x - 1, y0: 100, x1: X1 + 0.5, y1: 892 } }));
  T({ x, top: y, text: "Selecionada", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "i-k" });
  y += 24;
  for (const ln of wrapBalanced(sel.title, w, 17, { family: "serif", weight: 550 }, 3).lines) {
    T({ x, top: y, text: ln, size: 17, lh: 26, family: "serif", weight: 550, id: "i-t" + y });
    y += 26;
  }
  y += 2;
  for (const ln of wrap(sel.path.join(" › "), w, 12, {}, 2).lines) {
    T({ x, top: y, text: ln, size: 12, lh: 16, color: "--ink-3", id: "i-p" + y });
    y += 16;
  }
  y += 10;
  svg += glyph(KIND[sel.kind].g, x, y + 3, 14, `--k-${sel.kind}`);
  // one run, so no measured gap before the separator (round 4)
  T({
    x: x + 20,
    top: y,
    text: `${KIND[sel.kind].one} · confiança ${sel.band} (${sel.pct}%)`,
    html: `<span style="color:var(--k-${sel.kind});font-weight:550">${esc(KIND[sel.kind].one)}</span> · confiança ${esc(sel.band)} (${sel.pct}%)`,
    size: 13,
    lh: 19.5,
    color: "--ink-2",
    id: "i-st",
  });
  y += 19.5;
  if (sel.kept) {
    T({ x: x + 20, top: y, text: sel.kept, size: 12, lh: 16, color: "--ink-3", id: "i-kept" });
    y += 16;
  }
  y += 12;
  if (sel.quote && process.env.WITH_QUOTE) {
    const q = wrap(sel.quote, w - 14, 15, { family: "serif" }, 2).lines;
    h += `<div class="abs" style="left:${x}px;top:${y + 3}px;width:2px;height:${q.length * 24 - 6}px;background:var(--rule)"></div>`;
    q.forEach((ln, i) => T({ x: x + 14, top: y + i * 24, text: ln, size: 15, lh: 24, family: "serif", color: "--ink-2", id: "i-q" + i }));
    y += q.length * 24 + 12;
  }
  const b1 = button(board, { x, y, text: "Abrir ao lado ↵", id: "i-b1" });
  h += b1.html;
  h += button(board, { x: x + b1.w + 8, y, text: "Centrar nesta nota", kind: "quiet", id: "i-b2" }).html;
  y += 32 + 16;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 12;
  T({ x, top: y, text: "Mesmas conexões em lista", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "i-lh" });
  T({ x: X1, top: y, text: "confiança", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "i-lh2" });
  y += 22;
  for (const k of ORDER) {
    const g = list.filter((it) => it.kind === k);
    if (!g.length) continue;
    svg += glyph(KIND[k].g, x, y + 2, 12, `--k-${k}`);
    T({ x: x + 18, top: y, text: head(k, g.length), size: 12, lh: 16, weight: 550, color: `--k-${k}`, id: "il-" + k });
    y += 19;
    for (const it of g) {
      const isSel = it === sel;
      const word = (it.sug ? "sugerida · " : "") + it.band;
      const wordW = textWidth(word, 12) + 12;
      const tl = wrapFirst(it.title, w - 10 - wordW, w - 10, 13, { weight: isSel ? 550 : 400 }, 2);
      if (tl.cut) board.errors.push("list title cut: " + it.title);
      const rh = tl.lines.length * 18 + 5;
      if (isSel)
        h += `<div class="selrow" style="left:${x}px;top:${y}px;width:${w}px;height:${rh}px"></div><div class="selbar" style="left:${x}px;top:${y}px;height:${rh}px"></div>`;
      tl.lines.forEach((ln, i) =>
        T({ x: x + 10, top: y + 2 + i * 18, text: ln, size: 13, lh: 18, weight: isSel ? 550 : 400, id: "ir-" + it.title + i }),
      );
      T({ x: X1 - 4, top: y + 3, text: word, size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "irw-" + it.title });
      y += rh;
    }
    y += 4;
  }
  if (y > 892) board.errors.push("inspector overflows: " + y);
  board.stats.inspectorEnd = y;
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

function inspector40(board, list, total) {
  const x = 1008,
    w = 400,
    X1 = x + w;
  let y = 128;
  let h = "",
    svg = "";
  const T = (o) => (h += htmlText(board, { ...o, within: { x0: x - 1, y0: 100, x1: X1 + 0.5, y1: 892 } }));
  const para = (text, id, color = "--ink-2") => {
    for (const ln of wrap(text, w, 13, {}, 4).lines) {
      T({ x, top: y, text: ln, size: 13, lh: 19.5, color, id: id + y });
      y += 19.5;
    }
  };
  T({ x, top: y, text: "Leitura", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "j-k" });
  y += 24;
  para(`As ${list.length} conexões mais fortes de ${total}. As ${total - list.length} mais fracas não entram no desenho; estão todas em Conexões.`, "j-p");
  y += 14;
  T({ x, top: y, text: "Por tipo, no sentido do relógio", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "j-h" });
  const cols = [
    ["alta", x + 284],
    ["média", x + 342],
    ["baixa", x + 400],
  ];
  for (const [c, cx] of cols) T({ x: cx, top: y, text: c, size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "j-c" + c });
  y += 22;
  for (const k of ORDER) {
    const g = list.filter((it) => it.kind === k);
    svg += glyph(KIND[k].g, x, y + 4, 12, `--k-${k}`);
    T({ x: x + 18, top: y + 2, text: head(k, g.length), size: 12, lh: 16, weight: 550, color: `--k-${k}`, id: "jr-" + k });
    for (const [c, cx] of cols)
      T({ x: cx, top: y + 2, text: String(g.filter((it) => it.band === c).length), size: 12, lh: 16, color: "--ink-1", anchor: "end", id: "jn-" + k + c });
    h += `<div class="hair" style="left:${x}px;top:${y + 23}px;width:${w}px"></div>`;
    y += 24;
  }
  y += 16;
  const nSug = list.filter((it) => it.sug).length;
  T({ x, top: y, text: `Sugestões no desenho · ${nSug}`, size: 12, lh: 16, weight: 550, color: "--ink-2", id: "j-s" });
  y += 21;
  para("Ponto vazado: o Jardineiro sugeriu e ninguém decidiu ainda. Decida em Conexões ou na Caixa de entrada.", "j-q");
  y += 14;
  T({ x, top: y, text: "Nomes no desenho", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "j-n" });
  y += 21;
  para("Com muitas conexões, um título longo ocupa uma ou duas linhas. O título inteiro está na lista abaixo.", "j-r");
  y += 14;
  // the list twin starts here: the strongest connections, titles whole
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 12;
  T({ x, top: y, text: "Mesmas conexões em lista · mais fortes primeiro", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "j-lh" });
  y += 22;
  const strong = list.filter((it) => it.band === "alta");
  for (const it of strong) {
    const tl = wrapFirst(it.title, w - 22 - 40, w - 22, 13, {}, 2);
    if (y + tl.lines.length * 18 > 840) break;
    svg += glyph(KIND[it.kind].g, x, y + 4, 12, `--k-${it.kind}`);
    tl.lines.forEach((ln, i) => T({ x: x + 22, top: y + 2 + i * 18, text: ln, size: 13, lh: 18, id: "jl" + it.title + i }));
    T({ x: X1 - 4, top: y + 3, text: it.band, size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "jlw" + it.title });
    y += tl.lines.length * 18 + 6;
  }
  y += 6;
  h += button(board, { x, y, text: `Ver as ${list.length} em Conexões`, id: "j-b" }).html;
  y += 32;
  if (y > 892) board.errors.push("inspector40 overflows: " + y);
  board.stats.inspectorEnd = y;
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

function mapFrame(list, dense, title) {
  const board = new Board(title);
  let html =
    rail(board, "map") + topbar(board, { name: "Mapa" }) + mapHeader(board, { lens: "Grafo", scope: "Centro: uma nota" });
  const S = { x0: 104, y0: 120, x1: 984, y1: 884 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  const counts = Object.fromEntries(ORDER.map((k) => [k, list.filter((x) => x.kind === k).length]));
  const cross = list.filter(crossOf).length;
  const nSug = list.filter((x) => x.sug).length;
  // round 4: decided connections are counted as facts, suggestions apart ("contradita por 1" was a suggestion)
  const dec = (k) => list.filter((x) => x.kind === k && !x.sug).length,
    sugOf = (k) => list.filter((x) => x.kind === k && x.sug).length;
  const supD = dec("sup"),
    conD = dec("con"),
    conS = sugOf("con");
  const first = [`Apoiada por ${supD} notas`, conD ? `contradita por ${conD}` : null, !dense && cross ? `ligada a ${cross} outros ramos (↗)` : null].filter(Boolean);
  // the suggestions by kind, so "apoiam esta nota · 4" = 3 decided + 1 suggestion reads off the sentence
  const SUGN = { sup: ["apoio", "apoios"], ext: ["extensão", "extensões"], exa: ["exemplo", "exemplos"], dep: ["dependência", "dependências"], rel: ["relacionada", "relacionadas"], con: ["contradição", "contradições"] };
  const sugList = ORDER.filter((k) => sugOf(k)).map((k) => `${sugOf(k)} ${SUGN[k][sugOf(k) === 1 ? 0 : 1]}`);
  const finding =
    (first.length > 2 ? first.slice(0, -1).join(", ") + " e " + first.at(-1) : first.join(" e ")) +
    (nSug ? `; ${nSug} sugestões aguardam decisão: ${sugList.join(", ")}` : "");
  const fh = figHeader(board, {
    x: 128,
    y: 144,
    w: 832,
    kicker: `Grafo · nota em ${CENTER.path.at(-1)} · ${list.length} conexões`,
    headline: CENTER.title,
    standfirst: finding + ".",
  });
  html += fh.html;
  const footTop = S.y1 - 24 - 32;
  const gTop = fh.y + 14,
    gBottom = footTop - 10;
  const cx = (S.x0 + S.x1) / 2,
    cy = Math.round((gTop + gBottom) / 2);
  const sorted = sortN(list);
  const sel = dense ? null : sorted[0];
  const d = dial(board, { cx, cy, gTop, gBottom, xL: 128, xR: 960, list: sorted, dense, selected: sel });
  board.stats.dial = d.stats;
  html += `<svg width="1440" height="900" role="img" aria-label="Grafo centrado na nota: ${list.length} conexões por tipo e confiança">${d.svg}</svg>`;
  // "Como ler": every mark drawn, then its word
  let kx = 128,
    ks = "";
  const ky = footTop + 8;
  const word = (text, o = {}) => {
    html += htmlText(board, { x: kx, top: footTop, text, size: 12, lh: 16, color: "--ink-3", id: "k" + kx, ...o });
    kx += textWidth(text, 12, { weight: o.weight ?? 400 }) + 16;
  };
  const mark = (svgPart, w, id) => {
    ks += svgPart;
    board.add({ x0: kx, y0: ky - 7, x1: kx + w, y1: ky + 7 }, "mark", id);
    kx += w + 6;
  };
  word("Como ler", { weight: 550, color: "--ink-2" });
  if (!dense) {
    mark(`<line x1="${kx}" y1="${ky}" x2="${kx + 16}" y2="${ky}" style="stroke:var(--line);stroke-width:2"/>` + kindDisc(kx + 23, ky, "sup", false, "--raised", 6.5), 30, "key-a");
    word("decidida");
    mark(`<line x1="${kx}" y1="${ky}" x2="${kx + 16}" y2="${ky}" style="stroke:var(--line);stroke-width:2;stroke-dasharray:4 3"/>` + kindDisc(kx + 23, ky, "sup", true, "--raised", 6.5), 30, "key-b");
    word("sugerida");
  } else {
    mark(`<circle cx="${kx + 4}" cy="${ky}" r="4" style="fill:var(--k-sup)"/>`, 8, "key-a");
    word("decidida");
    mark(`<circle cx="${kx + 4}" cy="${ky}" r="3.5" style="fill:var(--raised);stroke:var(--k-sup);stroke-width:1.75"/>`, 8, "key-b");
    word("sugerida");
  }
  // an arc swatch in two hues (the kind sectors), then a three-band swatch (confidence)
  mark(
    `<path d="M${kx} ${ky + 4}A22 22 0 0 1 ${kx + 11} ${ky - 3}" style="fill:none;stroke:var(--k-sup);stroke-width:4"/>` +
      `<path d="M${kx + 13} ${ky - 3.6}A22 22 0 0 1 ${kx + 24} ${ky - 3}" style="fill:none;stroke:var(--k-ext);stroke-width:4"/>`,
    24,
    "key-c",
  );
  word("arco = tipo de conexão");
  // round 4: the bands drawn as bands (alta, média, baixa from the centre outwards), not as a third kind of mark
  mark(
    `<rect x="${kx + 0.5}" y="${ky - 5.5}" width="29" height="11" rx="2" style="fill:var(--raised);stroke:var(--thread)"/>` +
      `<rect x="${kx + 1}" y="${ky - 5}" width="10" height="10" rx="1.5" style="fill:var(--band-1)"/><rect x="${kx + 11}" y="${ky - 5}" width="9" height="10" style="fill:var(--band-2)"/>` +
      `<path d="M${kx + 11} ${ky - 5}v10M${kx + 20} ${ky - 5}v10" style="stroke:var(--thread)"/>`,
    30,
    "key-d",
  );
  word("mais perto do centro, mais confiança");
  if (kx - 16 > 960) board.errors.push("key line too long: " + kx);
  html += `<svg width="1440" height="900" aria-hidden="true">${ks}</svg>`;
  const tail = `${list.length} conexões, ${nSug} delas sugeridas${dense ? "" : " · ↗ = outro ramo"} · `;
  html += htmlText(board, { x: 128, top: footTop + 18, text: tail, size: 12, lh: 16, color: "--ink-3", id: "foot-n" });
  html += htmlText(board, { x: 128 + textWidth(tail, 12), top: footTop + 18, text: "Ver como lista", size: 12, lh: 16, color: "--accent", id: "foot-l" });
  html += dense ? inspector40(board, sorted, 57) : inspector11(board, sorted, sel);
  // one field: the selected neighbour's place on the dial and in the readout
  if (sel) {
    const shown = d.items.find((b) => b.it === sel);
    const meta = shown.meta.join(" ");
    if (!sameTopic(sel) && !crossOf(sel) && !meta.includes(sel.path.at(-1)))
      board.errors.push("dial meta and readout path disagree for the selected neighbour");
  }
  return { board, html: `<main class="frame" aria-label="${esc(title)}">${html}</main>` };
}

function panelFrame() {
  const board = new Board("panel");
  let html = rail(board, "explore") + topbar(board, { name: "Explorar" });
  const navX = 72,
    navW = 272;
  html += `<div class="abs" style="left:${navX}px;top:48px;width:${navW}px;height:852px;border-right:1px solid var(--rule)"></div>`;
  html += htmlText(board, { x: 88, top: 64, text: "Tópicos", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "nav-h" });
  const rows = [
    ["Memória e aprendizagem", "168", 0, 550],
    ["Modelos da curva do esquecimento", "46", 1, 550],
    ["Medida de savings", "14", 2, 550, true],
    ["Ajustes exponenciais e de potência", "12", 2, 400],
    ["Replicações de Ebbinghaus", "11", 2, 400],
    ["Procedimentos experimentais de memória", "38", 1, 400],
    ["Repetição espaçada", "31", 1, 400],
    ["Linguagem e memória", "26", 1, 400],
    ["Literatura brasileira", "112", 0, 400],
    ["Ciência aberta", "64", 0, 400],
    ["Métodos de pesquisa", "41", 0, 400],
    ["Fermentação", "27", 0, 400],
  ];
  let ny = 88;
  rows.forEach(([t, c, d, w, on], i) => {
    if (on)
      html += `<div class="selrow" style="left:${navX + 8}px;top:${ny}px;width:${navW - 16}px;height:28px"></div><div class="selbar" style="left:${navX + 8}px;top:${ny}px;height:28px"></div>`;
    const tx = 92 + d * 12;
    const room = navW - (tx - navX) - 44;
    const fits = textWidth(t, 13, { weight: w }) <= room;
    html += htmlText(board, {
      x: tx,
      top: ny + 4,
      text: fits ? t : wrap(t, room, 13, { weight: w }, 1).lines[0],
      size: 13,
      lh: 19.5,
      weight: w,
      id: "nav-" + i,
    });
    html += htmlText(board, { x: navX + navW - 16, top: ny + 6, text: c, size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "navc-" + i });
    ny += 28;
  });
  const pX = 344,
    pW = 1120 - 344;
  html += `<div class="sheet" style="left:${pX + 16}px;top:64px;width:${pW - 32}px;height:820px;border-radius:8px"></div>`;
  const tx = pX + 40,
    tw = pW - 80;
  html += htmlText(board, { x: tx, top: 88, text: CENTER.path.join(" › "), size: 13, lh: 19.5, color: "--ink-2", id: "ribbon" });
  const tl = wrap(CENTER.title, tw, 24, { family: "serif", weight: 550 }, 2).lines;
  tl.forEach((ln, i) => (html += htmlText(board, { x: tx, top: 120 + i * 31, text: ln, size: 24, lh: 31, family: "serif", weight: 550, id: "nt" + i })));
  let y = 120 + tl.length * 31 + 8;
  html += htmlText(board, {
    x: tx,
    top: y,
    text: "nota · de “Über das Gedächtnis” (1885), p. 8 · Jardineiro escreveu, você revisou",
    size: 12,
    lh: 16,
    color: "--ink-3",
    id: "meta",
  });
  y += 36;
  const body = [
    "Ebbinghaus comparou o número de repetições necessárias para reaprender uma lista com o número usado na primeira aprendizagem. A diferença, expressa como porcentagem do esforço original, é o savings: quanto da aprendizagem anterior ainda trabalha a favor de quem reaprende.",
    "A medida tem a vantagem de detectar retenção mesmo quando nada pode ser recordado livremente, o que a tornou a base da curva do esquecimento e das replicações que vieram depois.",
  ];
  for (const para of body) {
    for (const ln of wrap(para, 544, 16, { family: "serif" }).lines) {
      html += htmlText(board, { x: tx, top: y, text: ln, size: 16, lh: 28, family: "serif", id: "b" + y });
      y += 28;
    }
    y += 16;
  }
  html += htmlText(board, { x: tx, top: y, text: "Conexões", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "cx-h" });
  y += 24;
  let cxp = tx;
  let svgc = "";
  const cnt = Object.fromEntries(ORDER.map((k) => [k, N11.filter((x) => x.kind === k).length]));
  for (const k of ORDER) {
    const text = CHIP[k](cnt[k]);
    const cw = textWidth(text, 12) + 34;
    html += `<div class="abs" style="left:${r1(cxp)}px;top:${y}px;width:${r1(cw)}px;height:24px;border-radius:12px;border:1px solid var(--rule)"></div>`;
    svgc += glyph(KIND[k].g, cxp + 10, y + 6, 12, `--k-${k}`);
    html += htmlText(board, { x: cxp + 26, top: y + 4, text, size: 12, lh: 16, color: "--ink-2", id: "chip" + k });
    cxp += cw + 8;
  }
  if (cxp > pX + pW - 24) board.errors.push("connection chips overflow " + cxp);
  html += `<svg width="1440" height="900" aria-hidden="true">${svgc}</svg>`;
  y += 36;
  html += htmlText(board, {
    x: tx,
    top: y,
    text: "A lista completa, com o caminho de cada nota, está ao lado em Conexões; o desenho, em Grafo.",
    size: 13,
    lh: 19.5,
    color: "--ink-2",
    id: "cx-note",
  });
  // ---- context panel
  const cX = 1120,
    cW = 320;
  html += `<div class="abs" style="left:${cX}px;top:48px;width:1px;height:852px;background:var(--rule)"></div>`;
  let tabx = cX + 16;
  ["Conexões", "Evidência", "Grafo", "Mais ▾"].forEach((t) => {
    const w = textWidth(t, 13, { weight: t === "Grafo" ? 550 : 400 });
    html += htmlText(board, { x: tabx, top: 58, text: t, size: 13, lh: 19.5, weight: t === "Grafo" ? 550 : 400, color: t === "Grafo" ? "--ink-1" : "--ink-2", id: "ct-" + t });
    if (t === "Grafo")
      html += `<div class="abs" style="left:${r1(tabx)}px;top:86px;width:${r1(w)}px;height:2px;background:var(--accent)"></div>`;
    tabx += w + 18;
  });
  html += `<div class="hair" style="left:${cX}px;top:88px;width:${cW}px"></div>`;
  const px = cX + 16,
    pw = cW - 32;
  html += htmlText(board, { x: px, top: 104, text: "Grafo desta nota", size: 13, lh: 19.5, weight: 550, id: "cp-h" });
  html += htmlText(board, { x: px, top: 124, text: "11 conexões · 3 sugestões", size: 12, lh: 16, color: "--ink-3", id: "cp-d" });
  html += htmlText(board, { x: px, top: 140, text: "Mais perto do centro, mais confiança.", size: 12, lh: 16, color: "--ink-3", id: "cp-d2" });
  // the small dial: the Map dial's bands, arcs and spokes; each neighbour is a numbered disc in its kind's hue (the
  // number in the disc, so number and dot cannot be mismatched), listed below with its glyph and title
  const list = sortN(N11);
  const dcx = cX + cW / 2,
    dcy = 172 + 112,
    R = { alta: 52, média: 72, baixa: 92 },
    Z = [62, 82],
    DISC = 101,
    RIM = 105,
    DR = 9;
  let s = "";
  s += `<circle cx="${dcx}" cy="${dcy}" r="${DISC}" style="fill:var(--raised);stroke:var(--thread)"/>`;
  s += `<circle cx="${dcx}" cy="${dcy}" r="${Z[1]}" style="fill:var(--band-2)"/>`;
  s += `<circle cx="${dcx}" cy="${dcy}" r="${Z[0]}" style="fill:var(--band-1)"/>`;
  for (const r of Object.values(R)) s += `<circle cx="${dcx}" cy="${dcy}" r="${r}" style="fill:none;stroke:var(--thread)"/>`;
  const gap = (24 * Math.PI) / 180,
    span = 2 * Math.PI - 2 * gap;
  const geo = list.map((it, i) => {
    const th = -Math.PI / 2 + gap + (span * (i + 0.5)) / list.length;
    const r = R[it.band];
    return { it, th, r, x: dcx + r * Math.cos(th), y: dcy + r * Math.sin(th), num: i + 1 };
  });
  for (let i = 0; i < geo.length; i++)
    for (let j = i + 1; j < geo.length; j++)
      if (Math.hypot(geo[i].x - geo[j].x, geo[i].y - geo[j].y) < 2 * DR + 2) board.errors.push(`panel discs touch ${i + 1}/${j + 1}`);
  for (const k of ORDER) {
    const gs = geo.filter((g) => g.it.kind === k);
    if (!gs.length) continue;
    const a0 = Math.min(...gs.map((g) => g.th)) - 0.11,
      a1 = Math.max(...gs.map((g) => g.th)) + 0.11;
    s += `<path d="M${r1(dcx + RIM * Math.cos(a0))} ${r1(dcy + RIM * Math.sin(a0))}A${RIM} ${RIM} 0 0 1 ${r1(dcx + RIM * Math.cos(a1))} ${r1(dcy + RIM * Math.sin(a1))}" style="fill:none;stroke:var(--k-${k});stroke-width:4"/>`;
  }
  const ppw = 76,
    pph = 28;
  let marks = "";
  for (const g of geo) {
    const c = Math.cos(g.th),
      sn = Math.sin(g.th);
    const t0 = Math.min(Math.abs((ppw / 2 + 4) / c), Math.abs((pph / 2 + 4) / sn));
    s += `<line x1="${r1(dcx + t0 * c)}" y1="${r1(dcy + t0 * sn)}" x2="${r1(g.x - (DR + 2) * c)}" y2="${r1(g.y - (DR + 2) * sn)}" style="stroke:var(--line);stroke-width:${g.it.band === "alta" ? 2 : g.it.band === "média" ? 1.75 : 1.5}${g.it.sug ? ";stroke-dasharray:4 3" : ""}"/>`;
    const bg = bandBg(g.r, Z);
    marks += g.it.sug
      ? `<circle cx="${r1(g.x)}" cy="${r1(g.y)}" r="${DR - 1}" style="fill:var(${bg});stroke:var(--k-${g.it.kind});stroke-width:2"/>`
      : `<circle cx="${r1(g.x)}" cy="${r1(g.y)}" r="${DR}" style="fill:var(--k-${g.it.kind})"/>`;
    marks += svgText(board, {
      x: g.x,
      top: g.y - 8,
      text: String(g.num),
      size: 12,
      lh: 16,
      weight: 600,
      color: g.it.sug ? "--ink-1" : "--raised",
      anchor: "middle",
      id: "pn" + g.num,
      kind: "free",
    });
    if (textWidth(String(g.num), 12, { weight: 600 }) > 2 * DR - 3) board.errors.push("panel number wider than its disc " + g.num);
    board.add({ x0: g.x - DR, y0: g.y - DR, x1: g.x + DR, y1: g.y + DR }, "mark", "pd" + g.num);
  }
  s += marks;
  s += `<rect x="${dcx - ppw / 2 - 4}" y="${dcy - pph / 2 - 4}" width="${ppw + 8}" height="${pph + 8}" rx="${pph / 2 + 4}" style="fill:var(--selected)"/>`;
  s += `<rect x="${dcx - ppw / 2}" y="${dcy - pph / 2}" width="${ppw}" height="${pph}" rx="${pph / 2}" style="fill:var(--raised);stroke:var(--accent);stroke-width:2"/>`;
  s += svgText(board, { x: dcx, top: dcy - 9, text: "esta nota", size: 12, lh: 18, weight: 550, anchor: "middle", id: "pp" });
  // the list: the same numbered disc, the kind glyph, the title (two lines)
  let ky = dcy + RIM + 18;
  for (const g of geo) {
    const dx = px + DR,
      dy = ky + 8;
    s += g.it.sug
      ? `<circle cx="${dx}" cy="${dy}" r="${DR - 1}" style="fill:var(--raised);stroke:var(--k-${g.it.kind});stroke-width:2"/>`
      : `<circle cx="${dx}" cy="${dy}" r="${DR}" style="fill:var(--k-${g.it.kind})"/>`;
    s += svgText(board, { x: dx, top: ky, text: String(g.num), size: 12, lh: 16, weight: 600, color: g.it.sug ? "--ink-1" : "--raised", anchor: "middle", id: "kn" + g.num, kind: "free" });
    s += glyph(KIND[g.it.kind].g, px + 24, ky + 2, 12, `--k-${g.it.kind}`);
    const tl2 = wrap(g.it.title + (g.it.sug ? " · sugerida" : ""), pw - 44, 12, {}, 2);
    if (tl2.cut) board.errors.push("panel title cut: " + g.it.title);
    tl2.lines.forEach((ln, i) => (s += svgText(board, { x: px + 44, top: ky + i * 16, text: ln, size: 12, lh: 16, id: "kt" + g.num + i })));
    ky += tl2.lines.length * 16 + 7;
  }
  html += `<svg width="1440" height="900" role="img" aria-label="Grafo desta nota no painel de contexto">${s}</svg>`;
  ky += 4;
  html += htmlText(board, { x: px, top: ky, text: "Abrir no Mapa ↗", size: 12, lh: 16, color: "--accent", id: "cp-open" });
  html += htmlText(board, { x: px + textWidth("Abrir no Mapa ↗", 12) + 12, top: ky, text: "Ver como lista", size: 12, lh: 16, color: "--accent", id: "cp-list" });
  if (ky + 16 > 892) board.errors.push("panel overflows " + ky);
  return { board, html: `<main class="frame" aria-label="Painel de contexto, aba Grafo">${html}</main>` };
}

export function buildRelations() {
  const f1 = mapFrame(N11, false, "Mapa › Grafo centrado numa nota, 11 conexões");
  const f2 = mapFrame(N40, true, "Mapa › Grafo centrado numa nota, 40 conexões");
  const f3 = panelFrame();
  return { frames: [f1, f2, f3] };
}
