import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

import type { ContrastSample } from "../../e2e/support/contrast";
import { judgeSurface } from "../../e2e/support/contrast-surface";
import {
  ceilingFailures,
  contrastCeilingKey,
  contrastCeilingsFile,
  contrastCollect,
  contrastFailures,
  contrastFailuresListed,
  contrastPlan,
  contrastReadings,
  contrastReadTimeoutMs,
  contrastRunLines,
  readContrastCeilings,
  readContrastSamples,
  totalContrast
} from "./contrast-check";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const text = (
  name: string,
  colour: string,
  patch: Partial<ContrastSample> = {}
): ContrastSample => ({
  kind: "text",
  text: name,
  name,
  role: "p",
  path: "section > p",
  color: colour,
  backgrounds: ["rgba(0, 0, 0, 0)", "rgb(23, 30, 40)"],
  images: [false, false],
  opacities: [1, 1],
  fontSizePx: 14,
  fontWeight: 400,
  ...patch
});

describe("what the capture process is told", () => {
  it("asks the page for every kind of sample and ships the sampler as a function expression", () => {
    const plan = contrastPlan("/scratch/contrast");
    expect(plan).toMatchObject({
      directory: "/scratch/contrast",
      limit: contrastCollect.limit,
      options: { layers: true, controls: true, focus: true },
      timeoutMs: contrastReadTimeoutMs
    });
    // The capture process evaluates `(${source})(limit, options)` in the page, with a stand-in for the
    // helper a transform may wrap named functions in.
    const evaluated = new Function("__name", `return (${plan.source});`)(
      (target: unknown) => target
    );
    expect(typeof evaluated).toBe("function");
    expect(plan.source).toContain("elementsFromPoint");
    expect(plan.source).toContain("data-contrast-mark");
  });

  it("is the journeys' sampler, not a copy of it", async () => {
    const shipped = (await import("../../e2e/support/contrast")).collectInPage.toString();
    expect(contrastPlan("/x").source).toBe(shipped);
  });
});

describe("how a reading comes back", () => {
  it("is gzipped JSON, one file per capture, read back as the page's samples", () => {
    const directory = mkdtempSync(join(tmpdir(), "screens-contrast-"));
    directories.push(directory);
    const samples = [text("a", "rgb(228, 234, 242)")];
    writeFileSync(join(directory, "a.json.gz"), gzipSync(JSON.stringify(samples)));
    expect(readContrastSamples(join(directory, "a.json.gz"))).toEqual(samples);
    writeFileSync(join(directory, "b.json.gz"), gzipSync(JSON.stringify({ not: "a list" })));
    expect(() => readContrastSamples(join(directory, "b.json.gz"))).toThrow("does not hold a list");
  });
});

describe("the failures a capture lists", () => {
  it("lists the first few as sentences and says how many more the verdict holds", () => {
    const verdict = judgeSurface(
      Array.from({ length: contrastFailuresListed + 3 }, (_, index) =>
        text(`dim ${index}`, "rgb(58, 70, 88)")
      )
    );
    const lines = contrastFailures(verdict);
    expect(lines).toHaveLength(contrastFailuresListed + 1);
    expect(lines[0]).toBe(
      'contrast: text p "dim 0" (section > p): rgb(58, 70, 88) on rgb(23, 30, 40) is 1.75:1, the bar is 4.5:1 (AA text, 4.5:1 (WCAG 1.4.3))'
    );
    expect(lines.at(-1)).toBe("contrast: 3 more in this capture's verdict");
    expect(contrastFailures(judgeSurface([text("fine", "rgb(228, 234, 242)")]))).toEqual([]);
  });
});

