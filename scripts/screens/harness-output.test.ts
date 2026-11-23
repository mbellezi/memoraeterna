import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { judgeSurface, type ContrastVerdict } from "../../e2e/support/contrast-surface";
import type { ContrastSample } from "../../e2e/support/contrast";
import { writeHarnessOutputs, type HarnessOutputInput } from "./harness-output";
import { plannedFiles, noHarness } from "./harness-plan";
import type { CaptureLine, CheckedResult } from "./verify";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const job = {
  surface: "dial",
  mode: "success" as const,
  theme: "dark" as const,
  width: 1440,
  variant: "neighbours-40"
};
const files = plannedFiles(
  job,
  { ...noHarness(), variants: ["neighbours-40"], vision: ["greyscale"] },
  "pt-BR",
  false
);

const okResult = (patch: Partial<CheckedResult> = {}): CheckedResult => ({
  surface: "dial",
  mode: "success",
  theme: "dark",
  width: 1440,
  locale: "pt-BR",
  frame: "own",
  state: "success",
  signature: "",
  ok: true,
  reasons: [],
  fits: [],
  missing: [],
  pageErrors: [],
  rendered: {
    htmlLang: "pt-BR",
    themeClass: "dark",
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    reducedMotion: false,
    expectsBlank: false,
    scrollbarGutterPx: 0,
    clock: {
      startedAt: "2026-11-23T15:00:00.002Z",
      zone: "America/Sao_Paulo",
      localPinned: "2026-11-23 12:00",
      locale: "pt-BR"
    }
  },
  variant: { requested: "neighbours-40", consumed: "neighbours-40" },
  timing: { frameMs: 20, layoutMs: 30, paintMs: 90, source: "frame" },
  driftPx: 0.5,
  motion: null,
  ...patch
});

const fitting = {
  document: { scrollHeight: 900, clientHeight: 900, scrollWidth: 1440, clientWidth: 1440 },
  stand: { scrollHeight: 868, clientHeight: 868, scrollWidth: 1408, clientWidth: 1408 },
  frame: { scrollHeight: 868, clientHeight: 868, scrollWidth: 1408, clientWidth: 1408 }
};

const base: CaptureLine = {
  index: 0,
  kind: "base",
  file: files.base.file,
  sidecar: files.base.sidecar,
  state: null,
  vision: null,
  size: { width: 1440, height: 900 },
  overflow: fitting
};
const grey: CaptureLine = {
  ...base,
  kind: "vision",
  file: files.vision[0]!.file,
  sidecar: files.vision[0]!.sidecar,
  vision: "greyscale",
  source: files.base.file
};

function input(patch: Partial<HarnessOutputInput> = {}): HarnessOutputInput {
  const outDirectory = mkdtempSync(join(tmpdir(), "screens-out-"));
  directories.push(outDirectory);
  mkdirSync(join(outDirectory, "dial"), { recursive: true });
  return {
    outDirectory,
    run: "r1",
    locale: "pt-BR",
    reducedMotion: false,
    focus: null,
    contactSheet: false,
    shots: true,
    root: outDirectory,
    mainRoot: outDirectory,
    jobs: [{ surface: "dial", files }],
    results: new Map([[0, okResult()]]),
    captures: [base, grey],
    determinism: [],
    determinismAsked: false,
    repository: { commit: "abc", dirty: false },
    ...patch
  };
}

