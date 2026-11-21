// Recomputes every ratio and colour distance quoted in design.md §3 from the hex values below. Prints markdown.
// node gen-colours.mjs
import { ratio, de2000, simulate, minPair } from "./gen-lib.mjs";

export const T = {
  dark: {
    canvas: "#10151d",
    raised: "#171e28",
    soft: "#202b39",
    hover: "#283548",
    selected: "#19333d",
    ink1: "#e4eaf2",
    ink2: "#b6c3d3",
    ink3: "#9daabd",
    line: "#7a899f",
    rule: "#2a3544",
    thread: "#34425a",
    accent: "#65d6e8",
    onSolid: "#0e2530",
    // relation kinds (re-pointed --stance-*)
    supports: "#4fd0a0",
    contradicts: "#ff8c72",
    extends: "#6aa3f5",
    dependsOn: "#ebcd68",
    exampleOf: "#f4b9ee",
    related: "#9daabd",
    // object kinds (F5 values, unchanged)
    source: "#8bb4f2",
    note: "#a5c862",
    topic: "#e2b25e",
    question: "#b9a3f0",
    entity: "#ee93bd",
    // sequential: new / growth (cyan, ends in the accent)
    seq1: "#1c3f47",
    seq2: "#185a66",
    seq3: "#0f7e8c",
    seq4: "#22a7b8",
    seq5: "#65d6e8",
    // diverging loss side (gain side = seq)
    loss1: "#b4744a",
    loss2: "#f2a066",
    // atlas land tints (decorative, map-coloured): 1-3 the prominent level, 4-6 the quiet level (round 2)
    land1: "#6a4335",
    land2: "#265451",
    land3: "#51476c",
    land4: "#463a1c",
    land5: "#13414b",
    land6: "#373d37",
    // round 3: dial bands (alta, média), Árvore cells (none, then three steps of the ramp), the alluvial's stay ribbon
    band1: "#283548",
    band2: "#202b39",
    fill0: "#1d2632",
    fill1: "#193233",
    fill2: "#01555d",
    flowStay: "#283548",
    leader: "#56647a",
    // states (F5)
    warning: "#e8b05a",
    danger: "#f58b84",
    success: "#5fd08f",
    info: "#7db4ee",
  },
  light: {
    canvas: "#f5f7f9",
    raised: "#ffffff",
    soft: "#eef2f6",
    hover: "#e8edf3",
    selected: "#e1f1f4",
    ink1: "#263140",
    ink2: "#4a5668",
    ink3: "#5a6577",
    line: "#78859a",
    rule: "#e3e8ee",
    thread: "#cfd7e1",
    accent: "#07707f",
    onSolid: "#ffffff",
    supports: "#117950",
    contradicts: "#9a1f29",
    extends: "#2b5ac3",
    dependsOn: "#945e02",
    exampleOf: "#6a3378",
    related: "#5a6577",
    source: "#2f5fb3",
    note: "#527017",
    topic: "#7a6200",
    question: "#7048b8",
    entity: "#b03a79",
    seq1: "#cdeaf0",
    seq2: "#8ccad6",
    seq3: "#3fa0b1",
    seq4: "#178495",
    seq5: "#07707f",
    loss1: "#c07a49",
    loss2: "#9a5317",
    land1: "#e9baa9",
    land2: "#9ecdc9",
    land3: "#c7bfea",
    land4: "#f0debb",
    land5: "#bae8f3",
    land6: "#dae2db",
    band1: "#e3e8ee",
    band2: "#eef2f6",
    fill0: "#eef2f6",
    fill1: "#bfe6ef",
    fill2: "#7fcbdb",
    flowStay: "#cfd7e1",
    leader: "#95a1b2",
    warning: "#8a4b00",
    danger: "#b3261e",
    success: "#1a7345",
    info: "#2a5f9e",
  },
};
const kinds = ["normal", "deutan", "protan", "tritan"];
const f2 = (v) => v.toFixed(2),
  f1 = (v) => v.toFixed(1);
