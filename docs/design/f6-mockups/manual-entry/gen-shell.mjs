// T237 (D47) copy of the T202 final shell, extended: a 32 px caption band (frames of 932 = 32 + 900), the tree's
// recents as a parameter, page() takes extra CSS and an optional overflow checker (DEBUG_OVERFLOW=1 only).
// T202 final set ("Página" with the orchestrator's 18 adjustments): the shared shell. Started from candidate B's
// gen-shell.mjs. Real token names and values from apps/desktop/src/renderer/tokens.css (dark :171-228, light :33-161);
// fonts are the app's bundled Inter and Source Serif 4 (embedded). The page grid is the object pages' grid
// (SourcePanelView.tsx:47-58: 600 of text, a 48 gap, a 264 margin, left-anchored), so the text column never moves:
// "Detalhes", "Mais opções" and "Trecho" open as a raised sheet over the right gutter (1440) or as a drawer from the
// bottom edge (960). Run: node gen-pagina.mjs (writes only into this folder and ../final-960/).
import { fontData, ratio } from "../gen-lib.mjs";

export const tokens = {
  dark: {
    "--surface-canvas": "#10151d",
    "--surface-raised": "#171e28",
    "--surface-soft": "#202b39",
    "--surface-hover": "#283548",
    "--surface-selected": "#19333d",
    "--text-primary": "#e4eaf2",
    "--text-secondary": "#b6c3d3",
    "--text-tertiary": "#9daabd",
    "--text-on-solid": "#0e2530",
    "--border-subtle": "#2a3544",
    "--border-strong": "#7a899f",
    "--accent": "#65d6e8",
    "--accent-hover": "#8be3f1",
    "--object-source": "#8bb4f2",
    "--object-note": "#a5c862",
    "--object-topic": "#e2b25e",
    "--object-question": "#b9a3f0",
    "--state-info": "#7db4ee",
    "--state-info-soft": "#172a40",
    "--state-success": "#5fd08f",
    "--state-success-soft": "#14301f",
    "--state-warning": "#e8b05a",
    "--state-warning-soft": "#382b10",
    "--state-danger": "#f58b84",
    "--state-danger-soft": "#3b1f1e",
    "--thread": "#34425a",
    "--scrim": "rgba(5, 8, 12, 0.6)",
    "--shadow-sheet": "0 0 0 1px #222c3a, 0 4px 16px -8px rgba(0, 0, 0, 0.6)",
    "--shadow-pop": "0 0 0 1px #34425a, 0 16px 40px -8px rgba(0, 0, 0, 0.7)",
  },
  light: {
    "--surface-canvas": "#f5f7f9",
    "--surface-raised": "#ffffff",
    "--surface-soft": "#eef2f6",
    "--surface-hover": "#e8edf3",
    "--surface-selected": "#e1f1f4",
    "--text-primary": "#263140",
    "--text-secondary": "#4a5668",
    "--text-tertiary": "#5a6577",
    "--text-on-solid": "#ffffff",
    "--border-subtle": "#e3e8ee",
    "--border-strong": "#78859a",
    "--accent": "#07707f",
    "--accent-hover": "#055b68",
    "--object-source": "#2f5fb3",
    "--object-note": "#527017",
    "--object-topic": "#7a6200",
    "--object-question": "#7048b8",
    "--state-info": "#2a5f9e",
    "--state-info-soft": "#e6eef8",
    "--state-success": "#1a7345",
    "--state-success-soft": "#e3f2e9",
    "--state-warning": "#8a4b00",
    "--state-warning-soft": "#f8eddb",
    "--state-danger": "#b3261e",
    "--state-danger-soft": "#fbe6e4",
    "--thread": "#cfd7e1",
    "--scrim": "rgba(22, 32, 48, 0.32)",
    "--shadow-sheet": "0 1px 2px rgba(38, 49, 64, 0.06), 0 4px 16px -8px rgba(38, 49, 64, 0.1)",
    "--shadow-pop": "0 0 0 1px rgba(38, 49, 64, 0.08), 0 16px 40px -8px rgba(38, 49, 64, 0.24)",
  },
};
const vars = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(";");

export function contrastReport() {
  const pairs = [
    ["--text-primary", "--surface-canvas"], ["--text-secondary", "--surface-canvas"], ["--text-tertiary", "--surface-canvas"],
    ["--text-tertiary", "--surface-raised"], ["--text-tertiary", "--surface-soft"], ["--text-tertiary", "--surface-selected"],
    ["--text-secondary", "--surface-soft"], ["--text-secondary", "--surface-raised"],
    ["--accent", "--surface-canvas"], ["--accent", "--surface-selected"], ["--accent", "--surface-raised"],
    ["--text-on-solid", "--accent"], ["--state-warning", "--state-warning-soft"], ["--text-primary", "--state-warning-soft"],
    ["--text-secondary", "--state-warning-soft"], ["--text-primary", "--state-info-soft"], ["--text-secondary", "--state-info-soft"],
    ["--state-success", "--surface-raised"], ["--state-danger", "--surface-raised"], ["--state-danger", "--state-warning-soft"],
    ["--object-source", "--surface-raised"], ["--text-primary", "--surface-hover"], ["--text-tertiary", "--state-warning-soft"],
    ["--border-strong", "--surface-canvas"], ["--border-strong", "--surface-raised"],
  ];
  const out = [];
  for (const th of ["dark", "light"]) for (const [f, b] of pairs) out.push(`${th}\t${f} on ${b}\t${ratio(tokens[th][f], tokens[th][b]).toFixed(2)}`);
  return out.join("\n");
}

