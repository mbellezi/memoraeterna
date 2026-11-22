import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { map3dCriterion } from "./criterion.js";
import { loadViolations, underLoadRule } from "./cost.js";
import type { LoadProbe } from "./cost.js";
import { b2, b3, maxCoordinateDifference } from "./determinism.js";
import { buildInput, decodeInput, encodeInput, layoutRows } from "./export-input.js";
import { balancedSphericalKMeans, batchEvents, planTrajectory, runTrajectory } from "./growth.js";
import { fullLayout } from "./layout/atlas.js";
import type { AtlasLayout, TopicState } from "./layout/atlas.js";
import { mapVectorSource } from "./layout/centroids.js";
import { serializeLayout } from "./layout/store.js";
import { cloneLayout } from "./layout/update.js";
import {
  areaDrift,
  componentsAmong,
  legibleTerritories,
  mapPoints,
  noteSpacingP5,
  quality,
  twoDTable
} from "./quality.js";
import type { CloneRead } from "./sources.js";
import {
  displacement,
  experimentA1,
  experimentA2,
  insideShare,
  localStats,
  neighbourChanges,
  neighbourSets,
  nestedShare,
  normaliseToFrame,
  sharedBoundary,
  spearman
} from "./stability.js";
import { plantedId, plantedLibrary } from "./synthetic.js";
import { appBars, m1Verdict, stageVerdict } from "./verdict.js";

const lib = () =>
  plantedLibrary({
    areas: 4,
    subtopics: 3,
    leaves: 3,
    minNotes: 6,
    maxNotes: 12,
    dim: 24,
    seed: 5,
    rootNotes: 1
  });

function planted(): { layout: AtlasLayout; rows: ReturnType<typeof rowsOf> } {
  const rows = rowsOf();
  return { layout: fullLayout(rows.topics, rows.notes, rows.source).layout, rows };
}

function rowsOf() {
  const l = lib();
  return {
    topics: l.topics,
    notes: l.notes,
    source: mapVectorSource(l.dim, l.vectors),
    vectors: l.vectors
  };
}

/** A hand-made layout: a root square split into two halves, each a leaf with notes. */
function squares(): AtlasLayout {
  const root: TopicState = {
    id: "r",
    parentId: null,
    title: "root",
    polygon: Float64Array.from([0, 0, 2, 0, 2, 1, 0, 1]),
    partition: { region: Float64Array.from([0, 0, 2, 0, 2, 1, 0, 1]), cells: [] },
    notesPolygon: null,
    notesAtPlacement: 0,
    directNotes: []
  };
  const half = (id: string, x0: number): TopicState => {
    const polygon = Float64Array.from([x0, 0, x0 + 1, 0, x0 + 1, 1, x0, 1]);
    return {
      id,
      parentId: "r",
      title: id,
      polygon,
      partition: { region: polygon, cells: [] },
      notesPolygon: polygon,
      notesAtPlacement: 3,
      directNotes: []
    };
  };
  const a = half("a", 0);
  const b = half("b", 1);
  const notes = new Map<string, { id: string; topicId: string; x: number; y: number }>();
  const add = (id: string, topic: TopicState, x: number, y: number) => {
    notes.set(id, { id, topicId: topic.id, x, y });
    topic.directNotes.push(id);
  };
  add("a1", a, 0.2, 0.2);
  add("a2", a, 0.5, 0.5);
  add("a3", a, 0.8, 0.8);
  add("b1", b, 1.2, 0.3);
  add("b2", b, 1.5, 0.6);
  add("b3", b, 1.8, 0.9);
  return {
    version: "map3d-atlas/v1",
    rootId: "r",
    topics: new Map([
      ["r", root],
      ["a", a],
      ["b", b]
    ]),
    notes
  };
}