const out = [];
const p = (s) => out.push(s);
const minOver = (c, grounds, th) => Math.min(...grounds.map((g) => ratio(c, T[th][g])));

p("## Ratios (WCAG 2.x) on raised / worst of raised, soft, hover, selected");
const rows = [
  "ink1",
  "ink2",
  "ink3",
  "line",
  "accent",
  "supports",
  "contradicts",
  "extends",
  "dependsOn",
  "exampleOf",
  "related",
  "seq3",
  "seq4",
  "seq5",
  "loss1",
  "loss2",
  "warning",
  "danger",
  "success",
  "info",
  "source",
  "note",
  "topic",
  "question",
  "entity",
];
for (const k of rows) {
  const d = T.dark,
    l = T.light;
  p(
    `${k.padEnd(12)} dark ${d[k]} ${f2(ratio(d[k], d.raised))} / ${f2(minOver(d[k], ["raised", "soft", "hover", "selected"], "dark"))}` +
      `   light ${l[k]} ${f2(ratio(l[k], l.raised))} / ${f2(minOver(l[k], ["raised", "soft", "hover", "selected"], "light"))}`,
  );
}
p("\n## Fills vs raised (decorative or ramp)");
for (const k of [
  "soft",
  "hover",
  "selected",
  "rule",
  "thread",
  "seq1",
  "seq2",
  "seq3",
  "seq4",
  "seq5",
  "land1",
  "land2",
  "land3",
  "land4",
  "land5",
  "land6",
]) {
  p(
    `${k.padEnd(10)} dark ${T.dark[k]} ${f2(ratio(T.dark[k], T.dark.raised))}   light ${T.light[k]} ${f2(ratio(T.light[k], T.light.raised))}`,
  );
}
p("\n## Sequential step ratios");
for (const th of ["dark", "light"]) {
  const s = ["raised", "seq1", "seq2", "seq3", "seq4", "seq5"].map((k) => T[th][k]);
  p(
    th +
      ": " +
      s
        .slice(1)
        .map((c, i) => f2(ratio(c, s[i])))
        .join(" · "),
  );
}
p("\n## Marks on fills");
for (const th of ["dark", "light"]) {
  const t = T[th];
  p(
    `${th}: seq4 bar on soft ${f2(ratio(t.seq4, t.soft))}, on hover ${f2(ratio(t.seq4, t.hover))}; seq3 ribbon on raised ${f2(ratio(t.seq3, t.raised))}; line on hover ${f2(ratio(t.line, t.hover))}, on soft ${f2(ratio(t.line, t.soft))}`,
  );
  p(
    `${th}: ink2 on hover ${f2(ratio(t.ink2, t.hover))}, ink3 on hover ${f2(ratio(t.ink3, t.hover))}, ink3 on soft ${f2(ratio(t.ink3, t.soft))}; accent on selected ${f2(ratio(t.accent, t.selected))}; warning on hover ${f2(ratio(t.warning, t.hover))}`,
  );
  for (const L of ["land1", "land2", "land3", "land4", "land5", "land6"])
    p(
      `${th} ${L}: ink1 ${f2(ratio(t.ink1, t[L]))} ink2 ${f2(ratio(t.ink2, t[L]))} ink3 ${f2(ratio(t.ink3, t[L]))} line ${f2(ratio(t.line, t[L]))} accent ${f2(ratio(t.accent, t[L]))} seq5 ${f2(ratio(t.seq5, t[L]))}`,
    );
}
p("\n## CIEDE2000 minimum pair (Machado 2009 severity 1)");
const sets = {
  "relation kinds (6)": ["supports", "contradicts", "extends", "dependsOn", "exampleOf", "related"],
  "relation kinds + accent": ["supports", "contradicts", "extends", "dependsOn", "exampleOf", "related", "accent"],
  "object kinds (5, F5 values)": ["source", "note", "topic", "question", "entity"],
  "land tints (6)": ["land1", "land2", "land3", "land4", "land5", "land6"],
  "prominent level (land 1-3)": ["land1", "land2", "land3"],
  "quiet level (land 4-6)": ["land4", "land5", "land6"],
  "diverging ends (loss2, seq4)": ["loss2", "seq4"],
};
for (const [name, ks] of Object.entries(sets))
  for (const th of ["dark", "light"]) {
    const hx = ks.map((k) => T[th][k]);
    p(
      `${name} ${th}: ` +
        kinds
          .map((kd) => {
            const m = minPair(hx, ks, kd);
            return `${kd} ${f1(m.d)} (${m.a}/${m.b})`;
          })
          .join(" · "),
    );
  }