const CSS = `
@font-face{font-family:"Inter Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${fontData.inter}) format("woff2")}
@font-face{font-family:"Source Serif 4 Variable";font-style:normal;font-weight:200 900;src:url(data:font/woff2;base64,${fontData.serif}) format("woff2")}
:root{${vars(tokens.dark)};--font-family-ui:"Inter Variable",Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;--font-family-reading:"Source Serif 4 Variable","Source Serif 4",Georgia,serif;--font-kbd:system-ui,-apple-system,sans-serif;color-scheme:dark}
:root[data-theme="light"]{${vars(tokens.light)};color-scheme:light}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:var(--surface-canvas)}
body{font-family:var(--font-family-ui);font-size:14px;line-height:1.5;color:var(--text-primary);-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
svg.i{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
/* caption band (annotation, not UI) */
.cap{height:32px;display:flex;align-items:center;gap:12px;padding:0 16px;background:var(--surface-soft);border-top:1px solid var(--border-subtle);border-bottom:1px solid var(--border-subtle);font-size:12px;line-height:14px;color:var(--text-secondary)}
.cap b{color:var(--text-primary);font-weight:650;flex:none}
.cap span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cap .c-n{display:none}
@media (max-width:1100px){.cap .c-w{display:none}.cap .c-n{display:-webkit-box}}
.frame{position:relative;width:100%;height:900px;overflow:hidden;background:var(--surface-canvas)}
.app{display:grid;grid-template-columns:72px 256px 40px minmax(0,1fr) 40px;grid-template-rows:48px minmax(0,1fr);height:900px}
@media (max-width:1100px){.app{grid-template-columns:72px 40px 40px minmax(0,1fr) 40px}}
/* rail (shipping Rail.tsx: the accent tile, Columns3, LayoutDashboard) */
.rail{grid-row:1/3;grid-column:1;border-right:1px solid var(--border-subtle);display:flex;flex-direction:column;align-items:center;padding-top:8px;gap:4px}
.brand{width:32px;height:32px;border-radius:8px;background:var(--accent);color:var(--text-on-solid);font:600 18px/32px var(--font-family-reading);text-align:center;margin:2px 0 14px}
.ri{width:56px;height:56px;border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:var(--text-secondary);font-size:12px;line-height:16px;position:relative}
.ri svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.5}
.ri.on{background:var(--surface-selected);color:var(--accent)}
.ri.on::before{content:"";position:absolute;left:-8px;top:10px;width:2px;height:36px;background:var(--accent)}
.badge{position:absolute;top:4px;right:9px;min-width:18px;height:18px;border-radius:9px;background:var(--state-warning);color:var(--text-on-solid);font-size:11px;font-weight:650;line-height:18px;text-align:center}
.rail .grow{flex:1}
/* top bar */
.top{grid-column:2/6;display:flex;align-items:center;gap:16px;padding:0 16px 0 24px;border-bottom:1px solid var(--border-subtle)}
.top .name{font-weight:550;width:200px;flex:none}
.omni{flex:1;max-width:480px;height:32px;border:1px solid var(--border-subtle);border-radius:6px;display:flex;align-items:center;gap:8px;padding:0 6px 0 10px;color:var(--text-tertiary);font-size:13px}
.omni .sp{flex:1}
.pill{height:28px;border:1px solid var(--border-subtle);border-radius:14px;display:flex;align-items:center;gap:8px;padding:0 12px;font-size:13px;color:var(--text-secondary);margin-left:auto;white-space:nowrap}
.dot{width:8px;height:8px;border-radius:4px;background:var(--state-success);flex:none}
.spin{width:12px;height:12px;border-radius:6px;border:2px solid var(--thread);border-top-color:var(--accent);flex:none}
.addb{height:32px;border:1px solid var(--border-strong);border-radius:6px;display:flex;align-items:center;font-size:13px;flex:none}
.addb span{padding:0 12px;display:flex;align-items:center;gap:6px;height:100%}
.addb .chev{border-left:1px solid var(--border-strong);padding:0 8px}
.addb.open .chev{background:var(--surface-selected);color:var(--accent)}
@media (max-width:1100px){.top{padding-left:16px}.top .name{width:auto}.omni{max-width:300px}}
/* tree, and its folded strip at 960 (the composer gets the width) */
.tree{grid-column:2;border-right:1px solid var(--border-subtle);padding:12px 8px 0;display:flex;flex-direction:column;min-height:0;font-size:14px}
.tspine{display:none}
@media (max-width:1100px){.tree{display:none}.tspine{display:flex}}
.filter{height:32px;border:1px solid var(--border-strong);border-radius:6px;display:flex;align-items:center;gap:8px;padding:0 6px 0 10px;color:var(--text-tertiary);font-size:13px;margin:0 4px 12px}
.filter .sp{flex:1}
.th{display:flex;justify-content:space-between;padding:6px 8px 4px;font-size:12px;color:var(--text-secondary);font-weight:550}
.th span:last-child{font-weight:400;color:var(--text-tertiary)}
.tr{height:28px;display:flex;align-items:center;gap:6px;padding:0 8px;border-radius:6px;color:var(--text-primary);white-space:nowrap;overflow:hidden}
.tr .l{overflow:hidden;text-overflow:ellipsis;flex:1}
.tr .n{color:var(--text-tertiary);font-size:12px}
.tr .plus{color:var(--accent);font-size:12px;font-weight:550}
.tr .tw{width:12px;flex:none;color:var(--text-tertiary)}
.tr .tw svg{width:12px;height:12px}
.tr.sel{background:var(--surface-selected);position:relative}
.tr.sel::before{content:"";position:absolute;left:-8px;top:4px;bottom:4px;width:2px;background:var(--accent)}
.tree .grow{flex:1}
.tfoot{height:44px;border-top:1px solid var(--border-subtle);margin:0 -8px;padding:0 16px;display:flex;align-items:center;gap:8px;font-size:13px;white-space:nowrap}
.tfoot .n{margin-left:auto;color:var(--text-tertiary);font-size:12px}
.c-src{color:var(--object-source)}.c-note{color:var(--object-note)}.c-top{color:var(--object-topic)}.c-q{color:var(--object-question)}
/* folded strips */
.spine,.rspine,.tspine{border-right:1px solid var(--border-subtle);flex-direction:column;align-items:center;padding-top:14px;gap:10px;color:var(--text-secondary);font-size:13px;overflow:hidden}
.spine,.rspine{display:flex}
.tspine{grid-column:2;grid-row:2}
.rspine{grid-column:5;border-right:0;border-left:1px solid var(--border-subtle)}
.spine .v,.rspine .v,.tspine .v{writing-mode:vertical-rl;white-space:nowrap}
/* panel */
.panel{grid-column:4;display:flex;flex-direction:column;min-height:0;min-width:0;position:relative}
.ph{height:44px;flex:none;display:flex;align-items:center;gap:8px;padding:0 12px 0 20px;border-bottom:1px solid var(--border-subtle);white-space:nowrap}
.ph h1{font-size:14px;font-weight:550;line-height:20px}
.ph .sub{color:var(--text-tertiary);font-size:13px;overflow:hidden;text-overflow:ellipsis}
.ph .acts{margin-left:auto;display:flex;align-items:center;gap:4px;color:var(--text-secondary);font-size:13px}
.ph .acts span{display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:6px}
.body{flex:1;min-height:0;position:relative;overflow:hidden}
.col{position:absolute;inset:0;overflow:hidden}
.page{margin-left:40px;width:600px;padding-top:28px}
@media (max-width:1100px){.page{margin-left:24px}}
/* page parts (the Source page's anatomy) */
.above{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text-tertiary);margin-bottom:6px;min-height:20px;white-space:nowrap}
.above>span{overflow:hidden;text-overflow:ellipsis}
.lnk{color:var(--accent);text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px;white-space:nowrap}
.title{font:550 24px/32px var(--font-family-reading);color:var(--text-primary);min-height:40px;padding:4px 0;border-bottom:1px solid transparent}
.title.ph0{color:var(--text-tertiary)}
.title.focus{border-bottom-color:var(--accent)}
.title.field{border-bottom-color:var(--border-strong)}
.title .tag{margin-left:10px;vertical-align:4px}
.caret{display:inline-block;width:2px;height:24px;background:var(--accent);vertical-align:-5px;margin-left:1px}
.tag{font:400 12px/18px var(--font-family-ui);color:var(--text-tertiary);border:1px solid var(--border-subtle);border-radius:9px;padding:0 8px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px}
.tag svg{width:12px;height:12px}
.tag.warn{color:var(--state-warning);border-color:var(--state-warning)}
.meta{display:flex;align-items:center;flex-wrap:nowrap;gap:10px;font-size:13px;color:var(--text-secondary);margin-top:6px;white-space:nowrap;min-height:32px}
.meta .sep{color:var(--text-tertiary)}
.meta .mt{display:inline-flex;align-items:center;gap:10px;min-width:0;flex:none}
.meta .disc{margin-left:2px}
.chip{height:28px;display:inline-flex;align-items:center;gap:6px;padding:0 8px 0 9px;border:1px solid var(--border-strong);border-radius:14px;background:var(--surface-raised);color:var(--text-primary);font-size:13px;font-weight:550;white-space:nowrap;flex:none}
.chip .cv{color:var(--text-secondary);display:flex}
.chip.dis{border-color:var(--border-subtle);background:transparent;color:var(--text-secondary);font-weight:400}
.chip.open{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.chip.small{height:22px;font-weight:400;padding:0 8px}
.fieldchip{height:28px;display:inline-flex;align-items:center;gap:8px;padding:0 10px;border:1px solid var(--border-strong);border-radius:6px;font-size:13px;color:var(--text-primary);white-space:nowrap;flex:none}
.fieldchip .lb{color:var(--text-tertiary)}
.fieldchip.focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.fieldchip.req .lb::after{content:" *";color:var(--state-warning)}
.disc{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border-radius:6px;color:var(--text-secondary);font-size:13px;white-space:nowrap;min-width:0;overflow:hidden}
.disc b{color:var(--text-primary);font-weight:550}
.disc span{overflow:hidden;text-overflow:ellipsis}
.disc.on{background:var(--surface-selected);color:var(--accent)}
.disc.on b{color:var(--accent)}
.rule{height:1px;background:var(--border-subtle);margin:14px 0 0}
.kick{font-size:12px;line-height:16px;font-weight:550;letter-spacing:.06em;text-transform:uppercase;color:var(--text-tertiary);margin:0 0 8px}
/* editor: write mode in the interface face (a textarea cannot dim Markdown marks); preview in the reading face */
.tools{display:flex;align-items:center;gap:2px;height:40px;border-bottom:1px solid var(--border-subtle);color:var(--text-secondary);white-space:nowrap}
.tb{width:26px;height:28px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:650;position:relative;flex:none}
.tb.sm{font-size:11px;letter-spacing:.02em}
.tb.serif{font-family:var(--font-family-reading);font-style:italic;font-weight:550;font-size:15px}
.tb.tip{background:var(--surface-hover);color:var(--text-primary)}
.tools.off{opacity:.5;color:var(--text-tertiary)}
.tools.off .seg>span.on{color:var(--text-secondary);box-shadow:inset 0 0 0 1px var(--border-strong)}
.tipbox{position:absolute;top:34px;left:-8px;z-index:5;background:var(--surface-raised);box-shadow:var(--shadow-pop);border-radius:6px;padding:6px 10px;font:400 12px/16px var(--font-family-ui);color:var(--text-primary);white-space:nowrap;display:flex;gap:8px}
.vs{width:1px;height:16px;background:var(--border-subtle);margin:0 5px;flex:none}
.tools .sp{flex:1}
.seg{display:inline-flex;background:var(--surface-soft);border-radius:8px;padding:2px;gap:2px;flex:none}
.seg>span{height:26px;padding:0 11px;border-radius:6px;display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text-secondary);white-space:nowrap}
.seg>span.on{background:var(--surface-selected);color:var(--accent);font-weight:550;box-shadow:inset 0 0 0 1px var(--accent)}
.text{font:400 15px/26px var(--font-family-ui);color:var(--text-primary);padding:14px 0 0;white-space:pre-wrap;word-wrap:break-word}
.text.ph0{color:var(--text-tertiary)}
.text.rdo{color:var(--text-secondary)}
.preview{font:400 16px/28px var(--font-family-reading);color:var(--text-primary);padding:12px 0 0}
.preview h2{font:600 22px/30px var(--font-family-reading);margin:0 0 4px}
.preview h3{font:600 18px/26px var(--font-family-reading);margin:16px 0 4px}
.preview p{margin:0 0 10px}
.preview ul{margin:0 0 10px 22px}
.preview ul ul{margin:2px 0 2px 20px}
.preview li{margin:2px 0}
.preview .task{list-style:none;margin-left:-22px;display:flex;gap:8px;align-items:baseline}
.preview .task .bx{width:14px;height:14px;border:1.5px solid var(--border-strong);border-radius:3px;flex:none;transform:translateY(2px);display:inline-flex;align-items:center;justify-content:center}
.preview .task .bx.on{background:var(--text-tertiary);border-color:var(--text-tertiary);color:var(--surface-canvas)}
.preview .task .bx svg{width:10px;height:10px;stroke-width:2.2}
.preview .task.done .tt{color:var(--text-secondary)}
.preview .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.preview table{border-collapse:collapse;font:400 14px/20px var(--font-family-ui);margin:4px 0 12px;width:100%}
.preview th{text-align:left;font-weight:600;border-bottom:1px solid var(--border-strong);padding:6px 10px 6px 0}
.preview td{border-bottom:1px solid var(--border-subtle);padding:6px 10px 6px 0;color:var(--text-secondary)}
.preview blockquote{border-left:2px solid var(--border-strong);padding-left:14px;color:var(--text-secondary);font-style:italic;margin:0 0 10px}
.hint{font:400 13px/20px var(--font-family-ui);color:var(--text-tertiary);margin-top:6px}
.scrollbar{position:absolute;right:4px;top:12px;width:4px;height:120px;border-radius:2px;background:var(--thread)}
/* the margin: a raised sheet over the right gutter (1440); a drawer from the bottom edge (960) */
.sheet{position:absolute;z-index:4;top:0;bottom:0;right:0;left:664px;background:var(--surface-raised);box-shadow:var(--shadow-pop);border-left:1px solid var(--border-subtle);display:flex;flex-direction:column;overflow:hidden}
@media (max-width:1100px){.sheet{left:0;top:auto;height:auto;max-height:70%;border-left:0;border-top:1px solid var(--border-subtle);border-radius:12px 12px 0 0}.sheet .props{grid-template-columns:88px minmax(0,1fr) 88px minmax(0,1fr);column-gap:12px}.sheet .w-only{display:none}}
.mcol{position:absolute;top:0;bottom:0;left:684px;width:300px;padding-top:28px;overflow:hidden}
@media (max-width:1100px){.mcol{display:none}}
.mh{height:44px;display:flex;align-items:center;gap:8px;padding:0 10px 0 20px;border-bottom:1px solid var(--border-subtle);flex:none;font-size:13px;color:var(--text-secondary);white-space:nowrap}
.mh b{color:var(--text-primary);font-weight:550}
.mh .x{margin-left:auto;color:var(--text-secondary);width:28px;height:28px;display:flex;align-items:center;justify-content:center}
.mb{padding:16px 20px;overflow:hidden;flex:1}
/* property rows (the Source page's rows, editable in place) */
.props{display:grid;grid-template-columns:96px minmax(0,1fr);gap:6px 12px;align-items:center;font-size:13px}
.props .k2{color:var(--text-tertiary);line-height:20px;white-space:nowrap}
.props .v{min-height:32px;border:1px solid var(--border-strong);border-radius:6px;padding:5px 9px;line-height:20px;color:var(--text-primary);display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap}
.props .v span.tx{overflow:hidden;text-overflow:ellipsis}
.props .v.empty{color:var(--text-tertiary)}
.props .v.focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.props .v.rdo{border-color:transparent;background:var(--surface-soft);color:var(--text-secondary)}
.props .v .prov{margin-left:auto;display:flex;color:var(--text-tertiary)}
.props .v.ta{align-items:flex-start;min-height:52px;white-space:normal}
.props .k2.at{align-self:start;padding-top:6px}
.chg{display:inline-block;width:6px;height:6px;border-radius:3px;background:var(--accent);margin-left:6px;vertical-align:1px}
/* buttons and keycaps (components/ui/kbd.tsx: 12 px, 20 tall, soft fill, strong bottom border, system face) */
.b{height:32px;display:inline-flex;align-items:center;gap:8px;padding:0 12px;border-radius:6px;border:1px solid var(--border-strong);background:var(--surface-raised);color:var(--text-primary);font-size:13px;white-space:nowrap;flex:none}
.b.primary{background:var(--accent);border-color:var(--accent);color:var(--text-on-solid);font-weight:550}
.b.quiet{border-color:transparent;background:transparent;color:var(--text-secondary)}
.b.dis{background:var(--surface-soft);border-color:var(--border-subtle);color:var(--text-tertiary);font-weight:400}
.b.danger{color:var(--state-danger);border-color:var(--state-danger);background:transparent}
.b.focus{box-shadow:0 0 0 2px var(--surface-raised),0 0 0 4px var(--accent)}
.b.sm{height:28px;padding:0 10px;gap:6px}
.k{display:inline-flex;align-items:center;justify-content:center;height:20px;min-width:20px;padding:0 4px;border-radius:4px;border:1px solid var(--border-subtle);border-bottom-color:var(--border-strong);background:var(--surface-soft);font:500 12px/1 var(--font-kbd);color:var(--text-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}
.b.primary .k{border-color:var(--text-on-solid);background:transparent;color:var(--text-on-solid)}
.b.dis .k{border-color:var(--border-subtle);background:transparent;color:var(--text-tertiary)}
/* footer: the page's only chrome. A scroll shadow on its top edge says the text goes on below */
.foot{flex:none;border-top:1px solid var(--border-subtle);background:var(--surface-raised);position:relative;z-index:5}
.foot.sh{box-shadow:0 -14px 18px -12px var(--scrim)}
.status{height:36px;display:flex;align-items:center;gap:8px;padding:0 20px;font-size:13px;color:var(--text-secondary);border-bottom:1px solid var(--border-subtle);white-space:nowrap;overflow:hidden}
.status b{color:var(--text-primary);font-weight:550}
.status .ev{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.status .ev>span.tx{overflow:hidden;text-overflow:ellipsis}
.status .sp{flex:1;min-width:12px}
.status .rt{display:flex;align-items:center;gap:8px;color:var(--text-tertiary);font-size:12px;flex:none}
.status .rt .lnk{font-size:12px}
.status .ok{color:var(--state-success)}
.actions{height:60px;display:flex;align-items:center;gap:8px;padding:0 16px 0 20px;white-space:nowrap}
.actions .sp{flex:1;min-width:8px}
.next{font-size:13px;color:var(--text-secondary);display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.next b{color:var(--text-primary);font-weight:550}
.next .tx{overflow:hidden;text-overflow:ellipsis}
.modechip{height:32px;display:inline-flex;align-items:center;gap:6px;padding:0 10px;border-radius:6px;border:1px solid var(--border-strong);font-size:13px;color:var(--text-secondary);white-space:nowrap;flex:none}
.modechip b{color:var(--text-primary);font-weight:550}
.quietinfo{font-size:12px;color:var(--text-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
@media (max-width:1100px){.wideonly{display:none!important}}
.narrowonly{display:none}
@media (max-width:1100px){.narrowonly{display:inline-flex}}
/* strips above the footer */
.strip{display:flex;flex-direction:column;gap:10px;padding:12px 20px;background:var(--state-warning-soft);border-top:1px solid var(--state-warning);position:relative;z-index:5}
/* dark: a low amber tint on the raised surface, so dark and light both say "warning" with a fill (fix round 2) */
:root:not([data-theme="light"]) .strip{background:color-mix(in srgb,var(--state-warning-soft) 55%,var(--surface-raised));border-top:2px solid var(--state-warning)}
.strip .h{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-primary);white-space:nowrap;min-width:0}
.strip .h .tx{overflow:hidden;text-overflow:ellipsis}
.strip .h svg{color:var(--state-warning)}
.strip .opts{display:flex;flex-wrap:nowrap;gap:8px}
.ro{height:32px;display:inline-flex;align-items:center;gap:8px;padding:0 12px 0 10px;border-radius:16px;border:1px solid var(--border-strong);background:var(--surface-raised);font-size:13px;white-space:nowrap;flex:none}
.ro .r{width:14px;height:14px;border-radius:7px;border:1.5px solid var(--border-strong);flex:none}
.ro.on{border-color:var(--accent);background:var(--surface-selected);color:var(--text-primary);box-shadow:0 0 0 1px var(--accent)}
.ro.on .r{border:4px solid var(--accent)}
.line{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:8px;font-size:13px;background:var(--surface-soft);color:var(--text-secondary)}
.line b{color:var(--text-primary);font-weight:550}
.line .sp{flex:1}
.line.info{background:var(--state-info-soft)}
.line.info>svg{color:var(--state-info)}
.line.warn{background:var(--state-warning-soft);color:var(--text-primary)}
.line.warn>svg{color:var(--state-warning)}
:root:not([data-theme="light"]) .line.warn{background:color-mix(in srgb,var(--state-warning-soft) 55%,var(--surface-raised));box-shadow:inset 2px 0 0 var(--state-warning)}
/* a toolbar that stays under the panel header while the text scrolls (5g) */
.stick{position:absolute;top:0;left:0;right:0;z-index:3;background:var(--surface-canvas);box-shadow:0 14px 18px -12px var(--scrim)}
.stick .page{padding-top:0}
/* option rows (modes, destination) */
.opt{display:flex;gap:10px;align-items:flex-start;padding:9px 12px;border:1px solid var(--border-subtle);border-radius:8px;margin-bottom:6px;font-size:13px;line-height:18px}
.opt .r{width:14px;height:14px;border-radius:7px;border:1.5px solid var(--border-strong);flex:none;margin-top:2px}
.opt b{font-weight:550;color:var(--text-primary);display:block}
.opt span{color:var(--text-secondary)}
.opt.on{border-color:var(--accent);background:var(--surface-selected)}
.opt.on .r{border:4px solid var(--accent)}
.cb{width:16px;height:16px;border-radius:4px;border:1.5px solid var(--border-strong);flex:none;display:inline-flex;align-items:center;justify-content:center}
.cb.on{background:var(--accent);border-color:var(--accent);color:var(--text-on-solid)}
.cb.on svg{width:12px;height:12px;stroke-width:2}
.cbrow{display:flex;align-items:flex-start;gap:10px;font-size:13px;color:var(--text-primary);line-height:18px}
.cbrow .cb{margin-top:1px}
/* menus */
.menu{position:absolute;z-index:6;background:var(--surface-raised);border-radius:10px;box-shadow:var(--shadow-pop);padding:6px;font-size:13px}
.mi{display:flex;gap:12px;align-items:flex-start;padding:5px 10px;border-radius:6px}
.mi svg{margin-top:2px;color:var(--text-secondary)}
.mi .tt{flex:1;min-width:0}
.mi b{display:block;font-weight:500;color:var(--text-primary)}
.mi span{color:var(--text-tertiary);font-size:12px;line-height:16px;display:block}
.mi.on{background:var(--surface-hover)}
.mi .ck{color:var(--accent)}
.mh2{font-size:12px;color:var(--text-tertiary);font-weight:550;padding:8px 10px 2px;letter-spacing:.06em;text-transform:uppercase}
.msep{height:1px;background:var(--border-subtle);margin:6px 4px}
.mfoot{font-size:12px;line-height:16px;color:var(--text-tertiary);padding:6px 10px}
.msearch{height:32px;margin:2px 2px 6px;border:1px solid var(--accent);box-shadow:0 0 0 1px var(--accent);border-radius:6px;display:flex;align-items:center;gap:8px;padding:0 10px;color:var(--text-tertiary)}
/* lists (structure, candidates, recents) */
.toc{border-top:1px solid var(--border-subtle)}
.trow{display:grid;grid-template-columns:44px minmax(0,1fr) auto;align-items:center;gap:12px;min-height:40px;border-bottom:1px solid var(--border-subtle);padding:0 8px;font-size:14px}
.trow .num{font:550 14px/20px var(--font-family-reading);color:var(--text-tertiary)}
.trow .nm{font:400 16px/24px var(--font-family-reading);color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.trow .pg{font-size:12px;color:var(--text-tertiary);white-space:nowrap;display:flex;gap:10px;align-items:center}
.skel{display:inline-block;height:10px;border-radius:5px;background:var(--surface-soft)}
.prog{height:4px;border-radius:2px;background:var(--surface-soft);overflow:hidden}
.prog i{display:block;height:100%;background:var(--accent);border-radius:2px}
.cover{border-radius:3px;flex:none;position:relative;overflow:hidden;box-shadow:0 0 0 1px var(--border-subtle)}
/* structure tree-table */
.srow{display:grid;grid-template-columns:20px 34px minmax(0,1fr) auto;align-items:center;gap:8px;height:36px;border-bottom:1px solid var(--border-subtle);padding:0 8px 0 4px;font-size:14px;white-space:nowrap}
.srow .tw{color:var(--text-tertiary);display:flex}
.srow .tw svg{width:14px;height:14px}
.srow .num{font:550 13px/20px var(--font-family-reading);color:var(--text-tertiary);text-align:right}
.srow .nm{font:400 15px/22px var(--font-family-reading);overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:8px;min-width:0}
.srow .nm.part{font-weight:650}
.srow .nm .tx{overflow:hidden;text-overflow:ellipsis}
.srow .nm .quietinfo{font-family:var(--font-family-ui)}
.srow .pg{font-size:12px;color:var(--text-tertiary);display:flex;gap:8px;align-items:center}
.srow.d1 .nm{padding-left:18px}
.srow.skip .nm{color:var(--text-tertiary)}
.srow.sel{background:var(--surface-selected);box-shadow:inset 2px 0 0 var(--accent)}
.srow.warn{background:var(--state-warning-soft)}
:root:not([data-theme="light"]) .srow.warn{background:color-mix(in srgb,var(--state-warning-soft) 55%,var(--surface-raised));box-shadow:inset 2px 0 0 var(--state-warning)}
.rowacts{display:flex;gap:2px;align-items:center;padding:6px 8px 8px 30px;background:var(--surface-selected);box-shadow:inset 2px 0 0 var(--accent);border-bottom:1px solid var(--border-subtle);flex-wrap:nowrap;white-space:nowrap}
.inrow{flex:1;border:1px solid var(--accent);box-shadow:0 0 0 1px var(--accent);border-radius:6px;padding:0 8px;background:var(--surface-raised);height:28px;display:flex;align-items:center;min-width:0}
`;

