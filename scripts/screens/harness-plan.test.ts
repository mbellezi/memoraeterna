import { describe, expect, it } from "vitest";

import { expandVariants } from "./fixtures/variants";
import { isHarnessRun, legacyFile, noHarness, plannedFiles } from "./harness-plan";
import { parseInteraction } from "./names";
import { captureJobs, parseScreensArgs, readCaptureLines } from "./run";

const entry = { id: "dial", kind: "panel" as const, implementation: "a", screen: "b" };

describe("which runs are harness runs", () => {
  it("is none of the old commands, and every command with a harness flag", () => {
    for (const old of [
      [],
      ["--screen", "shell", "--locale", "pt-BR"],
      ["--check", "--mode", "success", "--theme", "dark", "--width", "960"],
      ["--focus", "#x", "--no-shots"]
    ])
      expect(isHarnessRun(parseScreensArgs(old)), old.join(" ")).toBe(false);
    for (const flag of [
      ["--variant", "neighbours-5"],
      ["--vision", "greyscale"],
      ["--reduced-motion"],
      ["--interact", "a=hover:b"],
      ["--contact-sheet"],
      ["--determinism"],
      ["--contrast"],
      ["--out", "T201"],
      ["--plant-nondeterminism"]
    ])
      expect(isHarnessRun(parseScreensArgs(flag)), flag.join(" ")).toBe(true);
    expect(isHarnessRun(noHarness())).toBe(false);
  });
});

describe("--contrast", () => {
  it("is off by default, on with the flag, and plants one failure of each kind with --plant low-contrast", () => {
    expect(parseScreensArgs([]).contrast).toBe(false);
    expect(parseScreensArgs(["--screen", "shell", "--check", "--contrast"])).toMatchObject({
      contrast: true,
      check: true,
      screens: ["shell"]
    });
    expect(parseScreensArgs(["--plant", "low-contrast"]).plants).toEqual(["low-contrast"]);
  });

  it("records the expected counts only together with --contrast", () => {
    expect(parseScreensArgs(["--contrast"]).recordCeilings).toBe(false);
    expect(parseScreensArgs(["--contrast", "--record-ceilings"]).recordCeilings).toBe(true);
    expect(() => parseScreensArgs(["--record-ceilings"])).toThrow("ask for --contrast too");
  });
});

describe("the harness command line", () => {
  it("reads variants (commas, repeats, family wildcards), filters, interactions and --out", () => {
    const args = parseScreensArgs([
      "--variant",
      "neighbours-5,neighbours-40",
      "--variant",
      "panel-*",
      "--vision",
      "greyscale,deutan",
      "--vision",
      "protan",
      "--reduced-motion",
      "--interact",
      'hover=hover:[data-dot="1"]',
      "--contact-sheet",
      "--determinism",
      "--out",
      "T212"
    ]);
    expect(args.variants).toEqual(["neighbours-5", "neighbours-40", "panel-8", "panel-20"]);
    expect(args.vision).toEqual(["greyscale", "deutan", "protan"]);
    expect(args).toMatchObject({
      reducedMotion: true,
      contactSheet: true,
      determinism: true,
      out: "T212"
    });
    expect(args.interactions.map((interaction) => interaction.name)).toEqual(["hover"]);
  });

  it("refuses an unknown variant, filter, state or output folder instead of rendering something else", () => {
    expect(() => parseScreensArgs(["--variant", "neighbours-12"])).toThrow(
      "Unknown variant neighbours-12; one of neighbours-5"
    );
    expect(() => parseScreensArgs(["--variant", "nope-*"])).toThrow("Unknown variant nope-*");
    expect(() => parseScreensArgs(["--vision", "tritan"])).toThrow("Unknown vision filter");
    expect(() => parseScreensArgs(["--interact", "a"])).toThrow("--interact is");
    expect(() => parseScreensArgs(["--interact", "a=hover:x", "--interact", "a=click:y"])).toThrow(
      "same name"
    );
    expect(() => parseScreensArgs(["--out", "../x"])).toThrow("--out is a folder name");
    expect(() => parseScreensArgs(["--variant"])).toThrow("needs a value");
  });

  it("lists the variants without a capture", () => {
    expect(parseScreensArgs(["--list-variants"]).listVariants).toBe(true);
    expect(parseScreensArgs([]).listVariants).toBe(false);
  });
});

