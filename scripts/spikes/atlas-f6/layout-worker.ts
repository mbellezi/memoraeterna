// Bar 5 (a): the whole layout of one library inside a worker thread. It signals ready once loaded,
// then takes the snapshot and the vectors and replies with its own split timings: the in-topic
// order and tree-order layout, then the level-1 geometry (cells, outlines, lands), the labels and
// the SVG (more than the gate's "layout": the measured time is an upper bound).
import { parentPort } from "node:worker_threads";

import { tokensPath } from "./bars.js";
import { readThemeTokens } from "./colour.js";
import { bisectionOrderFor, fullLayout, today } from "./library.js";
import { renderLevel1 } from "./render.js";
import type { Snapshot } from "./snapshot.js";
import { arrivals } from "./trial.js";

const tokens = readThemeTokens(tokensPath);
parentPort!.postMessage("ready");
parentPort!.once(
  "message",
  (input: { snapshot: Snapshot; vectors: Float32Array; reserveShare: number }) => {
    const started = performance.now();
    const t = today(input.snapshot);
    const order = bisectionOrderFor(input.snapshot, input.vectors);
    const edition = fullLayout(t, order, input.reserveShare);
    const laidOut = performance.now();
    const fresh = arrivals(input.snapshot, new Set(t.primaries.keys()));
    renderLevel1(
      {
        name: input.snapshot.name,
        structure: t.structure,
        titles: t.titles,
        edition,
        orientation: null,
        newNotes: new Set(fresh.groups.flatMap((g) => g.notes)),
        hatched: input.reserveShare > 0
      },
      tokens
    );
    const rendered = performance.now();
    parentPort!.postMessage({ layout: laidOut - started, render: rendered - laidOut });
  }
);