export const ICONS = {
  pencil: '<path d="M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12z"/><path d="M9.5 4l2.5 2.5"/>',
  book: '<path d="M8 4.5C6.5 3.5 4.5 3 2.5 3v9.5c2 0 4 .5 5.5 1.5 1.5-1 3.5-1.5 5.5-1.5V3c-2 0-4 .5-5.5 1.5z"/><path d="M8 4.5V14"/>',
  note: '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',
  topic: '<rect x="5.75" y="2" width="4.5" height="3.25" rx=".75"/><rect x="1.75" y="10.75" width="4.5" height="3.25" rx=".75"/><rect x="9.75" y="10.75" width="4.5" height="3.25" rx=".75"/><path d="M8 5.25V8M4 10.75V8h8v2.75"/>',
  q: '<circle cx="8" cy="8" r="6"/><path d="M6.3 6.3a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4"/><path d="M8 11.6v.1"/>',
  link: '<path d="M6.5 9.5l3-3"/><path d="M7.2 4.3l.9-.9a2.6 2.6 0 0 1 3.7 3.7l-.9.9"/><path d="M8.8 11.7l-.9.9a2.6 2.6 0 0 1-3.7-3.7l.9-.9"/>',
  file: '<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3"/>',
  doc: '<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3M6 8h4M6 10.5h4"/>',
  video: '<rect x="1.75" y="3.5" width="12.5" height="9" rx="1.5"/><path d="M6.75 6v4l3.25-2z"/>',
  cal: '<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/>',
  paper: '<path d="M3.5 1.75h9v12.5h-9z"/><path d="M5.5 4.5h5M5.5 6.75h5M5.5 9h3"/><circle cx="10.5" cy="11.25" r="1"/>',
  issue: '<rect x="2.5" y="2" width="9" height="12" rx="1"/><path d="M11.5 4h2v10h-9"/><path d="M4.5 5h5M4.5 7.5h5"/>',
  chevd: '<path d="M4.5 6.5 8 10l3.5-3.5"/>',
  chevr: '<path d="M6.5 4.5 10 8l-3.5 3.5"/>',
  chevl: '<path d="M9.5 4.5 6 8l3.5 3.5"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  focus: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  pin: '<path d="M5.5 2.5h5M6.5 2.5v4L4.5 9h7l-2-2.5v-4M8 9v4.5"/>',
  list: '<path d="M6 4h8M6 8h8M6 12h8"/><circle cx="2.75" cy="4" r=".6"/><circle cx="2.75" cy="8" r=".6"/><circle cx="2.75" cy="12" r=".6"/>',
  olist: '<path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5"/><path d="M2 2.75h1v3M2 9.5c0-.8.4-1.25 1-1.25s1 .4 1 .9c0 .8-2 1.3-2 2.35h2"/>',
  check: '<rect x="1.75" y="2.25" width="4.5" height="4.5" rx="1"/><path d="M2.75 4.6l.95.95 1.6-1.8"/><rect x="1.75" y="9.25" width="4.5" height="4.5" rx="1"/><path d="M8.5 4.5h5.5M8.5 11.5h5.5"/>',
  quote: '<path d="M3 3v10"/><path d="M6.5 4.5h7M6.5 8h7M6.5 11.5h5"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  codeblock: '<rect x="1.75" y="2" width="12.5" height="12" rx="1.5"/><path d="M5.75 6 4 8l1.75 2M10.25 6 12 8l-1.75 2M8.75 5.25l-1.5 5.5"/>',
  minus: '<path d="M2.5 8h11"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/>',
  undo: '<path d="M5 3.5 2.5 6 5 8.5"/><path d="M2.5 6h7a3.5 3.5 0 0 1 0 7H7"/>',
  redo: '<path d="M11 3.5 13.5 6 11 8.5"/><path d="M13.5 6h-7a3.5 3.5 0 0 0 0 7H9"/>',
  merge: '<path d="M2.5 3h2.5l3.5 5h5M2.5 13h2.5l3.5-5"/><path d="M11.5 6l2 2-2 2"/>',
  split: '<path d="M2.5 8h4l3.5-5h3.5M6.5 8l3.5 5h3.5"/><path d="M12 1.5 13.5 3 12 4.5M12 11.5l1.5 1.5L12 14.5"/>',
  up: '<path d="M8 13V3M4 7l4-4 4 4"/>',
  down: '<path d="M8 3v10M4 9l4 4 4-4"/>',
  skip: '<circle cx="8" cy="8" r="6"/><path d="M3.8 12.2l8.4-8.4"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  upload: '<path d="M8 10.5V2.5M4.5 6 8 2.5 11.5 6"/><path d="M2.5 10.5v3h11v-3"/>',
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25v4M8 4.9v.1"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
  globe: '<circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c2.2 2.4 2.2 10.1 0 12.5M8 1.75c-2.2 2.4-2.2 10.1 0 12.5"/>',
  laptop: '<rect x="3" y="3" width="10" height="7" rx="1"/><path d="M1.5 12.5h13"/>',
  dots: '<circle cx="3.5" cy="8" r=".75"/><circle cx="8" cy="8" r=".75"/><circle cx="12.5" cy="8" r=".75"/>',
  tick: '<path d="M3.5 8.5l3 3 6-7"/>',
  okfill: '<circle cx="8" cy="8" r="6.5" fill="currentColor" stroke="none"/><path d="M5 8.2l2 2 4-4.4" stroke="var(--surface-raised)" stroke-width="1.6"/>',
  warn: '<path d="M8 1.8 15 14H1z" fill="currentColor" stroke="none"/><path d="M8 6.2v3.6M8 11.6v.4" stroke="var(--state-warning-soft)" stroke-width="1.6"/>',
  warnline: '<path d="M8 2.2 14.5 13.5h-13z"/><path d="M8 6.5v3M8 11.5v.1"/>',
  return: '<path d="M13 3.5v4.5a2 2 0 0 1-2 2H3"/><path d="M5.5 7.5 3 10l2.5 2.5"/>',
  sliders: '<path d="M2.5 4.5h11M2.5 11.5h11"/><circle cx="6" cy="4.5" r="1.75" fill="var(--surface-canvas)"/><circle cx="10.5" cy="11.5" r="1.75" fill="var(--surface-canvas)"/>',
  eye: '<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  copy: '<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1 1 0 0 0 10 2.5H3.5a1 1 0 0 0-1 1V10a1 1 0 0 0 1 1H5"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5v3h-3"/>',
  tree: '<path d="M3 3h4M3 8h4M3 13h4M9 3h4M11 8h2M11 13h2M9 3v10"/>',
};
export const ic = (name, cls = "i", style = "") =>
  `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true"${style ? ` style="${style}"` : ""}>${ICONS[name]}</svg>`;