describe("stability statistics", () => {
  it("measures displacement over the touched topics' never-left notes, as a share of D", () => {
    const before = squares();
    const after = cloneLayout(before);
    after.notes.get("a1")!.x += 0.02; // D = 2: displacement 0.01
    after.notes.get("b1")!.x += 0.2; // not touched
    const report = displacement(before, after, new Set(["a"]));
    expect(report.diameter).toBe(2);
    expect(report.touched.count).toBe(3);
    expect(report.touched.max).toBeCloseTo(0.01, 12);
    expect(report.touched.median).toBe(0);
    expect(report.whole.count).toBe(6);
    expect(report.whole.max).toBeCloseTo(0.1, 12);
    expect(report.disparity).toBeGreaterThanOrEqual(0);
    expect(displacement(before, cloneLayout(before), new Set(["a", "b"])).disparity).toBeCloseTo(
      0,
      12
    );
  });

  it("computes local displacement and rho on moved topics only", () => {
    const before = squares();
    const after = cloneLayout(before);
    // Swap a1 and a3: the order on both axes is reversed.
    after.notes.get("a1")!.x = 0.8;
    after.notes.get("a1")!.y = 0.8;
    after.notes.get("a3")!.x = 0.2;
    after.notes.get("a3")!.y = 0.2;
    const stats = localStats(before, after, new Set(["a", "b"]));
    expect(stats.map((s) => s.topicId)).toEqual(["a"]);
    expect(stats[0]!.rho).toBe(-1);
    // Two of three notes moved by 0.6√2; r_eq = √(1 / π).
    expect(stats[0]!.localDisplacement).toBeCloseTo((0.6 * Math.SQRT2) / Math.sqrt(1 / Math.PI), 9);
    expect(spearman([1, 2, 3], [3, 2, 1])).toBe(-1);
    expect(spearman([1, 1, 1], [2, 2, 2])).toBe(1);
  });

  it("finds neighbours by shared boundary and their changes", () => {
    const layout = squares();
    expect(
      sharedBoundary(layout.topics.get("a")!.polygon, layout.topics.get("b")!.polygon, 1e-12)
    ).toBeCloseTo(1, 12);
    const sets = neighbourSets(layout);
    expect([...sets.get("a")!]).toEqual(["b"]);
    // Pull b away: no shared boundary any more.
    const apart = cloneLayout(layout);
    apart.topics.get("b")!.polygon = Float64Array.from([1.5, 0, 2, 0, 2, 1, 1.5, 1]);
    const change = neighbourChanges(sets, neighbourSets(apart, 2), new Set(["a", "b"]));
    expect(change.changed).toBe(2);
    expect(change.levelOneChanged).toBe(2);
    expect(change.share).toBe(1);
  });

  it("checks territories and notes inside their polygons", () => {
    const layout = squares();
    expect(nestedShare(layout).share).toBe(1);
    expect(insideShare(layout, ["a1", "b1"])).toBe(1);
    const broken = cloneLayout(layout);
    broken.topics.get("a")!.polygon = Float64Array.from([-0.5, 0, 1, 0, 1, 1, -0.5, 1]);
    expect(nestedShare(broken).failing).toEqual(["a"]);
    const framed = normaliseToFrame(layout);
    expect(framed.notes.get("a1")!.x).toBeCloseTo((0.2 - 1) / 2, 12);
  });

  it("runs (a1) and (a2) on a planted library with the registered bars' shapes", () => {
    const rows = rowsOf();
    const one = experimentA1(rows, 1);
    expect(one.stats.removedNotes).toBe(Math.round(0.05 * rows.notes.length));
    expect(one.stats.reinsertedInside).toBe(1);
    expect(one.stats.neighbours.levelOneChanged).toBe(0);
    const two = experimentA2(rows, 1);
    expect(two.stats.removedTopics).toBeGreaterThan(0);
    expect(two.stats.newTopicsNested).toBe(1);
  });
});

describe("quality statistics", () => {
  it("counts islands, contiguity, thinness and legible territories on a planted map", () => {
    const { layout, rows } = planted();
    const report = quality(layout, rows.source);
    expect(report.maxIslandsPerArea).toBe(1);
    expect(report.polygons.share).toBe(1);
    expect(report.levelOneContiguity).toBeGreaterThan(0.5);
    expect(report.thinness.measured).toBeGreaterThan(0);
    expect(legibleTerritories(layout)).toBeGreaterThan(0);
    expect(report.reported.siblingAgreement.measuredNotes).toBe(0); // no topic has 20 direct notes
  });

  it("splits a set into components of the 2-D graph", () => {
    const layout = squares();
    const points = mapPoints(layout);
    const table = twoDTable(points);
    const mark = new Int32Array(points.ids.length).fill(-1);
    // With k = 10 > the six points every note sees every other one: one component.
    expect(componentsAmong(table, [0, 1, 2, 3, 4, 5], 10, mark)).toBe(1);
    expect(
      componentsAmong({ neighbors: new Int32Array(6 * 1).fill(-1), stride: 1 }, [0, 1, 2], 1, mark)
    ).toBe(3);
  });

  it("measures area drift and note spacing", () => {
    const layout = squares();
    // Each half holds 3 of 6 notes and half the area: no drift (topics under 10 notes are skipped).
    expect(areaDrift(layout).measured).toBe(0);
    expect(noteSpacingP5(layout)).toBeGreaterThan(0);
  });
});