p("\n## Pairs that meet on one canvas");
for (const th of ["dark", "light"]) {
  const t = T[th];
  const pr = [
    ["contradicts", "danger"],
    ["supports", "success"],
    ["dependsOn", "warning"],
    ["accent", "seq4"],
    ["accent", "extends"],
    ["accent", "supports"],
    ["loss2", "contradicts"],
    ["related", "line"],
  ];
  p(
    th +
      ": " +
      pr
        .map(
          ([a, b]) =>
            `${a}/${b} ${f1(de2000(t[a], t[b]))} (deutan ${f1(de2000(simulate(t[a], "deutan"), simulate(t[b], "deutan")))})`,
        )
        .join(" · "),
  );
}
p("\n## Land levels: every cross-level pair (prominent 1-3 vs quiet 4-6), WCAG ratio");
for (const th of ["dark", "light"]) {
  const t = T[th];
  const rs = [];
  for (const a of ["land1", "land2", "land3"])
    for (const b of ["land4", "land5", "land6"]) rs.push(ratio(t[a], t[b]));
  const inner = (ks) => Math.max(...ks.flatMap((a) => ks.map((b) => ratio(t[a], t[b]))));
  p(
    `${th}: cross-level min ${Math.min(...rs).toFixed(3)} max ${f2(Math.max(...rs))}; within a level max ` +
      `${f2(inner(["land1", "land2", "land3"]))} / ${f2(inner(["land4", "land5", "land6"]))}; ink1 on lands min ` +
      `${f2(Math.min(...[1, 2, 3, 4, 5, 6].map((i) => ratio(t.ink1, t["land" + i]))))}`,
  );
}
p("\n## Land adjacency: pairs under deutan/protan/tritan 4");
for (const th of ["dark", "light"]) {
  const ks = ["land1", "land2", "land3", "land4", "land5", "land6"];
  const bad = [];
  for (let i = 0; i < 6; i++)
    for (let j = i + 1; j < 6; j++)
      for (const kd of kinds) {
        const d = de2000(simulate(T[th][ks[i]], kd), simulate(T[th][ks[j]], kd));
        if (d < 4) bad.push(`${ks[i]}-${ks[j]} ${kd} ${f1(d)}`);
      }
  p(th + ": " + (bad.join(", ") || "none"));
}
p("\n## Round 3: Árvore cells (fill steps vs raised, step ratios, text and marks on each step)");
for (const th of ["dark", "light"]) {
  const t = T[th];
  const f = ["fill0", "fill1", "fill2"];
  p(`${th}: vs raised ` + f.map((k) => `${k} ${t[k]} ${f2(ratio(t[k], t.raised))}`).join(" · ") + "; steps " + f.slice(1).map((k, i) => f2(ratio(t[k], t[f[i]]))).join(" · "));
  for (const k of f)
    p(`  ${th} ${k}: ink1 ${f2(ratio(t.ink1, t[k]))} ink2 ${f2(ratio(t.ink2, t[k]))} ink3 ${f2(ratio(t.ink3, t[k]))} accent ${f2(ratio(t.accent, t[k]))} onSolid-on-accent ${f2(ratio(t.onSolid, t.accent))} warning ${f2(ratio(t.warning, t[k]))}`);
  p(`  ${th} fill steps CIEDE2000 (normal/deutan/protan/tritan, minimum adjacent pair): ` + kinds.map((kd) => f1(Math.min(...f.slice(1).map((k, i) => de2000(simulate(t[k], kd), simulate(t[f[i]], kd)))))).join(" / "));
}
p("\n## Round 3: dial bands and marks on them");
for (const th of ["dark", "light"]) {
  const t = T[th];
  p(`${th}: band1 ${t.band1} ${f2(ratio(t.band1, t.raised))}, band2 ${t.band2} ${f2(ratio(t.band2, t.raised))}; steps raised→band2 ${f2(ratio(t.band2, t.raised))}, band2→band1 ${f2(ratio(t.band1, t.band2))}; thread ring on band1 ${f2(ratio(t.thread, t.band1))}; spoke (line) on band1 ${f2(ratio(t.line, t.band1))}`);
  const ks = ["supports", "contradicts", "extends", "dependsOn", "exampleOf", "related"];
  p(`  ${th} kind hues, worst of raised/band1/band2/selected: ` + ks.map((k) => `${k} ${f2(Math.min(...["raised", "band1", "band2", "selected"].map((g) => ratio(t[k], t[g]))))}`).join(" · "));
  p(`  ${th} raised (glyph knock-out) on kind discs: ` + ks.map((k) => `${k} ${f2(ratio(t.raised, t[k]))}`).join(" · ") + `; accent ring on band1 ${f2(ratio(t.accent, t.band1))}`);
}
p("\n## Round 3: alluvial ribbons");
for (const th of ["dark", "light"]) {
  const t = T[th];
  p(`${th}: flowStay ${t.flowStay} vs raised ${f2(ratio(t.flowStay, t.raised))}; seq3 vs raised ${f2(ratio(t.seq3, t.raised))}, vs flowStay ${f2(ratio(t.seq3, t.flowStay))}; seq3/flowStay CIEDE2000 ` + kinds.map((kd) => f1(de2000(simulate(t.seq3, kd), simulate(t.flowStay, kd)))).join(" / ") + `; selected (novo) vs raised ${f2(ratio(t.selected, t.raised))}, accent on selected ${f2(ratio(t.accent, t.selected))}`);
}
p("\n## Round 4: Árvore steps, the loud boundary (contrast and CIEDE2000, 0→1 vs 1→2)");
for (const th of ["dark", "light"]) {
  const t = T[th];
  const dv = (a, b) => kinds.map((kd) => de2000(simulate(a, kd), simulate(b, kd)));
  const d01 = dv(t.fill0, t.fill1),
    d12 = dv(t.fill1, t.fill2);
  p(`${th}: contrast 0→1 ${f2(ratio(t.fill0, t.fill1))}, 1→2 ${f2(ratio(t.fill1, t.fill2))}; CIEDE2000 0→1 ${d01.map(f1).join("/")}, 1→2 ${d12.map(f1).join("/")} (normal/deutan/protan/tritan); ratio 1→2 ÷ 0→1 ${kinds.map((_, i) => f2(d12[i] / d01[i])).join("/")}`);
  p(`  ${th} counts and separators: ink2 on fill0 ${f2(ratio(t.ink2, t.fill0))}, on fill1 ${f2(ratio(t.ink2, t.fill1))}; ink3 on fill1 ${f2(ratio(t.ink3, t.fill1))}; dashed box: line on fill0 ${f2(ratio(t.line, t.fill0))}, on fill1 ${f2(ratio(t.line, t.fill1))}, ink2 on fill2 ${f2(ratio(t.ink2, t.fill2))}; thread (key swatch outline) vs raised ${f2(ratio(t.thread, t.raised))}, vs fill0 ${f2(ratio(t.thread, t.fill0))}`);
}
p("\n## Round 4: dial leaders at 13-40 neighbours");
for (const th of ["dark", "light"]) {
  const t = T[th];
  p(`${th}: leader ${t.leader} on raised ${f2(ratio(t.leader, t.raised))}, on band2 (média) ${f2(ratio(t.leader, t.band2))}, on band1 (alta) ${f2(ratio(t.leader, t.band1))}, on selected ${f2(ratio(t.leader, t.selected))}; thread for comparison on raised ${f2(ratio(t.thread, t.raised))}, on band1 ${f2(ratio(t.thread, t.band1))}`);
}
console.log(out.join("\n"));