describe("what a harness run writes", () => {
  it("writes a sidecar next to every PNG, the timing log and no failures for a verified run", () => {
    const given = input();
    const out = writeHarnessOutputs(given);
    expect(out.failures).toEqual([]);
    const sidecar = JSON.parse(
      readFileSync(join(given.outDirectory, files.base.sidecar), "utf8")
    ) as { verified: boolean; variant: { consumed: string } };
    expect(sidecar).toMatchObject({ verified: true, variant: { consumed: "neighbours-40" } });
    expect(
      JSON.parse(readFileSync(join(given.outDirectory, files.vision[0]!.sidecar), "utf8"))
    ).toMatchObject({
      vision: "greyscale",
      derivedFrom: "success-dark-1440.pt-BR.neighbours-40.png"
    });
    const log = readFileSync(join(given.outDirectory, "dial/timing.jsonl"), "utf8")
      .trim()
      .split("\n");
    expect(JSON.parse(log[0]!)).toMatchObject({
      run: "r1",
      locale: "pt-BR",
      layoutMs: 30,
      labelDriftPx: 0.5,
      variant: "neighbours-40"
    });
    expect(out.summary[0]).toContain("timing dial");
    expect(out.summary[0]).toContain("label drift max 0.5 px");
  });

  it("fails a capture whose page rendered another theme than the plan, and says which", () => {
    const wrong = okResult({
      rendered: { ...okResult().rendered!, themeClass: "light" }
    });
    const out = writeHarnessOutputs(input({ results: new Map([[0, wrong]]) }));
    expect(out.failures).toEqual([
      "dial success dark 1440 neighbours-40: theme class is light, expected dark"
    ]);
  });

  it("fails a file that was planned and never written, and a write for a job with no result", () => {
    const missing = writeHarnessOutputs(input({ captures: [base] }));
    expect(missing.failures).toEqual([`${grey.file}: planned and not written`]);
    const orphan = writeHarnessOutputs(input({ results: new Map() }));
    expect(orphan.failures[0]).toContain("written for a job that reported no result");
  });

  it("carries an interaction step's failure and a non-deterministic render into the failures", () => {
    const failed: CaptureLine = {
      ...base,
      kind: "interaction",
      state: "hover",
      problems: ["hover: no element matches #x"]
    };
    expect(writeHarnessOutputs(input({ captures: [base, grey, failed] })).failures).toContain(
      `${base.file}: hover: no element matches #x`
    );
    const out = writeHarnessOutputs(
      input({
        determinism: [
          {
            index: 0,
            surface: "dial",
            mode: "success",
            theme: "dark",
            width: 1440,
            variant: "neighbours-40",
            dom: { same: false, message: "DOM differs at line 2", lines: [3, 3] },
            pixels: null,
            secondOk: true,
            secondReasons: [],
            timing: [null, null],
            same: false
          }
        ]
      })
    );
    expect(out.failures).toEqual([
      "dial success dark 1440 neighbours-40: not deterministic: DOM differs at line 2"
    ]);
  });

  it("writes a contact sheet page only when asked, beside the captures, with the record's frame if it is there", () => {
    const given = input({ contactSheet: true });
    mkdirSync(join(given.outDirectory, "docs/design/f6-mockups"), { recursive: true });
    writeFileSync(join(given.outDirectory, "docs/design/f6-mockups/mock-relations.dark.png"), "x");
    const out = writeHarnessOutputs(given);
    expect(out.sheets).toHaveLength(1);
    expect(out.sheets[0]).toMatchObject({
      html: join(given.outDirectory, "dial/contact-sheet.pt-BR.html"),
      png: join(given.outDirectory, "dial/contact-sheet.pt-BR.png"),
      width: 2200
    });
    const html = readFileSync(out.sheets[0]!.html, "utf8");
    expect(html).toContain("record: mock-relations.dark.png");
    expect(html).toContain("../docs/design/f6-mockups/mock-relations.dark.png");
    expect(writeHarnessOutputs(input()).sheets).toEqual([]);
    // A rerun leaves no page of an older, longer sheet behind.
    const stale = join(given.outDirectory, "dial/contact-sheet.pt-BR.4.html");
    writeFileSync(stale, "old");
    writeFileSync(join(given.outDirectory, "dial/contact-sheet.pt-BR.4.png"), "old");
    writeHarnessOutputs(given);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(join(given.outDirectory, "dial/contact-sheet.pt-BR.4.png"))).toBe(false);
    expect(existsSync(join(given.outDirectory, "dial/contact-sheet.pt-BR.html"))).toBe(true);
  });
});

