// Bars 1 to 4 on one library: the trial (bar 2), today's layout, its layout file and SVGs (bar 1),
// locality against the random in-topic order (bar 3) and the level-1 labels (bar 4 a, b).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { readThemeTokens } from "./colour.js";
import { knnAll } from "./knn.js";
import {
  bisectionOrderFor,
  fullLayout,
  layoutFile,
  randomOrderFor,
  sha256,
  shuffledSnapshot,
  today
} from "./library.js";
import { locality } from "./locality.js";
import { renderLevel1 } from "./render.js";
import type { RenderOutput } from "./render.js";
import { readSnapshot } from "./snapshot.js";
import type { Snapshot } from "./snapshot.js";
import { arrivals, runTrial } from "./trial.js";

export const repoRoot = new URL("../../../", import.meta.url).pathname.replace(/\/$/u, "");
export const tokensPath = join(repoRoot, "apps/desktop/src/renderer/tokens.css");

export const localityK = 30;
export const randomSeeds = [1, 2, 3, 4, 5];

/** The 30 nearest notes of every note with a vector, cached next to the snapshot. */
async function neighboursOf(
  snapshot: Snapshot,
  vectors: Float32Array,
  snapshotDir: string,
  log: (m: string) => void
): Promise<Map<string, Set<string>>> {
  const withVector = snapshot.notes
    .filter((n) => n.vectorRow >= 0)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const rows = Int32Array.from(withVector.map((n) => n.vectorRow));
  const tie = Int32Array.from(withVector.map((_, i) => i));
  const cache = join(snapshotDir, `${snapshot.name}.knn${localityK}.i32`);
  let result: Int32Array;
  try {
    const bytes = await readFile(cache);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    result = new Int32Array(copy.buffer);
    if (result.length !== withVector.length * localityK) throw new Error("stale cache");
    log(`${snapshot.name}: kNN from cache`);
  } catch {
    const started = Date.now();
    result = await knnAll(vectors, snapshot.dimensions, rows, tie, localityK);
    log(
      `${snapshot.name}: exact ${localityK}-NN of ${withVector.length} notes in ${((Date.now() - started) / 1000).toFixed(1)} s`
    );
    await writeFile(cache, new Uint8Array(result.buffer));
  }
  const out = new Map<string, Set<string>>();
  withVector.forEach((n, i) => {
    const set = new Set<string>();
    for (let j = 0; j < localityK; j += 1) {
      const p = result[i * localityK + j]!;
      if (p >= 0) set.add(withVector[p]!.id);
    }
    out.set(n.id, set);
  });
  return out;
}

export interface BarsOptions {
  snapshotDir: string;
  outDir: string;
  name: string;
  reserveShare: number;
  log: (m: string) => void;
}

