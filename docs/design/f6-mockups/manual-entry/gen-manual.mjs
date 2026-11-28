// T237 (D47) mock pages: the book's page as a workbench, a part's page line, the part composer, Add's "Continuar",
// "Planejar pelo sumário", "Colar vários capítulos", the container entry and editing in place on the Source page.
// Built on the accepted import set (.cache/f6/design/import/final/): its shell (gen-shell.mjs, copied and extended
// here) and its helpers (copied below from gen-pagina.mjs with the same names and markup: btn, foot, st, next,
// modeChip, keysInfo, kindChip, disc, tools, sheet, the catalogue rows, the edit footer, the conflict strip, the
// confirm dialog), so a component that exists there looks the same here.
// Run:  node gen-manual.mjs                      final pages
//       DEBUG_OVERFLOW=1 node gen-manual.mjs     the same pages with clipped text outlined in red (never the last render)
// Writes only mock-<nn>-<frame>.<pt|en>.html into this folder.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeShell, page, ic } from "./gen-shell.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const DEBUG = process.env.DEBUG_OVERFLOW === "1";

function isbn13(body12) {
  const d = body12.replace(/\D/g, "").split("").map(Number);
  return (10 - (d.reduce((a, x, i) => a + x * (i % 2 ? 3 : 1), 0) % 10)) % 10;
}
const ISBN_H = "978-85-8057-645-" + isbn13("978858057645");
const ISBN_HEN = "978-0-553-38016-" + isbn13("978055338016");
const ISBN_R = "978-85-359-2798-" + isbn13("978853592798");
const ISBN_REN = "978-0-268-02606-" + isbn13("978026802606");
const DOI = "10.1111/j.1745-6916.2006.00012.x";

// ---------- T237 CSS (added to the shell's CSS; every token is the shell's) ----------
const X = `
/* the Source page (SourcePanelView.tsx: h1, meta line, strip slot, SourceTabRow) */
.h1row{display:flex;align-items:flex-start;gap:10px}
.h1row .title{flex:1;min-width:0}
.h1row>.b{margin-top:6px}
.b.quiet.dis{background:transparent;border-color:transparent;color:var(--text-tertiary)}
.keyline{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--text-tertiary);margin-top:6px}
.keyline .k{margin-left:8px}.keyline .k:first-child{margin-left:0}
.tabs{display:flex;gap:14px;border-bottom:1px solid var(--border-subtle);margin-top:16px;white-space:nowrap}
.tabs>span{display:inline-flex;align-items:baseline;gap:6px;padding:8px 4px;margin-bottom:-1px;border-bottom:2px solid transparent;font-size:14px;font-weight:500;color:var(--text-secondary)}
.tabs>span:first-child{margin-left:-4px}
.tabs>span.on{border-bottom-color:var(--accent);color:var(--accent);font-weight:600}
.tabs>span i{font-style:normal;font-size:12px;font-weight:400;color:var(--text-tertiary);font-variant-numeric:tabular-nums}
.tabs>span.on i{color:var(--accent)}
.partline{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);margin-bottom:10px;min-height:28px;white-space:nowrap}
.partnext{display:none;align-items:center;gap:10px;font-size:13px;color:var(--text-secondary);margin:10px 0 0;white-space:nowrap}
.gen{color:var(--text-tertiary);font-weight:400}
.col.ins{bottom:12px}
.partnext b{color:var(--text-primary);font-weight:600;font-variant-numeric:tabular-nums}
@media (max-width:1100px){.partnext{display:flex}}
.bcard{display:grid;grid-template-columns:56px minmax(0,1fr);gap:12px;align-items:start}
.bcard .bt{font:550 15px/20px var(--font-family-reading);color:var(--text-primary)}
.bcard .ba{font-size:12px;line-height:16px;color:var(--text-tertiary);margin-top:4px}
.bprog{font-size:13px;color:var(--text-secondary);margin:18px 0 6px}
.bprog b{color:var(--text-primary);font-weight:600;font-variant-numeric:tabular-nums}
.segbar.sm{gap:2px;margin-bottom:14px}.segbar.sm i{height:6px}
.cprev h2{font:600 19px/26px var(--font-family-reading)}
.title.idn{font:500 22px/32px var(--font-family-ui);font-variant-numeric:tabular-nums;letter-spacing:0}
.was{font-size:12px;color:var(--text-tertiary);white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.srow.chk{height:auto;min-height:64px;align-items:start;padding-top:8px;padding-bottom:8px;background:var(--surface-soft)}
.srow.chk .tw{padding-top:6px}
.srow .numin{width:40px;height:28px;font-size:13px;line-height:26px}
.numin.ph{color:var(--text-tertiary);font:400 12px/26px var(--font-family-ui)}
.fixacts{display:flex;gap:2px;margin:4px 0 0 -10px}.fixacts .b{font-family:var(--font-family-ui)}
.partline .nav{margin-left:auto;display:flex;gap:6px;position:relative}
.partline .tipbox{top:34px;left:auto;right:0;flex-direction:column;gap:2px}
.slot{margin-top:12px}
.tabbar{display:flex;align-items:center;gap:10px;margin:16px 0 14px;min-height:32px}
.tabbar .why{font-size:12px;color:var(--text-tertiary);display:flex;gap:6px;align-items:center}
.saved{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--state-success)}
/* the workbench: the progress line, the parts list, planned rows */
.wbhead{display:flex;align-items:center;gap:14px;margin:16px 0 12px}
.wbhead .cnt{font-size:13px;color:var(--text-secondary);white-space:nowrap}
.wbhead .cnt b{color:var(--text-primary);font-weight:600;font-variant-numeric:tabular-nums}
.segbar{display:flex;gap:3px;flex:1;min-width:0}
.segbar i{flex:1;height:8px;border-radius:2px;background:var(--object-source)}
.segbar i.r{background:repeating-linear-gradient(135deg,var(--object-source) 0 2px,transparent 2px 5px);box-shadow:inset 0 0 0 1px var(--object-source)}
.segbar i.p{background:transparent;box-shadow:inset 0 0 0 1px var(--border-strong)}
.wbplan{display:none;font-size:13px;color:var(--text-secondary);gap:8px;align-items:center;margin:-4px 0 12px}
@media (max-width:1100px){.wbplan{display:flex}}
.plist{border-top:1px solid var(--border-subtle)}
.prow{display:grid;grid-template-columns:24px minmax(0,1fr) 72px 140px 16px;align-items:center;column-gap:10px;min-height:40px;padding:4px 8px;border-bottom:1px solid var(--border-subtle);font-size:13px}
.prow .num{font:550 14px/20px var(--font-family-reading);color:var(--text-tertiary);text-align:right;font-variant-numeric:tabular-nums}
.prow .nm{min-width:0;display:flex;align-items:center;gap:8px}
.prow .nm .tt{font:400 15px/20px var(--font-family-reading);color:var(--text-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.prow .pg{font-size:12px;color:var(--text-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}
.prow .stt{display:flex;align-items:center;gap:6px;white-space:nowrap;color:var(--text-secondary);font-size:12px}
.prow .stt .nn{color:var(--text-tertiary)}
.prow .stt .wr{margin-left:auto;font-size:13px;color:var(--text-tertiary)}
.prow .stt .up{color:var(--text-primary);font-weight:550}
.prow.nx .stt .wr{color:var(--accent);font-weight:550}
.prow .go{color:var(--text-tertiary);display:flex}
.prow.pl{border-bottom-style:dashed}
.prow.pl .tt{font-style:italic;color:var(--text-secondary)}
.prow.pl .num{font-weight:400;font-style:italic;color:var(--text-tertiary)}
.prow.focus{box-shadow:inset 0 0 0 2px var(--accent);border-radius:6px}
.prow .ic{color:var(--text-tertiary);display:flex;justify-content:flex-end}
.prow.warn{background:var(--state-warning-soft);box-shadow:inset 2px 0 0 var(--state-warning)}
:root:not([data-theme="light"]) .prow.warn{background:color-mix(in srgb,var(--state-warning-soft) 55%,var(--surface-raised));box-shadow:inset 2px 0 0 var(--state-warning)}
.sd{width:8px;height:8px;border-radius:4px;flex:none}
.sd.ok{background:var(--state-success)}
.sd.nd{background:var(--state-warning)}
.sd.st{border:1.5px solid var(--text-tertiary)}
.prow .spin,.srow .spin{width:10px;height:10px;border-width:1.5px}
.prow.ord{grid-template-columns:44px minmax(0,1fr) 72px 76px 0}
.prow.ord .nm{flex-direction:column;align-items:flex-start;gap:0}
.prow.ord .was .b{margin-left:4px}
.numin{width:40px;height:28px;border:1px solid var(--border-strong);border-radius:6px;font:550 14px/26px var(--font-family-reading);text-align:center;color:var(--text-primary);justify-self:end;background:var(--surface-raised)}
.numin.chgd{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.below{display:flex;gap:8px;align-items:center;margin-top:12px}
/* the book's margin at 1440 (the page grid's 264 margin; hidden at 960, where the plan line shows above the list) */
.mf{display:grid;grid-template-columns:72px minmax(0,1fr);gap:7px 12px;font-size:13px;line-height:18px}
.mf .k2{color:var(--text-tertiary)}
.mf .vv{color:var(--text-primary);overflow-wrap:anywhere}
.mplan{font-size:13px;color:var(--text-secondary);line-height:20px}
.mplan b{color:var(--text-primary);font-weight:550}
/* the empty book */
.wbempty{border:1px dashed var(--border-strong);border-radius:10px;padding:22px 24px;margin-top:18px}
.wbempty h2{font:550 19px/26px var(--font-family-reading);color:var(--text-primary)}
.wbempty p{font-size:13px;color:var(--text-secondary);margin-top:6px}
.wbempty .acts{display:flex;gap:8px;margin-top:16px;flex-wrap:wrap}
.wbempty .alt{display:flex;gap:2px;align-items:center;margin:10px 0 0 -10px;flex-wrap:nowrap}
/* the Details tab: the import set's label-left rows (9a), in reading and in editing */
.props.fw{grid-template-columns:140px minmax(0,1fr);gap:8px 12px}
.props .v.rd{border-color:transparent;background:transparent}
.props .fv{min-width:0}
.dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 24px}
.dl dt{font-size:12px;color:var(--text-tertiary)}
.dl dd{font-size:14px;margin-top:2px;color:var(--text-primary)}
.fgrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 16px;font-size:13px}
.fgrid .full{grid-column:1/-1}
.fgrid label{display:flex;align-items:center;gap:6px;font-size:12px;line-height:16px;color:var(--text-tertiary);margin-bottom:4px}
.fgrid .v{min-height:32px;border:1px solid var(--border-strong);border-radius:6px;padding:5px 9px;line-height:20px;color:var(--text-primary);display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap;background:transparent}
.fgrid .v .tx{overflow:hidden;text-overflow:ellipsis}
.fgrid .v.empty{color:var(--text-tertiary)}
.fgrid .v.focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.fgrid .v.rev,.props .v.rev{border-color:var(--state-warning);box-shadow:0 0 0 1px var(--state-warning)}
.fgrid .v.ta{align-items:flex-start;min-height:52px;white-space:normal}
.fgrid .v.serif{font:550 17px/24px var(--font-family-reading)}
.also{font-size:12px;color:var(--state-warning);margin-top:4px}
.ftitle{display:flex;align-items:center;gap:10px;margin:16px 0 14px}
.ftitle b{font-size:14px;font-weight:600}
.ftitle .sp{flex:1}
/* change list from the catalogue (sheet) */
.chg-row{display:grid;grid-template-columns:16px minmax(0,1fr);gap:10px;padding:10px 0;border-bottom:1px solid var(--border-subtle);font-size:13px;line-height:18px}
.chg-row .f{color:var(--text-secondary);display:flex;gap:6px;align-items:center}
.chg-row .from{color:var(--text-tertiary);text-decoration:line-through;text-decoration-color:var(--border-strong)}
.chg-row .to{color:var(--text-primary);font-weight:550}
/* after a text save: the strip and its quiet line (in the page's strip slot, under the meta line) */
.after{border-radius:8px;padding:12px 14px;background:var(--state-info-soft);box-shadow:inset 2px 0 0 var(--state-info);font-size:13px;line-height:19px}
.after .h{display:flex;gap:8px;align-items:flex-start;color:var(--text-primary)}
.after .h svg{margin-top:2px}
.after .row{display:flex;gap:8px;align-items:center;margin:10px 0 0 24px}
.after .desc{margin:6px 0 0 24px;color:var(--text-secondary);font-size:12px;line-height:17px}
.line.top{align-items:flex-start}
.line.top>svg{margin-top:2px}
.line .tx2{flex:1;min-width:0}
/* a transient status line, the palette */
.toast{position:absolute;z-index:7;left:50%;transform:translateX(-50%);bottom:28px;background:var(--surface-raised);box-shadow:var(--shadow-pop);border-radius:8px;padding:10px 14px;display:flex;gap:10px;align-items:center;font-size:13px;white-space:nowrap;color:var(--text-primary)}
.toast svg{color:var(--state-info)}
.pal{position:absolute;z-index:8;left:50%;top:64px;transform:translateX(-50%);width:600px;max-width:calc(100% - 32px)}
.scrim{position:absolute;inset:0;background:var(--scrim);z-index:7}
/* the pasted-text line (plan, several chapters) */
.pasted{display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;border:1px solid var(--border-subtle);border-radius:8px;font-size:13px;color:var(--text-secondary);white-space:nowrap;margin-top:16px}
.pasted b{color:var(--text-primary);font-weight:550}
.pasted .sp{flex:1}
.raw{font-size:12px;color:var(--text-tertiary);font-family:var(--font-family-ui);overflow:hidden;text-overflow:ellipsis}
.hl{background:var(--surface-selected);box-shadow:0 0 0 1px var(--accent);border-radius:2px}
.tag.ok{color:var(--state-success);border-color:var(--state-success)}
.inh{display:flex;align-items:center;gap:8px;margin:2px 0 10px}
.inh .lnk{margin-left:auto;font-size:13px}
`;

