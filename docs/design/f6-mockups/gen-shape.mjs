// mock-shape.html: Map › Árvore at 30 nodes (412 notes: 5 áreas, 17 tópicos, 8 subtópicos) and at 300 nodes
// (3,000 notes). Round 3: cells coloured by the share of their notes that arrived in 7 days (none, under 15 %, 15 % or
// more: a neutral and two cyan steps), no outlines but meaning ones. Round 4: every drawn part takes the step of its
// own share (rolls from their members, direct notes from themselves) and prints its own "+N", so growth sums close on
// the drawing; a parent whose children would all fall into one roll becomes one row that names them after its own
// name (" · 3 subtópicos: A 13 · B 11"); rolls have one form (members in size order, "e mais N", "+N no grupo");
// one serif size for every area name in a frame; rows under 22 px set 12/16 type centred; text runs are single
// <text> elements with tspans (name ink-1, counts and separators in the secondary ink), so no measured gaps.
import { Board, svgText, htmlText, textWidth, wrapBalanced, baseline, r1, esc } from "./gen-lib.mjs";
import { rail, topbar, mapHeader, figHeader, zoomBand, glyph } from "./gen-common.mjs";

const T = (name, notes, grow = 0, children = [], o = {}) => ({ name, notes, grow, children, ...o });
const D = (notes, grow = 0) => ({ name: "notas diretas", notes, grow, children: [], direct: true });

const TREE30 = [
  T(
    "Memória e aprendizagem",
    168,
    14,
    [
      T(
        "Modelos da curva do esquecimento",
        46,
        11,
        [
          T("Medida de savings", 14, 9, [], { aqui: true }),
          T("Ajustes exponenciais e de potência", 12),
          T("Replicações de Ebbinghaus", 11, 2),
          D(9),
        ],
        { path: true },
      ),
      T("Procedimentos experimentais de memória", 38, 1, [
        T("Sílabas sem sentido", 13),
        T("Intervalos de retenção", 11, 1),
        D(14),
      ]),
      T("Repetição espaçada", 31, 2),
      T("Linguagem e memória", 26),
      D(27),
    ],
    { path: true },
  ),
  T("Literatura brasileira", 112, 8, [
    T("Machado de Assis", 74, 7, [T("O Alienista", 24, 5), T("Dom Casmurro", 19), T("A Cartomante", 14, 2), D(17)]),
    T("Realismo e naturalismo", 22, 1),
    T("Crônica no século XIX", 16),
  ]),
  T(
    "Ciência aberta",
    64,
    2,
    [
      T("Princípios FAIR para dados", 18, 2),
      T("Reprodutibilidade", 14),
      T("Pré-registro", 9),
      T("Revisão por pares aberta", 8),
      T("Licenças abertas", 6),
      T("Repositórios", 5),
      T("Citação de dados", 4),
    ],
    { selected: true, warn: true },
  ),
  T("Métodos de pesquisa", 41, 1, [T("Estatística inferencial", 23, 1), T("Desenho experimental", 18)]),
  T("Fermentação", 27, 0, [T("Fermentação lática", 15), D(12)]),
];

// 300 nodes, 3,000 notes: 8 áreas, 38 tópicos, 254 subtópicos (123 of them deeper, opened with ↵).
function split(total, names, grow) {
  const n = names.length,
    w = names.map((_, i) => 0.8 ** i),
    sw = w.reduce((a, b) => a + b, 0);
  const sizes = w.map((x) => Math.max(3, Math.round((x / sw) * total)));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  const gs = sizes.map((x) => Math.floor((x / total) * grow));
  let left = grow - gs.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % n, left--) gs[i]++;
  return names.map((nm, i) => T(nm, sizes[i], gs[i], [], { deep: i === 0 ? 3 : 0 }));
}
const TP = (name, notes, grow, names, o = {}) => T(name, notes, grow, split(notes, names, grow), o);
const TREE300 = [
  T(
    "Memória e aprendizagem",
    820,
    30,
    [
      TP(
        "Prática de recuperação",
        226,
        6,
        [
          "Efeito de testagem",
          "Recordação livre",
          "Pistas de recuperação",
          "Testes de múltipla escolha",
          "Feedback imediato",
          "Dificuldades desejáveis",
          "Testagem em sala",
          "Recuperação espaçada",
          "Erro e correção",
        ],
        { warn: true },
      ),
      TP(
        "Modelos da curva do esquecimento",
        120,
        9,
        ["Medida de savings", "Ajustes de potência", "Replicações de Ebbinghaus", "Decaimento e interferência"],
        { path: true },
      ),
      TP("Sono e consolidação", 116, 4, ["Sono de ondas lentas", "Sonhos e memória", "Cochilos", "Privação de sono"]),
      TP("Repetição espaçada", 103, 5, [
        "Algoritmos de intervalo",
        "Cartões de estudo",
        "Revisão expandida",
        "Espaçamento em sala",
      ]),
      TP("Memória de trabalho", 91, 2, ["Modelo de Baddeley", "Capacidade e carga", "Treino cognitivo"]),
      TP("Linguagem e memória", 82, 2, ["Vocabulário de segunda língua", "Falantes de herança", "Leitura e retenção"]),
      TP("Procedimentos experimentais", 82, 2, [
        "Sílabas sem sentido",
        "Paradigmas de reconhecimento",
        "Listas de palavras",
      ]),
    ],
    { path: true, warn: true },
  ),
  T("Literatura brasileira", 610, 25, [
    TP(
      "Poesia romântica",
      190,
      6,
      [
        "Gonçalves Dias",
        "Álvares de Azevedo",
        "Castro Alves",
        "Casimiro de Abreu",
        "Fagundes Varela",
        "Indianismo",
        "Ultrarromantismo",
        "Condoreirismo",
        "Poesia e escravidão",
      ],
      { warn: true },
    ),
    TP(
      "Modernismo",
      125,
      5,
      [
        "Semana de 22",
        "Mário de Andrade",
        "Oswald de Andrade",
        "Antropofagia",
        "Geração de 45",
        "Regionalismo de 30",
        "Poesia concreta",
      ],
      { warn: true },
    ),
    TP("Machado de Assis", 106, 8, [
      "O Alienista",
      "Dom Casmurro",
      "Memórias póstumas de Brás Cubas",
      "A Cartomante",
      "Contos fluminenses",
    ]),
    TP("Realismo e naturalismo", 82, 3, ["Aluísio Azevedo", "Raul Pompeia", "O Cortiço"]),
    TP("Crônica", 59, 2, ["Rubem Braga", "Crônica no século XIX"]),
    TP("Clarice Lispector", 48, 1, ["A hora da estrela", "Contos de Clarice"]),
  ]),
  T("Ciência aberta", 380, 30, [
    TP(
      "Licenças abertas",
      150,
      5,
      [
        "Creative Commons",
        "Licenças de software",
        "Domínio público",
        "Direitos autorais",
        "Dados sob licença",
        "Licenças de código",
        "Atribuição",
      ],
      { warn: true },
    ),
    TP("Reprodutibilidade", 83, 6, ["Crise de replicação", "Relatórios registrados", "Código aberto"]),
    TP("Princípios FAIR", 62, 11, ["Metadados", "Identificadores persistentes", "Vocabulários controlados"]),
    TP("Pré-registro", 38, 4, ["Planos de análise", "Registros clínicos"]),
    TP("Revisão por pares aberta", 27, 2, ["Revisão pública", "Relatórios de revisão"]),
    TP("Repositórios", 20, 2, ["Zenodo e afins", "Repositórios institucionais"]),
  ]),
  // round 4: the headline's topic (Métodos bayesianos, +24) is large enough to be its own row, and carries the
  // area's size warning; sums unchanged (340 notes, +60)
  T("Métodos de pesquisa", 340, 60, [
    TP(
      "Métodos bayesianos",
      104,
      24,
      [
        "Inferência bayesiana",
        "Modelos hierárquicos",
        "Priors informativos",
        "Fatores de Bayes",
        "Amostragem MCMC",
        "Comparação de modelos",
        "Bayes em psicologia",
      ],
      { warn: true },
    ),
    TP("Desenho experimental", 82, 8, ["Grupos de controle", "Aleatorização", "Tamanho da amostra"]),
    TP("Estatística inferencial", 64, 14, [
      "Testes de hipótese",
      "Intervalos de confiança",
      "Tamanho de efeito",
      "Comparações múltiplas",
    ]),
    TP("Métodos qualitativos", 50, 9, ["Entrevistas", "Etnografia", "Análise de conteúdo"]),
    TP("Visualização de dados", 25, 3, ["Gráficos acessíveis", "Cores e legibilidade"]),
    TP("Questionários", 15, 2, ["Escalas Likert", "Validação de itens"]),
  ]),
  T("História da ciência", 300, 20, [
    TP("Pasteur e a microbiologia", 116, 7, ["Pasteurização", "Teoria dos germes", "Vacinas", "Fermentação e vida"]),
    TP("Revolução científica", 84, 5, ["Galileu", "Newton", "Instrumentos científicos"]),
    TP("Ciência no Brasil", 58, 5, ["Oswaldo Cruz", "Museu Nacional", "Expedições"]),
    TP("História da medicina", 42, 3, ["Anestesia", "Higiene hospitalar"]),
  ]),
  T("Fermentação", 230, 25, [
    TP("Fermentação lática", 83, 16, ["Chucrute", "Kimchi", "Iogurte"]),
    TP("Fermentação alcoólica", 69, 4, ["Cerveja", "Vinho", "Hidromel"]),
    TP("Pães de fermentação natural", 44, 3, ["Levain", "Hidratação da massa"]),
    TP("Kombucha e kefir", 34, 2, ["Kombucha", "Kefir de água"]),
  ]),
  T("Filosofia da mente", 180, 8, [
    TP("Memória pessoal", 98, 3, ["Identidade e memória", "Memória e testemunho", "Esquecimento e perdão"]),
    TP("Consciência", 52, 3, ["Qualia", "Atenção e consciência"]),
    TP("Percepção", 30, 2, ["Ilusões", "Percepção e expectativa"]),
  ]),
  T("Música", 140, 14, [
    TP("Teoria musical", 74, 8, ["Harmonia", "Contraponto"]),
    TP("Prática e memória musical", 66, 6, ["Repetição no estudo", "Leitura à primeira vista"]),
  ]),
];
TREE300[0].children[0].children[0].deep += 9;
const count = (ns) => ns.reduce((a, t) => a + 1 + (t.deep || 0) + count(t.children.filter((c) => !c.direct)), 0);