describe("growth trajectory", () => {
  const deepHeader = () => {
    const topics: { id: string; parentId: string | null; title: string }[] = [
      { id: plantedId(1, 0), parentId: null, title: "root" }
    ];
    const notes: {
      id: string;
      topicId: string;
      createdAt: string;
      sourceId: string;
      sourceCreatedAt: string;
    }[] = [];
    let counter = 0;
    for (let a = 0; a < 9; a += 1) {
      topics.push({ id: plantedId(2, a), parentId: plantedId(1, 0), title: `A${a}` });
      for (let s = 0; s < 2; s += 1) {
        topics.push({ id: plantedId(3, a, s), parentId: plantedId(2, a), title: `S${a}.${s}` });
        for (let m = 0; m < 2; m += 1) {
          topics.push({ id: plantedId(4, a, s, m), parentId: plantedId(3, a, s), title: `M` });
          for (let l = 0; l < 3; l += 1) {
            const leaf = plantedId(5, a, s, m * 8 + l);
            topics.push({ id: leaf, parentId: plantedId(4, a, s, m), title: `L` });
            for (let k = 0; k < 6; k += 1) {
              counter += 1;
              notes.push({
                id: plantedId(9, 0, counter),
                topicId: leaf,
                createdAt: "",
                sourceId: "",
                sourceCreatedAt: ""
              });
            }
          }
        }
      }
    }
    // Sources of 6 notes in a seeded order.
    const order = [...notes.keys()].sort(
      (x, y) => ((x * 7919) % notes.length) - ((y * 7919) % notes.length)
    );
    order.forEach((index, position) => {
      const note = notes[index]!;
      note.sourceId = plantedId(7, Math.floor(position / 6));
      note.sourceCreatedAt = new Date(1e12 + Math.floor(position / 6) * 1000).toISOString();
      note.createdAt = new Date(1e12 + position).toISOString();
    });
    return { topics, notes };
  };

  it("plans S0 at >= 10 % and batches of >= 10 % growth in source order", () => {
    const header = deepHeader();
    const plan = planTrajectory(header);
    expect(plan.startNotes).toBeGreaterThanOrEqual(0.1 * plan.totalNotes);
    let present = plan.startNotes;
    for (const batch of plan.batches.slice(0, -1)) {
      expect(batch.noteIds.length).toBeGreaterThanOrEqual(0.1 * present);
      present += batch.noteIds.length;
    }
    expect(plan.startNotes + plan.batches.reduce((sum, b) => sum + b.noteIds.length, 0)).toBe(
      plan.totalNotes
    );
    const s0Topics = new Set(plan.s0Topics.map((t) => t.id));
    for (const note of plan.s0Notes) expect(s0Topics.has(note.topicId)).toBe(true);
  });

  it("emits new topics top-down with their notes", () => {
    const header = deepHeader();
    const plan = planTrajectory(header);
    const vectors = new Map(header.notes.map((n) => [n.id, Float32Array.from([1, 0, 0])] as const));
    const layout = fullLayout(plan.s0Topics, plan.s0Notes, mapVectorSource(3, vectors)).layout;
    const events = batchEvents(
      layout,
      plan.batches[0]!.noteIds,
      new Map(header.notes.map((n) => [n.id, n.topicId] as const)),
      new Map(header.topics.map((t) => [t.id, t.parentId] as const)),
      new Map(),
      new Map()
    );
    const created = new Set<string>(layout.topics.keys());
    for (const event of events) {
      if (event.kind === "topic") {
        expect(created.has(event.parentId)).toBe(true);
        created.add(event.topicId);
      }
    }
  });

  it("groups notes by balanced spherical k-means deterministically", () => {
    const l = lib();
    const ids = [...l.vectors.keys()].sort().slice(0, 47);
    const source = mapVectorSource(l.dim, l.vectors);
    const groups = balancedSphericalKMeans(ids, source, 4, 1);
    expect(groups).toEqual(balancedSphericalKMeans(ids, source, 4, 1));
    expect(groups.flat().sort()).toEqual(ids);
    for (const group of groups) expect(group.length).toBeLessThanOrEqual(Math.ceil(47 / 4));
  });

  it("runs the trajectory with the registered operation mix and keeps every territory nested", () => {
    const header = deepHeader();
    const l = lib();
    const dim = 16;
    const vectors = new Map(
      header.notes.map(
        (n, i) => [n.id, Float32Array.from({ length: dim }, (_, d) => Math.cos(i + d))] as const
      )
    );
    const nested: number[] = [];
    const result = runTrajectory(
      header,
      vectors,
      dim,
      1,
      (step) => nested.push(nestedShare(step.after).share),
      cloneLayout
    );
    expect(result.end.notes.size).toBe(header.notes.length + 200);
    expect(nested.every((share) => share === 1)).toBe(true);
    const kinds = result.operations.map((op) => `${op.kind}:${op.applied}`);
    expect(kinds).toContain("source-split:true");
    expect(kinds).toContain("merge:true");
    expect(kinds).toContain("area-change:true");
    expect(kinds).toContain("dissolve:true");
    expect(kinds).toContain("push-down:true");
    void l;
  });
});