for (const L of ["pt", "en"]) {
  const { t, frame, panelHead } = makeShell(L);
  // the renderer caps a capture at 6000 px, so a page holds at most 6 frames; the rest go to "<name>-2"
  const write = (name, title, frames) => {
    writeFileSync(join(here, `${name}.${L}.html`), page(L, title, frames.slice(0, 6).join("\n"), X, DEBUG));
    if (frames.length > 6) writeFileSync(join(here, `${name}-2.${L}.html`), page(L, `${title} (2)`, frames.slice(6).join("\n"), X, DEBUG));
  };
  // ---------- helpers copied from the import set (gen-pagina.mjs), unchanged ----------
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const sep = `<span class="sep">·</span>`;
  const K = (k) => `<span class="k">${k}</span>`;
  const btn = (text, { kind = "", k = null, cls = "", icon = null, aria = "", after = null } = {}) =>
    `<span class="b ${kind} ${cls}"${aria ? ` aria-label="${aria}"` : ""}>${icon ? ic(icon) : ""}${text}${after ? ic(after) : ""}${k ? K(k) : ""}</span>`;
  const st = (ev, rt = "") => `<span class="ev">${ev}</span><span class="sp"></span><span class="rt">${rt}</span>`;
  const foot = ({ status = "", strip = "", left = "", right = "", sh = false }) =>
    `${strip}<div class="foot${sh && !strip ? " sh" : ""}">${status ? `<div class="status" role="status" aria-live="polite">${status}</div>` : ""}<div class="actions">${left}<span class="sp"></span>${right}</div></div>`;
  const next = (html) => `<span class="next">${ic("chevr", "i", "color:var(--accent)")}<span class="tx">${html}</span></span>`;
  const modeChip = () =>
    `<span class="modechip" title="${t("O mesmo ajuste do menu Adicionar", "The same setting as the Add menu")}">${t("Ao salvar:", "On save:")} <b>${t("Segundo cérebro", "Second brain")}</b>${ic("chevd")}</span>`;
  const keysInfo = (txt) => `<span class="quietinfo wideonly" style="margin-left:6px">${txt}</span>`;
  const kindChip = (icon, label, { open = false, dis = false } = {}) =>
    `<span class="chip${open ? " open" : ""}${dis ? " dis" : ""}" role="button" aria-label="${t("Tipo", "Type")}: ${label}">${ic(icon, "i c-src")}${label}${dis ? `<span class="cv">${ic("lock")}</span>` : `<span class="cv">${ic("chevd")}</span>`}</span>`;
  const disc = (label, summary, on = false) =>
    `<span class="disc${on ? " on" : ""}" role="button" aria-expanded="${on}" data-ok>${ic(on ? "chevd" : "chevr")}<b>${label}</b>${summary ? `<span>${summary}</span>` : ""}</span>`;
  const DET = t("Detalhes", "Details");
  const tools = ({ off = false } = {}) => {
    const tb = (inner, cls = "", label = "") => `<span class="tb ${cls}" aria-label="${label}">${inner}</span>`;
    return `<div class="tools${off ? " off" : ""}" role="toolbar" aria-label="${t("Formatação", "Formatting")}">
${tb("H1", "sm")}${tb("H2", "sm")}${tb("B")}${tb("I", "serif")}${tb('<span style="text-decoration:line-through">S</span>')}${tb(ic("link"))}<span class="vs"></span>
${tb(ic("list"))}${tb(ic("olist"))}${tb(ic("check"))}${tb(ic("quote"))}<span class="vs"></span>
${tb(ic("code"), "", t("Código em linha", "Inline code"))}${tb(ic("codeblock"), "", t("Bloco de código", "Code block"))}<span class="vs"></span>${tb(ic("minus"))}
<span class="sp"></span><span class="seg" role="tablist"><span class="on">${t("Escrever", "Write")}</span><span>${t("Visualizar", "Preview")}</span></span></div>`;
  };
  const sheet = (head, body, label) =>
    `<aside class="sheet" aria-label="${label}"><div class="mh">${head}<span class="x">${ic("x")}</span></div><div class="mb">${body}</div></aside>`;
  const above = (html) => `<div class="above">${html}</div>`;
  const caret = (h = 20) => `<span class="caret" style="height:${h}px;vertical-align:-4px"></span>`;
  const textPh = t("Escreva ou cole aqui…", "Write or paste here…");
  const followsTag = `<span class="tag" title="${t("O título segue a primeira linha do texto até você mudá-lo", "The title follows the text's first line until you change it")}">${t("título segue a 1ª linha", "title follows line 1")}</span>`;
  const draftKept = (time) => `${ic("clock", "i", "width:12px;height:12px")}<span>${t(`rascunho guardado ${time}`, `Draft saved ${time}`)}</span>`;
  const dialog = (title, body, left, right) => `<div style="position:absolute;inset:0;background:var(--scrim);z-index:8"></div>
<div role="alertdialog" aria-modal="true" class="ovl" style="position:absolute;z-index:9;left:50%;top:300px;transform:translateX(-50%);width:440px;max-width:calc(100% - 32px);background:var(--surface-raised);border-radius:12px;box-shadow:var(--shadow-pop);padding:20px 20px 16px">
<div style="font:550 20px/27px var(--font-family-reading)">${title}</div>
<p style="font-size:14px;color:var(--text-secondary);margin-top:8px">${body}</p>
<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:20px">${left}${right}</div></div>`;

  // ---------- content: the reader's library ----------
  const HB = t("Uma breve história do tempo", "A Brief History of Time");
  const RZ = t("Raízes do Brasil", "Roots of Brazil");
  const VS = "Vidas secas";
  const recents = [["book", HB, "hb"], ["book", RZ, "rz"], ["note", t("A dúvida de Bentinho", "Bentinho's doubt"), "bt"]];
  // n, title pt, title en, pages pt, pages en, state, notes (state: ok ready, st stored only, nd needs you, run generating, pl planned)
  const CH = [
    [1, "Nossa imagem do universo", "Our Picture of the Universe", "11–24", "1–14", "ok", 9],
    [2, "Espaço e tempo", "Space and Time", "25–46", "15–34", "ok", 14],
    [3, "O universo em expansão", "The Expanding Universe", "47–64", "35–52", "ok", 11],
    [4, "O princípio da incerteza", "The Uncertainty Principle", "65–74", "53–62", "st", 0],
    [5, "As partículas elementares e as forças da natureza", "Elementary Particles and the Forces of Nature", "75–92", "63–80", "nd", 0],
    [6, "Buracos negros", "Black Holes", "93–116", "81–102", "pl"],
    [7, "Buracos negros não são tão negros", "Black Holes Ain't So Black", "117–132", "103–116", "ok", 12],
    [8, "A origem e o destino do universo", "The Origin and Fate of the Universe", "133–162", "117–144", "pl"],
    [9, "A seta do tempo", "The Arrow of Time", "163–174", "145–154", "run", 4],
    [10, "Buracos de minhoca e viagem no tempo", "Wormholes and Time Travel", "175–186", "155–164", "pl"],
    [11, "A unificação da física", "The Unification of Physics", "187–204", "165–180", "pl"],
    [12, "Conclusão", "Conclusion", "205–210", "181–186", "pl"],
  ].map(([n, pt, en, ppt, pen, s, notes]) => ({ n, title: t(pt, en), pages: t(ppt, pen), start: t(ppt, pen).split("–")[0], s, notes }));
  const ch = (n) => CH.find((c) => c.n === n);
  // a journal issue's articles: no number (n is the row key only), ordered by first page
  const ISSUE = t("Quatro Cinco Um, nº 88", "Quatro Cinco Um, no. 88");
  const ART = [
    [6, "A crítica e o algoritmo", "Criticism and the algorithm", "6–11", "pl"],
    [12, "O romance depois da internet", "The novel after the internet", "12–19", "ok", 8],
    [20, "Machado em tradução", "Machado in translation", "20–27", "ok", 6],
    [28, "Cartografias da memória", "Cartographies of memory", "28–35", "pl"],
    [36, "O ensaio como forma de pensar", "The essay as a way of thinking", "36–43", "st", 0],
    [44, "Poesia e arquivo", "Poetry and the archive", "44–49", "pl"],
  ].map(([n, pt, en, pages, s, notes]) => ({ n, title: t(pt, en), pages, start: pages.split("–")[0], s, notes }));
  const RZC = [[1, "Fronteiras da Europa", "Frontiers of Europe", 29], [2, "Trabalho & aventura", "Work and Adventure", 43], [3, "Herança rural", "Rural Heritage", 73], [4, "O semeador e o ladrilhador", "The Sower and the Tile Layer", 95], [5, "O homem cordial", "The Cordial Man", 139], [6, "Novos tempos", "New Times", 153], [7, "Nossa revolução", "Our Revolution", 167]]
    .map(([n, pt, en, p]) => ({ n, title: t(pt, en), pages: String(p), start: String(p), s: "pl" }));

  // covers (drawn, as the import set's are)
  const coverH = (w = 96, h = 144) => { const s = w / 96; return `<span class="cover" style="width:${w}px;height:${h}px;background:#0c0e13;display:flex;flex-direction:column;justify-content:space-between;padding:${12 * s}px ${10 * s}px">
<span style="position:absolute;left:50%;top:59%;width:${w * 0.38}px;height:${w * 0.38}px;transform:translate(-50%,-50%);border-radius:50%;box-shadow:0 0 0 ${Math.max(1, 2 * s)}px #e2b25e,0 0 ${12 * s}px ${s}px rgba(226,178,94,.3);background:#000"></span>
<span style="position:relative;font:600 ${12 * s}px/1.15 var(--font-family-reading);color:#f2efe8">${t("Uma breve<br>história<br>do tempo", "A Brief<br>History<br>of Time")}</span><span style="position:relative;font:500 ${Math.max(4, 8 * s)}px/1.2 var(--font-family-ui);letter-spacing:.08em;color:#c9c4b8">STEPHEN HAWKING</span></span>`; };
  const coverQ = (w = 96, h = 132) => { const s = w / 96; return `<span class="cover" style="width:${w}px;height:${h}px;background:#e8e2d4;display:flex;flex-direction:column;justify-content:space-between;padding:${10 * s}px ${9 * s}px"><span style="font:700 ${11 * s}px/1.05 var(--font-family-ui);letter-spacing:.04em;color:#1c2430">QUATRO<br>CINCO UM</span><span style="font:600 ${30 * s}px/1 var(--font-family-reading);color:#b5492c">88</span><span style="font:500 ${Math.max(4, 7 * s)}px/1.2 var(--font-family-ui);letter-spacing:.06em;color:#1c2430">${t("OUTUBRO 2026", "OCTOBER 2026")}</span></span>`; };
  const coverR = (w = 96, h = 144, small = false) => `<span class="cover" style="width:${w}px;height:${h}px;background:${L === "pt" ? "#b5492c" : "#41594a"};display:flex;flex-direction:column;justify-content:space-between;padding:${small ? 4 : 12}px ${small ? 4 : 10}px"><span style="font:600 ${small ? 6 : 13}px/1.15 var(--font-family-reading);color:#f6ead8">${t("Raízes<br>do Brasil", "Roots<br>of Brazil")}</span><span style="font:500 ${small ? 4 : 8}px/1.2 var(--font-family-ui);letter-spacing:.06em;color:#f0dcc4">SÉRGIO BUARQUE<br>DE HOLANDA</span></span>`;
  const coverR2 = () => `<span class="cover" style="width:40px;height:60px;background:#e9e1cf;display:flex;flex-direction:column;justify-content:space-between;padding:4px"><span style="font:600 6px/1.15 var(--font-family-reading);color:#3a2a1c">Raízes<br>do Brasil</span><span style="font:500 4px/1.2 var(--font-family-ui);color:#3a2a1c">JOSÉ OLYMPIO</span></span>`;

  // ---------- the Source page ----------
  const WAIT = t("Aguarde o fim do processamento para editar.", "Wait for processing to finish before editing.");
  const renameBtn = (dis = false) => dis
    ? `<span class="b sm quiet dis" role="button" aria-disabled="true" aria-describedby="why-lock" title="${WAIT}">${ic("pencil")}${t("Renomear", "Rename")}</span>`
    : `<span class="b sm quiet" role="button">${ic("pencil")}${t("Renomear", "Rename")}</span>`;
  const tabs = (items, on) => `<div class="tabs" role="tablist" aria-label="${t("Seções da fonte", "Source sections")}">${items.map(([l, c], i) => `<span class="${i === on ? "on" : ""}" role="tab">${l}${c !== undefined ? `<i>${c}</i>` : ""}</span>`).join("")}</div>`;
  // titleField: the edit form is open, so the h1 itself is the form's "Título" field (import 9a), and "Renomear" hides
  // a part's page: at 960, where the margin's book card folds, the book's line sits under the meta line (never above the h1)
  const srcBody = ({ lead = "", title, h1Edit = false, titleField = false, renameDis = false, noRename = false, ins = false, meta, slot = "", tabRow = "", body = "", margin = "", side = "", scroll = true }) => {
    const under = lead.includes('class="partline"') ? partNext() : "";
    const h1 = h1Edit
      ? `<h1 class="title focus" aria-label="${t("Título", "Title")}">${title}${caret(24)}</h1>`
      : titleField
        ? `<label class="kick" style="display:block;margin:6px 0 2px">${t("Título", "Title")}</label><h1 class="title field" role="textbox" aria-label="${t("Título", "Title")}">${title}</h1>`
        : `<h1 class="title">${title}</h1>`;
    return `<div class="body"><div class="col${ins ? " ins" : ""}"><div class="page">
${lead}
<div class="h1row">${titleField ? `<div style="flex:1;min-width:0">${h1}</div>` : h1}${h1Edit || titleField || noRename ? "" : renameBtn(renameDis)}</div>
${h1Edit ? `<div class="keyline">${K("↵")}<span>${t("salva", "saves")}</span>${K("Esc")}<span>${t("cancela", "cancels")}</span></div>` : ""}
<div class="meta">${meta}</div>
${under}
${slot ? `<div class="slot">${slot}</div>` : ""}
${tabRow}
${body}
</div>${scroll ? '<div class="scrollbar"></div>' : ""}${margin}</div>${side}</div>`;
  };
  const metaOf = (items) => items.map((x) => `<span>${x}</span>`).join(sep);
  const srcHead = () => panelHead({ icon: "book", title: t("Fonte", "Source") });

  // the book (Hawking)
  const bookMeta = (notes = 39, author = "Stephen Hawking") => metaOf([t("Livro", "Book"), author, t("Intrínseca, 2015", "Bantam, 1998"), t(`${notes} notas`, `${notes} notes`)]);
  const bookTabs = (on, written = 7, notes = 39) => tabs([[t("Capítulos", "Chapters"), written], [t("Visão geral", "Overview")], [t("Notas", "Notes"), notes], [t("Conexões", "Connections"), 4], [DET]], on);
  const planLine = (count, cls = "") => `<span class="${cls}">${t(`Plano: <b>${count} capítulos</b>`, `Plan: <b>${count} chapters</b>`)}</span>`;
  const bookMargin = ({ cover, facts, plan = null, planNote = "", unit = "ch" }) => `<aside class="mcol" aria-label="${t("Livro", "Book")}">
<div style="margin-bottom:18px">${cover}</div>
<div class="mf">${facts.map(([k, v]) => `<span class="k2">${k}</span><span class="vv">${v}</span>`).join("")}</div>
${plan ? `<div class="kick" style="margin-top:24px">${t("Plano", "Plan")}</div><div class="mplan">${unit === "art" ? t(`Plano: <b>${plan} artigos</b>`, `Plan: <b>${plan} articles</b>`) : planLine(plan)}${planNote ? `<br>${planNote}` : ""}<br><span class="lnk">${t("Editar plano", "Edit plan")}</span></div>` : `<div class="kick" style="margin-top:24px">${t("Plano", "Plan")}</div><div class="mplan" style="color:var(--text-tertiary)">${t("Sem plano ainda", "No plan yet")}</div>`}
</aside>`;
  const factsH = [[t("Autoria", "Creators"), "Stephen Hawking"], [t("Editora", "Publisher"), t("Intrínseca", "Bantam")], [t("Ano", "Year"), t("2015", "1998")], ["ISBN-13", L === "pt" ? ISBN_H : ISBN_HEN], [t("Número de páginas", "Page count"), t("256", "212")], [t("Idioma", "Language"), t("Português", "English")]];
  const factsR = [[t("Autoria", "Creators"), "Sérgio Buarque de Holanda"], [t("Editora", "Publisher"), t("Companhia das Letras", "Univ. of Notre Dame Press")], [t("Ano", "Year"), t("2016", "2012")], ["ISBN-13", L === "pt" ? ISBN_R : ISBN_REN], [t("Idioma", "Language"), t("Português", "English")]];

  // the parts list
  // planned rows sit on the list's own grid and hairlines (italic, a dashed bottom rule, "a escrever"); "Escrever" is a
  // quiet text button, in accent only on the row that is next ("a seguir", never "próximo", which is the reading nav's)
  const stateHtml = (c, { nx = false, draft = false } = {}) => {
    const notes = (n) => `<span class="nn">· ${t(`${n} notas`, `${n} notes`)}</span>`;
    if (c.s === "ok") return `<span class="sd ok"></span>${t("pronta", "ready")}${notes(c.notes)}`;
    if (c.s === "run") return `<span class="spin"></span>${t("gerando notas", "generating notes")}${c.notes ? `<span class="nn">· ${c.notes}</span>` : ""}`;
    if (c.s === "st") return `<span class="sd st"></span>${t("só guardada", "stored only")}`;
    if (c.s === "nd") return `<span class="sd nd"></span><span style="color:var(--state-warning)">${t("precisa de você", "needs you")}</span>`;
    const lbl = draft ? `<span class="up">${t("rascunho", "draft")}</span>` : nx ? `<span class="up">${t("a seguir", "up next")}</span>` : `<span class="nn">${t("a escrever", "to write")}</span>`;
    // a slot that holds a draft says "Continuar" (D1); a slot without one keeps "Escrever"
    return `${lbl}<span class="wr" role="button">${draft ? t("Continuar", "Continue") : t("Escrever", "Write")}</span>`;
  };
  const partWord = (kind) => (kind === "art" ? t("Artigo", "Article") : t("Capítulo", "Chapter"));
  const rowName = (c, kind) => {
    const head = kind === "art" ? `${partWord(kind)}, ${c.title}` : `${partWord(kind)} ${c.n}, ${c.title}`;
    return c.s === "pl" ? `${head}, ${t("a escrever", "to write")}` : head;
  };
  const prow = (c, { focus = false, nx = false, draft = false, order = null, warn = false, kind = "ch" } = {}) => {
    const pl = c.s === "pl";
    const num = order ? `<span class="numin${order.chg ? " chgd" : ""}" role="spinbutton" aria-label="${t("Número do capítulo", "Chapter number")}">${order.v}</span>` : kind === "art" ? `<span class="ic">${ic("doc", "i", "width:14px;height:14px")}</span>` : `<span class="num">${c.n}</span>`;
    // the state column holds only the short state; the stopped row's "Recarregar linha" sits on its "era" sub-line (M2)
    const was = order && order.was ? `<span class="was"><span class="chg" style="margin:0"></span>${t(`era ${order.was}`, `was ${order.was}`)}${warn ? btn(t("Recarregar linha", "Reload row"), { kind: "quiet", cls: "sm", icon: "refresh" }) : ""}</span>` : "";
    const ordState = order ? (warn ? `${ic("warnline", "i", "color:var(--state-warning);width:14px;height:14px")}<span>${t("mudou", "changed")}</span>` : order.saved ? `${ic("tick", "i", "color:var(--state-success);width:14px;height:14px")}<span>${t("salvo", "saved")}</span>` : "") : "";
    return `<div class="prow${pl ? " pl" : ""}${nx ? " nx" : ""}${order ? " ord" : ""}${focus ? " focus" : ""}${warn ? " warn" : ""}" role="button" aria-label="${rowName(c, kind)}">${num}<span class="nm"><span class="tt">${c.title}</span>${was}</span><span class="pg">${pl ? `p. ${c.start}` : `p. ${c.pages}`}</span><span class="stt">${order ? ordState : stateHtml(c, { nx, draft })}</span><span class="go">${pl || order ? "" : ic("chevr")}</span></div>`;
  };
  const segbar = (rows, cls = "") => `<span class="segbar${cls ? " " + cls : ""}" aria-hidden="true">${rows.map((c) => `<i class="${c.s === "pl" ? "p" : c.s === "run" ? "r" : ""}"></i>`).join("")}</span>`;
  // the count line names the striped (generating) segments beside the bar: "· 1 gerando"
  const cntHtml = (written, total, gen = 0) => t(`<b>${written}</b> de ${total} escritos`, `<b>${written}</b> of ${total} written`) + (gen ? `<span class="gen"> · ${t(`${gen} gerando`, `${gen} generating`)}</span>` : "");
  const genOf = (rows) => rows.filter((c) => c.s === "run").length;
  const wbHead = (rows, nextN, { focusBtn = false, noBtn = false, label = null, unit = "ch", draft = false } = {}) => {
    const written = rows.filter((c) => c.s !== "pl").length;
    const lbl = label ?? (unit === "art" ? t("Escrever artigo", "Write article") : draft ? t(`Continuar capítulo ${nextN}`, `Continue chapter ${nextN}`) : t(`Escrever capítulo ${nextN}`, `Write chapter ${nextN}`));
    return `<div class="wbhead"><span class="cnt">${cntHtml(written, rows.length, genOf(rows))}</span>${segbar(rows)}${noBtn ? "" : btn(lbl, { kind: "primary", k: "N", cls: focusBtn ? "focus" : "" })}</div>
<div class="wbplan">${unit === "art" ? t(`Plano: <b>${rows.length} artigos</b>`, `Plan: <b>${rows.length} articles</b>`) : planLine(rows.length)}<span class="lnk">${t("Editar plano", "Edit plan")}</span></div>`;
  };
  const wbBelow = (plan = true, order = true) => `<div class="below">${order ? btn(t("Ordenar capítulos", "Order chapters"), { kind: "quiet", cls: "sm" }) : ""}${btn(t("Colar vários capítulos", "Paste several chapters"), { kind: "quiet", cls: "sm" })}${plan ? "" : btn(t("Planejar pelo sumário", "Plan from the contents"), { kind: "quiet", cls: "sm" })}</div>`;
  const placeH = above(`${ic("topic", "i c-top")}<span>${t("Física › Cosmologia", "Physics › Cosmology")}</span>`);
  const placeNone = above(`${ic("topic", "i c-top")}<span>${t("O lugar na árvore vem das notas dos capítulos", "Its place in the tree comes from the chapters' notes")}</span>`);
  // chapter 9 is generating notes in this story, so the top bar says so wherever the book is in view
  const PILL1 = { dot: false, text: t("Gerando notas de 1 fonte", "Generating notes for 1 source") };
  const PILL2 = { dot: false, text: t("Gerando notas de 2 fontes", "Generating notes for 2 sources") };
  const hbFrame = (o) => frame({ recents, treeSel: "hb", spineText: t("Biblioteca · Livros", "Library · Books"), pill: PILL1, ...o });
  const rzFrame = (o) => frame({ recents, treeSel: "rz", spineText: t("Novo livro, revista ou artigo", "New book, journal or article"), ...o });

  // ===== 01 the workbench =====
  {
    const F = [];
    const list = (rows, opts = {}) => `<div class="plist" role="list" aria-label="${opts.label || t("Capítulos", "Chapters")}">${rows.map((c) => prow(c, { focus: opts.focus === c.n, nx: opts.next === c.n, draft: opts.draft === c.n, order: opts.order ? opts.order(c) : null, warn: opts.warn === c.n, kind: opts.kind || "ch" })).join("")}</div>`;
    F.push(hbFrame({
      cap: ["1a", t("O livro como bancada: 7 de 12 escritos; planejados na mesma grade, em itálico, “a escrever”; o 6 (lugar vago, com o rascunho de ontem) vem primeiro: “Continuar capítulo 6” com N, o único “Continuar” em destaque; o 9 gera notas (“· 1 gerando”)", "The book as a workbench: 7 of 12 written; planned rows on the same grid, italic, “to write”; 6 (open slot, with yesterday's draft) first: “Continue chapter 6” with N, the only highlighted “Continue”; 9 is generating notes (“· 1 generating”)"),
        t("O livro como bancada: 7 de 12 escritos, planejados em itálico “a escrever”; o 6 (com rascunho) primeiro: “Continuar capítulo 6” com N; em 960 a margem some e o plano vem sobre a lista", "The book as a workbench: 7 of 12 written, planned rows italic “to write”; 6 (with a draft) first: “Continue chapter 6” with N; at 960 the margin goes and the plan sits above the list")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(0),
        body: wbHead(CH, 6, { draft: true }) + list(CH, { next: 6, draft: 6 }) + wbBelow(),
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }),
    }));
    // 1b: a new book, no part yet (after 7c "Criar livro")
    F.push(rzFrame({
      cap: ["1b", t("O mesmo lugar num livro novo, sem capítulo ainda (logo depois de “Criar livro”): o foco em “Escrever capítulo 1”; as duas outras partidas, pelo sumário ou colando vários capítulos, numa linha discreta abaixo", "The same place in a new book with no chapter yet (right after “Create book”): focus on “Write chapter 1”; the two other starts, from the contents or by pasting several chapters, on a quiet line below")],
      panel: srcHead() + srcBody({
        lead: placeNone, title: RZ, meta: metaOf([t("Livro", "Book"), "Sérgio Buarque de Holanda", t("Companhia das Letras, 2016", "Univ. of Notre Dame Press, 2012")]),
        tabRow: tabs([[t("Capítulos", "Chapters"), 0], [t("Visão geral", "Overview")], [t("Notas", "Notes"), 0], [t("Conexões", "Connections"), 0], [DET]], 0), scroll: false,
        body: `<div class="wbempty"><h2>${t("Este livro ainda não tem capítulos", "This book has no chapters yet")}</h2>
<p>${t("Escreva um capítulo agora e os outros quando quiser; cada um entra no lugar pelo número. Ou comece pelo sumário: os capítulos viram linhas a escrever.", "Write one chapter now and the others whenever you like; each one takes its place by number. Or start from the contents: the chapters become rows to write.")}</p>
<div class="acts">${btn(t("Escrever capítulo 1", "Write chapter 1"), { kind: "primary", k: "N", cls: "focus" })}</div>
<div class="alt">${btn(t("Planejar pelo sumário", "Plan from the contents"), { kind: "quiet", cls: "sm", icon: "list" })}${btn(t("Colar vários capítulos", "Paste several chapters"), { kind: "quiet", cls: "sm", icon: "doc" })}</div></div>
<p class="hint" style="margin-top:14px">${t("O resumo do livro e as notas aparecem quando houver capítulos.", "The book's summary and notes appear once there are chapters.")}</p>`,
        margin: bookMargin({ cover: coverR(), facts: factsR }),
      }),
    }));
    // 1c: after ⌘↵ in the part composer: back on the book, the new row focused
    const after = CH.map((c) => (c.n === 6 ? { ...c, s: "run", notes: 0 } : c));
    F.push(hbFrame({
      cap: ["1c", t("De volta ao livro depois de ⌘↵ no capítulo 6: a linha nova focada, “gerando notas”; 8 de 12; o 8 agora vem “a seguir”. A região viva diz “Capítulo 6 salvo. Gerando notas.”", "Back on the book after ⌘↵ on chapter 6: the new row focused, “generating notes”; 8 of 12; 8 is now “up next”. The live region says “Chapter 6 saved. Generating notes.”")],
      pill: PILL2,
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(0, 8),
        body: wbHead(after, 8) + list(after, { focus: 6, next: 8 }) + wbBelow() + `<span class="preview sr" data-ok role="status" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">${t("Capítulo 6 salvo. Gerando notas.", "Chapter 6 saved. Generating notes.")}</span>`,
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }),
    }));
    // 1d: "Ordenar capítulos": numbers become fields; the batch stopped at a part that changed
    // the story: two chapters were saved with a wrong number (7 as 8, 9 as 10); the person types 7 and 9; the batch
    // saves 7, then 9 is refused because its notes run changed it meanwhile
    const written = CH.filter((c) => c.s !== "pl");
    const orderEdit = (c) => (c.n === 7 ? { v: "7", chg: true, was: 8, saved: true } : c.n === 9 ? { v: "9", chg: true, was: 10 } : { v: String(c.n) });
    F.push(hbFrame({
      cap: ["1d", t("“Ordenar capítulos”: cada número vira um campo (sem arrastar); dois números corrigidos (7 era 8, 9 era 10); “Salvar ordem” salvou o 7 e parou no 9, que mudou enquanto gerava notas: a linha oferece “Recarregar linha”", "“Order chapters”: each number becomes a field (no dragging); two numbers fixed (7 was 8, 9 was 10); “Save order” saved 7 and stopped at 9, which changed while generating notes: the row offers “Reload row”")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(0),
        body: `<div class="wbhead">${`<span class="cnt">${cntHtml(7, 12, 1)}</span>`}${segbar(CH)}</div><p class="hint" style="margin:-4px 0 12px">${t("Os números definem a ordem; os planejados ficam de fora até serem escritos.", "The numbers set the order; planned rows stay out until written.")}</p>` + list(written, { order: orderEdit, warn: 9 }),
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }) + foot({
        status: st(`${ic("warnline", "i", "color:var(--state-warning)")}<span class="tx">${t("A ordem parou em “A seta do tempo”: esta parte mudou.", "The order stopped at “The Arrow of Time”: this part changed.")}</span>`, `<span>${t("O 7 já foi salvo.", "7 is already saved.")}</span>`),
        left: `<span class="next"><span class="chg" style="margin:0"></span><span class="tx">${t("1 número a salvar: o 9", "1 number to save: 9")}</span></span>`,
        right: btn(t("Cancelar", "Cancel"), { k: "Esc" }) + btn(t("Salvar ordem", "Save order"), { kind: "primary", k: "⌘↵" }),
      }),
    }));
    // 1e: Overview of the book: the summary predates the latest chapters (A2's "both yes" outcome drawn)
    const noteRow = (n, w) => `<div class="trow" style="grid-template-columns:20px minmax(0,1fr) auto">${ic("note", "i c-note")}<span class="nm" style="font:400 14px/20px var(--font-family-ui)">${n}</span><span class="pg">${w}</span></div>`;
    F.push(hbFrame({
      cap: ["1e", t("“Visão geral” do livro: o resumo é anterior aos capítulos novos; a linha diz isso e traz “Atualizar resumo do livro” (o desenho do caso em que a verificação A2 der sim)", "The book's “Overview”: the summary predates the new chapters; the line says so and carries “Update the book's summary” (drawn for the case where check A2 says yes)")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(1),
        body: `<div class="kick" style="margin-top:20px">${t("Resumo", "Summary")}</div>
<div class="preview" style="padding-top:0"><p>${t("Hawking parte da imagem antiga do universo e chega à relatividade geral e à mecânica quântica. O livro mostra por que o universo teve um começo, como as estrelas colapsam em buracos negros e por que esses buracos, afinal, emitem radiação.", "Hawking starts from the old picture of the universe and arrives at general relativity and quantum mechanics. The book shows why the universe had a beginning, how stars collapse into black holes and why those holes, after all, give off radiation.")}</p></div>
<div class="line" style="margin-top:4px">${ic("clock", "i", "color:var(--text-tertiary)")}<span class="tx2">${t("O resumo do livro é anterior aos capítulos mais recentes.", "The book's summary predates the latest chapters.")}</span>${btn(t("Atualizar resumo do livro", "Update the book's summary"), { cls: "sm", icon: "refresh" })}</div>
<div class="kick" style="margin-top:28px">${t("Notas · 39", "Notes · 39")}</div>
<div class="toc">${noteRow(t("O universo teve um começo", "The universe had a beginning"), t("cap. 3", "ch. 3"))}${noteRow(t("Princípio da incerteza de Heisenberg", "Heisenberg's uncertainty principle"), t("cap. 4", "ch. 4"))}${noteRow(t("A área do horizonte nunca diminui", "The horizon's area never shrinks"), t("cap. 7", "ch. 7"))}${noteRow(t("Radiação de Hawking", "Hawking radiation"), t("cap. 7", "ch. 7"))}</div>
<div style="margin-top:10px;font-size:13px"><span class="lnk">${t("Ver as 39 notas", "See all 39 notes")}</span></div>`,
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }),
    }));
    // 1f: the same workbench for a periodical issue: "Artigos", no numbers (ordered by first page), "Escrever artigo"
    F.push(frame({
      recents: [["issue", ISSUE, "q88"], ["book", HB, "hb"], ["note", t("A dúvida de Bentinho", "Bentinho's doubt"), "bt"]], treeSel: "none", spineText: t("Biblioteca · Revistas", "Library · Journals"),
      cap: ["1f", t("A mesma bancada numa edição de revista: “Artigos”, sem números, na ordem da primeira página; os planejados vêm do sumário da edição; a ação é “Escrever artigo” (N)", "The same workbench on a journal issue: “Articles”, with no numbers, in first-page order; planned rows come from the issue's contents; the action is “Write article” (N)")],
      panel: srcHead() + srcBody({
        lead: above(`${ic("topic", "i c-top")}<span>${t("O lugar na árvore vem das notas dos artigos", "Its place in the tree comes from the articles' notes")}</span>`), title: ISSUE, meta: metaOf([t("Edição de periódico", "Periodical issue"), "Quatro Cinco Um", t("outubro de 2026", "October 2026"), t("14 notas", "14 notes")]), tabRow: tabs([[t("Artigos", "Articles"), 3], [t("Visão geral", "Overview")], [t("Notas", "Notes"), 14], [t("Conexões", "Connections"), 1], [DET]], 0),
        body: wbHead(ART, 0, { unit: "art" }) + list(ART, { next: 6, kind: "art", label: t("Artigos", "Articles") }) + `<div class="below">${btn(t("Colar vários artigos", "Paste several articles"), { kind: "quiet", cls: "sm" })}</div>`,
        margin: bookMargin({ cover: coverQ(96, 132), facts: [[t("Publicação", "Publication"), "Quatro Cinco Um"], [t("Número", "Issue"), "88"], [t("Data", "Date"), t("outubro de 2026", "October 2026")], [t("Idioma", "Language"), t("Português", "Portuguese")]], plan: 6, unit: "art" }),
      }),
    }));
    // 1g: the parts could not be read
    F.push(hbFrame({
      cap: ["1g", t("Quando a lista não pode ser lida: uma linha no lugar dela, com “Tentar de novo”; o resto da página continua", "When the list cannot be read: one line in its place, with “Try again”; the rest of the page stays")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: tabs([[t("Capítulos", "Chapters")], [t("Visão geral", "Overview")], [t("Notas", "Notes"), 39], [t("Conexões", "Connections"), 4], [DET]], 0),
        body: `<div class="line warn" role="alert" style="margin-top:18px">${ic("warnline", "i")}<span class="tx2">${t("Não foi possível ler os capítulos.", "The chapters could not be read.")}</span>${btn(t("Tentar de novo", "Try again"), { cls: "sm", icon: "refresh" })}</div>`,
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }),
    }));
    write("mock-01-workbench", t("Bancada do livro — T237", "Book workbench — T237"), F);
  }

  // the chapter-7 page (part line, tabs) used by 02, 08 and 09
  const c7 = ch(7);
  // a part's page: the line "Capítulo n de <book>" with Anterior/Próximo (reading order); the book's state and the
  // visible control for N sit in the margin's book card at 1440 and on a line under the meta line at 960, where the
  // margin folds. N's target is D47's number rule, the same chapter the book's page offers: 6, which holds yesterday's
  // draft, so the verb is "Continuar" (D1, M1)
  const writeNext = (cls = "sm") => btn(t("Continuar capítulo 6", "Continue chapter 6"), { cls, k: "N", icon: "pencil" });
  const partLine = (n, { tip = false } = {}) => `<div class="partline">${ic("book", "i c-src")}<span>${t(`Capítulo ${n} de`, `Chapter ${n} of`)} <span class="lnk">${HB}</span></span><span class="nav">${btn(t("Anterior", "Previous"), { cls: "sm", icon: "chevl" })}${btn(t("Próximo", "Next"), { cls: `sm${tip ? " focus" : ""}`, after: "chevr" })}${tip ? `<span class="tipbox"><b style="font-weight:550">${t("Capítulo 9 · A seta do tempo", "Chapter 9 · The Arrow of Time")}</b><span style="color:var(--text-tertiary)">${t("o 8 ainda não foi escrito", "8 hasn't been written yet")}</span></span>` : ""}</span></div>`;
  const partNext = () => `<div class="partnext"><span>${cntHtml(7, 12)}</span>${writeNext()}</div>`;
  const partCard = () => `<aside class="mcol" aria-label="${t("Livro", "Book")}">
<div class="kick">${t("Livro", "Book")}</div>
<div class="bcard">${coverH(56, 84)}<div><div class="bt">${HB}</div><div class="ba">Stephen Hawking · ${t("2015", "1998")}</div></div></div>
<div class="bprog">${cntHtml(7, 12, 1)}</div>${segbar(CH, "sm")}
${writeNext("")}
<div class="mplan" style="margin-top:14px">${t("A seguir: <b>6 · Buracos negros</b> · <span style=\"white-space:nowrap\">rascunho de ontem</span>", "Up next: <b>6 · Black Holes</b> · <span style=\"white-space:nowrap\">yesterday's draft</span>")}</div>
</aside>`;
  const c7Meta = metaOf([t("Capítulo de livro", "Book chapter"), "Stephen Hawking", `p. ${c7.pages}`, t("12 notas", "12 notes")]);
  const c7Tabs = (on) => tabs([[t("Visão geral", "Overview")], [t("Notas", "Notes"), 12], [t("Conexões", "Connections"), 2], [t("Conteúdo", "Content")], [DET]], on);
  const c7Frame = (o) => frame({ recents, treeSel: "none", spineText: `${t("Fonte", "Source")} · ${HB}`, pill: PILL1, ...o });
  const noteRow7 = (n, w) => `<div class="trow" style="grid-template-columns:20px minmax(0,1fr) auto">${ic("note", "i c-note")}<span class="nm" style="font:400 14px/20px var(--font-family-ui)">${n}</span><span class="pg">${w}</span></div>`;
  const c7Overview = `<div class="kick" style="margin-top:20px">${t("Resumo", "Summary")}</div>
<div class="preview" style="padding-top:0"><p>${t("A área do horizonte de eventos nunca diminui e, seguindo Bekenstein, mede a entropia do buraco negro. Daí a conclusão inesperada do capítulo: buracos negros emitem radiação e, com o tempo, evaporam.", "The event horizon's area never shrinks and, following Bekenstein, measures the black hole's entropy. Hence the chapter's unexpected conclusion: black holes give off radiation and, in time, evaporate.")}</p></div>
<div class="kick" style="margin-top:24px">${t("Notas · 12", "Notes · 12")}</div>
<div class="toc">${noteRow7(t("A área do horizonte nunca diminui", "The horizon's area never shrinks"), "p. 118")}${noteRow7(t("Entropia de um buraco negro", "A black hole's entropy"), "p. 121")}${noteRow7(t("Radiação de Hawking", "Hawking radiation"), "p. 125")}${noteRow7(t("Buracos negros primordiais", "Primordial black holes"), "p. 129")}</div>
<div style="margin-top:10px;font-size:13px"><span class="lnk">${t("Ver as 12 notas", "See all 12 notes")}</span></div>`;

  // ===== 02 a part's page =====
  {
    const F = [];
    F.push(c7Frame({
      cap: ["2a", t("A página de um capítulo: “Capítulo 7 de …” com o livro como link de volta, “Anterior” e “Próximo” na ordem da lista (o balão: o 9, porque o 8 ainda não foi escrito); na margem, o livro: 7 de 12 escritos e “Continuar capítulo 6” com N, o mesmo alvo da página do livro (o 6 tem o rascunho de ontem)", "A chapter's page: “Chapter 7 of …” with the book as the way back, “Previous” and “Next” in the list's order (the tooltip: 9, because 8 hasn't been written yet); in the margin, the book: 7 of 12 written and “Continue chapter 6” with N, the same target as the book's page (6 holds yesterday's draft)"),
        t("A página de um capítulo: “Capítulo 7 de …”, “Anterior” e “Próximo” (o balão: o 9, porque o 8 ainda não foi escrito); em 960, sob a linha de metadados, 7 de 12 escritos e “Continuar capítulo 6” com N", "A chapter's page: “Chapter 7 of …”, “Previous” and “Next” (the tooltip: 9, because 8 hasn't been written yet); at 960, under the meta line, 7 of 12 written and “Continue chapter 6” with N")],
      panel: srcHead() + srcBody({ lead: partLine(7, { tip: true }), title: c7.title, meta: c7Meta, tabRow: c7Tabs(0), body: c7Overview, margin: partCard() }),
    }));
    write("mock-02-part-page", t("Página de um capítulo — T237", "A chapter's page — T237"), F);
  }

  // ===== 03 the part composer =====
  {
    const F = [];
    const head = (title = t("Novo capítulo", "New chapter")) => panelHead({ icon: "book", title });
    const place = (n, book) => above(`${ic("book", "i c-src")}<span>${t(`Capítulo ${n} de`, `Chapter ${n} of`)} <span class="lnk" style="text-decoration:none;color:var(--text-secondary)">${book}</span></span>`);
    const numChip = (n) => `<span class="fieldchip" aria-label="${t(`Número do capítulo, ${n}`, `Chapter number, ${n}`)}"><span class="lb">${t("Capítulo", "Chapter")}</span>${n}</span>`;
    const pagesChip = (v, sug = true) => `<span class="fieldchip"><span class="lb">${t("Páginas", "Pages")}</span>${v}${sug ? `<span class="tag" style="margin-left:2px">${t("sugerido", "suggested")}</span>` : ""}</span>`;
    const fromPlan = `<span class="tag" title="${t("O título vem do plano do livro", "The title comes from the book's plan")}">${t("do plano", "from the plan")}</span>`;
    const partChip = kindChip("book", t("Capítulo de livro", "Book chapter"), { dis: true });
    const inhH = t("Herdado do livro: Stephen Hawking, 2015, português", "Inherited from the book: Stephen Hawking, 1998, English");
    // "Alterar" (D47) opens "Detalhes" on the inherited group; the fields there are plain editable fields
    const inhRow = (summary, open = false) => disc(DET, summary, open) + (open ? "" : btn(t("Alterar", "Change"), { kind: "quiet", cls: "sm" }));
    const composer = ({ placeHtml, title, titleTag = "", row1, row2, warnLine = "", text, below = "", side = "" }) => `<div class="body"><div class="col"><div class="page">
${placeHtml}
<div class="title" role="textbox" aria-label="${t("Título", "Title")}">${title}${titleTag}</div>
<div class="meta">${row1}</div>
<div class="meta" style="margin-top:2px">${row2}</div>
${warnLine}
<div class="rule" style="margin-top:8px"></div>
${tools()}
<div class="text" role="textbox" aria-multiline="true" aria-label="${t("Texto", "Text")}">${text}</div>${below}
</div><div class="scrollbar"></div></div>${side}</div>`;
    const partFoot = ({ status = "", dis = false, strip = "" } = {}) => foot({
      status, strip,
      left: modeChip(),
      right: btn(t("Salvar e escrever o próximo", "Save and write the next one"), { k: "⌘⇧↵", kind: dis ? "dis" : "" }) + btn(t("Salvar", "Save"), { kind: dis ? "dis" : "primary", k: "⌘↵" }),
    });
    const progress = (w) => `${ic("book", "i", "color:var(--text-tertiary)")}<span class="tx">${HB} · ${t(`${w} de 12 escritos`, `${w} of 12 written`)}</span>`;
    const notes6 = esc(t(
      `Hawking começa pela vida de uma estrela: enquanto ela queima hidrogênio, a pressão do calor equilibra a gravidade. Quando o combustível acaba, a estrela se contrai, e o destino depende da massa.

## Pontos para lembrar
- Limite de Chandrasekhar: cerca de uma vez e meia a massa do Sol.
- Horizonte de eventos: a fronteira de onde nem a luz escapa.
- Penrose e Hawking (1970): depois de um colapso assim, uma singularidade é inevitável.
- Cygnus X-1, o primeiro candidato observado.`,
      `Hawking starts with the life of a star: while it burns hydrogen, the pressure of the heat balances gravity. When the fuel runs out, the star contracts, and its fate depends on its mass.

## Points to remember
- The Chandrasekhar limit: about one and a half times the mass of the Sun.
- Event horizon: the boundary from which not even light escapes.
- Penrose and Hawking (1970): after such a collapse, a singularity is unavoidable.
- Cygnus X-1, the first observed candidate.`));
    const ch6 = ch(6);
    // 3a: opened prefilled (N on the book page)
    F.push(c7Frame({
      cap: ["3a", t("O composer de capítulo aberto por N, já preenchido: o número (6, o lugar vago do plano), o título planejado “do plano”, a primeira página sugerida, o que vem do livro dentro de “Detalhes”; o foco no texto", "The chapter composer opened by N, already filled in: the number (6, the plan's open slot), the planned title “from the plan”, the suggested first page, what comes from the book inside “Details”; focus in the text")],
      panel: head() + composer({
        placeHtml: place(6, HB), title: ch6.title,
        row1: partChip + numChip(6) + pagesChip(`${ch6.start}–`), titleTag: fromPlan, row2: inhRow(inhH),
        text: `${caret()}<span style="color:var(--text-tertiary)">${textPh}</span>`,
      }) + partFoot({ dis: true, status: st(progress(7)) }),
    }));
    // 3b: text written, "Detalhes" open: the inherited group
    // the accepted provenance pattern (import 4b, this set's 7c): bordered editable fields, a glyph at the right, one legend
    const bookMark = `<span class="prov" title="${t("do livro", "from the book")}" aria-label="${t("do livro", "from the book")}">${ic("book", "i", "width:14px;height:14px")}</span>`;
    const inhSheet = sheet(`<b>${DET}</b><span>·</span>${ic("book", "i", "width:14px;height:14px;color:var(--text-tertiary)")}<span>${t("do livro, tudo editável", "from the book, all editable")}</span>`, `
<div class="kick">${t("Herdado do livro", "Inherited from the book")}</div>
<div class="props">
<span class="k2">${t("Autoria", "Creators")}</span><span class="v"><span class="tx">Stephen Hawking</span>${bookMark}</span>
<span class="k2">${t("Ano", "Year")}</span><span class="v" style="max-width:160px"><span class="tx">${t("2015", "1998")}</span>${bookMark}</span>
<span class="k2">${t("Idioma", "Language")}</span><span class="v"><span class="tx">${t("Português", "English")}</span>${bookMark}</span>
</div>
<div class="kick" style="margin-top:20px">${t("Deste capítulo", "This chapter")}</div>
<div class="props">
<span class="k2">${t("Páginas", "Pages")}</span><span class="v focus" style="max-width:160px"><span class="tx">${ch6.pages}</span>${caret(16)}</span>
<span class="k2">Tags</span><span class="v empty">${t("Opcional", "Optional")}</span>
<span class="k2 at">${t("Contexto", "Context")}</span><span class="v ta empty">${t("Opcional", "Optional")}</span>
</div>
<p class="hint w-only" style="margin-top:16px">${t("Os valores do livro são guardados como extraídos; o que você digita, como manual.", "Values from the book are saved as extracted; what you type, as manual.")}</p>`, DET);
    F.push(c7Frame({
      cap: ["3b", t("O texto escrito e “Detalhes” aberto (por “Alterar”) numa folha sobre a margem: “Herdado do livro” em campos editáveis com a marca do livro, como a do globo no catálogo; o fim das páginas digitado", "The text written and “Details” open (by “Change”) in a sheet over the margin: “Inherited from the book” in editable fields with the book mark, like the catalogue's globe; the last page typed"),
        t("O texto escrito e “Detalhes” aberto numa gaveta que sobe da borda: “Herdado do livro” em campos editáveis com a marca do livro; o fim das páginas digitado", "The text written and “Details” open in a drawer from the bottom edge: “Inherited from the book” in editable fields with the book mark; the last page typed")],
      panel: head() + composer({
        placeHtml: place(6, HB), title: ch6.title,
        row1: partChip + numChip(6) + pagesChip(ch6.pages, false), titleTag: fromPlan, row2: inhRow("", true),
        text: notes6, side: inhSheet,
      }) + partFoot({ status: st(progress(7), draftKept("15:12")) }),
    }));
    // 3c: the sibling warning: the pasted text is chapter 7's, whose title already exists
    const wrong = esc(t(
      `# Buracos negros não são tão negros

A área do horizonte de eventos nunca diminui: quando dois buracos negros se juntam, o horizonte final é maior que a soma dos dois.`,
      `# Black Holes Ain't So Black

The area of the event horizon never decreases: when two black holes merge, the final horizon is larger than the two put together.`));
    F.push(c7Frame({
      cap: ["3c", t("Antes de salvar, o aviso de irmão: o texto colado começa com o título de um capítulo que já existe (o 7); a linha diz qual e oferece “Abrir” o 7 ou voltar ao título do plano", "Before saving, the sibling warning: the pasted text starts with the title of a chapter that already exists (7); the line names it and offers to “Open” 7 or go back to the plan's title")],
      panel: head() + composer({
        placeHtml: place(6, HB), title: c7.title,
        row1: partChip + numChip(6) + pagesChip(`${ch6.start}–`), titleTag: followsTag, row2: inhRow(inhH),
        warnLine: `<div class="line warn top" role="alert" style="margin-top:10px">${ic("warnline", "i")}<span class="tx2">${t(`Já existe um capítulo com este título neste livro: “${c7.title}”`, `This book already has a chapter with this title: “${c7.title}”`)}</span><span class="lnk" style="line-height:28px">${t("Abrir", "Open")}</span>${btn(t("Usar o título do plano", "Use the plan's title"), { cls: "sm" })}</div>`,
        text: wrong,
      }) + partFoot({ status: st(progress(7), draftKept("15:14")) }),
    }));
    // 3d: after ⌘⇧↵: chapter 8 opens
    const ch8 = ch(8);
    F.push(c7Frame({
      pill: PILL2,
      cap: ["3d", t("Depois de ⌘⇧↵ “Salvar e escrever o próximo”: o capítulo 8 já aberto (o próximo lugar do plano), título e primeira página prontos; a linha diz “Capítulo 6 salvo · Abrir”", "After ⌘⇧↵ “Save and write the next one”: chapter 8 already open (the plan's next slot), title and first page ready; the line says “Chapter 6 saved · Open”")],
      panel: head() + composer({
        placeHtml: place(8, HB), title: ch8.title,
        row1: partChip + numChip(8) + pagesChip(`${ch8.start}–`), titleTag: fromPlan, row2: inhRow(inhH),
        text: `${caret()}<span style="color:var(--text-tertiary)">${textPh}</span>`,
      }) + partFoot({ dis: true, status: st(`${ic("okfill", "i ok")}<span class="tx">${t("Capítulo 6 salvo", "Chapter 6 saved")}</span><span>·</span><span class="lnk">${t("Abrir", "Open")}</span>`, `<span>${t("8 de 12 escritos", "8 of 12 written")}</span>`) }),
    }));
    // 3e: a book with no language: detected locally, offered once for the book
    const vs1 = esc(t(
      `Mudança

Fabiano, sinha Vitória, os dois meninos e a cachorra Baleia atravessam a caatinga seca a pé, fugindo da estiagem. O capítulo abre o ciclo do livro: a família chega a uma fazenda abandonada e fica, sem saber por quanto tempo.

A linguagem é seca como a paisagem: frases curtas, quase sem diálogo.`,
      `Mudança

Fabiano, sinha Vitória, the two boys and the dog Baleia cross the dry caatinga on foot, fleeing the drought. The chapter opens the book's cycle: the family reaches an abandoned farm and stays, not knowing for how long.

The language is as dry as the landscape: short sentences, almost no dialogue.`));
    const langChip = `<span class="fieldchip"><span class="lb">${t("Idioma", "Language")}</span>${t("Português", "Portuguese")}<span class="tag" style="margin-left:2px">${t("detectado", "detected")}</span></span>`;
    F.push(frame({
      recents, treeSel: "none", spineText: `${t("Fonte", "Source")} · ${VS}`,
      cap: ["3e", t("Um livro sem idioma (criado à mão, sem catálogo): o idioma do capítulo é detectado aqui, depois de 40 palavras, e a linha oferece uma vez usá-lo para o livro; o título segue a 1ª linha", "A book with no language (made by hand, no catalogue): the chapter's language is detected here, after 40 words, and the line offers once to use it for the book; the title follows line 1")],
      panel: head() + composer({
        placeHtml: place(1, VS), title: "Mudança",
        row1: partChip + numChip(1) + langChip, titleTag: followsTag, row2: inhRow(t("Herdado do livro: Graciliano Ramos", "Inherited from the book: Graciliano Ramos")),
        text: vs1,
      }) + partFoot({ status: st(`${ic("info", "i", "color:var(--state-info)")}<span class="tx">${t("Usar português para o livro também?", "Use Portuguese for the book too?")}</span>${btn(t("Usar", "Use"), { cls: "sm" })}`, draftKept("16:02")) }),
    }));
    // 3f: draft restored
    const draft6 = esc(t(
      `Hawking começa pela vida de uma estrela: enquanto ela queima hidrogênio, a pressão do calor equilibra a gravidade. Quando o combustível acaba, a estrela se contrai, e o destino depende da massa.

## Pontos para lembrar
- Limite de Chandrasekhar: cerca de uma vez e meia a massa do Sol.
- `,
      `Hawking starts with the life of a star: while it burns hydrogen, the pressure of the heat balances gravity. When the fuel runs out, the star contracts, and its fate depends on its mass.

## Points to remember
- The Chandrasekhar limit: about one and a half times the mass of the Sun.
- `));
    F.push(c7Frame({
      cap: ["3f", t("Rascunho recuperado ao reabrir o capítulo 6 por qualquer entrada (um rascunho por livro): a linha diz de quem e de quando é e oferece “Descartar”", "A draft restored on reopening chapter 6 from any entry (one draft per book): the line says whose and when it is and offers “Discard”")],
      panel: head() + composer({
        placeHtml: place(6, HB), title: ch6.title,
        row1: partChip + numChip(6) + pagesChip(`${ch6.start}–`), titleTag: fromPlan, row2: inhRow(inhH),
        text: draft6 + caret(),
      }) + partFoot({ status: st(`${ic("clock", "i", "color:var(--state-info)")}<span class="tx"><b>${t(`Rascunho do capítulo 6 de ${HB} recuperado`, `Draft of chapter 6 of ${HB} restored`)}</b> · ${t("de ontem, 22:14", "from yesterday, 22:14")}</span><span class="lnk" role="button">${t("Descartar", "Discard")}</span>`) }),
    }));
    // 3g: an article in a journal issue: no number (the chip reads "Artigo"), title and pages from the plan, the issue's
    // date and language inherited, its authors not, so the field shows
    const a6 = ART[0];
    const authorsChip = `<span class="fieldchip focus" aria-label="${t("Autoria", "Creators")}"><span class="lb">${t("Autoria", "Creators")}</span><span style="color:var(--text-tertiary)">${t("quem escreveu", "who wrote it")}</span>${caret(16)}</span>`;
    const artText = esc(t(
      `A crítica de livros sempre dependeu de mediação: editores, livreiros, suplementos. O ensaio pergunta o que muda quando a recomendação passa a ser feita por sistemas que medem cliques e não leituras.`,
      `Book criticism has always depended on mediation: editors, booksellers, supplements. The essay asks what changes when recommendation is made by systems that measure clicks rather than readings.`));
    F.push(frame({
      recents: [["issue", ISSUE, "q88"], ["book", HB, "hb"], ["note", t("A dúvida de Bentinho", "Bentinho's doubt"), "bt"]], treeSel: "none", spineText: `${t("Fonte", "Source")} · ${ISSUE}`,
      cap: ["3g", t("Um artigo numa edição de revista (Escrever artigo, 1f): sem número, um só chip travado, “Artigo”; título e páginas do plano; a autoria não vem da edição, e o campo dela aparece já focado ao lado das páginas; “Detalhes” diz o que vem da edição (data e idioma)", "An article in a journal issue (Write article, 1f): no number, one locked chip, “Article”; title and pages from the plan; the authors do not come from the issue, and their field shows, focused, beside the pages; “Details” says what comes from the issue (date and language)")],
      panel: panelHead({ icon: "issue", title: t("Novo artigo", "New article") }) + composer({
        placeHtml: above(`${ic("issue", "i c-src")}<span>${t("Artigo de", "Article in")} <span style="color:var(--text-secondary)">${ISSUE}</span></span>`), title: a6.title, titleTag: fromPlan,
        row1: kindChip("doc", t("Artigo", "Article"), { dis: true }) + pagesChip(a6.pages, false) + authorsChip,
        row2: inhRow(t("Herdado da edição: outubro de 2026, português", "Inherited from the issue: October 2026, Portuguese")),
        text: artText,
      }) + foot({
        status: st(`${ic("issue", "i", "color:var(--text-tertiary)")}<span class="tx">${ISSUE} · ${t("3 de 6 escritos", "3 of 6 written")}</span>`, draftKept("16:40")),
        left: modeChip(),
        right: btn(t("Salvar e escrever o próximo", "Save and write the next one"), { k: "⌘⇧↵" }) + btn(t("Salvar", "Save"), { kind: "primary", k: "⌘↵" }),
      }),
    }));
    write("mock-03-part-composer", t("Composer de capítulo — T237", "Chapter composer — T237"), F);
  }

  // ===== 04 Add's "Continuar" =====
  {
    const F = [];
    const lastTitle = t("Aula 6 — Codificação e recuperação", "Lecture 6 — Encoding and retrieval");
    const sep2 = sep;
    const sourceBehind = `${panelHead({ icon: "book", title: t("Fonte", "Source") })}<div class="body"><div class="col"><div class="page">
${above(`${ic("topic", "i c-top")}<span>${t("Psicologia cognitiva › Memória", "Cognitive psychology › Memory")}</span>`)}
<div class="title">${lastTitle}</div>
<div class="meta"><span>${t("Nota pessoal", "Personal note")}</span>${sep2}<span>Helena Duarte</span>${sep2}<span>${t("2.031 palavras", "2,031 words")}</span>${sep2}<span>${t("adicionada hoje, 14:30", "added today, 14:30")}</span></div>
<div class="rule"></div>
<p class="preview">${t("A recuperação ativa fortalece o traço de memória mais do que reler. A aula compara o efeito de testagem com o espaçamento e mostra por que a sensação de fluência engana quem estuda.", "Active retrieval strengthens the memory trace more than rereading. The lecture compares the testing effect with spacing and shows why the feeling of fluency misleads students.")}</p>
<div class="kick" style="margin-top:28px">${t("Notas · 6", "Notes · 6")}</div>
<div class="toc">${[t("Recuperar fortalece mais que reler", "Retrieval beats rereading"), t("Efeito do espaçamento", "The spacing effect"), t("Fluência não é aprendizagem", "Fluency is not learning")].map((n) => `<div class="trow" style="grid-template-columns:20px 1fr auto">${ic("note", "i c-note")}<span class="nm" style="font:400 14px/20px var(--font-family-ui)">${n}</span><span class="pg">${t("hoje", "today")}</span></div>`).join("")}</div>
<div style="margin-top:10px;font-size:13px"><span class="lnk">${t("Ver as 6 notas", "See all 6 notes")}</span></div>
</div></div></div>`;
    const PAPER = "The Power of Testing Memory";
    const ISSUE = t("Quatro Cinco Um, nº 88", "Quatro Cinco Um, no. 88");
    const contRows = [
      ["book", t(`Novo capítulo em ${HB}`, `New chapter in ${HB}`), t("capítulo 6 · Buracos negros · rascunho de ontem", "chapter 6 · Black Holes · yesterday's draft"), "⌘⌥N"],
      ["paper", t(`Nova seção em ${PAPER}`, `New section in ${PAPER}`), t("seção 4", "section 4"), ""],
      ["issue", t(`Novo artigo em ${ISSUE}`, `New article in ${ISSUE}`), t("do plano: “A crítica e o algoritmo”", "from the plan: “Criticism and the algorithm”"), ""],
    ];
    const addMenu = `<div class="menu" style="right:16px;top:44px;width:452px" role="menu">
<div class="mi">${ic("file")}<div class="tt"><b>${t("Escolher arquivo…", "Choose a file…")}</b><span>${t("PDF, EPUB, Word, Markdown e texto", "PDF, EPUB, Word, Markdown and text")}</span></div>${K("⌘N")}</div>
<div class="mi">${ic("link")}<div class="tt"><b>${t("Colar link", "Paste a link")}</b><span>${t("uma página da web ou um vídeo", "a web page or a video")}</span></div></div>
<div class="mi">${ic("pencil")}<div class="tt"><b>${t("Escrever uma nota", "Write a note")}</b><span>${t("vai para Sem lugar até ganhar um tópico", "goes to No place until it gets a topic")}</span></div>${K("⌘⇧N")}</div>
<div class="mi">${ic("book")}<div class="tt"><b>${t("Novo livro, revista ou artigo…", "New book, journal or article…")}</b><span>${t("pelo título, ISBN, DOI ou link", "by title, ISBN, DOI or link")}</span></div></div>
<div class="msep"></div><div class="mh2">${t("Continuar", "Continue")}</div>
${contRows.map(([g, a, b, k], i) => `<div class="mi${i === 0 ? " on" : ""}">${ic(g)}<div class="tt"><b>${a}</b><span>${b}</span></div>${k ? K(k) : ""}</div>`).join("")}
<div class="msep"></div><div class="mh2">${t("Ao importar", "When importing")}</div>
<div class="opt on" style="margin:4px 4px 2px;padding:6px 10px"><span class="r"></span><div><b>${t("Segundo cérebro", "Second brain")}</b><span>${t("notas curtas, lugar na árvore e conexões · recomendado: há um modelo local pronto", "short notes, a place in the tree and connections · recommended: a local model is ready")}</span></div></div>
<div class="opt" style="margin:0 4px 2px;padding:6px 10px;border-color:transparent"><span class="r"></span><div><b>${t("Pesquisável e organizado", "Searchable and organized")}</b><span>${t("trechos para busca e lugar na árvore, sem notas", "passages for search and a place in the tree, without notes")}</span></div></div>
<div class="opt" style="margin:0 4px 2px;padding:6px 10px;border-color:transparent"><span class="r"></span><div><b>${t("Só guardar", "Just keep it")}</b><span>${t("o arquivo fica na Biblioteca, sem IA", "the file stays in the Library, without AI")}</span></div></div>
<div class="msep"></div>
<div class="mi">${ic("sliders")}<div class="tt"><b>${t("Mais opções de importação…", "More import options…")}</b></div></div></div>`;
    const aulaFrame = (o) => frame({ recents, treeSel: "aula6", spineText: t("Tópico · Memória", "Topic · Memory"), spineKind: "topic", ...o });
    F.push(aulaFrame({
      cap: ["4a", t("O menu Adicionar com o grupo “Continuar”: os três livros, artigos e revistas recentes, cada um com a próxima parte; o primeiro também por ⌘⌥N, de qualquer lugar", "The Add menu with the “Continue” group: the three recent books, papers and issues, each with its next part; the first also by ⌘⌥N, from anywhere")],
      addOpen: true, panel: sourceBehind, overlay: addMenu,
    }));
    const pal = `<div class="scrim"></div><div class="menu pal" role="dialog" aria-label="${t("Buscar, abrir ou perguntar", "Search, open or ask")}">
<div class="msearch" style="color:var(--text-primary)">${ic("search", "i", "color:var(--text-tertiary)")}<span>${t("capítulo", "chapter")}${caret(16)}</span></div>
<div class="mh2">${t("Continuar", "Continue")}</div>
${contRows.slice(0, 1).map(([g, a, b, k], i) => `<div class="mi${i === 0 ? " on" : ""}">${ic(g)}<div class="tt"><b>${a}</b><span>${b}</span></div>${k ? K(k) : ""}</div>`).join("")}
<div class="mh2">${t("Fontes", "Sources")}</div>
<div class="mi">${ic("book", "i c-src")}<div class="tt"><b>${t(`Capítulo 7 de ${HB}`, `Chapter 7 of ${HB}`)}</b><span>${c7.title}</span></div></div>
<div class="mi">${ic("book", "i c-src")}<div class="tt"><b>${t(`Capítulo 9 de ${HB}`, `Chapter 9 of ${HB}`)}</b><span>${ch(9).title}</span></div></div>
<div class="mfoot">${K("↵")} ${t("abre", "opens")} · ${K("↑")} ${K("↓")} ${t("escolhe", "choose")}</div></div>`;
    F.push(aulaFrame({
      cap: ["4b", t("⌘K com “capítulo”: os comandos “Continuar” que casam com a busca (só o livro; a seção e o artigo não dizem “capítulo”) antes das fontes; ↵ abre o composer já preenchido", "⌘K with “chapter”: the “Continue” commands that match the query (the book only; the section and the article do not say “chapter”) before the sources; ↵ opens the composer already filled in")],
      panel: sourceBehind, overlay: pal,
    }));
    F.push(frame({
      recents: [["note", t("A dúvida de Bentinho", "Bentinho's doubt"), "bt"]], treeSel: "aula6", spineText: t("Tópico · Memória", "Topic · Memory"), spineKind: "topic",
      cap: ["4c", t("⌘⌥N sem nenhum livro recente: nada abre, e a linha de status na base do painel diz o que fazer", "⌘⌥N with no recent book: nothing opens, and the status line at the panel's foot says what to do")],
      panel: sourceBehind + `<div class="foot"><div class="status" role="status" aria-live="polite" style="border-bottom:0">${st(`${ic("info", "i", "color:var(--state-info)")}<span class="tx">${t("Nenhum livro recente: abra um livro ou crie um pelo Adicionar.", "No recent book: open a book or create one from Add.")}</span>`)}</div></div>`,
    }));
    write("mock-04-add-continue", t("Adicionar › Continuar — T237", "Add › Continue — T237"), F);
  }

  // ===== 05 "Planejar pelo sumário" =====
  {
    const F = [];
    const rzMeta = metaOf([t("Livro", "Book"), "Sérgio Buarque de Holanda", t("Companhia das Letras, 2016", "Univ. of Notre Dame Press, 2012")]);
    const rzTabs = (on, n = 0) => tabs([[t("Capítulos", "Chapters"), n], [t("Visão geral", "Overview")], [t("Notas", "Notes"), 0], [t("Conexões", "Connections"), 0], [DET]], on);
    const G = "grid-template-columns:20px 44px minmax(0,1fr) auto";
    // an unknown line, in place, in a lighter tone than an error: an empty number field and two quiet ways out
    const unk = (line) => `<div class="srow chk" style="${G}"><span class="tw">${ic("q", "i", "color:var(--state-warning);width:14px;height:14px")}</span><span class="numin ph" role="spinbutton" aria-label="${t("Número do capítulo", "Chapter number")}">${t("nº", "no.")}</span><span class="nm" style="display:block;white-space:normal"><span class="raw" style="display:block;font-size:13px;line-height:20px;color:var(--text-secondary)">${line}</span><span class="fixacts">${btn(t("Manter como parte sem número", "Keep as an unnumbered part"), { kind: "quiet", cls: "sm" })}${btn(t("Deixar de fora", "Leave out"), { kind: "quiet", cls: "sm" })}</span></span><span class="pg" style="padding-top:4px"><span class="tag">${t("Linha não reconhecida", "Line not recognised")}</span></span></div>`;
    const okr = (c) => `<div class="srow" style="${G}"><span class="tw" style="color:var(--text-tertiary)">${ic("tick", "i", "width:14px;height:14px")}</span><span class="num">${c.n}</span><span class="nm"><span class="tx">${c.title}</span></span><span class="pg">p. ${c.start}</span></div>`;
    const dots = " .......... ";
    const pasted = [t(`Prefácio — Antonio Candido${dots}9`, `Foreword — Antonio Candido${dots}9`), ...RZC.map((c) => `${c.n}. ${c.title}${dots}${c.start}`), t(`Notas${dots}187`, `Notes${dots}187`)];
    // 5a: the paste step, empty
    F.push(rzFrame({
      cap: ["5a", t("“Planejar pelo sumário” (de 1b): o campo “Cole o sumário” vazio e focado, no lugar da lista; aceita o sumário copiado de um PDF, do site da editora ou digitado; nada é guardado ainda", "“Plan from the contents” (from 1b): the empty “Paste the table of contents” field, focused, in the list's place; it takes contents copied from a PDF, the publisher's site or typed; nothing is kept yet")],
      panel: srcHead() + srcBody({
        lead: placeNone, title: RZ, meta: rzMeta, tabRow: rzTabs(0),
        body: `<label class="kick" style="display:block;margin:20px 0 8px">${t("Cole o sumário", "Paste the table of contents")}</label>
<div class="props" style="grid-template-columns:minmax(0,1fr)"><span class="v ta focus" style="min-height:220px;color:var(--text-tertiary);white-space:pre-line;line-height:22px">${caret(16)}${t("Uma linha por capítulo, com ou sem número e página.\nExemplo:\n1. Fronteiras da Europa .......... 29\n2. Trabalho & aventura .......... 43", "One line per chapter, with or without number and page.\nFor example:\n1. Frontiers of Europe .......... 29\n2. Work and Adventure .......... 43")}</span></div>
<p class="hint" style="margin-top:10px">${t("Linhas que não parecem capítulo (prefácio, notas, índice) aparecem para você decidir.", "Lines that do not look like chapters (foreword, notes, index) show up for you to decide.")}</p>`,
        margin: bookMargin({ cover: coverR(), facts: factsR }),
      }) + foot({
        left: next(t("Próximo: cole o sumário; a prévia aparece aqui.", "Next: paste the contents; the preview shows here.")),
        right: btn(t("Cancelar", "Cancel"), { k: "Esc" }) + btn(t("Guardar plano", "Save plan"), { kind: "dis", k: "⌘↵" }),
      }),
    }));
    F.push(rzFrame({
      cap: ["5b", t("Colado: a prévia do plano com 7 capítulos reconhecidos; as 2 linhas para conferir ficam no lugar onde estavam, cada uma com um campo de número, “Manter como parte sem número” e “Deixar de fora”; nada é criado até “Guardar plano”", "Pasted: the plan's preview with 7 chapters recognised; the 2 lines to check stay where they stood, each with a number field, “Keep as an unnumbered part” and “Leave out”; nothing is made until “Save plan”")],
      panel: srcHead() + srcBody({
        lead: placeNone, title: RZ, meta: rzMeta, tabRow: rzTabs(0),
        body: `<div class="pasted">${ic("list", "i", "color:var(--text-tertiary)")}<span><b>${t("Cole o sumário", "Paste the table of contents")}</b> · ${t("colado: 9 linhas", "pasted: 9 lines")}</span><span class="sp"></span><span class="lnk">${t("Colar de novo", "Paste again")}</span></div>
<div class="kick" style="margin-top:18px;display:flex;gap:8px"><span>${t("7 capítulos reconhecidos", "7 chapters recognised")}</span><span style="text-transform:none;letter-spacing:0;font-weight:400;color:var(--text-secondary)">· ${t("2 linhas para conferir", "2 lines to check")}</span></div>
<div class="toc">${unk(pasted[0])}${RZC.map(okr).join("")}${unk(pasted[8])}</div>`,
        margin: bookMargin({ cover: coverR(), facts: factsR }),
      }) + foot({
        status: st(`${ic("q", "i", "color:var(--state-warning)")}<span class="tx">${t("2 linhas para conferir: sem escolha, ficam de fora do plano.", "2 lines to check: with no choice, they stay out of the plan.")}</span>`, `<span>${t("o plano fica guardado no livro", "the plan is kept in the book")}</span>`),
        left: next(t("Próximo: guardar; os capítulos viram linhas a escrever.", "Next: save; the chapters become rows to write.")),
        right: btn(t("Cancelar", "Cancel"), { k: "Esc" }) + btn(t("Guardar plano", "Save plan"), { kind: "primary", k: "⌘↵" }),
      }),
    }));
    F.push(rzFrame({
      cap: ["5c", t("Depois de “Guardar plano”: 0 de 7 escritos, os sete capítulos como linhas “a escrever” na grade da lista, com título e primeira página; o 1 vem a seguir; o foco em “Escrever capítulo 1”", "After “Save plan”: 0 of 7 written, the seven chapters as “to write” rows on the list's grid, with title and first page; 1 is up next; focus on “Write chapter 1”")],
      panel: srcHead() + srcBody({
        lead: placeNone, title: RZ, meta: rzMeta, tabRow: rzTabs(0),
        body: wbHead(RZC, 1, { focusBtn: true }) + `<div class="plist" role="list" aria-label="${t("Capítulos", "Chapters")}">${RZC.map((c) => prow(c, { nx: c.n === 1 })).join("")}</div>` + wbBelow(true, false),
        margin: bookMargin({ cover: coverR(), facts: factsR, plan: 7, planNote: t("2 linhas do sumário ficaram de fora", "2 lines of the contents were left out") }),
      }),
    }));
    write("mock-05-plan", t("Planejar pelo sumário — T237", "Plan from the contents — T237"), F);
  }

  // ===== 06 "Colar vários capítulos" =====
  {
    const F = [];
    const srow = (o) => `<div class="srow${o.skip ? " skip" : ""}" style="grid-template-columns:20px 34px minmax(0,1fr) auto${o.ex ? ";height:auto;min-height:56px;padding-top:7px;padding-bottom:7px" : ""}">${o.icon}<span class="num">${o.n ?? ""}</span><span class="nm" style="${o.ex ? "display:block" : ""}"><span style="display:flex;gap:8px;align-items:center;min-width:0"><span class="tx">${o.title}</span>${o.tag || ""}</span>${o.ex ? `<span class="raw" style="display:block;margin-top:2px">${o.ex}</span>` : ""}</span><span class="pg">${o.right}</span></div>`;
    const EX = [t("Gödel, 1949: uma solução em que se volta no tempo…", "Gödel, 1949: a solution that allows travel back in time…"),
      t("Juntar a relatividade geral e a mecânica quântica…", "Bringing general relativity and quantum theory together…"),
      t("Por que o universo se dá ao trabalho de existir?", "Why does the universe go to the bother of existing?")];
    const planTag = `<span class="tag">${t("do plano", "from the plan")}</span>`;
    const rows = (state) => [
      srow({ skip: true, icon: `<span class="tw">${ic("skip", "i", "width:14px;height:14px")}</span>`, title: t("Texto antes do primeiro título", "Text before the first heading"), right: `${state === "fail" ? t("38 palavras · não vira capítulo", "38 words · not a chapter") : t("38 palavras", "38 words")}${state === "fail" ? "" : btn(t("Juntar ao capítulo 10", "Add to chapter 10"), { kind: "quiet", cls: "sm" })}` }),
      ...[10, 11, 12].map((n, i) => {
        const c = ch(n);
        const words = [t("1.412 palavras", "1,412 words"), t("2.106 palavras", "2,106 words"), t("644 palavras", "644 words")][i];
        const right = state === "fail" ? (n === 12 ? `<span style="color:var(--state-warning);display:flex;gap:6px;align-items:center">${ic("warnline", "i", "width:14px;height:14px")}${t("não salvo", "not saved")}</span>` : `<span style="color:var(--state-success);display:flex;gap:6px;align-items:center">${ic("tick", "i", "width:14px;height:14px")}${t("salvo", "saved")}</span>`) : `${words} · p. ${c.start}`;
        return srow({ icon: `<span class="tw">${ic("doc", "i", "width:14px;height:14px")}</span>`, n, title: c.title, tag: planTag, right, ex: EX[i] });
      }),
    ].join("");
    const progLine = (w = 7) => { const r = CH.map((c) => (w > 7 && (c.n === 10 || c.n === 11) ? { ...c, s: "run" } : c)); return `<div class="wbhead" style="margin-top:16px"><span class="cnt">${cntHtml(w, 12, genOf(r))}</span>${segbar(r)}</div>`; };
    const pastedLine = `<div class="pasted">${ic("doc", "i", "color:var(--text-tertiary)")}<span><b>${t("Colar vários capítulos", "Paste several chapters")}</b> · ${t("colado: 4.200 palavras, 3 títulos #", "pasted: 4,200 words, 3 # headings")}</span><span class="sp"></span><span class="lnk">${t("Colar de novo", "Paste again")}</span></div>`;
    F.push(hbFrame({
      cap: ["6a", t("“Colar vários capítulos” no livro em andamento: o texto dividido pelos títulos #, mostrado no editor de estrutura em modo prévia; os números e títulos casam com o plano; nada é criado ainda", "“Paste several chapters” into the book in progress: the text split at its # headings, shown in the structure editor's preview mode; numbers and titles match the plan; nothing is made yet")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(0),
        body: progLine() + pastedLine + `<div class="kick" style="margin-top:18px">${t("Serão criados 3 capítulos: 10, 11 e 12", "3 chapters will be created: 10, 11 and 12")}</div><div class="toc">${rows("preview")}</div>
<p class="hint" style="margin-top:10px">${t("O texto antes do primeiro título não entra, a menos que você o junte ao capítulo 10.", "The text before the first heading is left out unless you add it to chapter 10.")}</p>`,
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }) + foot({
        status: st(`<span class="tx">${t("Cada capítulo vira uma fonte dentro do livro, com as notas geradas depois.", "Each chapter becomes a source inside the book, with notes generated afterwards.")}</span>`),
        left: modeChip(),
        right: btn(t("Cancelar", "Cancel"), { k: "Esc" }) + btn(t("Criar 3 capítulos", "Create 3 chapters"), { kind: "primary", k: "⌘↵" }),
      }),
    }));
    F.push(hbFrame({
      pill: { dot: false, text: t("Gerando notas de 3 fontes", "Generating notes for 3 sources") },
      cap: ["6b", t("Falha no meio: dois capítulos salvos, o 12 não; a linha diz “2 de 3 capítulos salvos” e “Tentar de novo” retoma só o que falta", "A failure midway: two chapters saved, 12 not; the line says “2 of 3 chapters saved” and “Try again” resumes only what is missing")],
      panel: srcHead() + srcBody({
        lead: placeH, title: HB, meta: bookMeta(), tabRow: bookTabs(0, 9),
        body: progLine(9) + pastedLine + `<div class="kick" style="margin-top:18px">${t("2 de 3 capítulos salvos · falta o 12", "2 of 3 chapters saved · 12 is missing")}</div><div class="toc">${rows("fail")}</div>`,
        margin: bookMargin({ cover: coverH(), facts: factsH, plan: 12 }),
      }) + foot({
        status: st(`${ic("warnline", "i", "color:var(--state-warning)")}<span class="tx"><b>${t("2 de 3 capítulos salvos", "2 of 3 chapters saved")}</b> · ${t("o capítulo 12 não foi salvo porque o disco estava cheio; o texto dele continua aqui.", "chapter 12 was not saved because the disk was full; its text is still here.")}</span>`),
        left: modeChip(),
        right: btn(t("Fechar", "Close"), { k: "Esc" }) + btn(t("Tentar de novo", "Try again"), { kind: "primary", k: "⌘↵", icon: "refresh" }),
      }),
    }));
    write("mock-06-paste-several", t("Colar vários capítulos — T237", "Paste several chapters — T237"), F);
  }

  // ===== 07 the container entry =====
  {
    const F = [];
    const entryHead = (q, line = "", chipLabel = t("Livro", "Book"), chipIcon = "book", textLabel = t("Texto do livro inteiro", "Whole book text"), extra = "") => `<div class="kick" style="margin-bottom:4px">${t("Título, ISBN, DOI ou link", "Title, ISBN, DOI or link")}</div>
<div class="title focus${/^[0-9]/.test(q) ? " idn" : ""}">${q}${caret()}</div>
<div class="meta" style="margin-top:8px">${kindChip(chipIcon, chipLabel)}${extra}${extra ? `</div><div class="meta" style="margin-top:2px">` : ""}${disc(textLabel, t("opcional", "optional"))}</div>${line}`;
    const cand = (o) => `<div style="display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:14px;align-items:center;padding:10px 12px;border-radius:8px;${o.sel ? "background:var(--surface-selected);box-shadow:inset 0 0 0 1px var(--accent);" : "border-bottom:1px solid var(--border-subtle);"}">
<span>${o.nocover ? "" : o.cover || `<span style="display:block;width:40px;height:60px;border-radius:3px;border:1px dashed var(--border-strong)"></span>`}</span>
<div style="min-width:0"><div style="font:550 16px/22px var(--font-family-reading);color:var(--text-primary)">${o.title}</div><div style="font-size:13px;color:var(--text-secondary);margin-top:2px">${o.line}</div><div style="font-size:12px;color:var(--text-tertiary);margin-top:2px">${o.ids}</div></div>
<div>${o.sel ? btn(t("Usar estes dados", "Use these details"), { kind: "primary", k: "↵" }) : `<span class="quietinfo">${o.src}</span>`}</div></div>`;
    const entryPanel = (body, footer) => `${panelHead({ icon: "book", title: t("Novo livro, revista ou artigo", "New book, journal or article") })}<div class="body"><div class="col"><div class="page">${body}</div></div></div>${footer}`;
    const recents7 = recents.filter((r) => r[2] !== "rz");
    const efr = (o) => frame({ recents: recents7, treeSel: "none", spineText: t("Biblioteca · Livros", "Library · Books"), ...o });
    const q = RZ;
    F.push(efr({
      cap: ["7a", t("Uma entrada só, “Título, ISBN, DOI ou link”: enquanto o título assenta (900 ms), a linha já diz o que será enviado ao catálogo, antes de qualquer pedido", "One entry, “Title, ISBN, DOI or link”: while the title settles (900 ms), the line already says what will be sent to the catalogue, before any request")],
      panel: entryPanel(entryHead(q, `<div class="above" style="margin-top:12px;color:var(--text-secondary)">${ic("globe")}<span>${t(`Será enviado ao catálogo: <b style="color:var(--text-primary);font-weight:550">${q}</b>`, `Will be sent to the catalogue: <b style="color:var(--text-primary);font-weight:550">${q}</b>`)}</span></div>`) +
        `<p class="hint" style="margin-top:18px">${t("Um ISBN ou um DOI é reconhecido aqui no Mac; um link vai para “Colar link”.", "An ISBN or a DOI is recognised here on the Mac; a link goes to “Paste a link”.")}</p>`,
        foot({ left: next(t("Próximo: escolha um registro do catálogo, ou crie o livro só com o título.", "Next: pick a catalogue record, or create the book with just its title.")), right: btn(t("Criar livro", "Create book"), { kind: "primary", k: "⌘↵" }) })),
    }));
    F.push(efr({
      cap: ["7b", t("Os registros do catálogo em linhas (a linha agora diz o que foi enviado); nada se aplica sem “Usar estes dados”; capa só onde há uma", "Catalogue records as rows (the line now says what was sent); nothing applies without “Use these details”; a cover only where there is one")],
      panel: entryPanel(entryHead(q, `<div class="above" style="margin-top:12px;color:var(--text-secondary)">${ic("globe")}<span>${t(`Enviado ao catálogo (Open Library e Google Books): <b style="color:var(--text-primary);font-weight:550">${q}</b>`, `Sent to the catalogue (Open Library and Google Books): <b style="color:var(--text-primary);font-weight:550">${q}</b>`)}</span></div>`) +
        `<div class="kick" style="margin-top:20px;display:flex"><span style="flex:1">${t("No catálogo · 3 registros", "In the catalogue · 3 records")}</span><span style="text-transform:none;letter-spacing:0;font-weight:400">${K("↑")} ${K("↓")} ${t("escolhe", "choose")}</span></div><div role="listbox">
${cand({ sel: true, cover: coverR(40, 60, true), title: RZ, line: t("Sérgio Buarque de Holanda · Companhia das Letras, 2016 · edição crítica", "Sérgio Buarque de Holanda · University of Notre Dame Press, 2012"), ids: `ISBN ${L === "pt" ? ISBN_R : ISBN_REN} · Open Library` })}
${cand({ title: RZ, line: t("Sérgio Buarque de Holanda · Companhia das Letras, 1995 · 26ª edição", "Sérgio Buarque de Holanda · trans. G. Harvey Summ · 2012"), ids: t("ISBN no registro · sem capa", "ISBN in the record · no cover"), src: "Google Books" })}
${cand({ cover: coverR2(), title: "Raízes do Brasil", line: t("Sérgio Buarque de Holanda · José Olympio, 1936 · 1ª edição", "Sérgio Buarque de Holanda · José Olympio, 1936 · first edition (Portuguese)"), ids: t("sem ISBN no registro", "no ISBN in the record"), src: "Open Library" })}</div>`,
        foot({ left: next(t("Próximo: escolha um registro com ↵, ou crie só com o título.", "Next: pick a record with ↵, or create with just the title.")), right: btn(t("Criar livro", "Create book"), { k: "⌘↵" }) })),
    }));
    const globe = `<span class="prov" title="${t("do catálogo", "from the catalogue")}">${ic("globe", "i", "width:14px;height:14px")}</span>`;
    const sheet7cBody = (isbnTyped = false) => `
<div style="display:flex;gap:14px;align-items:flex-end;margin-bottom:16px">${coverR(80, 120)}<div style="font-size:12px;color:var(--text-tertiary);line-height:16px">${t("Capa da Open Library", "Cover from Open Library")}</div></div>
<div class="props">
<span class="k2">${t("Autoria", "Creators")}</span><span class="v"><span class="tx">Sérgio Buarque de Holanda</span>${globe}</span>
<span class="k2">${t("Editora", "Publisher")}</span><span class="v"><span class="tx">${t("Companhia das Letras", "Univ. of Notre Dame Press")}</span>${globe}</span>
<span class="k2">${t("Ano", "Year")}</span><span class="v" style="max-width:160px"><span class="tx">${t("2016", "2012")}</span>${globe}</span>
<span class="k2">ISBN-13</span><span class="v" style="max-width:240px"><span class="tx">${L === "pt" ? ISBN_R : ISBN_REN}</span>${isbnTyped ? "" : globe}</span>
<span class="k2">${t("Idioma", "Language")}</span><span class="v" style="max-width:240px"><span class="tx">${t("Português", "English")}</span>${globe}</span>
${L === "pt" ? `<span class="k2">Edição</span><span class="v" style="max-width:240px"><span class="tx">edição crítica</span>${globe}</span>` : `<span class="k2">Edition</span><span class="v empty" style="max-width:240px">Optional</span>`}
</div>`;
    const sheet7c = () => sheet(`<b>${DET}</b><span>·</span>${ic("globe", "i", "width:14px;height:14px;color:var(--text-tertiary)")}<span>${t("do catálogo, tudo editável", "from the catalogue, all editable")}</span>`, sheet7cBody(), DET);
    F.push(efr({
      cap: ["7c", t("O registro escolhido preenche a página e a folha (marcas do globo, capa real); “Criar livro” ⌘↵ cria só o livro e abre a página dele em “Capítulos” (1b)", "The chosen record fills the page and the sheet (globe marks, real cover); “Create book” ⌘↵ makes just the book and opens its page on “Chapters” (1b)"),
        t("O registro escolhido preenche a página e a gaveta (marcas do globo, capa real); “Criar livro” ⌘↵ cria só o livro e abre a página dele em “Capítulos” (1b)", "The chosen record fills the page and the drawer (globe marks, real cover); “Create book” ⌘↵ makes just the book and opens its page on “Chapters” (1b)")],
      panel: `${panelHead({ icon: "book", title: t("Novo livro", "New book") })}<div class="body"><div class="col"><div class="page">
${above(`${ic("topic", "i c-top")}<span>${t("O lugar na árvore vem das notas dos capítulos", "Its place in the tree comes from the chapters' notes")}</span>`)}
<div class="title">${RZ}</div>
<div class="meta">${kindChip("book", t("Livro", "Book"))}<span class="mt"><span>Sérgio Buarque de Holanda</span>${sep}<span>${t("Companhia das Letras, 2016", "Notre Dame, 2012")}</span></span>${disc(DET, "", true)}</div>
<div class="rule"></div>
<div class="line" style="margin-top:18px;align-items:flex-start">${ic("info", "i", "margin-top:2px")}<span>${t("Sem texto, o livro é criado com a ficha e a capa; os capítulos vêm depois, um por vez, ou todos pelo sumário.", "Without text, the book is made with its record and cover; the chapters come later, one at a time, or all from the contents.")}</span></div>
</div></div>${sheet7c()}</div>${foot({
        status: st(`${ic("okfill", "i ok")}<span class="tx">${t("Dados aplicados da <b>Open Library</b>.", "Record applied from <b>Open Library</b>.")}</span><span class="lnk">${t("Desfazer", "Undo")}</span>`),
        right: btn(t("Criar livro", "Create book"), { kind: "primary", k: "⌘↵" }),
      })}`,
    }));
    // D5: an ISBN or a DOI with one catalogue record: the record fills the empty fields on arrival (globe marks, as in
    // import 4b), the typed identifier stays (no globe), "Desfazer" goes back to the entry, and the primary is live
    const filled = ({ head, icon, lead, title, chip, mt, sheetBody, info, status, create }) => `${panelHead({ icon, title: head })}<div class="body"><div class="col"><div class="page">
${above(lead)}
<div class="title">${title}</div>
<div class="meta">${chip}<span class="mt">${mt}</span>${disc(DET, "", true)}</div>
<div class="rule"></div>
<div class="line" style="margin-top:18px;align-items:flex-start">${ic("info", "i", "margin-top:2px")}<span>${info}</span></div>
</div></div>${sheet(`<b>${DET}</b><span>·</span>${ic("globe", "i", "width:14px;height:14px;color:var(--text-tertiary)")}<span>${t("do catálogo, tudo editável", "from the catalogue, all editable")}</span>`, sheetBody, DET)}</div>${foot({
        status: st(`${ic("okfill", "i ok")}<span class="tx">${status}</span><span class="lnk">${t("Desfazer", "Undo")}</span>`),
        right: btn(create, { kind: "primary", k: "⌘↵" }),
      })}`;
    const recog = (what, rest) => `${ic("okfill", "i", "color:var(--state-success)")}<span style="color:var(--text-secondary)"><b style="color:var(--text-primary);font-weight:550">${what}</b> · ${rest}</span>`;
    const PAPERT = "The Power of Testing Memory: Basic Research and Implications for Educational Practice";
    F.push(efr({
      cap: ["7d", t("Um DOI colado: reconhecido aqui (o tipo vai para “Artigo acadêmico”) e enviado ao Crossref; o único registro preenche na chegada os campos vazios (marcas do globo), o DOI digitado fica; “Desfazer” volta à entrada; “Criar artigo acadêmico” ⌘↵ já vale", "A pasted DOI: recognised here (the type moves to “Academic paper”) and sent to Crossref; the one record fills the empty fields on arrival (globe marks), the typed DOI stays; “Undo” goes back to the entry; “Create paper” ⌘↵ is live at once"),
        t("Um DOI colado: o único registro do Crossref preenche na chegada os campos vazios (marcas do globo, na gaveta); o DOI digitado fica; “Criar artigo acadêmico” ⌘↵ já vale", "A pasted DOI: Crossref's one record fills the empty fields on arrival (globe marks, in the drawer); the typed DOI stays; “Create paper” ⌘↵ is live at once")],
      panel: filled({
        head: t("Novo artigo acadêmico", "New academic paper"), icon: "paper",
        lead: recog(t("DOI reconhecido", "DOI recognised"), t("o tipo foi para Artigo acadêmico", "the type is now Academic paper")),
        title: PAPERT, chip: kindChip("paper", t("Artigo acadêmico", "Academic paper")),
        mt: `<span>Roediger, Karpicke</span>${sep}<span>2006</span>`,
        info: t("Sem texto, o artigo é criado com a ficha; as seções vêm depois, uma por vez.", "Without text, the paper is made with its record; the sections come later, one at a time."),
        sheetBody: `
<div class="props">
<span class="k2 at">${t("Autoria", "Creators")}</span><span class="v ta" style="min-height:32px"><span>Henry L. Roediger III, Jeffrey D. Karpicke</span>${globe}</span>
<span class="k2 at">${t("Veículo", "Venue")}</span><span class="v ta" style="min-height:32px"><span>Perspectives on Psychological Science</span>${globe}</span>
<span class="k2">${t("Ano", "Year")}</span><span class="v" style="max-width:160px"><span class="tx">2006</span>${globe}</span>
<span class="k2">Volume</span><span class="v" style="max-width:96px"><span class="tx">1</span>${globe}</span>
<span class="k2">${t("Páginas", "Pages")}</span><span class="v" style="max-width:160px"><span class="tx">181–210</span>${globe}</span>
<span class="k2">DOI</span><span class="v"><span class="tx">${DOI}</span></span>
<span class="k2">${t("Idioma", "Language")}</span><span class="v" style="max-width:240px"><span class="tx">${t("Inglês", "English")}</span>${globe}</span>
</div>
<p class="hint w-only" style="margin-top:16px">${t("O DOI é o que você colou; o catálogo só preenche campos vazios.", "The DOI is the one you pasted; the catalogue only fills empty fields.")}</p>`,
        status: t("Preenchido pelo catálogo: o único registro deste DOI, do <b>Crossref</b>.", "Filled in from the catalogue: the only record for this DOI, from <b>Crossref</b>."),
        create: t("Criar artigo acadêmico", "Create paper"),
      }),
    }));
    F.push(efr({
      cap: ["7e", t("Busca no catálogo desligada: nada é enviado, a linha leva a Ajustes › Integrações; o livro é criado só com o título (o idioma fica a detectar, 3e)", "Catalogue lookup off: nothing is sent, the line leads to Settings › Integrations; the book is made with just its title (its language left to detect, 3e)")],
      panel: entryPanel(entryHead(VS, `<div class="line" style="margin-top:14px">${ic("lock", "i", "color:var(--text-tertiary)")}<span>${t("A busca no catálogo está desligada.", "Catalogue lookup is off.")} <span class="lnk">${t("Ligar em Ajustes › Integrações", "Turn it on in Settings › Integrations")}</span></span></div>`) +
        `<p class="hint" style="margin-top:14px">${t("Autoria, editora e o resto ficam em “Detalhes” do livro, para preencher agora ou depois.", "Creators, publisher and the rest are in the book's “Details”, to fill in now or later.")}</p>`,
        foot({ left: next(t("Próximo: crie o livro só com o título; sem texto, só a ficha.", "Next: create the book with just its title; without text, just the record.")), right: btn(t("Criar livro", "Create book"), { kind: "primary", k: "⌘↵" }) })),
    }));
    // 7f: an ISBN typed: recognised on the Mac, the catalogue asked at once; its one record fills the empty fields (D5)
    F.push(efr({
      cap: ["7f", t("Um ISBN digitado: reconhecido aqui no Mac (o tipo fica Livro) e enviado ao catálogo na hora; o único registro preenche na chegada os campos vazios, com a capa; o ISBN digitado fica; “Criar livro” ⌘↵ já vale (uma busca por título, 7b, mantém a escolha)", "A typed ISBN: recognised here on the Mac (the type stays Book) and sent to the catalogue at once; the one record fills the empty fields on arrival, with its cover; the typed ISBN stays; “Create book” ⌘↵ is live at once (a title search, 7b, keeps the choice)"),
        t("Um ISBN digitado: o único registro preenche na chegada os campos vazios (na gaveta, com a capa); o ISBN digitado fica; “Criar livro” ⌘↵ já vale", "A typed ISBN: the one record fills the empty fields on arrival (in the drawer, with its cover); the typed ISBN stays; “Create book” ⌘↵ is live at once")],
      panel: filled({
        head: t("Novo livro", "New book"), icon: "book",
        lead: recog(t("ISBN reconhecido", "ISBN recognised"), t("o tipo é Livro", "the type is Book")),
        title: RZ, chip: kindChip("book", t("Livro", "Book")),
        mt: `<span>Sérgio Buarque de Holanda</span>${sep}<span>${t("Companhia das Letras, 2016", "Notre Dame, 2012")}</span>`,
        info: t("Sem texto, o livro é criado com a ficha e a capa; os capítulos vêm depois, um por vez, ou todos pelo sumário.", "Without text, the book is made with its record and cover; the chapters come later, one at a time, or all from the contents."),
        sheetBody: sheet7cBody(true),
        status: t("Preenchido pelo catálogo: o único registro deste ISBN, da <b>Open Library</b>.", "Filled in from the catalogue: the only record for this ISBN, from <b>Open Library</b>."),
        create: t("Criar livro", "Create book"),
      }),
    }));
    // 7g: "Edição de periódico" (the type label, D8) set by hand: its required publication title beside the chip
    const pubChip = `<span class="fieldchip req" aria-label="${t("Nome da publicação, obrigatório", "Publication title, required")}"><span class="lb">${t("Nome da publicação", "Publication title")}</span>Quatro Cinco Um</span>`;
    F.push(efr({
      cap: ["7g", t("Uma edição de revista: o chip mudado à mão para “Edição de periódico” (o nome do tipo) traz ao lado o nome da publicação, obrigatório; o título é o da edição; sem registro no catálogo, “Criar edição” ⌘↵ cria só com o que foi digitado", "A journal issue: the chip set by hand to “Periodical issue” (the type's name) brings the publication title beside it, required; the title is the issue's; with no catalogue record, “Create issue” ⌘↵ makes it with what was typed")],
      panel: entryPanel(entryHead(ISSUE, `<div class="above" style="margin-top:12px;color:var(--text-secondary)">${ic("globe")}<span>${t(`Enviado ao catálogo: <b style="color:var(--text-primary);font-weight:550">${ISSUE}</b> · nenhum registro`, `Sent to the catalogue: <b style="color:var(--text-primary);font-weight:550">${ISSUE}</b> · no record`)}</span></div>`, t("Edição de periódico", "Periodical issue"), "issue", t("Texto da edição", "Issue text"), pubChip) +
        `<p class="hint" style="margin-top:18px">${t("Data, número e idioma ficam em “Detalhes” da edição; os artigos herdam a data e o idioma, não a autoria.", "Date, number and language are in the issue's “Details”; its articles inherit the date and language, not the authors.")}</p>`,
        foot({ left: next(t("Próximo: crie a edição; os artigos vêm depois, um por vez ou pelo sumário.", "Next: create the issue; the articles come later, one at a time or from the contents.")), right: btn(t("Criar edição", "Create issue"), { kind: "primary", k: "⌘↵" }) })),
    }));
    write("mock-07-container-entry",t("Novo livro, revista ou artigo — T237", "New book, journal or article — T237"), F);
  }

  // ===== 08 editing in place: the title, the form in "Detalhes", the lock, the guard =====
  const c7Text = (fixed = true, hl = false) => {
    const word = fixed ? "Hawking" : "Hawkins";
    const w = hl ? `<span class="hl">${word}</span>${caret()}` : word;
    return t(
      `# Notas de leitura — capítulo 7

A área do horizonte de eventos nunca diminui: quando dois buracos negros se juntam, o horizonte final é maior que a soma dos dois. Hawking compara isso à segunda lei da termodinâmica.

Bekenstein propôs que essa área mede a entropia do buraco negro. Hawking resistiu à ideia até calcular, em 1974, que um buraco negro emite partículas: a radiação de ${w}.

## Consequências
- Um buraco negro tem temperatura, e quanto menor a massa, mais quente ele é.
- Buracos negros primordiais pequenos já teriam evaporado.
- A radiação vem de pares de partículas virtuais na borda do horizonte.`,
      `# Reading notes — chapter 7

The area of the event horizon never decreases: when two black holes merge, the final horizon is larger than the two put together. Hawking compares this to the second law of thermodynamics.

Bekenstein proposed that this area measures the black hole's entropy. Hawking resisted the idea until he worked out, in 1974, that a black hole emits particles: ${w} radiation.

## Consequences
- A black hole has a temperature, and the smaller its mass, the hotter it is.
- Small primordial black holes would have evaporated by now.
- The radiation comes from pairs of virtual particles at the edge of the horizon.`);
  };
  const BEFORE = t("Ao salvar, nada é gerado. Depois você escolhe se atualiza as notas.", "Saving generates nothing. Afterwards you choose whether to update the notes.");
  const beforeSt = (rt = "") => st(`${ic("info", "i", "color:var(--state-info)")}<span class="tx">${BEFORE}</span>`, rt);
  const editFoot = (o = {}) => foot({
    status: o.status ?? beforeSt(), strip: o.strip || "",
    left: o.left ?? `<span class="next"><span class="chg" style="margin:0"></span><span class="tx">${o.count || t("2 alterações não salvas: páginas e tags", "2 unsaved changes: pages and tags")}</span></span>`,
    right: btn(t("Cancelar", "Cancel"), { k: "Esc" }) + btn(t("Salvar alterações", "Save changes"), { kind: o.dis ? "dis" : "primary", k: "⌘↵" }),
  });
  // the pages of chapter 7: stored, the person's edit, the other side's edit (for the conflict)
  const P0 = c7.pages, P1 = t("117–131", "103–115"), P2 = t("117–133", "103–117");
  const c7MetaP = (pages = P0) => metaOf([t("Capítulo de livro", "Book chapter"), "Stephen Hawking", `p. ${pages}`, t("12 notas", "12 notes")]);
  const chgK = `<span class="chg" aria-label="${t("alterado", "changed")}"></span>`;
  // one row of the import set's label-left form (9a): label, field; in reading the same grid with borderless values
  // D6: short fields are sized to their content (a number 96, pages and year 160, an ISBN or a select 240); the label
  // column and the fields' left edge stay where they are
  const fRow = (label, inner, { chg = false, cls = "", after = "", at = false, w = 0 } = {}) => `<span class="k2${at || after ? " at" : ""}">${label}${chg ? chgK : ""}</span><div class="fv"><span class="v${cls ? " " + cls : ""}"${w ? ` style="max-width:${w}px"` : ""}>${inner}</span>${after}</div>`;
  const tx = (s) => `<span class="tx">${s}</span>`;
  const langSel = `${tx(t("Português", "English"))}${ic("chevd", "i", "margin-left:auto;color:var(--text-secondary)")}`;
  const tagChips = (two = true) => `<span class="chip small">${t("entropia", "entropy")}</span>${two ? `<span class="chip small">${t("radiação de Hawking", "Hawking radiation")}</span>` : ""}`;
  const c7Form = ({ rev = false } = {}) => `<div class="ftitle"><b>${t("Editar fonte", "Edit source")}</b><span class="sp"></span></div>
<div class="props fw">
${fRow(t("Número do capítulo", "Chapter number"), tx("7"), { w: 96 })}
${fRow(t("Páginas", "Pages"), tx(P1), { chg: true, w: 160, cls: rev ? "rev" : "", after: rev ? `<div class="also">${t(`Mudou também: ${P2}`, `Also changed: ${P2}`)}</div>` : "" })}
${fRow(t("Autoria", "Creators"), tx("Stephen Hawking"))}
${fRow(t("Idioma", "Language"), langSel, { w: 240 })}
${fRow("Tags", tagChips() + (rev ? "" : caret(16)), { chg: true, cls: rev ? "rev" : "focus" })}
${fRow(t("Contexto", "Context"), t("Opcional", "Optional"), { cls: "ta empty", at: true })}
</div>`;
  const versions = `<div class="kick" style="margin-top:26px">${t("Versões anteriores", "Earlier versions")}</div>
<div class="toc">${[[t("Atual", "Current"), t("hoje, 15:20", "today, 15:20")], [t("Texto anterior", "Previous text"), t("12/11, 21:05", "11/12, 21:05")]].map(([a, b]) => `<div class="trow" style="grid-template-columns:20px minmax(0,1fr) auto">${ic("doc", "i", "color:var(--text-tertiary)")}<span class="nm" style="font:400 14px/20px var(--font-family-ui)">${a}</span><span class="pg">${b}</span></div>`).join("")}</div>`;
  const lockBar = (label) => `<span class="b dis" aria-disabled="true" aria-describedby="why-lock">${ic("pencil")}${label}</span><span class="why" id="why-lock">${ic("clock", "i", "width:14px;height:14px")}${WAIT}</span>`;
  const c7Read = ({ extra = "", dis = false, n = 7, pages = P1, ctx = false } = {}) => `<div class="tabbar">${dis ? lockBar(`${t("Editar fonte", "Edit source")}${K("E")}`) : `${btn(t("Editar fonte", "Edit source"), { icon: "pencil", k: "E" })}${extra}`}</div>
<div class="props fw">
${fRow(t("Número do capítulo", "Chapter number"), tx(String(n)), { cls: "rd" })}
${fRow(t("Páginas", "Pages"), tx(pages), { cls: "rd" })}
${fRow(t("Autoria", "Creators"), tx("Stephen Hawking"), { cls: "rd" })}
${fRow(t("Idioma", "Language"), tx(t("Português", "English")), { cls: "rd" })}
${fRow("Tags", tagChips(n === 7), { cls: "rd" })}
${fRow(t("Contexto", "Context"), ctx ? tx(ctx) : `<span style="color:var(--text-tertiary)">—</span>`, { cls: "rd" })}
</div>${versions}`;
  const c9 = ch(9);
  const c9Lead = partLine(9);
  const c9Tabs = (on) => tabs([[t("Visão geral", "Overview")], [t("Notas", "Notes"), 4], [t("Conexões", "Connections"), 0], [t("Conteúdo", "Content")], [DET]], on);
  const c9Meta = metaOf([t("Capítulo de livro", "Book chapter"), "Stephen Hawking", `p. ${c9.pages}`]);
  const runLine = `<div class="line info"><span class="spin"></span><span class="tx2"><b>${t("Gerando notas", "Generating notes")}</b> · ${t("4 até agora · faltam cerca de 3 min", "4 so far · about 3 min left")}</span></div>`;
  const c9Frame = (o) => frame({ recents, treeSel: "none", spineText: `${t("Fonte", "Source")} · ${HB}`, pill: PILL1, ...o });
  const formOpen = (o) => srcBody({ lead: partLine(7), title: c7.title, titleField: true, meta: c7MetaP(o.metaPages || P0), tabRow: c7Tabs(4), body: c7Form({ rev: !!o.rev }), margin: partCard() });
  {
    const F = [];
    F.push(c7Frame({
      cap: ["8a", t("“Renomear” ao lado do h1: o título vira um campo dentro do próprio h1 (aqui corrigindo “negos”); ↵ salva, Esc cancela, e o foco volta a “Renomear”", "“Rename” beside the h1: the title becomes a field inside the h1 itself (here fixing “negos”); ↵ saves, Esc cancels, and the focus returns to “Rename”")],
      panel: srcHead() + srcBody({ lead: partLine(7), title: c7.title, h1Edit: true, meta: c7MetaP(), tabRow: c7Tabs(0), body: c7Overview, margin: partCard() }),
    }));
    F.push(c7Frame({
      cap: ["8b", t("“Editar fonte” (E) abre o formulário ali mesmo: o h1 vira o campo “Título” (como no formulário de edição aceito) e “Renomear” some; “Detalhes” vira as linhas de rótulo à esquerda; os pontos marcam as 2 alterações", "“Edit source” (E) opens the form right there: the h1 becomes the “Title” field (as in the accepted edit form) and “Rename” hides; “Details” becomes the label-left rows; the dots mark the 2 changes")],
      panel: srcHead() + formOpen({}) + editFoot(),
    }));
    // 8c: the book's form with "Buscar no catálogo": the change list per field, typed values unticked
    const cb = (on) => `<span class="cb${on ? " on" : ""}">${on ? ic("tick") : ""}</span>`;
    const chgRow = (on, field, from, to, typed = false, empty = false) => `<div class="chg-row">${cb(on)}<div><div class="f">${field}${typed ? `<span class="tag">${t("você digitou", "you typed")}</span>` : ""}</div><div><span class="from"${empty ? ' style="text-decoration:none;font-style:italic"' : ""}>${from}</span> → <span class="to">${to}</span></div></div></div>`;
    const catSheet = sheet(`<b>${t("Buscar no catálogo", "Look up in the catalogue")}</b><span>· Open Library</span>`, `
<div class="above" style="color:var(--text-secondary);white-space:normal;align-items:flex-start">${ic("globe", "i", "margin-top:2px")}<span>${t(`Enviado: ISBN ${(L === "pt" ? ISBN_H : ISBN_HEN).replace(/-/g, "")}`, `Sent: ISBN ${(L === "pt" ? ISBN_H : ISBN_HEN).replace(/-/g, "")}`)}</span></div>
<div class="kick" style="margin-top:14px">${t("3 campos diferentes", "3 fields differ")}</div>
${chgRow(true, t("Subtítulo", "Subtitle"), t("vazio", "empty"), t("Do Big Bang aos buracos negros", "From the Big Bang to Black Holes"), false, true)}
${chgRow(true, t("Número de páginas", "Page count"), t("256", "212"), t("272", "224"))}
${chgRow(false, t("Autoria", "Creators"), "S. Hawking", "Stephen Hawking", true)}
<p class="hint" style="margin-top:12px">${t("Iguais: editora, ano, ISBN e idioma. O que você digitou começa desmarcado.", "Unchanged: publisher, year, ISBN and language. What you typed starts unticked.")}</p>
<div style="display:flex;gap:8px;margin-top:16px">${btn(t("Aplicar 2 campos", "Apply 2 fields"), { kind: "primary" })}</div>`, t("Buscar no catálogo", "Look up in the catalogue"));
    const bookForm = `<div class="ftitle"><b>${t("Editar fonte", "Edit source")}</b><span class="sp"></span>${btn(t("Buscar no catálogo", "Look up in the catalogue"), { icon: "globe", cls: "sm" })}</div>
<div class="props fw">
${fRow(t("Subtítulo", "Subtitle"), t("Opcional", "Optional"), { cls: "empty" })}
${fRow(t("Autoria", "Creators"), tx("S. Hawking"))}
${fRow(t("Editora", "Publisher"), tx(t("Intrínseca", "Bantam")))}
${fRow(t("Ano", "Year"), tx(t("2015", "1998")), { w: 160 })}
${fRow("ISBN-13", tx(L === "pt" ? ISBN_H : ISBN_HEN), { w: 240 })}
${fRow(t("Número de páginas", "Page count"), tx(t("256", "212")), { w: 96 })}
${fRow(t("Idioma", "Language"), langSel, { w: 240 })}
${fRow(t("Edição", "Edition"), t("Opcional", "Optional"), { cls: "empty", w: 240 })}
</div>`;
    F.push(hbFrame({
      cap: ["8c", t("No livro, “Buscar no catálogo” só quando pedido: a folha lista o que muda campo a campo; “S. Hawking”, que você digitou, começa desmarcado; “Aplicar 2 campos” só preenche o formulário; a folha fecha pelo ×", "On the book, “Look up in the catalogue” only on request: the sheet lists what changes field by field; “S. Hawking”, which you typed, starts unticked; “Apply 2 fields” only fills the form; the sheet closes by its ×"),
        t("No livro, “Buscar no catálogo” só quando pedido: a gaveta lista o que muda campo a campo; “S. Hawking”, digitado, começa desmarcado; “Aplicar 2 campos” só preenche o formulário", "On the book, “Look up in the catalogue” only on request: the drawer lists what changes field by field; “S. Hawking”, typed, starts unticked; “Apply 2 fields” only fills the form")],
      panel: srcHead() + srcBody({ lead: placeH, title: HB, titleField: true, meta: bookMeta(39, "S. Hawking"), tabRow: bookTabs(4), body: bookForm, side: catSheet }) + editFoot({ left: `<span class="next"><span class="tx" style="color:var(--text-tertiary)">${t("Nenhuma alteração ainda", "No changes yet")}</span></span>`, dis: true }),
    }));
    F.push(c9Frame({
      cap: ["8d", t("Enquanto o capítulo 9 gera notas: “Editar fonte” e “Renomear” desligados no tom de desligado, ligados ao mesmo motivo, dito ao lado; a página continua legível", "While chapter 9 generates notes: “Edit source” and “Rename” off in the disabled tone, bound to the same reason, said beside them; the page stays readable")],
      panel: srcHead() + srcBody({ lead: c9Lead, title: c9.title, renameDis: true, meta: c9Meta, slot: runLine, tabRow: c9Tabs(4), body: c7Read({ dis: true, n: 9, pages: c9.pages }), margin: partCard() }),
    }));
    F.push(c7Frame({
      cap: ["8e", t("Fechar, voltar ou dobrar o painel com o formulário sujo: o guarda de saída pergunta com as palavras do painel de importação (“Sair sem salvar?”); foco em “Continuar aqui”; salvar nunca pergunta", "Closing, going back or folding the panel with a dirty form: the leave guard asks in the import panel's words (“Leave without saving?”); focus on “Keep working”; saving never asks")],
      panel: srcHead() + formOpen({}) + editFoot(),
      overlay: dialog(t("Sair sem salvar?", "Leave without saving?"), t("Você mudou esta fonte e não salvou. Continue para terminar, ou descarte as mudanças e siga em frente.", "You changed this source and did not save it. Keep working to finish it, or discard the changes and go on."), btn(t("Descartar e sair", "Discard and go on"), { kind: "danger" }), btn(t("Continuar aqui", "Keep working"), { kind: "primary", cls: "focus" })),
    }));
    F.push(c7Frame({
      cap: ["8f", t("Depois de salvar só os dados: “Detalhes” volta à leitura na mesma grade, com as páginas novas; “Salvo” por 3 s ao lado de “Editar fonte”; nada é gerado, nenhuma faixa aparece", "After saving only the details: “Details” is back to reading on the same grid, with the new pages; “Saved” for 3 s beside “Edit source”; nothing is generated, no strip appears")],
      panel: srcHead() + srcBody({ lead: partLine(7), title: c7.title, meta: c7MetaP(P1), tabRow: c7Tabs(4), body: c7Read({ extra: `<span class="saved" role="status">${ic("okfill", "i")}${t("Salvo", "Saved")}</span>` }), margin: partCard() }),
    }));
    F.push(c7Frame({
      cap: ["8g", t("Esc com o formulário sujo: nada fecha e nada se perde; uma linha só diz “Há mudanças não salvas: páginas e tags.” (Esc fecha direto um formulário sem mudança)", "Esc on a dirty form: nothing closes and nothing is lost; one line says “There are unsaved changes: pages and tags.” (Esc closes a form with no change at once)")],
      panel: srcHead() + formOpen({}) + editFoot({ left: "", status: st(`${ic("warnline", "i", "color:var(--state-warning)")}<span class="tx"><b>${t("Há mudanças não salvas: páginas e tags.", "There are unsaved changes: pages and tags.")}</b></span>`) }),
    }));
    const c9Text = t(`<h2>Notas de leitura — capítulo 9</h2><p>Hawking separa três setas do tempo: a termodinâmica, em que a desordem cresce; a psicológica, a do nosso sentir que o tempo passa; e a cosmológica, a da expansão do universo.</p><p>A tese do capítulo é que as três apontam para o mesmo lado, e que só num universo em expansão poderia haver seres que perguntam por isso.</p>`,
      `<h2>Reading notes — chapter 9</h2><p>Hawking separates three arrows of time: the thermodynamic, in which disorder grows; the psychological, our sense that time passes; and the cosmological, that of the universe's expansion.</p><p>The chapter's claim is that the three point the same way, and that only in an expanding universe could there be beings who ask about it.</p>`);
    F.push(c9Frame({
      cap: ["8h", t("O mesmo bloqueio em “Conteúdo”: “Editar texto” desligado com o mesmo motivo enquanto o capítulo 9 gera notas; o texto continua legível", "The same lock on “Content”: “Edit text” off with the same reason while chapter 9 generates notes; the text stays readable")],
      panel: srcHead() + srcBody({ lead: c9Lead, title: c9.title, renameDis: true, meta: c9Meta, slot: runLine, tabRow: c9Tabs(3), body: `<div class="tabbar">${lockBar(t("Editar texto", "Edit text"))}</div><div class="preview cprev" style="padding-top:0">${c9Text}</div>`, margin: partCard() }),
    }));
    write("mock-08-edit-details", t("Editar no lugar: título e Detalhes — T237", "Editing in place: title and Details — T237"), F);
  }

  // ===== 09 editing in place: the text in "Conteúdo", the after-save strip, the conflicts =====
  {
    const F = [];
    const c7p = (o) => srcBody({ lead: partLine(7), title: c7.title, meta: c7MetaP(), margin: partCard(), ...o });
    const contentEdit = (hl = true) => `<div style="margin-top:12px">${tools()}</div><div class="text" role="textbox" aria-multiline="true" aria-label="${t("Texto", "Text")}">${esc(c7Text(true, false)).replace(t("radiação de Hawking", "Hawking radiation"), hl ? t(`radiação de <span class="hl">Hawking</span>${caret()}`, `<span class="hl">Hawking</span>${caret()} radiation`) : t("radiação de Hawking", "Hawking radiation"))}</div>`;
    const oneChange = `<span class="next"><span class="chg" style="margin:0"></span><span class="tx">${t("1 alteração não salva: texto", "1 unsaved change: text")}</span></span>`;
    F.push(c7Frame({
      cap: ["9a", t("“Editar texto” transforma “Conteúdo” no editor do composer (D46), ali mesmo; um erro de digitação corrigido (“Hawkins”); “Renomear” some enquanto o editor está aberto; o rodapé diz que salvar não gera nada", "“Edit text” turns “Content” into the composer's editor (D46), right there; a typo fixed (“Hawkins”); “Rename” hides while the editor is open; the footer says saving generates nothing")],
      panel: srcHead() + c7p({ tabRow: c7Tabs(3), body: contentEdit(), noRename: true, ins: true }) + editFoot({ left: oneChange }),
    }));
    const preview = t(`<h2>Notas de leitura — capítulo 7</h2><p>A área do horizonte de eventos nunca diminui: quando dois buracos negros se juntam, o horizonte final é maior que a soma dos dois. Hawking compara isso à segunda lei da termodinâmica.</p><p>Bekenstein propôs que essa área mede a entropia do buraco negro. Hawking resistiu à ideia até calcular, em 1974, que um buraco negro emite partículas: a radiação de Hawking.</p><h3>Consequências</h3><ul><li>Um buraco negro tem temperatura, e quanto menor a massa, mais quente ele é.</li><li>Buracos negros primordiais pequenos já teriam evaporado.</li></ul>`,
      `<h2>Reading notes — chapter 7</h2><p>The area of the event horizon never decreases: when two black holes merge, the final horizon is larger than the two put together. Hawking compares this to the second law of thermodynamics.</p><p>Bekenstein proposed that this area measures the black hole's entropy. Hawking resisted the idea until he worked out, in 1974, that a black hole emits particles: Hawking radiation.</p><h3>Consequences</h3><ul><li>A black hole has a temperature, and the smaller its mass, the hotter it is.</li><li>Small primordial black holes would have evaporated by now.</li></ul>`);
    const contentRead = `<div class="tabbar">${btn(t("Editar texto", "Edit text"), { icon: "pencil" })}</div><div class="preview cprev" style="padding-top:0">${preview}</div>`;
    const afterStrip = `<div class="after" role="region" aria-label="${t("Texto salvo", "Text saved")}"><div class="h">${ic("info", "i", "color:var(--state-info)")}<span><b>${t("Texto salvo.", "Text saved.")}</b> ${t("As notas e as citações continuam ligadas ao texto anterior, que fica em Detalhes › Versões anteriores.", "Notes and citations still point to the previous text, kept under Details › Earlier versions.")}</span></div>
<div class="row">${btn(t("Atualizar notas com o texto novo", "Update notes with the new text"), { kind: "primary", icon: "refresh" })}${btn(t("Agora não", "Not now"), { kind: "quiet" })}</div>
<p class="desc">${t("Gera notas do texto novo. Notas que você editou ficam como estão; as outras notas geradas desta fonte vão para o arquivo (não são apagadas).", "Writes notes from the new text. Notes you edited stay as they are; the other notes generated from this source are archived (not deleted).")}</p></div>`;
    F.push(c7Frame({
      cap: ["9b", t("Depois de salvar o texto: a faixa diz que as notas e as citações ainda seguem o texto anterior e oferece “Atualizar notas com o texto novo”, com a explicação sempre à vista, ou “Agora não”", "After saving the text: the strip says notes and citations still follow the previous text and offers “Update notes with the new text”, with its explanation always in view, or “Not now”")],
      panel: srcHead() + c7p({ slot: afterStrip, tabRow: c7Tabs(3), body: contentRead }),
    }));
    const quiet = `<div class="line top">${ic("clock", "i", "color:var(--text-tertiary)")}<span class="tx2">${t("Texto alterado em 15/11; as notas ainda vêm do texto anterior.", "Text changed on Nov 15; the notes still come from the earlier text.")}</span>${btn(t("Atualizar notas com o texto novo", "Update notes with the new text"), { cls: "sm", icon: "refresh" })}</div>`;
    F.push(c7Frame({
      cap: ["9c", t("Depois de “Agora não”: uma linha discreta fica no lugar da faixa, em qualquer aba e depois de recarregar, até uma geração atualizar as notas", "After “Not now”: a quiet line stays where the strip was, on any tab and after a reload, until a run updates the notes")],
      panel: srcHead() + c7p({ slot: quiet, tabRow: c7Tabs(0), body: c7Overview }),
    }));
    const conflict = (form) => `<div class="strip" role="group" aria-label="${t("Conflito", "Conflict")}"><div class="h">${ic("warn")}<span class="tx"><b>${t("Esta fonte mudou depois que você começou a editar.", "This source changed after you started editing.")}</b> ${form ? t("Suas mudanças continuam aqui; nada foi salvo.", "Your changes are still here; nothing was saved.") : t("Seu texto continua aqui; nada foi salvo.", "Your text is still here; nothing was saved.")}</span></div>
<div class="opts">${btn(t("Recarregar e manter minhas mudanças", "Reload and keep my changes"), { icon: "refresh", cls: "focus" })}${form ? "" : btn(t("Copiar meu texto", "Copy my text"), { icon: "copy" })}${btn(t("Descartar minhas mudanças", "Discard my changes"), { kind: "danger" })}</div></div>`;
    F.push(c7Frame({
      cap: ["9d", t("Conflito ao salvar o texto: a faixa em aviso (nada se perde) com as três saídas; “Salvar alterações” desligado, e a linha diz como seguir", "A conflict on saving the text: the strip in warning (nothing is lost) with the three ways out; “Save changes” off, and the line says how to go on")],
      panel: srcHead() + c7p({ tabRow: c7Tabs(3), body: contentEdit(false), noRename: true, ins: true }) +
        editFoot({ strip: conflict(false), dis: true, left: oneChange, status: st(`<span class="tx">${t("Escolha como continuar: recarregar, copiar ou descartar.", "Choose how to go on: reload, copy or discard.")}</span>`) }),
    }));
    F.push(c7Frame({
      cap: ["9e", t("Depois de “Recarregar e manter minhas mudanças” no texto: o seu texto fica, e a linha avisa que salvar substitui a versão mais nova", "After “Reload and keep my changes” on the text: your text stays, and the line warns that saving replaces the newer version")],
      panel: srcHead() + c7p({ tabRow: c7Tabs(3), body: contentEdit(false), noRename: true, ins: true }) +
        editFoot({ left: oneChange, status: st(`${ic("warnline", "i", "color:var(--state-warning)")}<span class="tx">${t("Ao salvar, seu texto substitui a versão mais nova.", "Saving replaces the newer version with your text.")}</span>`) }),
    }));
    F.push(c7Frame({
      cap: ["9f", t("Conflito ao salvar o formulário: a mesma faixa, com as duas saídas do formulário (sem “Copiar meu texto”); as suas páginas e tags continuam no formulário", "A conflict on saving the form: the same strip, with the form's two ways out (no “Copy my text”); your pages and tags stay in the form")],
      panel: srcHead() + formOpen({}) + editFoot({ strip: conflict(true), dis: true, status: st(`<span class="tx">${t("Escolha como continuar: recarregar ou descartar.", "Choose how to go on: reload or discard.")}</span>`) }),
    }));
    F.push(c7Frame({
      cap: ["9g", t(`Depois de “Recarregar e manter”: a página mostra a versão nova (p. ${P2}); seus 2 campos voltam marcados para conferir, e “Mudou também” mostra o valor do outro lado sob as páginas`, `After “Reload and keep”: the page shows the newer version (p. ${P2}); your 2 fields come back marked for review, and “Also changed” shows the other side's value under the pages`)],
      panel: srcHead() + formOpen({ rev: true, metaPages: P2 }) + editFoot({ status: st(`${ic("warnline", "i", "color:var(--state-warning)")}<span class="tx">${t("Recarregado. Confira os 2 campos marcados antes de salvar.", "Reloaded. Check the 2 marked fields before saving.")}</span>`) }),
    }));
    write("mock-09-edit-text", t("Editar no lugar: texto e conflitos — T237", "Editing in place: text and conflicts — T237"), F);
  }
}
console.log(DEBUG ? "ok (debug overflow)" : "ok");