// A row is named when its drawn height is 16 px or more (12/16 type, centred); 13/18 type from 22 px.
const MIN_ROW = 16;
const STEP_WORDS = ["nenhuma", "menos de 15 %", "15 % ou mais"];
const stepOf = (grow, notes) => (!grow ? 0 : grow / notes < 0.15 ? 1 : 2);
const sumOf = (arr, k) => arr.reduce((a, n) => a + (n[k] || 0), 0);
const noun = (depth, n) => (depth === 0 ? (n === 1 ? "tópico" : "tópicos") : n === 1 ? "subtópico" : "subtópicos");
const SEP = " · ";

// One <text> with tspans: [{t, c, w, size, family}]. Measured with the conservative metrics (one box).
const fam = (f) => (f === "serif" ? "var(--font-read)" : "var(--font-ui)");
const runsW = (runs, size = 12) =>
  runs.reduce((a, r) => a + textWidth(r.t, r.size ?? size, { family: r.family ?? "inter", weight: r.w ?? 400 }), 0);
// where a mark after a run goes: the measured width without the 3 % safety margin (the box keeps the margin)
const nomW = (runs, size = 12) => runsW(runs, size) / 1.03;
function runsText(board, { x, top, runs, size = 12, lh = 16, family = "inter", id, group, within = null, anchor = "start" }) {
  const width = runsW(runs, size);
  const x0 = anchor === "end" ? x - width : x;
  const box = { x0, y0: top, x1: x0 + width, y1: top + lh };
  board.add(box, "text", id, group);
  if (within) board.within(box, within, id);
  const y = baseline(top, lh, size, family);
  const ts = runs
    .map((r) => `<tspan style="font:${r.w ?? 400} ${r.size ?? size}px ${fam(r.family ?? "inter")};fill:var(${r.c ?? "--ink-1"})">${esc(r.t)}</tspan>`)
    .join("");
  return `<text x="${r1(x0)}" y="${r1(y)}" xml:space="preserve" style="white-space:pre">${ts}</text>`;
}

// ---------- layout: rows, rolls and rows that name their children ----------
// The small tail of the sorted siblings becomes one roll that names them in size order ("A 12 · B 9 · e mais 3").
// A lone small sibling, or a tail under 16 px, takes the smallest named sibling before it; a direct-notes cell too
// short for its words joins as "notas diretas N"; never the "aqui", selected or path cell. A roll that would hold every
// child is not drawn: the parent becomes one row that names its children after its own name.
function plan(nodes, k) {
  const sorted = [...nodes.filter((n) => !n.direct).sort((a, b) => b.notes - a.notes), ...nodes.filter((n) => n.direct)];
  const placed = [];
  let cum = 0;
  for (const nd of sorted) {
    placed.push({ nd, off: cum, h: nd.notes * k });
    cum += nd.notes;
  }
  const small = (p) => p.h - 2 < MIN_ROW - 0.05;
  const keep = (p) => p.nd.aqui || p.nd.selected || p.nd.path;
  const tops = placed.filter((p) => !p.nd.direct),
    directs = placed.filter((p) => p.nd.direct);
  const withDirect = !!(directs.length && small(directs[directs.length - 1]));
  let f = tops.findIndex(small);
  if (f < 0 && withDirect) f = tops.length;
  if (f < 0) return { out: placed, whole: false };
  const sum = (a) => a.reduce((x, q) => x + q.h, 0);
  const tail = (i) => [...tops.slice(i), ...(withDirect ? directs : [])];
  const canGrow = () => f > 0 && !keep(tops[f - 1]);
  while (canGrow() && (tail(f).length < 2 || sum(tail(f)) - 2 < MIN_ROW)) f--;
  const run = tail(f);
  if (run.length < 2) return { out: placed, whole: false };
  const out = [...tops.slice(0, f), { roll: run, off: run[0].off, h: sum(run) }];
  if (!withDirect) out.push(...directs);
  return { out, whole: f === 0 && withDirect === !!directs.length };
}

