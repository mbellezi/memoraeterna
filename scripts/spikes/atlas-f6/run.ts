// Atlas prototype (F6 T228, D12): record only. Subcommands (the gate in docs/spikes/atlas-f6.md
// names each one's bar):
//
//   npx tsx scripts/spikes/atlas-f6/run.ts export   --profile <abs scratch clone> --name <library> --snapshot <dir>
//   npx tsx scripts/spikes/atlas-f6/run.ts bars     --snapshot <dir> --out <dir> [--reserve 0.10] [--only <library>]
//   npx tsx scripts/spikes/atlas-f6/run.ts identity --a <out dir> --b <out dir>
//   npx tsx scripts/spikes/atlas-f6/run.ts render   --out <dir> --screens <dir> [--tag <suffix>]
//   npx tsx scripts/spikes/atlas-f6/run.ts time     --snapshot <dir> --out <dir> [--repeats 5]
//
// Libraries: golden-small and env-c. `export` is the only step that starts PostgreSQL (on a scratch
// clone under <repo>/.cache/f<N>/scratch/, read-only transactions); every other step reads the
// snapshot.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import pg from "pg";

import { repoRoot, runBars } from "./bars.js";
import { readLibrary } from "./export.js";
import { readSnapshot, writeSnapshot } from "./snapshot.js";
import { startProfileServer } from "../../lib/profile-server.js";

const libraries = ["golden-small", "env-c"] as const;
const log = (message: string) => console.error(`[atlas-f6] ${message}`);

const { values, positionals } = parseArgs({
  options: {
    profile: { type: "string" },
    name: { type: "string" },
    snapshot: { type: "string" },
    out: { type: "string" },
    reserve: { type: "string" },
    only: { type: "string" },
    a: { type: "string" },
    b: { type: "string" },
    screens: { type: "string" },
    tag: { type: "string" },
    repeats: { type: "string" },
    "bench-mode": { type: "string" }
  },
  allowPositionals: true,
  strict: true
});
const command = positionals[0];
const need = (key: keyof typeof values): string => {
  const value = values[key];
  if (typeof value !== "string" || value === "") {
    console.error(`--${key} is required for ${command}`);
    process.exit(2);
  }
  return value;
};
const chosen = values.only ? [values.only] : [...libraries];

async function electron(args: string[]): Promise<void> {
  const binary = createRequire(import.meta.url)("electron") as string;
  await new Promise<void>((done, fail) => {
    const child = spawn(binary, [join(import.meta.dirname, "electron.cjs"), ...args], {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: "0", MEMORA_WINDOW_BACKGROUND: "1" }
    });
    child.once("exit", (code) =>
      code === 0 ? done() : fail(new Error(`electron exited ${code}`))
    );
  });
}