describe("determinism instruments", () => {
  it("finds no difference under shuffled rows and applies a delta identically twice", () => {
    const { layout, rows } = planted();
    const result = b2(layout, rows.topics, rows.notes, rows.source);
    expect(result.worst).toBeLessThanOrEqual(map3dCriterion.b.shuffledMaxDifference);
    const leaf = [...layout.topics.values()].find(
      (t) => t.directNotes.length > 5 && t.parentId !== null
    )!;
    const id = "ffffffff-0000-0000-0009-000000000001";
    rows.vectors.set(
      id,
      Float32Array.from({ length: rows.source.dim }, (_, d) => Math.sin(d))
    );
    const same = b3(
      serializeLayout(layout),
      [{ kind: "note", noteId: id, topicId: leaf.id }],
      rows.source
    );
    expect(same.identical).toBe(true);
    const moved = cloneLayout(layout);
    moved.notes.get(leaf.directNotes[0]!)!.x += 1e-6;
    expect(maxCoordinateDifference(layout, moved)).toBeGreaterThan(0);
  });
});

describe("the load rule", () => {
  const probe = (samples: { load1: number; hidIdleSeconds: number }[]): LoadProbe => {
    let i = 0;
    return {
      perfCores: () => Promise.resolve(4),
      sample: () => {
        const s = samples[Math.min(i, samples.length - 1)]!;
        i += 1;
        return Promise.resolve({ at: "t", ...s });
      }
    };
  };

  it("names each broken condition", () => {
    expect(loadViolations([{ at: "t", load1: 5, hidIdleSeconds: 999 }], 4, 0)).toHaveLength(1);
    expect(loadViolations([{ at: "t", load1: 1, hidIdleSeconds: 30 }], 4, 0)).toHaveLength(1);
    expect(loadViolations([{ at: "t", load1: 1, hidIdleSeconds: 999 }], 4, 3)).toHaveLength(1);
    expect(loadViolations([{ at: "t", load1: 1, hidIdleSeconds: 999 }], 4, 2)).toHaveLength(0);
  });

  it("counts the second run when the first broke the rule", async () => {
    let runs = 0;
    const result = await underLoadRule(
      "x",
      () => {
        runs += 1;
        return Promise.resolve(runs);
      },
      {
        probe: probe([
          { load1: 9, hidIdleSeconds: 999 },
          { load1: 1, hidIdleSeconds: 999 }
        ]),
        waitMinutes: 0
      }
    );
    expect(result.counted).toBe(1);
    expect(result.result).toBe(2);
    const clean = await underLoadRule("y", () => Promise.resolve(7), {
      probe: probe([{ load1: 1, hidIdleSeconds: 999 }])
    });
    expect(clean.counted).toBe(0);
    expect(clean.attempts).toHaveLength(1);
  });
});

describe("input file", () => {
  it("round-trips and fills synthetic vectors", () => {
    const read: CloneRead = {
      dataset: "planted",
      treeId: "t",
      treeGeneration: 1,
      spaceKey: "s",
      spaceDimensions: 8,
      topics: [
        { id: "r", parentId: null, title: "root" },
        { id: "a", parentId: "r", title: "A" }
      ],
      notes: [
        {
          id: "n1",
          topicId: "a",
          title: "one",
          createdAt: Date.parse("2026-10-16T10:00:00Z"),
          sourceId: "s1",
          sourceCreatedAt: 0
        },
        {
          id: "n2",
          topicId: "a",
          title: "two",
          createdAt: Date.parse("2026-10-01T10:00:00Z"),
          sourceId: "s1",
          sourceCreatedAt: 0
        }
      ],
      vectors: new Map([["n1", Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0])]]),
      vectorsMissing: 1,
      vectorsStale: 0,
      unplacedNotes: 3,
      now: "2026-10-16T10:00:00.000Z",
      nowSource: "latest placed note",
      weekStart: "2026-10-10T03:00:00.000Z",
      timeZone: "America/Sao_Paulo",
      placedAfterBootstrap: [],
      changeSets: {
        applied: 1,
        undone: 0,
        origins: { build: 1 },
        lastBootstrapGeneration: 1,
        placedByFirstChangeSet: 2,
        firstGeneration: 1
      }
    };
    const input = buildInput(read);
    expect(input.header.counts).toMatchObject({
      placedNotes: 2,
      storedVectors: 1,
      syntheticVectors: 1,
      unplacedNotes: 3
    });
    expect(input.header.topics.find((t) => t.id === "r")!.newThisWeek).toBe(1);
    expect(input.header.topics.find((t) => t.id === "a")!.subtreeNotes).toBe(2);
    const back = decodeInput(encodeInput(input));
    expect(back.header).toEqual(input.header);
    expect([...back.vectors]).toEqual([...input.vectors]);
    const rows = layoutRows(back);
    let norm = 0;
    for (const v of rows.source.get("n2")!) norm += v * v;
    expect(norm).toBeCloseTo(1, 5);
  });
});