describe("every check that was asked for leaves a result per job", () => {
  const line = (patch = {}) => ({
    index: 0,
    surface: "dial",
    mode: "success",
    theme: "dark",
    width: 1440,
    variant: "neighbours-40",
    dom: { same: true, message: null, lines: [3, 3] as [number, number] },
    pixels: null,
    secondOk: true,
    secondReasons: [],
    timing: [null, null] as [null, null],
    same: true,
    ...patch
  });

  it("fails a job with no determinism line when determinism was asked, and passes with one", () => {
    const missing = writeHarnessOutputs(input({ determinismAsked: true }));
    expect(missing.failures).toEqual([
      "dial success dark 1440 neighbours-40: no determinism result (asked for, never reported)"
    ]);
    expect(
      writeHarnessOutputs(input({ determinismAsked: true, determinism: [line()] })).failures
    ).toEqual([]);
    // Not asked: no line is no failure.
    expect(writeHarnessOutputs(input()).failures).toEqual([]);
  });

  it("names a check asked for under --no-shots instead of passing it", () => {
    const failures = writeHarnessOutputs(input({ shots: false, determinismAsked: true })).failures;
    expect(failures).toContain(
      "--determinism, --vision asked for with --no-shots: nothing was checked"
    );
  });

  it("names --contrast asked for under --no-shots instead of passing it", () => {
    const failures = writeHarnessOutputs(
      input({ shots: false, contrast: { verdicts: new Map() } })
    ).failures;
    expect(failures.some((failure) => /--contrast.*asked for with --no-shots/u.test(failure))).toBe(
      true
    );
  });

  it("carries a capture's own problems (an empty image, a late error, a step that missed) into the failures", () => {
    const bad: CaptureLine = {
      ...base,
      problems: ["the capture is empty", "uncaught page error after the shot: planted"]
    };
    expect(writeHarnessOutputs(input({ captures: [bad, grey] })).failures).toEqual([
      `${base.file}: the capture is empty`,
      `${base.file}: uncaught page error after the shot: planted`
    ]);
    const sidecar = JSON.parse(
      readFileSync(
        join(
          (() => {
            const given = input({ captures: [bad, grey] });
            writeHarnessOutputs(given);
            return given.outDirectory;
          })(),
          base.sidecar
        ),
        "utf8"
      )
    ) as { verified: boolean; problems: string[] };
    expect(sidecar.verified).toBe(false);
    expect(sidecar.problems).toContain("the capture is empty");
  });

  describe("the page-overflow check", () => {
    const outgrowing = {
      ...fitting,
      frame: { scrollHeight: 1200, clientHeight: 868, scrollWidth: 1408, clientWidth: 1408 }
    };

    it("writes the page's reading and the verdict into the sidecar of a fitting capture", () => {
      const given = input();
      expect(writeHarnessOutputs(given).failures).toEqual([]);
      const sidecar = JSON.parse(readFileSync(join(given.outDirectory, base.sidecar), "utf8")) as {
        pageOverflow: { ok: boolean; reading: unknown; overflowPx: unknown; allowedBy: unknown };
      };
      expect(sidecar.pageOverflow).toMatchObject({
        ok: true,
        reading: fitting,
        overflowPx: { x: 0, y: 0 },
        allowedBy: null
      });
    });

    it("fails a capture whose page outgrows its window, once, on the base shot, and marks both sidecars", () => {
      const given = input({
        captures: [
          { ...base, overflow: outgrowing },
          { ...grey, overflow: outgrowing }
        ]
      });
      expect(writeHarnessOutputs(given).failures).toEqual([
        `${base.file}: the page outgrows its window by 332 px vertically (frame: content 1200 px in 868 px)`
      ]);
      for (const name of [base.sidecar, grey.sidecar])
        expect(
          JSON.parse(readFileSync(join(given.outDirectory, name), "utf8")) as { verified: boolean }
        ).toMatchObject({ verified: false });
    });

    it("passes a registered scrolling page and reports it in the run's summary", () => {
      const given = input({
        captures: [
          { ...base, overflow: outgrowing },
          { ...grey, overflow: outgrowing }
        ],
        scrollingPages: { dial: "designed to scroll as a page" }
      });
      const out = writeHarnessOutputs(given);
      expect(out.failures).toEqual([]);
      expect(out.summary).toContain(
        "  page scroll allowed dial: designed to scroll as a page (up to 332 px)"
      );
    });

    it("fails a capture the page never measured", () => {
      const unmeasured: CaptureLine = { ...base, overflow: null };
      const out = writeHarnessOutputs(input({ captures: [unmeasured, grey] }));
      expect(out.failures).toEqual([
        `${base.file}: the page reported no size of its page (no overflow check)`
      ]);
    });
  });
});

