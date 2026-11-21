// Shared shell for the final mockups: tokens (dark default, light under data-theme="light"), embedded fonts,
// glyph symbols (paths of apps/desktop/src/renderer/components/ui/glyphs.tsx), rail, top bar, Map header.
import { fontData, htmlText, textWidth, esc, r1 } from "./gen-lib.mjs";

export const tokens = {
  dark: {
    "--canvas": "#10151d",
    "--raised": "#171e28",
    "--soft": "#202b39",
    "--hover": "#283548",
    "--selected": "#19333d",
    "--ink-1": "#e4eaf2",
    "--ink-2": "#b6c3d3",
    "--ink-3": "#9daabd",
    "--line": "#7a899f",
    "--rule": "#2a3544",
    "--thread": "#34425a",
    "--accent": "#65d6e8",
    "--on-solid": "#0e2530",
    "--k-sup": "#4fd0a0",
    "--k-con": "#ff8c72",
    "--k-ext": "#6aa3f5",
    "--k-dep": "#ebcd68",
    "--k-exa": "#f4b9ee",
    "--k-rel": "#9daabd",
    "--seq-1": "#1c3f47",
    "--seq-2": "#185a66",
    "--seq-3": "#0f7e8c",
    "--seq-4": "#22a7b8",
    "--seq-5": "#65d6e8",
    "--loss-1": "#b4744a",
    "--loss-2": "#f2a066",
    "--land-1": "#6a4335",
    "--land-2": "#265451",
    "--land-3": "#51476c",
    "--land-4": "#463a1c",
    "--land-5": "#13414b",
    "--land-6": "#373d37",
    // round 3: dial bands (alta, média) and the Árvore cells (no growth, then two steps of the cyan ramp)
    "--band-1": "#283548",
    "--band-2": "#202b39",
    "--fill-0": "#1d2632",
    "--flow-stay": "#283548",
    // round 4: dial leaders at 13-40 neighbours (>= 2:1 on every band they cross)
    "--leader": "#56647a",
    // round 4: a teal-tinted grey for "under 15 %", so the loud step is the one into --fill-2 (15 % or more)
    "--fill-1": "#193233",
    "--fill-2": "#01555d",
    "--warning": "#e8b05a",
    "--danger": "#f58b84",
    "--success": "#5fd08f",
    "--info": "#7db4ee",
    "--o-source": "#8bb4f2",
    "--o-note": "#a5c862",
    "--o-topic": "#e2b25e",
    "--shadow-pop": "0 0 0 1px #34425a, 0 16px 40px -8px rgba(0,0,0,.7)",
  },
  light: {
    "--canvas": "#f5f7f9",
    "--raised": "#ffffff",
    "--soft": "#eef2f6",
    "--hover": "#e8edf3",
    "--selected": "#e1f1f4",
    "--ink-1": "#263140",
    "--ink-2": "#4a5668",
    "--ink-3": "#5a6577",
    "--line": "#78859a",
    "--rule": "#e3e8ee",
    "--thread": "#cfd7e1",
    "--accent": "#07707f",
    "--on-solid": "#ffffff",
    "--k-sup": "#117950",
    "--k-con": "#9a1f29",
    "--k-ext": "#2b5ac3",
    "--k-dep": "#945e02",
    "--k-exa": "#6a3378",
    "--k-rel": "#5a6577",
    "--seq-1": "#cdeaf0",
    "--seq-2": "#8ccad6",
    "--seq-3": "#3fa0b1",
    "--seq-4": "#178495",
    "--seq-5": "#07707f",
    "--loss-1": "#c07a49",
    "--loss-2": "#9a5317",
    "--land-1": "#e9baa9",
    "--land-2": "#9ecdc9",
    "--land-3": "#c7bfea",
    "--land-4": "#f0debb",
    "--land-5": "#bae8f3",
    "--land-6": "#dae2db",
    "--band-1": "#e3e8ee",
    "--band-2": "#eef2f6",
    "--fill-0": "#eef2f6",
    "--flow-stay": "#cfd7e1",
    "--leader": "#95a1b2",
    "--fill-1": "#bfe6ef",
    "--fill-2": "#7fcbdb",
    "--warning": "#8a4b00",
    "--danger": "#b3261e",
    "--success": "#1a7345",
    "--info": "#2a5f9e",
    "--o-source": "#2f5fb3",
    "--o-note": "#527017",
    "--o-topic": "#7a6200",
    "--shadow-pop": "0 0 0 1px rgba(38,49,64,.08), 0 16px 40px -8px rgba(38,49,64,.24)",
  },
};
const vars = (o) =>
  Object.entries(o)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");

