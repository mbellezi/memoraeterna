import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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
    scrollbarGutterPx: 0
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