describe("--contrast in a harness run's outputs", () => {
  const sample = (name: string, colour: string): ContrastSample => ({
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
    fontWeight: 400
  });
  const failing = judgeSurface([
    sample("dim", "rgb(58, 70, 88)"),
    sample("fine", "rgb(228, 234, 242)")
  ]);
  const passing = judgeSurface([sample("fine", "rgb(228, 234, 242)")]);
  /** The capture lines of the dial's job, each naming the reading it came from (a vision copy shares its base's). */
  const lines: CaptureLine[] = [
    { ...base, contrastFile: "scratch/base.json.gz" },
    { ...grey, contrastFile: "scratch/base.json.gz" }
  ];
  const verdicts = (verdict: ContrastVerdict) => new Map([["scratch/base.json.gz", verdict]]);
  const key = "dial/success|pt-BR|dark|1440|neighbours-40";
  /** A ceilings file in a scratch folder (the repository's own is not read by these tests). */
  const recorded = (entries: Record<string, Record<string, number>>) => {
    const directory = mkdtempSync(join(tmpdir(), "screens-ceilings-"));
    directories.push(directory);
    const file = join(directory, "ceilings.json");
    writeFileSync(file, JSON.stringify(entries));
    return file;
  };
  const exact = () => recorded({ [key]: {} });
  const read = (given: HarnessOutputInput, name: string) =>
    JSON.parse(readFileSync(join(given.outDirectory, name), "utf8")) as {
      verified: boolean;
      contrast: ContrastVerdict | null;
      problems: string[];
    };

  it("fails the capture on each contrast failure, once, naming the element and both colours", () => {
    const given = input({
      captures: lines,
      contrast: { verdicts: verdicts(failing), ceilingsFile: exact() }
    });
    const out = writeHarnessOutputs(given);
    expect(out.failures).toEqual([
      `${base.file}: contrast: text p "dim" (section > p): rgb(58, 70, 88) on rgb(23, 30, 40) is 1.75:1, the bar is 4.5:1 (AA text, 4.5:1 (WCAG 1.4.3))`
    ]);
    expect(out.contrast).toMatchObject({ captures: 1, failures: 1, failedCaptures: 1 });
    expect(out.summary.some((line) => line.includes("contrast: 1 capture(s) read"))).toBe(true);
  });

  it("writes the verdict into the sidecar of the capture and of its vision copy", () => {
    const given = input({
      captures: lines,
      contrast: { verdicts: verdicts(failing), ceilingsFile: exact() }
    });
    writeHarnessOutputs(given);
    const baseSidecar = read(given, base.sidecar);
    expect(baseSidecar.verified).toBe(false);
    expect(baseSidecar.contrast?.failures[0]?.ratio).toBe(1.75);
    expect(baseSidecar.problems.some((problem) => problem.startsWith("contrast: text"))).toBe(true);
    const copy = read(given, grey.sidecar);
    expect(copy.contrast).toEqual(baseSidecar.contrast);
    // S8: a vision copy is not "verified" beside a failing base verdict.
    expect(copy.verified).toBe(false);
  });

  it("passes a capture whose reading is clean and counts what it checked", () => {
    const out = writeHarnessOutputs(
      input({
        captures: lines,
        contrast: { verdicts: verdicts(passing), ceilingsFile: exact() }
      })
    );
    expect(out.failures).toEqual([]);
    expect(out.contrast?.checked.text).toBe(1);
  });

  it("fails a capture whose reading never came back: asked for and never read is not a pass", () => {
    const out = writeHarnessOutputs(
      input({
        captures: [{ ...base, contrastFile: null }, grey],
        contrast: { verdicts: new Map(), ceilingsFile: exact() }
      })
    );
    expect(out.failures).toEqual([
      `${base.file}: the page reported no contrast reading (asked for with --contrast)`
    ]);
  });

  it("fails a capture whose counts moved from the recorded ones, either way, and one never recorded", () => {
    const moved = writeHarnessOutputs(
      input({
        captures: lines,
        contrast: {
          verdicts: verdicts(passing),
          ceilingsFile: recorded({ [key]: { clipped: 2 } })
        }
      })
    );
    expect(moved.failures).toHaveLength(1);
    expect(moved.failures[0]).toContain('0 "clipped" reading(s), fewer than the 2 recorded');
    const unrecorded = writeHarnessOutputs(
      input({
        captures: lines,
        contrast: { verdicts: verdicts(passing), ceilingsFile: recorded({}) }
      })
    );
    expect(unrecorded.failures).toHaveLength(1);
    expect(unrecorded.failures[0]).toContain(`no readings recorded for ${key}`);
  });

  it("records what the run measured instead of checking it, under --record-ceilings", () => {
    const file = recorded({});
    const out = writeHarnessOutputs(
      input({
        captures: lines,
        contrast: { verdicts: verdicts(passing), record: true, ceilingsFile: file }
      })
    );
    expect(out.failures).toEqual([]);
    expect(readFileSync(file, "utf8")).toContain(`"${key}": {}`);
    expect(out.summary.some((line) => line.includes("recorded 1 capture key(s)"))).toBe(true);
  });

  it("still reports a failing verdict while recording: recording never turns a failure into a pass", () => {
    const file = recorded({});
    const out = writeHarnessOutputs(
      input({
        captures: lines,
        contrast: { verdicts: verdicts(failing), record: true, ceilingsFile: file }
      })
    );
    expect(out.failures).toEqual([
      expect.stringContaining('text p "dim"'),
      `${base.file}: not recorded in the contrast record: the capture failed verification`
    ]);
    expect(out.contrast).toMatchObject({ failures: 1, failedCaptures: 1 });
    expect(readFileSync(file, "utf8")).not.toContain(key);
  });

  it("never records a capture whose page was not at the pinned clock (SCLOCK)", () => {
    const file = recorded({});
    const clock = { ...okResult().rendered!.clock, zone: "Asia/Tokyo" };
    const out = writeHarnessOutputs(
      input({
        captures: lines,
        results: new Map([[0, okResult({ rendered: { ...okResult().rendered!, clock } })]]),
        contrast: { verdicts: verdicts(passing), record: true, ceilingsFile: file }
      })
    );
    expect(out.failures).toContain(
      `${base.file}: not recorded in the contrast record: the capture failed verification`
    );
    expect(out.failures.some((line) => line.includes("time zone is Asia/Tokyo"))).toBe(true);
    expect(readFileSync(file, "utf8")).not.toContain(key);
  });

  it("adds nothing to a run that did not ask for it", () => {
    const given = input();
    const out = writeHarnessOutputs(given);
    expect(out.contrast).toBeNull();
    expect(read(given, base.sidecar).contrast).toBeNull();
  });
});