function drawIcicle(board, tree, { x0, x1, y0, y1, shares, openOnly = null, areaSize }) {
  const total = tree.reduce((a, t) => a + t.notes, 0);
  const k = (y1 - y0) / total;
  const colX = [x0];
  shares.forEach((sh) => colX.push(colX[colX.length - 1] + sh * (x1 - x0)));
  const cells = [];
  function place(out, depth, base, parent) {
    for (const p of out) {
      const top = y0 + (base + p.off) * k + 1,
        h = p.h - 2;
      if (p.roll) {
        const items = p.roll.map((q) => q.nd);
        cells.push({ type: "roll", depth, x: colX[depth] + 1, y: top, w: x1 - colX[depth] - 2, h, items, parent, grow: sumOf(items, "grow"), notes: sumOf(items, "notes") });
        continue;
      }
      const nd = p.nd;
      const kids = nd.children;
      const canOpen = kids.length && depth < shares.length - 1 && p.h >= 18 && (!openOnly || openOnly(nd, depth));
      let sub = canOpen ? plan(kids, k) : null;
      let inline = null;
      if (sub?.whole) {
        inline = sub.out[0].roll.map((q) => q.nd);
        sub = null;
      }
      const leaf = !sub;
      const right = leaf ? x1 : colX[depth + 1];
      const cell = { type: nd.direct ? "direct" : "cell", depth, nd, x: colX[depth] + 1, y: top, w: right - colX[depth] - 2, h, leaf, inline, parent, grow: nd.grow, notes: nd.notes };
      cells.push(cell);
      if (sub) place(sub.out, depth + 1, base + p.off, cell);
    }
  }
  place(plan(tree, k).out, 0, 0, null);
  const aSize = areaSize ?? pickAreaSize(cells.filter((c) => c.depth === 0 && c.type === "cell"));
  let s = "";
  for (const c of cells) {
    c.step = stepOf(c.grow, c.notes);
    s += `<rect x="${r1(c.x)}" y="${r1(c.y)}" width="${r1(c.w)}" height="${r1(Math.max(0.5, c.h))}" rx="3" style="fill:var(--fill-${c.step})"/>`;
    if (c.type === "direct")
      s += `<rect x="${r1(c.x + 0.5)}" y="${r1(c.y + 0.5)}" width="${r1(c.w - 1)}" height="${r1(Math.max(0.5, c.h - 1))}" rx="3" style="fill:none;stroke:var(${c.step === 2 ? "--ink-2" : "--line"});stroke-width:1;stroke-dasharray:4 3"/>`;
    if (c.nd?.selected)
      s += `<rect x="${r1(c.x + 1)}" y="${r1(c.y + 1)}" width="${r1(c.w - 2)}" height="${r1(c.h - 2)}" rx="2.5" style="fill:none;stroke:var(--accent);stroke-width:2"/>`;
    if (c.nd?.path || c.nd?.aqui)
      s += `<path d="M${r1(c.x)} ${r1(c.y + 3)}v${r1(Math.max(0, c.h - 6))}" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round"/>`;
    board.add({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }, "free", "cell");
    c.printed = 0;
    if (c.h < MIN_ROW - 0.05) board.errors.push(`unnamed ${c.type}: ${c.nd?.name ?? "roll"} (${c.notes} notas, ${c.h.toFixed(1)} px)`);
    else s += c.type === "roll" ? rollLabel(board, c) : c.depth === 0 ? areaLabel(board, c, aSize) : rowLabel(board, c);
  }
  // round 4 checks: each part's step is the step of its own share; the "+N" printed by the parts of a parent sum to
  // the parent's "+N"; a row that names its children names them all or counts the rest
  for (const c of cells) {
    if (c.grow > 0 && c.step === 0) board.errors.push(`grew but drawn as none: ${c.nd?.name ?? "roll"}`);
    if (c.grow > 0 && c.printed !== c.grow) board.errors.push(`"+${c.grow}" not printed: ${c.nd?.name ?? "roll at " + r1(c.y)}`);
  }
  for (const par of cells.filter((c) => c.type === "cell" && !c.leaf)) {
    const parts = cells.filter((c) => c.parent === par);
    const got = parts.reduce((a, c) => a + c.printed, 0);
    if (got !== par.printed) board.errors.push(`growth of ${par.nd.name}: parts print ${got}, the row prints ${par.printed}`);
    if (sumOf(parts, "notes") !== par.notes) board.errors.push(`notes of ${par.nd.name}: parts ${sumOf(parts, "notes")} ≠ ${par.notes}`);
  }
  return { svg: s, cells, k, colX, areaSize: aSize };
}

// A list of members ("A 12 · B 9 · e mais 3 · notas diretas 9") over L lines: the first line `first` px wide (after a
// head of `headW`), the rest `rest`; members are dropped from the end into "e mais N" until it fits; never empty.
function layoutList(members, { first, rest, L, headW = 0, sec }) {
  const tops = members.filter((n) => !n.direct),
    dir = members.find((n) => n.direct);
  const sepW = textWidth(SEP, 12);
  const part = (n) =>
    n.direct
      ? { runs: [{ t: `notas diretas ${n.notes}`, c: sec, size: 12 }] }
      : { runs: [{ t: n.name, c: "--ink-1", size: 12 }, { t: ` ${n.notes}`, c: sec, size: 12 }] };
  for (let shown = tops.length; shown >= Math.min(1, tops.length); shown--) {
    const parts = tops.slice(0, shown).map(part);
    if (shown < tops.length) parts.push({ runs: [{ t: `e mais ${tops.length - shown}`, c: sec, size: 12 }] });
    if (dir) parts.push(part(dir));
    for (const p of parts) p.w = runsW(p.runs);
    const lines = [[]];
    let used = headW,
      ok = true;
    for (const p of parts) {
      const cur = lines[lines.length - 1];
      const add = (cur.length ? sepW : 0) + p.w;
      if (used + add <= (lines.length === 1 ? first : rest)) {
        cur.push(p);
        used += add;
      } else if (lines.length < L && p.w <= rest) {
        lines.push([p]);
        used = p.w;
      } else {
        ok = false;
        break;
      }
    }
    if (ok && lines[0].length + headW > 0) return { lines, shown, total: tops.length };
  }
  return null;
}
const listRuns = (line, sec) => line.flatMap((p, i) => (i ? [{ t: SEP, c: sec, size: 12 }, ...p.runs] : p.runs));

const secOf = (c) => (c.step === 2 ? "--ink-1" : "--ink-2");
const growText = (n, roll) => (n ? `+${n}${roll ? " no grupo" : ""}` : "");
function growRight(board, c, top, lh, n, roll = false) {
  if (!n) return "";
  c.printed = n;
  return svgText(board, {
    x: c.x + c.w - 10,
    top,
    text: growText(n, roll),
    size: 12,
    lh,
    weight: 550,
    color: secOf(c),
    anchor: "end",
    id: "g:" + (c.nd?.name ?? "roll") + c.y,
    group: "c" + c.y,
    within: { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h + 0.5 },
  });
}
const withinOf = (c) => ({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h + 0.5 });