export async function runBars(options: BarsOptions): Promise<Record<string, unknown>> {
  const { snapshotDir, outDir, name, reserveShare, log } = options;
  const started = Date.now();
  const { snapshot, vectors } = await readSnapshot(snapshotDir, name);
  const tokens = readThemeTokens(tokensPath);
  const dir = join(outDir, name);
  await mkdir(dir, { recursive: true });
  const order = bisectionOrderFor(snapshot, vectors);

  // Bar 2.
  const trial = runTrial(snapshot, order, reserveShare);
  log(
    `${name}: trial R=${reserveShare}: ${trial.within3}/${trial.measured} within 3 (${trial.share.toFixed(4)}), ${trial.editions} new editions, round trip ${trial.roundTrip}`
  );

  // Today's layout, its file and SVGs (bars 1 and 4).
  const t = today(snapshot);
  const edition = fullLayout(t, order, reserveShare);
  const fresh = arrivals(snapshot, new Set(t.primaries.keys()));
  const newNotes = new Set(fresh.groups.flatMap((g) => g.notes));
  const render = (
    e: typeof edition,
    s: ReturnType<typeof today>,
    diagnostic: { anchorLimit?: number; newCellsBlock?: boolean } = {}
  ): RenderOutput =>
    renderLevel1(
      {
        name,
        structure: s.structure,
        titles: s.titles,
        edition: e,
        orientation: null,
        newNotes,
        hatched: reserveShare > 0,
        ...diagnostic
      },
      tokens
    );
  const rendered = render(edition, t);
  // Diagnostics (not gated): is a missing name the anchor search's breadth or the new-note cells?
  const diagnostics = [
    { anchorLimit: 0 },
    { newCellsBlock: false },
    { anchorLimit: 0, newCellsBlock: false }
  ].map((d) => {
    const r = render(edition, t, d);
    return {
      ...d,
      named: r.check.named,
      unnamed: r.check.unnamed,
      overlaps: r.check.labelOverlaps
    };
  });
  const layout = layoutFile(edition, rendered.fit.orientation, {
    pitch: rendered.fit.pitch,
    lands: rendered.landOf
  });
  await writeFile(join(dir, "layout.json"), layout);
  await writeFile(join(dir, "atlas.dark.svg"), rendered.svg.dark);
  await writeFile(join(dir, "atlas.light.svg"), rendered.svg.light);
  await writeFile(join(dir, "bench-scene.json"), JSON.stringify(rendered.bench));

  // Bar 1's row-order check: the same snapshot with shuffled rows.
  const shuffled = shuffledSnapshot(snapshot, 7);
  const ts = today(shuffled);
  const es = fullLayout(ts, bisectionOrderFor(shuffled, vectors), reserveShare);
  const rs = render(es, ts);
  const layoutShuffled = layoutFile(es, rs.fit.orientation, {
    pitch: rs.fit.pitch,
    lands: rs.landOf
  });

  // Bar 3.
  const neighbours = await neighboursOf(snapshot, vectors, snapshotDir, log);
  const value = locality({ cellNote: edition.cellNote, neighbours });
  const baselines = randomSeeds.map((seed) => {
    const e = fullLayout(t, randomOrderFor(seed), reserveShare);
    return locality({ cellNote: e.cellNote, neighbours }).mean;
  });
  const baseline = baselines.reduce((a, b) => a + b, 0) / baselines.length;
  log(
    `${name}: locality ${value.mean.toFixed(4)} vs random ${baseline.toFixed(4)} (×${(value.mean / baseline).toFixed(2)})`
  );

  const hashes = {
    layout: sha256(layout),
    svgDark: sha256(rendered.svg.dark),
    svgLight: sha256(rendered.svg.light),
    layoutShuffled: sha256(layoutShuffled),
    svgDarkShuffled: sha256(rs.svg.dark),
    svgLightShuffled: sha256(rs.svg.light)
  };
  const metrics = {
    library: name,
    reserveShare,
    seconds: (Date.now() - started) / 1000,
    tree: {
      treeId: snapshot.treeId,
      generation: snapshot.treeGeneration,
      liveTopics: t.structure.order.length,
      areas: (t.structure.children.get(t.structure.rootId) ?? []).length,
      notes: t.primaries.size,
      unreachable: t.unreachable,
      notesWithoutVector: snapshot.notes.filter((n) => n.vectorRow < 0).length,
      rootNotes: t.byTopic.get(t.structure.rootId)?.length ?? 0,
      largestOwnTopic: Math.max(...[...t.byTopic.values()].map((l) => l.length))
    },
    bar1: {
      hashes,
      shuffledEqual:
        hashes.layout === hashes.layoutShuffled &&
        hashes.svgDark === hashes.svgDarkShuffled &&
        hashes.svgLight === hashes.svgLightShuffled
    },
    bar2: {
      ...trial,
      steps: trial.steps.filter((s) => s.newEdition || s.placed > 0 || s.freed > 0)
    },
    bar3: {
      k: localityK,
      value: value.mean,
      measured: value.measured,
      isolated: value.isolated,
      baselineSeeds: baselines,
      baseline,
      ratio: value.mean / baseline,
      pass: value.mean >= 0.5 && value.mean >= 2 * baseline
    },
    bar4: {
      diagnostics,
      fit: rendered.fit,
      kicker: rendered.kicker,
      headline: rendered.headline,
      areaLabels: rendered.areaLabels,
      check: rendered.check,
      lands: rendered.landOf,
      adjacencyPairs: rendered.adjacencyPairs,
      crossLevelPairs: rendered.crossLevelPairs,
      pass:
        rendered.check.named === rendered.check.areas &&
        rendered.check.labelOverlaps === 0 &&
        rendered.check.labelOverNewCell === 0 &&
        rendered.check.labelOverLeader === 0 &&
        rendered.check.cutInsideWord === 0
    }
  };
  await writeFile(join(dir, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
}