export function page(title, frames) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1440">
<title>${esc(title)}</title>
<style>
@font-face{font-family:"Inter Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${fontData.inter}) format("woff2")}
@font-face{font-family:"Source Serif 4 Variable";font-style:normal;font-weight:200 900;src:url(data:font/woff2;base64,${fontData.serif}) format("woff2")}
:root{${vars(tokens.dark)};--font-ui:"Inter Variable",Inter,ui-sans-serif,system-ui,sans-serif;--font-read:"Source Serif 4 Variable","Source Serif 4",Georgia,serif;color-scheme:dark}
:root[data-theme="light"]{${vars(tokens.light)};color-scheme:light}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:var(--canvas)}
body{font-family:var(--font-ui);color:var(--ink-1);-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
.frame{position:relative;width:1440px;height:900px;overflow:hidden;background:var(--canvas)}
.frame+.frame{border-top:8px solid var(--rule)}
.t{position:absolute;white-space:nowrap}
.abs{position:absolute}
.box{position:absolute;border-radius:8px}
.sheet{position:absolute;background:var(--raised);border:1px solid var(--rule);border-radius:8px}
.rail{position:absolute;left:0;top:0;width:72px;height:900px;border-right:1px solid var(--rule);background:var(--canvas)}
.rail .it{position:absolute;left:8px;width:56px;height:52px;border-radius:6px;color:var(--ink-2)}
.rail .it svg{position:absolute;left:18px;top:8px}
.rail .it.on{background:var(--selected);color:var(--accent)}
.rail .it.on::before{content:"";position:absolute;left:-8px;top:8px;width:2px;height:36px;background:var(--accent)}
.topbar{position:absolute;left:72px;top:0;width:1368px;height:48px;border-bottom:1px solid var(--rule)}
.omni{position:absolute;border:1px solid var(--rule);border-radius:6px;background:var(--canvas)}
.kbd{position:absolute;height:20px;border-radius:4px;background:var(--soft);border-bottom:1px solid var(--line)}
.btn{position:absolute;height:32px;border-radius:6px;border:1px solid var(--line);background:var(--raised)}
.btn.quiet{border-color:transparent;background:transparent}
.btn.primary{background:var(--accent);border-color:var(--accent)}
.seg{position:absolute;height:32px;border-radius:8px;background:var(--soft)}
.seg .on{position:absolute;top:2px;height:28px;border-radius:6px;background:var(--raised);box-shadow:0 0 0 1px var(--line)}
.pill{position:absolute;height:28px;border-radius:14px;border:1px solid var(--rule)}
.hair{position:absolute;height:1px;background:var(--rule)}
.vhair{position:absolute;width:1px;background:var(--rule)}
.band{position:absolute;background:var(--selected);border-radius:8px}
svg{position:absolute;left:0;top:0;overflow:visible}
.selrow{position:absolute;background:var(--selected);border-radius:4px}
.selbar{position:absolute;width:2px;background:var(--accent);border-radius:1px}
</style>
</head>
<body>
${symbols()}
${frames.join("\n")}
</body>
</html>
`;
}

function symbols() {
  const s = (id, inner) =>
    `<symbol id="${id}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner}</symbol>`;
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
${s("g-sup", '<circle cx="8" cy="8" r="6"/><path d="M8 5v6M5 8h6"/>')}
${s("g-con", '<path d="M1.5 8H6M4 5.5 6.5 8 4 10.5M14.5 8H10M12 5.5 9.5 8 12 10.5"/>')}
${s("g-ext", '<path d="M2.5 4v8M2.5 8h10M10 5.5l2.5 2.5-2.5 2.5"/>')}
${s("g-dep", '<rect x="1.5" y="5.25" width="7.5" height="5.5" rx="2.75"/><rect x="7" y="5.25" width="7.5" height="5.5" rx="2.75"/>')}
${s("g-exa", '<rect x="2" y="2" width="12" height="12" rx="2"/><circle cx="8" cy="8" r="2"/>')}
${s("g-rel", '<circle cx="4" cy="12" r="1.75"/><circle cx="12" cy="4" r="1.75"/><path d="M5.25 10.75l5.5-5.5"/>')}
${s("g-note", '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>')}
${s("g-topic", '<rect x="5.75" y="2" width="4.5" height="3.25" rx=".75"/><rect x="1.75" y="10.75" width="4.5" height="3.25" rx=".75"/><rect x="9.75" y="10.75" width="4.5" height="3.25" rx=".75"/><path d="M8 5.25V8M4 10.75V8h8v2.75"/>')}
${s("g-source", '<path d="M8 4.5C6.5 3.5 4.5 3 2.5 3v9.5c2 0 4 .5 5.5 1.5 1.5-1 3.5-1.5 5.5-1.5V3c-2 0-4 .5-5.5 1.5z"/><path d="M8 4.5V14"/>')}
${s("g-pencil", '<path d="M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12z"/><path d="M9.5 4l2.5 2.5"/>')}
<symbol id="g-warn" viewBox="0 0 16 16"><path d="M8 1.8 15 14H1z" fill="currentColor"/><path d="M8 6.2v3.6M8 11.6v.4" stroke="var(--raised)" stroke-width="1.6" stroke-linecap="round"/></symbol>
<symbol id="g-check" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M5 8.2l2 2 4-4.4" fill="none" stroke="var(--raised)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--raised)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--line);stroke-width:1.5"/></pattern>
<pattern id="hatch4" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" style="fill:var(--raised)"/><line x1="0" y1="0" x2="0" y2="4" style="stroke:var(--ink-3);stroke-width:1.5"/></pattern>
</defs></svg>`;
}
export const kindKeys = ["sup", "ext", "exa", "dep", "rel", "con"];
export const kindVar = (k) => `--k-${k}`;
export function glyph(id, x, y, size, colorVar) {
  return `<use href="#${id}" x="${r1(x)}" y="${r1(y)}" width="${size}" height="${size}" style="color:var(${colorVar})"/>`;
}

const icons = {
  home: '<path d="M3 9l7-6 7 6v8H3z" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  explore:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M13 7l-2 4-4 2 2-4z" fill="currentColor"/>',
  library: '<path d="M4 3v14M8 3v14M12 4l4 13" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  inbox: '<path d="M3 11h4l1 3h4l1-3h4M3 11l2-7h10l2 7v5H3z" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  map: '<path d="M3 5l4-2 6 2 4-2v12l-4 2-6-2-4 2z M7 3v12M13 5v12" fill="none" stroke="currentColor" stroke-width="1.5"/>',
};
export function rail(board, on) {
  const items = [
    ["home", "Início"],
    ["explore", "Explorar"],
    ["library", "Biblioteca"],
    ["inbox", "Entrada"],
    ["map", "Mapa"],
  ];
  let h = `<nav class="rail" aria-label="Destinos">`;
  h += htmlText(board, {
    x: 36,
    top: 8,
    text: "M",
    size: 24,
    lh: 32,
    family: "serif",
    weight: 550,
    color: "--accent",
    anchor: "middle",
    id: "brand",
  });
  items.forEach(([k, label], i) => {
    const top = 56 + i * 60;
    h += `<div class="it${k === on ? " on" : ""}" style="top:${top}px"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style="position:absolute;left:18px;top:8px">${icons[k]}</svg></div>`;
    h += htmlText(board, {
      x: 36,
      top: top + 32,
      text: label,
      size: 12,
      lh: 16,
      anchor: "middle",
      color: k === on ? "--accent" : "--ink-2",
      id: "rail-" + k,
    });
  });
  return h + "</nav>";
}
export function topbar(board, { name, pill = "Tudo em dia", pillState = "ok" }) {
  let h = `<header class="topbar"></header>`;
  h += htmlText(board, { x: 96, top: 12, text: name, size: 14, lh: 24, weight: 550, id: "tb-name" });
  h += `<div class="omni" style="left:296px;top:8px;width:480px;height:32px"></div>`;
  h += `<svg width="1440" height="48" aria-hidden="true"><circle cx="314" cy="24" r="5" style="fill:none;stroke:var(--ink-3);stroke-width:1.5"/></svg>`;
  h += htmlText(board, {
    x: 330,
    top: 14,
    text: "Buscar, abrir ou perguntar…",
    size: 13,
    lh: 20,
    color: "--ink-3",
    id: "tb-omni",
  });
  h += `<div class="kbd" style="left:738px;top:14px;width:30px"></div>`;
  h += htmlText(board, {
    x: 753,
    top: 16,
    text: "⌘K",
    size: 12,
    lh: 16,
    color: "--ink-2",
    anchor: "middle",
    id: "tb-k",
    kind: "free",
  });
  const addW = 124,
    addX = 1416 - addW;
  h += `<div class="btn" style="left:${addX}px;top:8px;width:${addW}px"></div><div class="vhair" style="left:${addX + 96}px;top:14px;height:20px"></div>`;
  h += htmlText(board, { x: addX + 12, top: 14, text: "+ Adicionar", size: 13, lh: 20, id: "tb-add" });
  h += `<svg width="1440" height="48" aria-hidden="true"><path d="M${addX + 106} 22l4 4 4-4" style="fill:none;stroke:var(--ink-2);stroke-width:1.5"/></svg>`;
  const pw = textWidth(pill, 13) + 40,
    px = addX - 16 - pw;
  h += `<div class="pill" style="left:${r1(px)}px;top:10px;width:${r1(pw)}px"></div>`;
  h += `<svg width="1440" height="48" aria-hidden="true"><circle cx="${r1(px + 16)}" cy="24" r="5" style="fill:var(${pillState === "ok" ? "--success" : "--warning"})"/></svg>`;
  h += htmlText(board, { x: px + 28, top: 14, text: pill, size: 13, lh: 20, color: "--ink-2", id: "tb-pill" });
  return h;
}
// Map header: title, lens tabs, optional scope control and chart|table switch.
export function mapHeader(
  board,
  { lens, tabs = ["Árvore", "Ramo", "Grafo"], scope = null, switchOn = "Gráfico e tabela" },
) {
  let h = htmlText(board, {
    x: 104,
    top: 66,
    text: "Mapa",
    size: 20,
    lh: 27,
    family: "serif",
    weight: 550,
    id: "mh-title",
  });
  let x = 104 + textWidth("Mapa", 20, { family: "serif", weight: 550 }) + 24;
  const widths = tabs.map((t) => textWidth(t, 13, { weight: 550 }) + 24);
  const segW = widths.reduce((a, b) => a + b, 0) + 4 + (tabs.length - 1) * 2;
  h += `<div class="seg" style="left:${r1(x)}px;top:64px;width:${r1(segW)}px">`;
  let tx = 2;
  tabs.forEach((t, i) => {
    if (t === lens) h += `<div class="on" style="left:${r1(tx)}px;width:${r1(widths[i])}px"></div>`;
    tx += widths[i] + 2;
  });
  h += `</div>`;
  tx = x + 2;
  tabs.forEach((t, i) => {
    h += htmlText(board, {
      x: tx + widths[i] / 2,
      top: 70,
      text: t,
      size: 13,
      lh: 20,
      weight: t === lens ? 550 : 400,
      color: t === lens ? "--ink-1" : "--ink-2",
      anchor: "middle",
      id: "tab-" + t,
    });
    tx += widths[i] + 2;
  });
  x += segW + 16;
  if (scope) {
    const sw = textWidth(scope, 13) + 40;
    h += `<div class="btn" style="left:${r1(x)}px;top:64px;width:${r1(sw)}px"></div>`;
    h += htmlText(board, { x: x + 12, top: 70, text: scope, size: 13, lh: 20, id: "scope" });
    h += `<svg width="1440" height="120" aria-hidden="true"><path d="M${r1(x + sw - 20)} 78l4 4 4-4" style="fill:none;stroke:var(--ink-2);stroke-width:1.5"/></svg>`;
  }
  const opts = ["Gráfico e tabela", "Só tabela"];
  const ow = opts.map((t) => textWidth(t, 13, { weight: 550 }) + 24);
  const sw2 = ow[0] + ow[1] + 6,
    sx = 1408 - sw2;
  h += `<div class="seg" style="left:${r1(sx)}px;top:64px;width:${r1(sw2)}px"><div class="on" style="left:2px;width:${r1(ow[0])}px"></div></div>`;
  h += htmlText(board, {
    x: sx + 2 + ow[0] / 2,
    top: 70,
    text: opts[0],
    size: 13,
    lh: 20,
    weight: 550,
    anchor: "middle",
    id: "sw-a",
  });
  h += htmlText(board, {
    x: sx + 4 + ow[0] + ow[1] / 2,
    top: 70,
    text: opts[1],
    size: 13,
    lh: 20,
    color: "--ink-2",
    anchor: "middle",
    id: "sw-b",
  });
  return h;
}
// Zoom-out band of the F5 record (§7.5).
export function zoomBand(board, { y, html, plain, button }) {
  let h = `<div class="band" style="left:104px;top:${y}px;width:1304px;height:40px"></div>`;
  h += htmlText(board, { x: 120, top: y + 10, text: plain, html, size: 13, lh: 20, id: "band" });
  const bw = textWidth(button, 13) + 24;
  h += `<div class="btn" style="left:${r1(1400 - bw)}px;top:${y + 4}px;width:${r1(bw)}px"></div>`;
  h += htmlText(board, {
    x: 1400 - bw / 2,
    top: y + 10,
    text: button,
    size: 13,
    lh: 20,
    anchor: "middle",
    id: "band-btn",
  });
  return h;
}
// Figure header inside a sheet: kicker, headline (serif 20, ≤2 lines), standfirst (14, ≤2 lines). Returns {html, y}.
import { wrap } from "./gen-lib.mjs";
export function figHeader(board, { x, y, w, kicker, headline, standfirst, standColor = "--ink-2" }) {
  let h = htmlText(board, {
    x,
    top: y,
    text: kicker,
    size: 12,
    lh: 16,
    weight: 550,
    caps: true,
    tracking: 0.06,
    color: "--ink-3",
    id: "kicker",
  });
  y += 16 + 8;
  const hl = wrap(headline, w, 20, { family: "serif", weight: 550 }, 2);
  if (hl.cut) board.errors.push("headline cut: " + headline);
  hl.lines.forEach((ln, i) => {
    h += htmlText(board, {
      x,
      top: y + i * 27,
      text: ln,
      size: 20,
      lh: 27,
      family: "serif",
      weight: 550,
      id: "headline-" + i,
    });
  });
  y += hl.lines.length * 27 + 4;
  if (standfirst) {
    const sf = wrap(standfirst, w, 14, {}, 2);
    if (sf.cut) board.errors.push("standfirst cut: " + standfirst);
    sf.lines.forEach((ln, i) => {
      h += htmlText(board, { x, top: y + i * 21, text: ln, size: 14, lh: 21, color: standColor, id: "stand-" + i });
    });
    y += sf.lines.length * 21;
  }
  return { html: h, y };
}
export function button(board, { x, y, text, kind = "secondary", id = text, kbd = null }) {
  const w = textWidth(text, 13, { weight: kind === "primary" ? 550 : 400 }) + 24 + (kbd ? textWidth(kbd, 12) + 16 : 0);
  const cls = kind === "primary" ? "btn primary" : kind === "quiet" ? "btn quiet" : "btn";
  let h = `<div class="${cls}" style="left:${r1(x)}px;top:${y}px;width:${r1(w)}px"></div>`;
  h += htmlText(board, {
    x: x + 12,
    top: y + 6,
    text,
    size: 13,
    lh: 20,
    weight: kind === "primary" ? 550 : 400,
    color: kind === "primary" ? "--on-solid" : kind === "quiet" ? "--ink-2" : "--ink-1",
    id,
  });
  if (kbd) {
    const kx = x + 12 + textWidth(text, 13, { weight: kind === "primary" ? 550 : 400 }) + 8,
      kw = textWidth(kbd, 12) + 10;
    h += `<div class="abs" style="left:${r1(kx)}px;top:${y + 6}px;width:${r1(kw)}px;height:20px;border-radius:4px;border:1px solid var(${kind === "primary" ? "--on-solid" : "--line"})"></div>`;
    h += htmlText(board, {
      x: kx + kw / 2,
      top: y + 8,
      text: kbd,
      size: 12,
      lh: 16,
      anchor: "middle",
      color: kind === "primary" ? "--on-solid" : "--ink-2",
      id: id + "-kbd",
      kind: "free",
    });
  }
  return { html: h, w };
}