// A roll: members in size order, "e mais N", "+N no grupo" at the right end of its first line (or "+N" when a
// member would otherwise go unnamed). Names 12/400 ink-1, counts and separators in the secondary ink.
function rollLabel(board, c) {
  const sec = secOf(c),
    pad = 10,
    L = c.h >= 28 ? Math.floor((c.h - 1) / 14) : 1,
    rlh = Math.min(16, (c.h - 1) / L);
  const tries = c.grow ? [growText(c.grow, true), growText(c.grow, false)] : [""];
  let lay = null,
    gt = "";
  for (const g of tries) {
    const gw = g ? textWidth(g, 12, { weight: 550 }) + 12 : 0;
    lay = layoutList(c.items, { first: c.w - 2 * pad - gw, rest: c.w - 2 * pad, L, sec });
    gt = g;
    if (lay) break;
  }
  if (!lay) {
    board.errors.push(`roll names no member at y ${r1(c.y)}`);
    return "";
  }
  if (lay.shown < Math.min(2, lay.total) && lay.lines.length > 1) board.errors.push(`roll names ${lay.shown} of ${lay.total} in ${lay.lines.length} lines`);
  const top = c.y + Math.max(0, Math.min(4, (c.h - lay.lines.length * rlh) / 2));
  let s = "";
  if (c.grow) {
    s += svgText(board, { x: c.x + c.w - pad, top, text: gt, size: 12, lh: rlh, weight: 550, color: sec, anchor: "end", id: "g:roll" + c.y, group: "c" + c.y, within: withinOf(c) });
    c.printed = c.grow;
  }
  lay.lines.forEach((ln, j) => {
    s += runsText(board, { x: c.x + pad, top: top + j * rlh, runs: listRuns(ln, sec), lh: rlh, id: "rt" + c.y + j, group: "c" + c.y, within: withinOf(c) });
  });
  c.rollNamed = lay.shown;
  return s;
}
function aquiPill(board, x, top, lh, g) {
  const w = textWidth("aqui", 12, { weight: 550 }) + 12,
    y = top + (lh - 16) / 2;
  return {
    w,
    s:
      `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="16" rx="8" style="fill:var(--accent)"/>` +
      svgText(board, { x: x + 6, top: y, text: "aqui", size: 12, lh: 16, weight: 550, color: "--on-solid", id: "aqui", group: g }),
  };
}
// The marks after a name's last line: ⚠ and the "aqui" pill.
function marksAfter(board, c, lx, ly, lh) {
  let t = "";
  if (c.nd.warn) {
    t += glyph("g-warn", lx, ly + (lh - 14) / 2, 14, "--warning");
    board.add({ x0: lx, y0: ly + (lh - 14) / 2, x1: lx + 14, y1: ly + (lh + 14) / 2 }, "mark", "warn" + c.y, "c" + c.y);
    lx += 20;
  }
  if (c.nd.aqui) t += aquiPill(board, lx, ly, lh, "c" + c.y).s;
  return t;
}
const marksW = (nd) => (nd.warn ? 20 : 0) + (nd.aqui ? textWidth("aqui", 12, { weight: 550 }) + 18 : 0);

// A topic or subtopic row: name (13/18 from 22 px, else 12/16 centred) with its count after it; a folded row adds
// " · N subtópicos", and names them (": A 52 · B 42 · e mais 7") on the next line, or after it when there is one line.
function rowLabel(board, c) {
  const nd = c.nd,
    sec = secOf(c),
    g = "c" + c.y,
    pad = 10,
    within = withinOf(c);
  if (c.type === "direct") {
    const lh = 16,
      top = c.y + Math.max(0, Math.min(4, (c.h - lh) / 2));
    let s = growRight(board, c, top, lh, c.grow);
    s += runsText(board, { x: c.x + pad + 2, top, runs: [{ t: `notas diretas · ${nd.notes}`, c: sec }], lh, id: "d:" + c.y, group: g, within });
    return s;
  }
  const wt = c.depth === 1 ? 550 : 500;
  const kids = nd.children.filter((x) => !x.direct).length;
  const folded = c.leaf && kids ? `${SEP}${kids} ${noun(c.depth, kids)}` : "";
  const gw = c.grow ? textWidth(growText(c.grow), 12, { weight: 550 }) + 12 : 0;
  const W = c.w - 2 * pad - gw - marksW(nd);
  const fonts = c.h >= 22 ? [[13, 18], [12, 16]] : [[12, 16]];
  for (const [size, lh] of fonts) {
    const o = { weight: wt };
    const maxNameLines = Math.max(1, Math.min(2, Math.floor((c.h - 2) / lh)));
    for (let nl = 1; nl <= maxNameLines; nl++) {
      const tailRuns = (withColon) => [{ t: ` ${nd.notes.toLocaleString("pt-BR")}`, c: sec, size: 12 }, ...(folded ? [{ t: folded + (withColon ? ":" : ""), c: sec, size: 12 }] : [])];
      const tw = (wc) => runsW(tailRuns(wc), 12);
      // the name's last line carries the count (and the fold words)
      const wr = wrapBalanced(nd.name, W, size, o, nl);
      if (wr.cut || wr.lines.length !== nl) continue;
      const lastW = textWidth(wr.lines.at(-1), size, o);
      if (lastW + tw(false) > W) continue;
      const blockH = nl * lh;
      // children named on the following lines, or after the fold words on the last line
      let list = null,
        listBelow = false;
      if (c.inline) {
        const Lb = Math.floor((c.h - 2 - blockH) / 16);
        if (Lb >= 1) {
          list = layoutList(c.inline, { first: c.w - 2 * pad, rest: c.w - 2 * pad, L: Lb, sec });
          listBelow = !!list;
        }
        // on the name's own line only when every child fits (a partial list there reads as clutter)
        if (!list) {
          list = layoutList(c.inline, { first: W - lastW - tw(true) - 6, rest: 0, L: 1, sec });
          if (list && list.shown < list.total) list = null;
        }
      }
      const totalH = blockH + (listBelow ? list.lines.length * 16 : 0);
      if (totalH > c.h + 0.5) continue;
      const top = c.y + (c.h < 22 ? (c.h - totalH) / 2 : Math.max(0, Math.min(6, (c.h - totalH) / 2)));
      let s = growRight(board, c, top + (lh - 16) / 2, 16, c.grow);
      let lastRuns = null;
      wr.lines.forEach((ln, j) => {
        const runs = [{ t: ln, c: "--ink-1", w: wt, size }];
        if (j === nl - 1) {
          // a colon only before a list on the same line; a list below needs none
          runs.push(...tailRuns(!!list && !listBelow));
          if (list && !listBelow) runs.push({ t: " ", c: sec, size: 12 }, ...listRuns(list.lines[0], sec));
          lastRuns = runs;
        }
        s += runsText(board, { x: c.x + pad, top: top + j * lh, runs, size, lh, id: "n:" + nd.name + j + c.y, group: g, within });
      });
      s += marksAfter(board, c, c.x + pad + nomW(lastRuns, size) + 6, top + (nl - 1) * lh, lh);
      if (listBelow)
        list.lines.forEach((ln, j) => {
          s += runsText(board, { x: c.x + pad, top: top + blockH + j * 16, runs: listRuns(ln, sec), lh: 16, id: "il" + c.y + j, group: g, within });
        });
      if (c.inline && !list) (board.stats.foldedUnnamed ??= []).push(nd.name);
      return s;
    }
  }
  board.errors.push("name cut: " + nd.name);
  return "";
}