// lucide glyphs of the shipping rail (Rail.tsx:20-26): House, Columns3, Library, Inbox, LayoutDashboard, SlidersHorizontal
const RAIL = {
  home: '<path d="M3 9l7-6 7 6v8H3z"/>',
  explore: '<rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M8 3v14M13 3v14"/>',
  library: '<path d="M4 3v14M8 3v14M12 4l4 13"/>',
  inbox: '<path d="M3 11h4l1 3h4l1-3h4M3 11l2-7h10l2 7v5H3z"/>',
  map: '<rect x="3" y="3" width="6" height="8" rx="1"/><rect x="11" y="3" width="6" height="5" rx="1"/><rect x="11" y="10" width="6" height="7" rx="1"/><rect x="3" y="13" width="6" height="4" rx="1"/>',
  settings: '<path d="M3 6h14M3 14h14"/><circle cx="7" cy="6" r="2" fill="var(--surface-canvas)"/><circle cx="13" cy="14" r="2" fill="var(--surface-canvas)"/>',
};

export function makeShell(L) {
  const t = (pt, en) => (L === "pt" ? pt : en);
  function rail() {
    const items = [["home", t("Início", "Home")], ["explore", t("Explorar", "Explore")], ["library", t("Biblioteca", "Library")], ["inbox", t("Entrada", "Inbox")], ["map", t("Mapa", "Map")]];
    let h = `<nav class="rail" aria-label="${t("Destinos", "Destinations")}"><div class="brand">M</div>`;
    for (const [k, label] of items)
      h += `<div class="ri${k === "explore" ? " on" : ""}"><svg viewBox="0 0 20 20">${RAIL[k]}</svg>${label}${k === "inbox" ? '<span class="badge">3</span>' : ""}</div>`;
    h += `<div class="grow"></div><div class="ri" style="margin-bottom:8px"><svg viewBox="0 0 20 20">${RAIL.settings}</svg>${t("Ajustes", "Settings")}</div></nav>`;
    return h;
  }
  function top({ pill = null, addOpen = false } = {}) {
    const p = pill || { dot: true, text: t("Tudo em dia", "All caught up") };
    return `<header class="top"><div class="name">${t("Explorar", "Explore")}</div>
<div class="omni">${ic("search")}<span class="sp">${t("Buscar, abrir ou perguntar…", "Search, open or ask…")}</span><span class="k">⌘K</span></div>
<div class="pill">${p.dot ? '<span class="dot"></span>' : '<span class="spin"></span>'}<span>${p.text}</span></div>
<div class="addb${addOpen ? " open" : ""}"><span>${ic("plus")}${t("Adicionar", "Add")}</span><span class="chev">${ic("chevd")}</span></div></header>`;
  }
  function tree({ sel = "aula6", recents = null } = {}) {
    const R = (o) =>
      `<div class="tr${o.sel ? " sel" : ""}" style="padding-left:${8 + (o.d || 0) * 14}px"><span class="tw">${o.tw ? ic(o.tw) : ""}</span>${o.icon}<span class="l">${o.l}</span>${o.plus ? `<span class="plus">${o.plus}</span>` : ""}${o.n ? `<span class="n">${o.n}</span>` : ""}</div>`;
    const top_ = ic("topic", "i c-top"), src = ic("book", "i c-src"), note = ic("note", "i c-note"), q = ic("q", "i c-q");
    let h = `<aside class="tree"><div class="filter">${ic("search")}<span class="sp">${t("Filtrar árvore", "Filter tree")}</span><span class="k">/</span></div>`;
    h += `<div class="th"><span>${t("Fixados", "Pinned")}</span></div>`;
    h += R({ icon: top_, l: t("Memória e aprendizagem", "Memory and learning"), n: "42" });
    h += R({ icon: q, l: t("Por que esquecemos o que lemos?", "Why do we forget what we read?") });
    h += `<div class="th" style="margin-top:8px"><span>${t("Árvore", "Tree")}</span><span>${t("386 notas", "386 notes")}</span></div>`;
    h += R({ tw: "chevd", icon: top_, l: t("Psicologia cognitiva", "Cognitive psychology"), plus: "+6", n: "118" });
    h += R({ d: 1, tw: "chevd", icon: top_, l: t("Memória", "Memory"), n: "64" });
    h += R({ d: 2, icon: ic("pencil", "i c-src"), l: t("Aula 6 — Codificação e recuperação", "Lecture 6 — Encoding and retrieval"), sel: sel === "aula6" });
    h += R({ d: 2, icon: note, l: t("Recuperar fortalece mais que reler", "Retrieval beats rereading") });
    h += R({ d: 2, icon: note, l: t("Efeito do espaçamento", "The spacing effect") });
    h += R({ d: 1, tw: "chevr", icon: top_, l: t("Atenção", "Attention"), n: "31" });
    h += R({ tw: "chevr", icon: top_, l: t("Literatura brasileira", "Brazilian literature"), plus: "+2", n: "92" });
    h += R({ tw: "chevr", icon: top_, l: t("História do Brasil", "History of Brazil"), n: "57" });
    h += R({ tw: "chevr", icon: top_, l: t("Filosofia da mente", "Philosophy of mind"), n: "41" });
    h += R({ tw: "chevr", icon: top_, l: t("Urbanismo", "Urbanism"), n: "38" });
    h += `<div class="th" style="margin-top:8px"><span>${t("Recentes", "Recent")}</span></div>`;
    if (recents) for (const [g, l, k] of recents) h += R({ icon: g === "note" ? note : src, l, sel: sel === k });
    else {
      h += R({ icon: src, l: t("O Alienista", "The Alienist"), sel: sel === "alienista" });
      h += R({ icon: note, l: t("A dúvida de Bentinho", "Bentinho's doubt") });
    }
    h += `<div class="grow"></div><div class="tfoot"><span class="spin" style="border-color:var(--border-strong);border-top-color:var(--border-strong);width:12px;height:12px;border-width:1.5px;border-style:dashed"></span>${t("Sem lugar", "No place")}<span class="n">${t("5 notas · 2 fontes", "5 notes · 2 sources")}</span></div></aside>`;
    h += `<div class="tspine">${ic("topic", "i c-top")}<span class="v">${t("Árvore · 386 notas", "Tree · 386 notes")}</span></div>`;
    return h;
  }
  function spine(kind, text) {
    const g = kind === "book" ? ["book", "i c-src"] : kind === "topic" ? ["topic", "i c-top"] : ["note", "i c-note"];
    return `<div class="spine">${ic(g[0], g[1])}<span class="v">${text}</span></div>`;
  }
  const rspine = () => `<div class="rspine">${ic("sliders")}<span class="v">${t("Contexto · Perguntar", "Context · Ask")}</span></div>`;
  function panelHead({ icon = "pencil", iconCls = "i c-src", title, sub = "" }) {
    return `<div class="ph">${ic(icon, iconCls)}<h1>${title}</h1>${sub ? `<span class="sub">${sub}</span>` : ""}<div class="acts"><span>${ic("focus")}${t("Foco", "Focus")}</span><span>${ic("pin")}</span><span>${ic("x")}</span></div></div>`;
  }
  // cap: [id, text at 1440] or [id, text at 1440, text at 960]
  function frame({ cap, pill, addOpen, treeSel, recents = null, spineKind = "book", spineText, panel, overlay = "" }) {
    const capText = cap[2] ? `<span class="c-w">${cap[1]}</span><span class="c-n">${cap[2]}</span>` : `<span>${cap[1]}</span>`;
    return `<div class="cap"><b>${cap[0]}</b>${capText}</div>
<section class="frame"><div class="app">${rail()}${top({ pill, addOpen })}${tree({ sel: treeSel, recents })}${spine(spineKind, spineText)}<main class="panel">${panel}</main>${rspine()}</div>${overlay}</section>`;
  }
  return { t, frame, panelHead };
}