// ---- land tint search (round 2): `node gen-colours.mjs --search` prints, for each hue, the OKLCH tint whose WCAG
// ratio against the sheet lands in a target window. Used once to pick --viz-land-*; the chosen hexes are above.
function oklchHex(L, C, hDeg) {
  const a = C * Math.cos((hDeg * Math.PI) / 180),
    b = C * Math.sin((hDeg * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  if (rgb.some((v) => v < -0.0005 || v > 1.0005)) return null;
  const enc = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
  return "#" + rgb.map((v) => Math.round(Math.min(1, Math.max(0, enc(v))) * 255).toString(16).padStart(2, "0")).join("");
}
if (process.argv.includes("--search")) {
  const wins = {
    "dark high": ["dark", 1.955, 1.975],
    "dark low": ["dark", 1.502, 1.518],
    "light high": ["light", 1.235, 1.265],
    "light low": ["light", 1.64, 1.68],
  };
  const hues = { ochre: 85, olive: 115, sage: 150, teal: 190, petrol: 215, blue: 250, violet: 290, plum: 330, rose: 10, clay: 45 };
  for (const [wn, [th, lo, hi]] of Object.entries(wins)) {
    const ground = T[th].raised;
    for (const C of th === "dark" ? [0.035, 0.045, 0.055] : [0.03, 0.04, 0.05]) {
      const row = [];
      for (const [hn, h] of Object.entries(hues)) {
        let best = null;
        for (let L = 0.15; L <= 0.99; L += 0.0005) {
          const hex = oklchHex(L, C, h);
          if (!hex) continue;
          const r = ratio(hex, ground);
          if (r >= lo && r <= hi) {
            const d = Math.abs(r - (lo + hi) / 2);
            if (!best || d < best.d) best = { hex, r, d };
          }
        }
        row.push(`${hn} ${best ? best.hex + " " + best.r.toFixed(3) : "-"}`);
      }
      console.log(`${wn} C${C}: ${row.join(" · ")}`);
    }
  }
}
// `node gen-colours.mjs --triplets`: for each level, the hue/chroma triplet (same choice in both themes) whose worst
// CIEDE2000 distance over its three pairs and the four vision types is largest.
if (process.argv.includes("--triplets")) {
  const hueSet = { ochre: 85, olive: 110, sage: 150, teal: 190, petrol: 215, blue: 250, violet: 285, plum: 330, rose: 10, clay: 45 };
  const chromas = [0.012, 0.03, 0.04, 0.05];
  const levels = { prominent: { dark: [1.955, 1.975], light: [1.64, 1.68] }, quiet: { dark: [1.502, 1.518], light: [1.235, 1.265] } };
  const pick = (th, [lo, hi], C, h) => {
    let best = null;
    for (let L = 0.15; L <= 0.99; L += 0.0005) {
      const hex = oklchHex(L, C, h);
      if (!hex) continue;
      const r = ratio(hex, T[th].raised);
      if (r >= lo && r <= hi && (!best || Math.abs(r - (lo + hi) / 2) < best.d)) best = { hex, d: Math.abs(r - (lo + hi) / 2) };
    }
    return best?.hex ?? null;
  };
  for (const [lv, win] of Object.entries(levels)) {
    const cands = [];
    for (const [hn, h] of Object.entries(hueSet))
      for (const C of chromas) {
        const d = pick("dark", win.dark, C, h),
          l = pick("light", win.light, C, h);
        if (d && l) cands.push({ name: `${hn}/${C}`, dark: d, light: l });
      }
    const dist = (a, b) =>
      Math.min(...["dark", "light"].flatMap((th) => kinds.map((k) => de2000(simulate(a[th], k), simulate(b[th], k)))));
    const res = [];
    for (let i = 0; i < cands.length; i++)
      for (let j = i + 1; j < cands.length; j++)
        for (let k = j + 1; k < cands.length; k++) {
          const m = Math.min(dist(cands[i], cands[j]), dist(cands[i], cands[k]), dist(cands[j], cands[k]));
          res.push({ m, t: [cands[i], cands[j], cands[k]] });
        }
    res.sort((a, b) => b.m - a.m);
    console.log(`${lv}:`);
    for (const r of res.slice(0, 8))
      console.log(`  min ΔE ${r.m.toFixed(1)}  ` + r.t.map((c) => `${c.name} ${c.dark}/${c.light}`).join("  "));
  }
}
// `node gen-colours.mjs --refine`: the chosen land hues/chromas re-picked in narrow windows so that every
// cross-level pair is ≥ 1.30 and ink-1 keeps ≥ 7:1 on the prominent level.
if (process.argv.includes("--refine")) {
  const chosen = [
    ["land1 olive", 110, 0.05, "prominent"],
    ["land2 blue", 250, 0.04, "prominent"],
    ["land3 rose", 10, 0.03, "prominent"],
    ["land4 ochre", 85, 0.05, "quiet"],
    ["land5 petrol", 215, 0.05, "quiet"],
    ["land6 sage", 150, 0.012, "quiet"],
  ];
  const win = { prominent: { dark: [1.968, 1.977], light: [1.645, 1.67] }, quiet: { dark: [1.5, 1.506], light: [1.24, 1.26] } };
  for (const [name, h, C, lv] of chosen) {
    const out = [];
    for (const th of ["dark", "light"]) {
      const [lo, hi] = win[lv][th];
      let best = null;
      for (let L = 0.15; L <= 0.99; L += 0.0002) {
        const hex = oklchHex(L, C, h);
        if (!hex) continue;
        const r = ratio(hex, T[th].raised);
        if (r >= lo && r <= hi && (!best || Math.abs(r - (lo + hi) / 2) < best.d))
          best = { hex, r, d: Math.abs(r - (lo + hi) / 2) };
      }
      out.push(`${th} ${best ? best.hex + " " + best.r.toFixed(3) : "-"}`);
    }
    console.log(name, out.join("  "));
  }
}
// `node gen-colours.mjs --nudge`: the nearest hex (±4 per channel, smallest CIEDE2000 move) inside the window.
if (process.argv.includes("--nudge")) {
  const want = [
    ["land1", "dark", 1.968, 1.977],
    ["land2", "dark", 1.968, 1.977],
    ["land3", "dark", 1.968, 1.977],
    ["land4", "dark", 1.5, 1.506],
    ["land5", "dark", 1.5, 1.506],
    ["land6", "dark", 1.5, 1.506],
  ];
  const hx = (v) => v.toString(16).padStart(2, "0");
  for (const [k, th, lo, hi] of want) {
    const base = T[th][k];
    const [r0, g0, b0] = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
    let best = null;
    for (let dr = -4; dr <= 4; dr++)
      for (let dg = -4; dg <= 4; dg++)
        for (let db = -4; db <= 4; db++) {
          const c = "#" + hx(r0 + dr) + hx(g0 + dg) + hx(b0 + db);
          const r = ratio(c, T[th].raised);
          if (r < lo || r > hi) continue;
          const d = de2000(c, base);
          if (!best || d < best.d) best = { c, r, d };
        }
    console.log(`${k} ${th} ${base} -> ${best ? `${best.c} ${best.r.toFixed(3)} (ΔE ${best.d.toFixed(2)})` : "-"}`);
  }
}