// Area names: Source Serif 4 at one size per frame (the largest of 17 / 15 / 13 at which every area fits), "N notas"
// below with "+N" at its right; a short area sets "N notas" after its name; an area that names its topics spans the
// row and lists them after the count.
function areaFits(c, size) {
  const lh = size === 17 ? 22 : size === 15 ? 20 : 18;
  const o = { family: "serif", weight: 550 };
  const W = c.w - 20 - marksW(c.nd);
  const cntW = textWidth(`${c.nd.notes.toLocaleString("pt-BR")} notas`, 12);
  const gw = c.grow ? textWidth(growText(c.grow), 12, { weight: 550 }) + 12 : 0;
  if (c.inline) return textWidth(c.nd.name, size, o) + 8 + cntW + gw <= W && lh + 2 <= c.h ? { form: "inline", lines: [c.nd.name], lh } : null;
  for (const nl of [1, 2]) {
    const wr = wrapBalanced(c.nd.name, W, size, o, nl);
    if (!wr.cut && wr.lines.length === nl && nl * lh + 16 + 2 <= c.h && cntW + gw <= c.w - 20) return { form: "below", lines: wr.lines, lh };
  }
  if (textWidth(c.nd.name, size, o) + 8 + cntW + gw <= W && lh + 2 <= c.h) return { form: "inline", lines: [c.nd.name], lh };
  return null;
}
function pickAreaSize(cells) {
  for (const size of [17, 15, 13]) if (cells.every((c) => areaFits(c, size))) return size;
  return 13;
}
function areaLabel(board, c, size) {
  const nd = c.nd,
    sec = secOf(c),
    g = "c" + c.y,
    within = withinOf(c),
    pad = 10;
  const fit = areaFits(c, size);
  if (!fit) {
    board.errors.push("area name does not fit: " + nd.name);
    return "";
  }
  const cnt = `${nd.notes.toLocaleString("pt-BR")} notas`;
  const serif = { family: "serif", weight: 550 };
  let s = "";
  if (fit.form === "below") {
    const top = c.y + Math.max(1, Math.min(6, (c.h - fit.lines.length * fit.lh - 16) / 2));
    fit.lines.forEach((ln, j) => {
      s += runsText(board, { x: c.x + pad, top: top + j * fit.lh, runs: [{ t: ln, c: "--ink-1", w: 550, size, family: "serif" }], size, lh: fit.lh, family: "serif", id: "n:" + nd.name + j, group: g, within });
    });
    s += marksAfter(board, c, c.x + pad + textWidth(fit.lines.at(-1), size, serif) / 1.03 + 6, top + (fit.lines.length - 1) * fit.lh, fit.lh);
    const ct = top + fit.lines.length * fit.lh;
    s += runsText(board, { x: c.x + pad, top: ct, runs: [{ t: cnt, c: sec }], lh: 16, id: "m:" + nd.name, group: g, within });
    s += growRight(board, c, ct, 16, c.grow);
    return s;
  }
  // inline: name, count, and (when it names its topics) the list after the count or on the next line
  const lh = fit.lh;
  const kids = nd.children.filter((x) => !x.direct).length;
  const headRuns = (colon) => [
    { t: nd.name, c: "--ink-1", w: 550, size, family: "serif" },
    { t: `  ${cnt}`, c: sec, size: 12 },
    ...(c.inline ? [{ t: `${SEP}${kids} ${noun(0, kids)}${colon ? ":" : ""}`, c: sec, size: 12 }] : []),
  ];
  const gw = c.grow ? textWidth(growText(c.grow), 12, { weight: 550 }) + 12 : 0;
  let list = null,
    below = false;
  if (c.inline) {
    const Lb = Math.floor((c.h - 2 - lh) / 16);
    if (Lb >= 1) {
      list = layoutList(c.inline, { first: c.w - 2 * pad, rest: c.w - 2 * pad, L: Lb, sec });
      below = !!list;
    }
    if (!list) {
      list = layoutList(c.inline, { first: c.w - 2 * pad - gw - marksW(nd) - runsW(headRuns(true)) - 8, rest: 0, L: 1, sec });
      if (list && list.shown < list.total) list = null;
    }
    if (!list) board.errors.push("topics unnamed in area row: " + nd.name);
  }
  const totalH = lh + (below ? list.lines.length * 16 : 0);
  const top = c.y + Math.max(0, Math.min(6, (c.h - totalH) / 2));
  s += growRight(board, c, top + (lh - 16) / 2, 16, c.grow);
  const head = headRuns(!!list && !below);
  const runs = list && !below ? [...head, { t: " ", c: sec, size: 12 }, ...listRuns(list.lines[0], sec)] : head;
  s += runsText(board, { x: c.x + pad, top, runs, size, lh, family: "serif", id: "n:" + nd.name, group: g, within });
  s += marksAfter(board, c, c.x + pad + nomW(runs) + 6, top, lh);
  if (below)
    list.lines.forEach((ln, j) => {
      s += runsText(board, { x: c.x + pad, top: top + lh + j * 16, runs: listRuns(ln, sec), lh: 16, id: "al" + c.y + j, group: g, within });
    });
  return s;
}