// the overflow checker (DEBUG_OVERFLOW=1 only): outlines clipped text in red and counts it in the caption band
const CHECK = `<script>addEventListener("load",()=>{for(const fr of document.querySelectorAll(".frame")){let n=0;const cap=fr.previousElementSibling;
for(const el of fr.querySelectorAll(".panel *,.menu *,.sheet *,.ovl *")){if(el.closest("[data-ok]"))continue;const cs=getComputedStyle(el);if(el.clientWidth>0&&(cs.overflowX==="hidden"||cs.textOverflow==="ellipsis")&&el.scrollWidth>el.clientWidth+1){el.style.outline="2px solid red";n++}
if(el.clientHeight>0&&cs.webkitLineClamp&&cs.webkitLineClamp!=="none"&&el.scrollHeight>el.clientHeight+1){el.style.outline="2px solid orange";n++}}
const p=fr.querySelector(".panel");if(p){const r=p.getBoundingClientRect();for(const el of p.querySelectorAll("*")){if(el.closest(".sheet,.mcol,[data-ok]"))continue;const b=el.getBoundingClientRect();if(b.width>0&&b.height>0&&b.right>r.right+1&&getComputedStyle(el).visibility!=="hidden"){el.style.outline="2px dashed magenta";n++}}}
for(const s of cap.querySelectorAll("span")){if(s.offsetParent&&s.scrollHeight>s.clientHeight+1){s.style.outline="2px solid red";n++}}
if(n){const b=document.createElement("b");b.textContent="OVERFLOW "+n;b.style.cssText="background:#d00;color:#fff;padding:0 6px;margin-left:auto";cap.appendChild(b)}}});</script>`;

export function page(L, title, body, extraCss = "", debug = false) {
  return `<!doctype html>
<html lang="${L === "pt" ? "pt-BR" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>${CSS}${extraCss}</style>
</head>
<body>
${body}
${debug ? CHECK : ""}
</body>
</html>
`;
}