describe("verdict", () => {
  const passing = (name: string, role: string, judged: boolean) => ({
    dataset: name,
    role,
    judged,
    b1: { identical: true },
    b2: { worst: 0 },
    full: {
      quality: {
        levelOneContiguity: 0.99,
        maxIslandsPerArea: 1,
        polygons: { share: 1 },
        topicIslands: { singleIslandShare: 1 },
        thinness: { share: 1 }
      }
    }
  });

  it("stops at M1 when a whole bar is missed and passes when every whole bar is met", () => {
    const seedStats = {
      seed: 1,
      displacement: { touched: { median: 0, p95: 0, max: 0 }, whole: { p95: 0 }, disparity: 0 },
      neighbours: { levelOneChanged: 0, share: 0 },
      reinsertedInside: 1,
      newTopicsNested: 1,
      local: {
        topics: 12,
        localDisplacement: { median: 0.1, p95: 0.2 },
        rho: { median: 1, p5: 0.9 }
      }
    };
    const q = passing("env-c", "reference", true).full.quality;
    const envC = {
      ...passing("env-c", "reference", true),
      a1: [seedStats],
      a2: [{ ...seedStats, quality: q }],
      a4: {
        seeds: [
          {
            seed: 1,
            batches: [
              {
                displacement: { touched: { median: 0, p95: 0 } },
                neighbours: { share: 0, levelOneChanged: 0 },
                levelOneJudged: true,
                polygonsNested: 1
              }
            ],
            localPooled: seedStats.local,
            operations: [],
            end: { quality: q, areaDrift: { p95: 0.1, max: 0.2 }, spacingRatio: 0.9 }
          }
        ]
      },
      b3: [{ identical: true }]
    };
    const seed = { ...passing("seed30k", "seed", false), a1: [seedStats], a2: [seedStats] };
    const cost = {
      parts: {
        "layout-3k": { distribution: { median: 500 } },
        "layout-30k": { distribution: { median: 5000 } },
        "note-insert-30k": { distribution: { p95: 3 } },
        "topic-insert-30k": { distribution: { p95: 50 } },
        "relief-30k": { distribution: { median: 1500 } }
      }
    };
    const ok = m1Verdict([passing("golden-small", "golden-small", false), envC, seed], cost);
    expect(ok.missed).toEqual(["d.relief30k.seconds"]);
    expect(ok.passed).toBe(true); // the relief's cost is relief-only: no early stop
    const slow = m1Verdict([passing("golden-small", "golden-small", false), envC, seed], {
      parts: { ...cost.parts, "layout-30k": { distribution: { median: 11_000 } } }
    });
    expect(slow.passed).toBe(false);
    const missing = m1Verdict([passing("golden-small", "golden-small", false)], null);
    expect(missing.passed).toBe(false);
    expect(missing.notMeasured.length).toBeGreaterThan(0);
  });

  it("reads absent app-block numbers as not measured and writes verdict.json", async () => {
    expect(
      appBars(null, null).every(
        (bar) => bar.outcome === "not-measured" || bar.outcome === "reported"
      )
    ).toBe(true);
    const dir = await mkdtemp(join(tmpdir(), "map3d-verdict-"));
    await writeFile(
      join(dir, "metrics-golden-small.json"),
      JSON.stringify({
        dataset: "golden-small",
        role: "golden-small",
        b1: { identical: false },
        b2: { worst: 0 }
      })
    );
    const verdict = await stageVerdict(dir);
    expect(verdict.verdict).toBe("NO-GO (at M1)");
    expect(verdict.milestone).toBe("M1");
  });
});