function ruler(board, { x, y0, y1, total, step, labelStep }) {
  let s = `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" style="stroke:var(--thread);stroke-width:1"/>`;
  const k = (y1 - y0) / total;
  for (let v = 0; v <= total; v += step) {
    const y = y0 + v * k;
    const major = v % labelStep === 0;
    s += `<line x1="${x - (major ? 5 : 3)}" y1="${r1(y)}" x2="${x}" y2="${r1(y)}" style="stroke:var(--line)"/>`;
    if (major && total - v > labelStep * 0.35)
      s += svgText(board, { x: x - 9, top: y - 8, text: v.toLocaleString("pt-BR"), size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "rul" + v });
  }
  s += `<line x1="${x - 5}" y1="${y1}" x2="${x}" y2="${y1}" style="stroke:var(--line)"/>`;
  s += svgText(board, { x: x - 9, top: y1 - 8, text: total.toLocaleString("pt-BR"), size: 12, lh: 16, weight: 550, color: "--ink-2", anchor: "end", id: "rul-end" });
  return s;
}
// "Como ler" with drawn marks: an inline run of [mark, words] items that wraps to a second line; a " · " separator
// never starts a line
function howToRead(board, { x, top, w, items }) {
  let html = "",
    svg = "",
    cx = x,
    ly = top;
  for (const it0 of items) {
    let it = it0;
    const tw = (it.text ? textWidth(it.text, 12, { weight: it.weight ?? 400 }) : 0) + (it.mark ? it.mw + 6 : 0);
    if (cx + tw > x + w || it.br) {
      cx = x;
      ly += 20;
      if (it.text?.startsWith("· ")) it = { ...it, text: it.text.slice(2) };
    }
    if (it.mark) {
      svg += it.mark(cx, ly + 8);
      board.add({ x0: cx, y0: ly + 1, x1: cx + it.mw, y1: ly + 15 }, "mark", "key" + cx + ly);
      cx += it.mw + 6;
    }
    if (it.text) {
      html += htmlText(board, { x: cx, top: ly, text: it.text, size: 12, lh: 16, weight: it.weight ?? 400, color: it.color ?? "--ink-3", id: "k" + cx + ly });
      cx += textWidth(it.text, 12, { weight: it.weight ?? 400 });
    }
    cx += it.gap ?? 14;
  }
  return { html: html + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`, bottom: ly + 16 };
}
// swatches are 16×10 with a 1 px rule outline, so "nenhuma" (1.10:1 on the sheet) still shows as a box
const swatch = (st) => (x, y) => `<rect x="${x + 0.5}" y="${y - 4.5}" width="15" height="9" rx="2" style="fill:var(--fill-${st});stroke:var(--thread);stroke-width:1"/>`;
const legendSteps = () => [0, 1, 2].map((st) => ({ mark: swatch(st), mw: 16, text: STEP_WORDS[st], gap: 12 }));
const pathMark = (x, y) =>
  `<path d="M${x + 1.5} ${y - 7}v14" style="stroke:var(--accent);stroke-width:3;stroke-linecap:round"/><rect x="${x + 7}" y="${y - 8}" width="36" height="16" rx="8" style="fill:var(--accent)"/><text x="${x + 25}" y="${y + 4}" text-anchor="middle" style="font:550 12px var(--font-ui);fill:var(--on-solid)">aqui</text>`;

function columnHeads(board, colX, heads, headY) {
  return heads
    .map((t, i) => (t ? svgText(board, { x: colX[i] + 9, top: headY, text: t, size: 12, lh: 16, weight: 550, color: "--ink-3", id: "ch" + i }) : ""))
    .join("");
}

function frame30() {
  const board = new Board("Árvore 30");
  let html = rail(board, "map") + topbar(board, { name: "Mapa" }) + mapHeader(board, { lens: "Árvore" });
  html += zoomBand(board, {
    y: 112,
    plain: "Você está vendo a árvore inteira. Esc volta para A medida de savings, onde você estava (marcada como aqui).",
    html: `Você está vendo a árvore inteira. <b style="font-weight:550">Esc</b> volta para <b style="font-weight:550">A medida de savings</b>, onde você estava (marcada como <span style="color:var(--accent);font-weight:550">aqui</span>).`,
    button: "Voltar Esc",
  });
  const S = { x0: 104, y0: 160, x1: 984, y1: 884 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  const nAreas = TREE30.length,
    nTop = TREE30.reduce((a, t) => a + t.children.filter((c) => !c.direct).length, 0),
    nSub = count(TREE30) - nAreas - nTop;
  const fh = figHeader(board, {
    x: 128,
    y: 184,
    w: 832,
    kicker: `Árvore · 412 notas · ${nAreas} áreas, ${nTop} tópicos, ${nSub} subtópicos · +25 em 7 dias`,
    headline: "Medida de savings recebeu 9 das 25 notas novas da semana",
  });
  html += fh.html;
  const x0 = 176,
    x1 = 960,
    headY = fh.y + 14,
    y0 = headY + 24;
  const footTop = S.y1 - 24 - 36;
  const y1 = footTop - 14;
  const shares = [0.25, 0.375, 0.375];
  const ic = drawIcicle(board, TREE30, { x0, x1, y0, y1, shares });
  let svg = ic.svg + ruler(board, { x: 164, y0, y1, total: 412, step: 50, labelStep: 100 });
  svg += svgText(board, { x: 164, top: headY, text: "notas", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "rul-h" });
  svg += columnHeads(board, ic.colX, [`Áreas · ${nAreas}`, `Tópicos · ${nTop}`, `Subtópicos · ${nSub}`], headY);
  html += `<svg width="1440" height="900" role="img" aria-label="Árvore: altura proporcional às notas, profundidade da esquerda para a direita, cor pela parte nova da semana">${svg}</svg>`;
  const key = howToRead(board, {
    x: 128,
    top: footTop,
    w: 832,
    items: [
      { text: "Como ler", weight: 550, color: "--ink-2", gap: 12 },
      { text: "altura = notas · cor = parte das notas que chegou em 7 dias:", gap: 10 },
      ...legendSteps(),
      { br: true, mark: (x, y) => `<rect x="${x + 0.5}" y="${y - 5.5}" width="15" height="11" rx="2" style="fill:none;stroke:var(--line);stroke-dasharray:3 2"/>`, mw: 16, text: "notas diretas no tópico" },
      { mark: (x, y) => `<use href="#g-warn" x="${x}" y="${y - 7}" width="14" height="14" style="color:var(--warning)"/>`, mw: 14, text: "aviso" },
      { mark: pathMark, mw: 43, text: "onde você estava, e o caminho até lá" },
    ],
  });
  html += key.html;
  if (key.bottom > S.y1 - 12) board.errors.push("key leaves the sheet " + key.bottom);
  html += inspector30(board, { nAreas, nTop, nSub });
  return { board, ic, html: `<main class="frame" aria-label="Mapa › Árvore, ${nAreas} áreas, ${nTop} tópicos e ${nSub} subtópicos">${html}</main>` };
}
function inspector30(board, { nAreas, nTop, nSub }) {
  const x = 1008,
    w = 400;
  let y = 168,
    h = "",
    svg = "";
  const T = (o) => (h += htmlText(board, { ...o, within: { x0: x - 1, y0: 100, x1: x + w + 0.5, y1: 892 } }));
  T({ x, top: y, text: "Selecionado", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "ik" });
  y += 24;
  T({ x, top: y, text: "Ciência aberta", size: 20, lh: 27, family: "serif", weight: 550, id: "it" });
  y += 27;
  T({ x, top: y, text: "área · 7 tópicos, nenhum subtópico", size: 12, lh: 16, color: "--ink-3", id: "ip" });
  y += 28;
  [
    ["64", "notas"],
    ["7", "tópicos diretos"],
    ["+2", "em 7 dias (3 %)"],
  ].forEach(([nm, cap], i) => {
    const xx = x + [0, 96, 232][i];
    T({ x: xx, top: y, text: nm, size: 20, lh: 27, weight: 550, id: "in" + i });
    T({ x: xx, top: y + 27, text: cap, size: 12, lh: 16, color: "--ink-3", id: "ic" + i });
  });
  y += 60;
  svg += glyph("g-warn", x, y + 2, 14, "--warning");
  // one run: no measured gap before the separator
  T({
    x: x + 22,
    top: y,
    text: "grande demais · 7 tópicos diretos; o limite é 6.",
    html: `<span style="color:var(--warning);font-weight:550">grande demais</span> · 7 tópicos diretos; o limite é 6.`,
    size: 13,
    lh: 19.5,
    id: "iw",
  });
  y += 32;
  T({ x, top: y, text: "Tópicos diretos", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "mh" });
  T({ x: x + w, top: y, text: "7 · limite 6", size: 12, lh: 16, weight: 550, anchor: "end", id: "mv" });
  y += 24;
  const per = w / 8;
  svg += `<rect x="${x}" y="${y}" width="${w}" height="6" rx="3" style="fill:var(--soft)"/>`;
  svg += `<rect x="${x}" y="${y}" width="${per * 6}" height="6" rx="3" style="fill:var(--ink-2)"/>`;
  svg += `<rect x="${x + per * 6 + 2}" y="${y}" width="${per - 2}" height="6" rx="1" style="fill:var(--warning)"/>`;
  for (let i = 1; i < 8; i++) svg += `<line x1="${x + per * i}" y1="${y + 9}" x2="${x + per * i}" y2="${y + 12}" style="stroke:var(--line)"/>`;
  svg += `<rect x="${x + per * 6 - 1}" y="${y - 4}" width="2" height="14" style="fill:var(--ink-1)"/>`;
  T({ x, top: y + 13, text: "0", size: 12, lh: 16, color: "--ink-3", id: "m0" });
  T({ x: x + per * 6, top: y + 13, text: "limite 6", size: 12, lh: 16, color: "--ink-2", anchor: "middle", id: "ml" });
  T({ x: x + w, top: y + 13, text: "8", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "m8" });
  y += 42;
  T({ x, top: y, text: "Notas nos últimos 90 dias", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "sh" });
  T({ x: x + w, top: y, text: "41 → 64", size: 12, lh: 16, weight: 550, anchor: "end", id: "sv" });
  y += 24;
  const pts = [41, 41, 42, 42, 44, 44, 45, 47, 47, 48, 50, 51, 51, 53, 55, 56, 58, 58, 60, 61, 62, 62, 64];
  const sh = 40,
    sx = (i) => x + (i * (w - 40)) / (pts.length - 1),
    sy = (v) => y + sh - ((v - 40) / 25) * sh;
  const line = pts.map((v, i) => `${r1(sx(i))},${r1(sy(v))}`).join(" ");
  svg += `<polygon points="${r1(sx(0))},${y + sh} ${line} ${r1(sx(pts.length - 1))},${y + sh}" style="fill:var(--seq-1)"/>`;
  svg += `<line x1="${x}" y1="${y + sh}" x2="${x + w - 40}" y2="${y + sh}" style="stroke:var(--thread)"/>`;
  svg += `<polyline points="${line}" style="fill:none;stroke:var(--seq-4);stroke-width:1.5;stroke-linejoin:round"/>`;
  svg += `<circle cx="${r1(sx(pts.length - 1))}" cy="${r1(sy(64))}" r="3" style="fill:var(--seq-4)"/>`;
  T({ x: sx(pts.length - 1) + 8, top: sy(64) - 8, text: "64", size: 12, lh: 16, weight: 550, id: "s64" });
  const bx0 = sx(pts.length - 3),
    bx1 = sx(pts.length - 1);
  svg += `<path d="M${r1(bx0)} ${y + sh + 6}v4h${r1(bx1 - bx0)}v-4" style="fill:none;stroke:var(--line)"/>`;
  T({ x, top: y + sh + 6, text: "há 90 dias: 41", size: 12, lh: 16, color: "--ink-3", id: "s0" });
  T({ x: (bx0 + bx1) / 2, top: y + sh + 12, text: "7 dias: +2", size: 12, lh: 16, color: "--ink-3", anchor: "middle", id: "s7" });
  y += sh + 40;
  T({ x, top: y, text: "Próximo passo", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "nx" });
  y += 20;
  T({ x, top: y, text: "Ver a proposta de divisão na Caixa de entrada →", size: 13, lh: 19.5, color: "--accent", id: "nxl" });
  y += 36;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 12;
  T({ x, top: y, text: "Mesmos números em tabela", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "th" });
  y += 24;
  T({ x, top: y, text: "Área, tópico ou subtópico", size: 12, lh: 16, weight: 550, color: "--ink-3", id: "t1" });
  T({ x: x + 316, top: y, text: "Notas", size: 12, lh: 16, weight: 550, color: "--ink-3", anchor: "end", id: "t2" });
  T({ x: x + w, top: y, text: "7 dias", size: 12, lh: 16, weight: 550, color: "--ink-3", anchor: "end", id: "t3" });
  y += 22;
  const rows = [
    ["Memória e aprendizagem", 168, "+14", 0],
    ["Modelos da curva do esquecimento", 46, "+11", 1],
    ["Medida de savings", 14, "+9", 2, false, true],
    ["Literatura brasileira", 112, "+8", 0],
    ["Ciência aberta", 64, "+2", 0, true],
    ["Princípios FAIR para dados", 18, "+2", 1],
    ["Reprodutibilidade", 14, "0", 1],
  ];
  for (const [t, nn, gr, d, sel, aqui] of rows) {
    if (sel)
      h += `<div class="selrow" style="left:${x}px;top:${y}px;width:${w}px;height:24px"></div><div class="selbar" style="left:${x}px;top:${y}px;height:24px"></div>`;
    const tx = x + 8 + d * 12;
    T({ x: tx, top: y + 4, text: t, size: 12, lh: 16, weight: d === 0 ? 550 : 400, id: "tr" + t });
    const tw = textWidth(t, 12, { weight: d === 0 ? 550 : 400 });
    if (sel) svg += glyph("g-warn", tx + tw + 6, y + 5, 14, "--warning");
    if (aqui) T({ x: tx + tw + 6, top: y + 4, text: "aqui", size: 12, lh: 16, weight: 550, color: "--accent", id: "tr-aqui" });
    T({ x: x + 316, top: y + 4, text: String(nn), size: 12, lh: 16, color: "--ink-2", anchor: "end", id: "tn" + t });
    T({ x: x + w - 4, top: y + 4, text: gr, size: 12, lh: 16, color: gr === "0" ? "--ink-3" : "--ink-1", anchor: "end", id: "tg" + t });
    y += 24;
  }
  T({ x, top: y + 6, text: `Todas as ${nAreas + nTop + nSub} linhas da árvore estão em Só tabela.`, size: 12, lh: 16, color: "--ink-3", id: "tm" });
  if (y + 22 > 892) board.errors.push("inspector30 overflows " + y);
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

function frame300() {
  const board = new Board("Árvore 300");
  let html = rail(board, "map") + topbar(board, { name: "Mapa" }) + mapHeader(board, { lens: "Árvore" });
  const S = { x0: 104, y0: 112, x1: 984, y1: 884 };
  html += `<div class="sheet" style="left:${S.x0}px;top:${S.y0}px;width:${S.x1 - S.x0}px;height:${S.y1 - S.y0}px"></div>`;
  const nNodes = count(TREE300);
  const nT = TREE300.reduce((a, t) => a + t.children.filter((c) => !c.direct).length, 0);
  const nSub = nNodes - TREE300.length - nT;
  const area = TREE300.find((a) => a.path);
  const met = TREE300.find((a) => a.name === "Métodos de pesquisa");
  const top1 = [...met.children].sort((a, b) => b.grow - a.grow)[0];
  const fh = figHeader(board, {
    x: 128,
    y: 136,
    w: 832,
    kicker: `Árvore · 3.000 notas · ${TREE300.length} áreas, ${nT} tópicos, ${nSub} subtópicos · +212 em 7 dias`,
    headline: `${met.name} recebeu ${met.grow} das 212 notas novas da semana, ${top1.grow} delas em ${top1.name}`,
  });
  html += fh.html;
  const x0 = 176,
    x1 = 960,
    headY = fh.y + 14,
    y0 = headY + 24;
  const footTop = S.y1 - 24 - 36;
  const y1 = footTop - 14;
  // subtopics open only in the area on your path (Memória e aprendizagem); there each topic names them in its row
  const openOnly = (nd, depth) => depth === 0 || (depth === 1 && TREE300.some((a) => a.path && a.children.includes(nd)));
  const ic = drawIcicle(board, TREE300, { x0, x1, y0, y1, shares: [0.25, 0.375, 0.375], openOnly });
  let svg = ic.svg + ruler(board, { x: 164, y0, y1, total: 3000, step: 250, labelStep: 500 });
  svg += svgText(board, { x: 164, top: headY, text: "notas", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "rul-h" });
  svg += columnHeads(board, ic.colX, [`Áreas · ${TREE300.length}`, `Tópicos · ${nT}`, ""], headY);
  html += `<svg width="1440" height="900" role="img" aria-label="Árvore com ${TREE300.length} áreas, ${nT} tópicos e ${nSub} subtópicos">${svg}</svg>`;
  // topics that share a line: in rolls, or named in their area's row; with the topics drawn as rows they make all 38
  const rolled =
    ic.cells.filter((c) => c.type === "roll" && c.depth === 1).reduce((a, c) => a + c.items.filter((q) => !q.direct).length, 0) +
    ic.cells.filter((c) => c.depth === 0 && c.inline).reduce((a, c) => a + c.inline.filter((q) => !q.direct).length, 0);
  const ownRows = ic.cells.filter((c) => c.depth === 1 && c.type === "cell").length;
  if (ownRows + rolled !== nT) board.errors.push(`topics drawn ${ownRows} + sharing a line ${rolled} ≠ ${nT}`);
  board.stats.rolled = rolled;
  const key = howToRead(board, {
    x: 128,
    top: footTop,
    w: 832,
    items: [
      { text: "Como ler", weight: 550, color: "--ink-2", gap: 12 },
      { text: "altura = notas · cor = parte nova em 7 dias:", gap: 10 },
      ...legendSteps(),
      { br: true, text: `${rolled} tópicos pequenos aparecem juntos, em ordem de tamanho · subtópicos só em ${area.name}, onde você estava (↵ abre outra área)` },
    ],
  });
  html += key.html;
  if (key.bottom > S.y1 - 12) board.errors.push("key leaves the sheet " + key.bottom);
  html += inspector300(board, { nT, nSub });
  // the headline's numbers come from the tree, and its topic is drawn as its own row
  if (met.grow !== Math.max(...TREE300.map((a) => a.grow))) board.errors.push("headline area is not the largest grower");
  if (!ic.cells.some((c) => c.type === "cell" && c.nd === top1)) board.errors.push("headline topic is not its own row: " + top1.name);
  return { board, ic, html: `<main class="frame" aria-label="Mapa › Árvore, ${TREE300.length} áreas, ${nT} tópicos e ${nSub} subtópicos">${html}</main>` };
}
function inspector300(board, { nT, nSub }) {
  const x = 1008,
    w = 400;
  let y = 120,
    h = "",
    svg = "";
  const T = (o) => (h += htmlText(board, { ...o, within: { x0: x - 1, y0: 100, x1: x + w + 0.5, y1: 892 } }));
  T({ x, top: y, text: "Árvore inteira", size: 12, lh: 16, weight: 550, caps: true, tracking: 0.06, color: "--ink-3", id: "ik" });
  y += 24;
  // the kicker's split, as numbers: "tópico" never counts areas or subtopics
  [
    ["3.000", "notas"],
    [String(nT), "tópicos"],
    [String(nSub), "subtópicos"],
    ["+212", "em 7 dias"],
  ].forEach(([nm, cap], i) => {
    const xx = x + [0, 92, 176, 288][i];
    T({ x: xx, top: y, text: nm, size: 20, lh: 27, weight: 550, id: "in" + i });
    T({ x: xx, top: y + 27, text: cap, size: 12, lh: 16, color: "--ink-3", id: "ic" + i });
  });
  y += 64;
  T({ x, top: y, text: "Avisos na árvore · 6", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "ah" });
  y += 24;
  const warns = [
    ["Prática de recuperação", "tópico em Memória e aprendizagem", "9 subtópicos"],
    ["Poesia romântica", "tópico em Literatura brasileira", "9 subtópicos"],
    ["Memória e aprendizagem", "área", "7 tópicos"],
    ["Modernismo", "tópico em Literatura brasileira", "7 subtópicos"],
    ["Licenças abertas", "tópico em Ciência aberta", "7 subtópicos"],
    ["Métodos bayesianos", "tópico em Métodos de pesquisa", "7 subtópicos"],
  ];
  for (const [t, p, c] of warns) {
    svg += glyph("g-warn", x, y + 3, 14, "--warning");
    T({ x: x + 22, top: y, text: t, size: 13, lh: 19.5, id: "w" + t });
    T({ x: x + w, top: y + 2, text: c + " · limite 6", size: 12, lh: 16, color: "--ink-2", anchor: "end", id: "wc" + t });
    T({ x: x + 22, top: y + 19.5, text: p, size: 12, lh: 16, color: "--ink-3", id: "wp" + t });
    y += 44;
  }
  y += 4;
  T({ x, top: y, text: "Ver as propostas na Caixa de entrada →", size: 13, lh: 19.5, color: "--accent", id: "al" });
  y += 40;
  h += `<div class="hair" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
  y += 16;
  T({ x, top: y, text: "Notas novas por área, 7 dias", size: 12, lh: 16, weight: 550, color: "--ink-2", id: "gh" });
  T({ x: x + w, top: y, text: "parte nova", size: 12, lh: 16, color: "--ink-3", anchor: "end", id: "gh2" });
  y += 24;
  const areas = [...TREE300].sort((a, b) => b.grow - a.grow);
  const max = areas[0].grow;
  for (const a of areas) {
    T({ x, top: y, text: a.name, size: 12, lh: 16, id: "ga" + a.name });
    const bw = (116 * a.grow) / max;
    svg += `<rect x="${x + 172}" y="${y + 4}" width="${r1(bw)}" height="8" rx="1" style="fill:var(--seq-4)"/>`;
    T({ x: x + 172 + bw + 6, top: y, text: "+" + a.grow, size: 12, lh: 16, weight: 550, id: "gv" + a.name });
    const st = stepOf(a.grow, a.notes);
    svg += `<rect x="${x + w - 51.5}" y="${y + 3.5}" width="13" height="9" rx="2" style="fill:var(--fill-${st});stroke:var(--thread)"/>`;
    board.add({ x0: x + w - 52, y0: y + 3, x1: x + w - 38, y1: y + 13 }, "mark", "gs" + a.name);
    board.add({ x0: x + 172, y0: y + 4, x1: x + 172 + bw, y1: y + 12 }, "mark", "gb" + a.name);
    T({ x: x + w, top: y, text: Math.round((100 * a.grow) / a.notes) + " %", size: 12, lh: 16, color: "--ink-2", anchor: "end", id: "gp" + a.name });
    y += 22;
  }
  if (y > 892) board.errors.push("inspector300 overflows " + y);
  return h + `<svg width="1440" height="900" aria-hidden="true">${svg}</svg>`;
}

export function buildShape() {
  const a = count(TREE30),
    b = count(TREE300);
  const f1 = frame30(),
    f2 = frame300();
  if (a !== 30) f1.board.errors.push("TREE30 has " + a + " nodes");
  if (b !== 300) f2.board.errors.push("TREE300 has " + b + " nodes");
  const sum = (t) => t.reduce((x, n) => x + n.notes, 0);
  const gsum = (t) => t.reduce((x, n) => x + n.grow, 0);
  const check = (t, name, board) =>
    t.forEach((n) => {
      if (n.children.length && sum(n.children) !== n.notes)
        board.errors.push(`${name}: ${n.name} children sum ${sum(n.children)} ≠ ${n.notes}`);
      if (n.children.length && gsum(n.children) !== n.grow)
        board.errors.push(`${name}: ${n.name} children growth ${gsum(n.children)} ≠ ${n.grow}`);
      check(n.children, name, board);
    });
  check(TREE30, "30", f1.board);
  check(TREE300, "300", f2.board);
  if (sum(TREE30) !== 412) f1.board.errors.push("TREE30 notes " + sum(TREE30));
  if (sum(TREE300) !== 3000) f2.board.errors.push("TREE300 notes " + sum(TREE300));
  if (gsum(TREE30) !== 25) f1.board.errors.push("growth 30 = " + gsum(TREE30));
  if (gsum(TREE300) !== 212) f2.board.errors.push("growth 300 = " + gsum(TREE300));
  // the areas' growth printed on the drawing sums to the kicker's
  for (const [f, tot] of [[f1, 25], [f2, 212]]) {
    const got = f.ic.cells.filter((c) => c.depth === 0).reduce((x, c) => x + c.printed, 0);
    if (got !== tot) f.board.errors.push(`areas print +${got}, the kicker says +${tot}`);
  }
  if (process.env.DEBUG_SHAPE)
    for (const f of [f1, f2])
      for (const c of f.ic.cells)
        console.log(f.board.name, c.depth, c.type, r1(c.h), "step", c.step, c.nd?.name ?? c.items.map((q) => q.name).join("|"), c.inline ? "INLINE " + c.inline.length : "", c.printed ? "+" + c.printed : "");
  return { frames: [f1, f2] };
}