describe("the run's contrast", () => {
  // The dial's leader in dark (--viz-leader on --viz-band-1, 2.06:1): the only colour the exception is for.
  const exception = (): ContrastSample => ({
    ...text("leader", "rgb(86, 100, 122)", {
      backgrounds: ["rgba(0, 0, 0, 0)", "rgb(40, 53, 72)"]
    }),
    kind: "mark",
    mark: { name: "leader", paintAlpha: 1 },
    markTag: true,
    exception: "vizLeaderOnBands"
  });
  const first = judgeSurface([
    text("dim", "rgb(58, 70, 88)"),
    text("fine", "rgb(228, 234, 242)"),
    exception(),
    text("picture", "rgb(255, 255, 255)", { images: [true, false] })
  ]);
  const second = judgeSurface([text("fine", "rgb(228, 234, 242)"), exception()]);

  it("sums the captures: what was checked, failed, hidden and could not be read, by reason", () => {
    const totals = totalContrast([first, second]);
    expect(totals).toMatchObject({
      asked: true,
      captures: 2,
      failures: 1,
      failedCaptures: 1,
      checked: { text: 3, mark: 2 },
      unverifiable: { total: 1, byReason: { image: 1 } }
    });
  });

  it("sums a registered exception's uses over the captures and keeps its lowest ratio", () => {
    const [use] = totalContrast([first, second]).exceptions;
    expect(use).toMatchObject({ name: "vizLeaderOnBands", minimum: 2, samples: 2 });
    expect(use?.lowest).toBe(Math.min(...[first, second].map((v) => v.exceptions[0]!.lowest!)));
  });

  it("prints the unverifiable apart from the passes and the exceptions apart from AA", () => {
    const lines = contrastRunLines(totalContrast([first, second]));
    expect(lines[0]).toContain(
      "2 capture(s) read; checked 3 text, 0 glyph, 0 boundary, 2 mark, 0 focus"
    );
    expect(lines[0]).toContain("1 failure(s) in 1 capture(s)");
    expect(lines).toContain("  contrast unverifiable (never a pass): 1 (image 1)");
    expect(
      lines.some((line) =>
        line.includes("registered exception (not AA) vizLeaderOnBands: bar 2:1; 2 sample(s)")
      )
    ).toBe(true);
  });

  it("prints the coverage and the advisory count, apart from the failures", () => {
    const advisory = judgeSurface([
      text("fine", "rgb(228, 234, 242)"),
      {
        ...text("edge", "rgb(228, 234, 242)"),
        kind: "boundary",
        role: "button",
        control: {
          field: false,
          owes: false,
          borders: [{ side: "top", width: 1, style: "solid", color: "rgb(42, 53, 68)" }],
          boxShadow: "none"
        }
      }
    ]);
    const totals = totalContrast([first, advisory]);
    expect(totals).toMatchObject({ advisory: 1, coverage: { read: 4, unread: 1 } });
    const lines = contrastRunLines(totals);
    expect(lines).toContain(
      "  contrast coverage: 80 % read (4 read, 1 unread); 0 inactive element(s) exempt"
    );
    expect(lines).toContain(
      "  contrast advisory (never a failure): 1 hairline edge(s) under 3:1 on controls a label identifies"
    );
  });

  it("says nothing of unverifiable samples or exceptions when there are none", () => {
    const lines = contrastRunLines(
      totalContrast([judgeSurface([text("fine", "rgb(228, 234, 242)")])])
    );
    // The counts and the coverage line.
    expect(lines).toHaveLength(2);
  });
});

describe("the ceilings on what a capture leaves unread", () => {
  const skipped = (reason: string, count: number): ContrastSample => ({
    kind: "skipped",
    text: "",
    path: "",
    color: "",
    backgrounds: [],
    images: [],
    opacities: [],
    fontSizePx: 0,
    fontWeight: 0,
    reason,
    count
  });
  const verdict = judgeSurface([
    text("fine", "rgb(228, 234, 242)"),
    skipped("drawing", 2),
    skipped("swatch", 3),
    skipped("clipped", 4)
  ]);

  it("counts the unverifiable readings and, apart, the ones the design's tags leave out", () => {
    expect(contrastReadings(verdict)).toEqual({ unread: 9, tagged: 5 });
  });

  it("passes a capture within its ceiling and names the one above it, by surface and mode", () => {
    const key = "destination-map/success";
    expect(ceilingFailures(key, verdict, { [key]: { unread: 9, tagged: 5 } })).toEqual({
      failures: [],
      unrecorded: false
    });
    const above = ceilingFailures(key, verdict, { [key]: { unread: 8, tagged: 4 } });
    expect(above.failures).toHaveLength(2);
    expect(above.failures[0]).toContain(
      "9 unread reading(s), above the 8 recorded for destination-map/success"
    );
    expect(above.failures[1]).toContain(
      "5 reading(s) left out by data-contrast-drawing or data-contrast-key"
    );
  });

  it("does not fail a capture with no recorded ceiling but reports it as unrecorded", () => {
    expect(ceilingFailures("new-surface/success", verdict, {})).toEqual({
      failures: [],
      unrecorded: true
    });
    const totals = totalContrast([verdict]);
    totals.unrecorded = ['"new-surface/success": {"unread":9,"tagged":5}'];
    expect(contrastRunLines(totals).join("\n")).toContain(
      "1 capture key(s) with no recorded ceiling"
    );
  });

  it("keys a capture by surface, mode, state and interaction", () => {
    expect(contrastCeilingKey({ surface: "a", mode: "success" })).toBe("a/success");
    expect(
      contrastCeilingKey({
        surface: "a",
        mode: "success",
        state: "full",
        interaction: { name: "full" }
      })
    ).toBe("a/success/full/full");
  });

  it("reads the recorded file: numbers only, one per surface and mode, the Map and its Árvore recorded", () => {
    const ceilings = readContrastCeilings(contrastCeilingsFile);
    for (const [key, ceiling] of Object.entries(ceilings)) {
      expect(key).toMatch(/^[a-z0-9-]+\/[a-z]+(\/[a-z-]+){0,2}$/u);
      expect(ceiling.tagged).toBeLessThanOrEqual(ceiling.unread);
    }
    expect(ceilings["destination-map/success"]?.tagged).toBeGreaterThan(0);
    expect(ceilings["shape/success"]?.unread).toBeGreaterThan(0);
  });
});