if (command === "export") {
  const profile = resolve(need("profile"));
  const name = need("name");
  const dir = resolve(need("snapshot"));
  await mkdir(dir, { recursive: true });
  const server = await startProfileServer(profile, { repoRoot, allowIncomplete: true });
  const pool = new pg.Pool({
    connectionString: server.connectionString,
    max: 1,
    options: "-c default_transaction_read_only=on -c statement_timeout=300000"
  });
  try {
    const loaded = await readLibrary(pool, name);
    await writeSnapshot(dir, loaded);
    const s = loaded.snapshot;
    log(
      `${name}: tree ${s.treeId} generation ${s.treeGeneration}, ${s.topics.length} topic rows, ${s.placements.length} note placements, ${s.notes.length} notes (${s.notes.filter((n) => n.vectorRow < 0).length} without vector), ${s.changeSets.length} change-sets, ${s.events.length} events, last rebuild ${s.rebuildGeneration}`
    );
  } finally {
    await pool.end();
    await server.stop();
  }
} else if (command === "bars") {
  const snapshotDir = resolve(need("snapshot"));
  const outDir = resolve(need("out"));
  const reserveShare = values.reserve ? Number(values.reserve) : 0;
  const summary: Record<string, unknown>[] = [];
  for (const name of chosen) {
    const m = await runBars({ snapshotDir, outDir, name, reserveShare, log });
    summary.push(m);
  }
  const brief = summary.map((m) => {
    const x = m as {
      library: string;
      bar1: { shuffledEqual: boolean };
      bar2: { share: number; editions: number; roundTrip: boolean };
      bar3: { value: number; baseline: number; pass: boolean };
      bar4: { check: { areas: number; named: number; labelOverlaps: number }; pass: boolean };
    };
    return {
      library: x.library,
      bar1ShuffledEqual: x.bar1.shuffledEqual,
      bar2: {
        share: x.bar2.share,
        editions: x.bar2.editions,
        pass: x.bar2.share >= 0.95 && x.bar2.editions <= 1 && x.bar2.roundTrip
      },
      bar3: { value: x.bar3.value, baseline: x.bar3.baseline, pass: x.bar3.pass },
      bar4: { ...x.bar4.check, pass: x.bar4.pass }
    };
  });
  await writeFile(join(outDir, "summary.json"), `${JSON.stringify(brief, null, 2)}\n`);
  console.info(JSON.stringify(brief, null, 2));
} else if (command === "identity") {
  const a = resolve(need("a"));
  const b = resolve(need("b"));
  const rows = [];
  for (const name of chosen) {
    const ma = JSON.parse(await readFile(join(a, name, "metrics.json"), "utf8")) as {
      bar1: { hashes: Record<string, string>; shuffledEqual: boolean };
    };
    const mb = JSON.parse(await readFile(join(b, name, "metrics.json"), "utf8")) as typeof ma;
    const keys = Object.keys(ma.bar1.hashes);
    const equal = keys.every((k) => ma.bar1.hashes[k] === mb.bar1.hashes[k]);
    rows.push({
      library: name,
      twoRunsEqual: equal,
      shuffledEqual: ma.bar1.shuffledEqual && mb.bar1.shuffledEqual,
      layout: ma.bar1.hashes.layout,
      svgDark: ma.bar1.hashes.svgDark,
      svgLight: ma.bar1.hashes.svgLight
    });
  }
  console.info(JSON.stringify(rows, null, 2));
  await writeFile(join(a, "identity.json"), `${JSON.stringify(rows, null, 2)}\n`);
} else if (command === "render") {
  const outDir = resolve(need("out"));
  const screens = resolve(need("screens"));
  const tag = values.tag ? `-${values.tag}` : "";
  await mkdir(screens, { recursive: true });
  const jobs = [];
  for (const name of chosen)
    for (const theme of ["dark", "light"])
      for (const pass of [1, 2])
        jobs.push({
          svg: join(outDir, name, `atlas.${theme}.svg`),
          png: join(screens, `${name}-level1${tag}.${theme}${pass === 2 ? ".second" : ""}.png`),
          crops: pass === 1
        });
  const plan = join(outDir, "capture-plan.json");
  await writeFile(
    plan,
    JSON.stringify({
      mode: "capture",
      jobs,
      fontsCss: [
        join(repoRoot, "node_modules/@fontsource-variable/inter/index.css"),
        join(repoRoot, "node_modules/@fontsource-variable/source-serif-4/index.css")
      ],
      userData: await mkdtemp(join(tmpdir(), "atlas-f6-electron-"))
    })
  );
  await electron([plan]);
} else if (command === "time") {
  const snapshotDir = resolve(need("snapshot"));
  const outDir = resolve(need("out"));
  const repeats = values.repeats ? Number(values.repeats) : 5;
  const reserveShare = values.reserve ? Number(values.reserve) : 0;
  const name = values.only ?? "env-c";
  const { snapshot, vectors } = await readSnapshot(snapshotDir, name);
  const layoutSeconds: { total: number; layout: number; render: number }[] = [];
  for (let k = 0; k < repeats; k += 1) {
    const worker = new Worker(new URL("./layout-worker.ts", import.meta.url));
    await new Promise<void>((ready) => worker.once("message", () => ready()));
    const copy = vectors.slice();
    const posted = performance.now();
    const reply = await new Promise<{ layout: number; render: number }>((done, fail) => {
      worker.once("message", done);
      worker.once("error", fail);
      worker.postMessage({ snapshot, vectors: copy, reserveShare }, [copy.buffer]);
    });
    const total = (performance.now() - posted) / 1000;
    layoutSeconds.push({ total, layout: reply.layout / 1000, render: reply.render / 1000 });
    log(
      `${name}: layout repeat ${k + 1}: ${total.toFixed(2)} s (order+layout ${(reply.layout / 1000).toFixed(2)} s, geometry+labels+SVG ${(reply.render / 1000).toFixed(2)} s)`
    );
    await worker.terminate();
  }
  const totals = layoutSeconds.map((s) => s.total).sort((a, b) => a - b);
  const median = totals[Math.floor(totals.length / 2)]!;
  const benchOut = join(
    outDir,
    name,
    `frames${values["bench-mode"] ? `-${values["bench-mode"]}` : ""}.json`
  );
  await mkdir(join(outDir, name), { recursive: true });
  const plan = join(outDir, `bench-plan-${name}.json`);
  await writeFile(
    plan,
    JSON.stringify({
      mode: "bench",
      benchMode: values["bench-mode"] ?? "readback",
      scene: join(outDir, name, "bench-scene.json"),
      out: benchOut,
      fontsCss: [
        join(repoRoot, "node_modules/@fontsource-variable/inter/index.css"),
        join(repoRoot, "node_modules/@fontsource-variable/source-serif-4/index.css")
      ],
      userData: await mkdtemp(join(tmpdir(), "atlas-f6-electron-"))
    })
  );
  await electron([plan]);
  const frames = JSON.parse(await readFile(benchOut, "utf8")) as unknown;
  const result = { library: name, layoutSeconds, layoutMedian: median, frames };
  await writeFile(
    join(outDir, name, `timing${values["bench-mode"] ? `-${values["bench-mode"]}` : ""}.json`),
    `${JSON.stringify(result, null, 2)}\n`
  );
  console.info(JSON.stringify(result, null, 2));
} else {
  console.error("Usage: run.ts export|bars|identity|render|time (see the file header).");
  process.exit(2);
}