describe("the capture plan with variants", () => {
  it("is the old plan, job for job, when no variant is asked for", () => {
    const jobs = captureJobs([entry], { modes: [], themes: [], widths: [] });
    expect(jobs).toHaveLength(16);
    for (const job of jobs) expect(Object.keys(job)).toEqual(["surface", "mode", "theme", "width"]);
  });

  it("renders each variant's success state, in both themes and widths, unless a mode is given", () => {
    const jobs = captureJobs([entry], {
      modes: [],
      themes: [],
      widths: [],
      variants: expandVariants(["neighbours-5", "neighbours-40"])
    });
    expect(jobs).toHaveLength(2 * 2 * 2);
    expect(new Set(jobs.map((job) => job.mode))).toEqual(new Set(["success"]));
    expect(new Set(jobs.map((job) => job.variant))).toEqual(
      new Set(["neighbours-5", "neighbours-40"])
    );
    expect(jobs.slice(0, 4).every((job) => job.width === 960)).toBe(true);
    expect(
      captureJobs([entry], {
        modes: ["empty"],
        themes: ["dark"],
        widths: [1440],
        variants: ["diff-6"]
      })
    ).toEqual([{ surface: "dial", mode: "empty", theme: "dark", width: 1440, variant: "diff-6" }]);
  });
});

describe("the files a job writes", () => {
  const job = { surface: "dial", mode: "success" as const, theme: "dark" as const, width: 1440 };
  const options = { ...noHarness(), variants: ["neighbours-40"], vision: ["greyscale" as const] };

  it("names the base shot, the filtered copy and each interaction state by what they render", () => {
    const files = plannedFiles(
      { ...job, variant: "neighbours-40" },
      {
        ...options,
        interactions: [parseInteraction("selected=click:#a")],
        reducedMotion: true
      },
      "pt-BR",
      false
    );
    expect(files.base).toEqual({
      file: "dial/success-dark-1440.pt-BR.neighbours-40.reduced-motion.png",
      sidecar: "dial/success-dark-1440.pt-BR.neighbours-40.reduced-motion.json"
    });
    expect(files.vision.map((entry) => entry.file)).toEqual([
      "dial/success-dark-1440.pt-BR.neighbours-40.reduced-motion.greyscale.png"
    ]);
    expect(files.interactions.map((entry) => entry.file)).toEqual([
      "dial/success-dark-1440.pt-BR.neighbours-40.selected.reduced-motion.png"
    ]);
  });

  it("tags --focus, and takes interaction states on the success state only", () => {
    const withState = { ...options, interactions: [parseInteraction("hover=hover:#a")] };
    expect(plannedFiles({ ...job, variant: "x" }, withState, "en", true).base.file).toBe(
      "dial/success-dark-1440.en.x.focus.png"
    );
    expect(plannedFiles({ ...job, mode: "error" }, withState, "en", false).interactions).toEqual(
      []
    );
  });

  it("keeps the legacy name for a legacy run", () => {
    expect(legacyFile(job, false)).toBe("dial/success-dark-1440.png");
    expect(legacyFile(job, true)).toBe("dial/success-dark-1440-focus.png");
  });
});

describe("a surface's standing interactions (FULLW I4)", () => {
  const job = { surface: "dial", mode: "success" as const, theme: "dark" as const, width: 960 };
  const standing = [parseInteraction("full=click:[data-full-window-toggle];wait:900")];

  it("make a bare run a harness run, and are taken after the run's own states, success only", () => {
    expect(isHarnessRun(noHarness())).toBe(false);
    expect(isHarnessRun(noHarness(), true)).toBe(true);
    const own = { ...noHarness(), interactions: [parseInteraction("hover=hover:#a")] };
    expect(
      plannedFiles(job, own, "pt-BR", false, standing).interactions.map((entry) => entry.file)
    ).toEqual(["dial/success-dark-960.pt-BR.hover.png", "dial/success-dark-960.pt-BR.full.png"]);
    expect(
      plannedFiles({ ...job, mode: "error" }, own, "en", false, standing).interactions
    ).toEqual([]);
  });

  it("do not repeat a state the run asked for by name", () => {
    const asked = { ...noHarness(), interactions: [parseInteraction("full=click:#mine")] };
    const planned = plannedFiles(job, asked, "en", false, standing).interactions;
    expect(planned).toHaveLength(1);
    expect(planned[0]!.source).toBe("click:#mine");
  });

  it("are registered for every graph surface, and parse as interactions", async () => {
    const { surfaces } = await import("../../apps/desktop/src/renderer/workspace/surfaces");
    const graphs = [
      "destination-map",
      "map-ramo",
      "map-relations",
      "map-dial",
      "context-graph",
      "note-page"
    ];
    for (const id of graphs) {
      const found = surfaces.find((surface) => surface.id === id);
      expect(
        found?.standing?.map((state) => state.name),
        id
      ).toEqual(["full"]);
      for (const state of found!.standing!)
        expect(parseInteraction(`${state.name}=${state.steps}`).steps.length).toBeGreaterThan(0);
    }
  });
});

describe("reading the capture process's lines", () => {
  it("keeps the old fields and adds the harness lines, by job index", () => {
    const text = [
      JSON.stringify({ result: { surface: "a", width: 960, ok: true }, index: 3 }),
      JSON.stringify({ capture: { index: 3, kind: "base", file: "a/x.png", sidecar: "a/x.json" } }),
      JSON.stringify({ determinism: { index: 3, same: true } }),
      JSON.stringify({ sheet: { png: "a/contact-sheet.png", error: "boom" } }),
      "{cut"
    ].join("\n");
    const read = readCaptureLines(text);
    expect(read.results).toHaveLength(1);
    expect(read.indexed.get(3)?.surface).toBe("a");
    expect(read.captures).toHaveLength(1);
    expect(read.determinism).toHaveLength(1);
    expect(read.sheetErrors).toEqual(["a/contact-sheet.png: boom"]);
  });
});

describe("a check that needs the screenshots cannot pass without them", () => {
  it("refuses --no-shots with --determinism, --vision, --interact and --contact-sheet", () => {
    for (const flags of [
      ["--determinism"],
      ["--contrast"],
      ["--vision", "greyscale"],
      ["--interact", "a=hover:b"],
      ["--contact-sheet"]
    ])
      expect(() => parseScreensArgs(["--no-shots", ...flags]), flags[0]).toThrow(
        `--no-shots cannot be combined with ${flags[0]}`
      );
    expect(() => parseScreensArgs(["--no-shots", "--determinism", "--vision", "all"])).toThrow(
      "--determinism, --vision"
    );
    // Without a check, --no-shots stays what it was (and a harness run may use it with --out).
    expect(parseScreensArgs(["--no-shots"]).shots).toBe(false);
    expect(parseScreensArgs(["--no-shots", "--out", "T201"]).out).toBe("T201");
  });

  it("refuses --interact with a --mode that leaves success out", () => {
    expect(() => parseScreensArgs(["--interact", "a=hover:b", "--mode", "error"])).toThrow(
      "success state"
    );
    expect(() =>
      parseScreensArgs(["--mode", "empty", "--mode", "loading", "--interact", "a=hover:b"])
    ).toThrow("success state");
    expect(
      parseScreensArgs(["--interact", "a=hover:b", "--mode", "error", "--mode", "success"])
        .interactions
    ).toHaveLength(1);
    expect(parseScreensArgs(["--interact", "a=hover:b"]).modes).toEqual([]);
  });
});

describe("planted defects", () => {
  it("reads --plant kinds and the old --plant-nondeterminism, and refuses an unknown kind", () => {
    expect(
      parseScreensArgs(["--plant", "timer-throws", "--plant-nondeterminism", "--plant", "blank"])
        .plants
    ).toEqual(["timer-throws", "nondeterminism", "blank"]);
    expect(() => parseScreensArgs(["--plant", "gremlin"])).toThrow("Unknown plant gremlin");
    expect(isHarnessRun(parseScreensArgs(["--plant", "blank"]))).toBe(true);
    expect(parseScreensArgs([]).plants).toEqual([]);
  });
});
