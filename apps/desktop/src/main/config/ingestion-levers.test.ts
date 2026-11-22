import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  defaultIngestionLevers,
  defaultKnowledgeGraphBatching,
  ladderKnowledgeGraphWindow
} from "@app/domain";
import {
  defaultIngestionConfig,
  graphWindowArmNotice,
  graphWindowKnob,
  ingestionConfigForRun,
  ingestionSetupForApp,
  readGraphWindowKnob
} from "./ingestion-levers.js";

const unpackaged = { isPackaged: false };
const packaged = { isPackaged: true };

describe("the A/B's DEV knob (F6 D15, section 3.6)", () => {
  it("is named MEMORA_GRAPH_WINDOW", () => {
    expect(graphWindowKnob).toBe("MEMORA_GRAPH_WINDOW");
  });

  it("is ignored by a packaged app, whatever it holds", () => {
    for (const value of ["off", "7000", "10500", "nonsense"]) {
      const env = { MEMORA_GRAPH_WINDOW: value };
      expect(readGraphWindowKnob(env, packaged)).toBeNull();
      expect(ingestionConfigForRun(env, packaged)).toBe(defaultIngestionConfig);
    }
  });

  it("reads nothing when unset or blank", () => {
    expect(readGraphWindowKnob({}, unpackaged)).toBeNull();
    expect(readGraphWindowKnob({ MEMORA_GRAPH_WINDOW: "  " }, unpackaged)).toBeNull();
    expect(ingestionConfigForRun({}, unpackaged)).toBe(defaultIngestionConfig);
  });

  it("refuses a value it does not know in an unpackaged app", () => {
    for (const value of ["on", "10000", "true"])
      expect(() => readGraphWindowKnob({ MEMORA_GRAPH_WINDOW: value }, unpackaged)).toThrow(
        /MEMORA_GRAPH_WINDOW must be off, 7000, 10500/
      );
  });

  it("selects the treatment: windows of 10,500 characters with 36/36 caps and one-call summaries", () => {
    const config = ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: " 10500 " }, unpackaged);
    expect(config.levers).toEqual({
      windowedExtraction: { enabled: true },
      summaryOneCallOnRemote: { enabled: true },
      identityRegroup: { enabled: true },
      coverageRepair: { maxRounds: 1 }
    });
    expect(config.batching).toBe(defaultKnowledgeGraphBatching);
    expect(config.batching.remoteWindowed).toEqual({
      maxInputCharacters: 10_500,
      maxEntities: 36,
      maxRelations: 36
    });
  });

  it("selects the ladder's 7,000-character step with 24/24 caps, the other batches unchanged", () => {
    const config = ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: "7000" }, unpackaged);
    expect(config.levers.windowedExtraction.enabled).toBe(true);
    expect(config.levers.summaryOneCallOnRemote.enabled).toBe(true);
    expect(config.levers.identityRegroup.enabled).toBe(true);
    expect(config.batching.remoteWindowed).toBe(ladderKnowledgeGraphWindow);
    expect(config.batching.remote).toBe(defaultKnowledgeGraphBatching.remote);
    expect(config.batching.local).toBe(defaultKnowledgeGraphBatching.local);
  });

  it("selects the control with off: both levers off, even over a base that has them on", () => {
    const on = {
      levers: {
        ...defaultIngestionLevers,
        windowedExtraction: { enabled: true },
        summaryOneCallOnRemote: { enabled: true },
        identityRegroup: { enabled: true }
      },
      batching: defaultKnowledgeGraphBatching
    };
    const config = ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: "off" }, unpackaged, on);
    expect(config.levers).toEqual({
      windowedExtraction: { enabled: false },
      summaryOneCallOnRemote: { enabled: false },
      identityRegroup: { enabled: false },
      coverageRepair: { maxRounds: 1 }
    });
    expect(config.batching).toBe(defaultKnowledgeGraphBatching);
  });

  it("ships the one-call summaries on and keeps the windows and the regroup off (D55)", () => {
    expect(defaultIngestionConfig).toEqual({
      levers: defaultIngestionLevers,
      batching: defaultKnowledgeGraphBatching
    });
    expect(defaultIngestionConfig.levers.windowedExtraction.enabled).toBe(false);
    expect(defaultIngestionConfig.levers.summaryOneCallOnRemote.enabled).toBe(true);
    expect(defaultIngestionConfig.levers.identityRegroup.enabled).toBe(false);
  });
});

describe("the startup notice of an arm", () => {
  it("names the arm an unpackaged app runs", () => {
    expect(graphWindowArmNotice({ MEMORA_GRAPH_WINDOW: "10500" }, unpackaged)).toBe(
      "[ingestion] MEMORA_GRAPH_WINDOW=10500: windowed extraction (10500 characters), one-call summaries and the identity regroup on"
    );
    expect(graphWindowArmNotice({ MEMORA_GRAPH_WINDOW: "7000" }, unpackaged)).toContain(
      "(7000 characters)"
    );
    expect(graphWindowArmNotice({ MEMORA_GRAPH_WINDOW: "off" }, unpackaged)).toBe(
      "[ingestion] MEMORA_GRAPH_WINDOW=off: windowed extraction, one-call summaries and the identity regroup off"
    );
  });

  it("says nothing when the knob is unset or the app is packaged, and refuses an unknown value", () => {
    expect(graphWindowArmNotice({}, unpackaged)).toBeNull();
    expect(graphWindowArmNotice({ MEMORA_GRAPH_WINDOW: "10500" }, packaged)).toBeNull();
    expect(() => graphWindowArmNotice({ MEMORA_GRAPH_WINDOW: "10.5k" }, unpackaged)).toThrow(
      /MEMORA_GRAPH_WINDOW must be/
    );
  });
});

describe("what the composition root hands the knowledge service (T211, D55)", () => {
  it("takes the typed defaults in a packaged app, whatever its environment holds, with no notice", () => {
    for (const value of ["off", "7000", "10500", "nonsense"]) {
      const setup = ingestionSetupForApp({ MEMORA_GRAPH_WINDOW: value }, packaged);
      expect(setup.config).toBe(defaultIngestionConfig);
      expect(setup.notice).toBeNull();
    }
    expect(defaultIngestionConfig.levers.summaryOneCallOnRemote.enabled).toBe(true);
  });

  it("honours the knob in an unpackaged app: the control arm switches the shipped one-call summaries off", () => {
    const control = ingestionSetupForApp({ MEMORA_GRAPH_WINDOW: "off" }, unpackaged);
    expect(control.config.levers.summaryOneCallOnRemote.enabled).toBe(false);
    expect(control.config.levers.windowedExtraction.enabled).toBe(false);
    expect(control.notice).toContain("MEMORA_GRAPH_WINDOW=off");
    const lever = ingestionSetupForApp({ MEMORA_GRAPH_WINDOW: "10500" }, unpackaged);
    expect(lever.config.levers.windowedExtraction.enabled).toBe(true);
    expect(lever.notice).toContain("10500");
  });

  it("takes the typed defaults in an unpackaged app that sets nothing, and refuses an unknown value", () => {
    expect(ingestionSetupForApp({}, unpackaged)).toEqual({
      config: defaultIngestionConfig,
      notice: null
    });
    expect(() => ingestionSetupForApp({ MEMORA_GRAPH_WINDOW: "on" }, unpackaged)).toThrow(
      /must be off, 7000, 10500/
    );
  });

  it("is what the composition root calls, with the app's own packaged flag", () => {
    const root = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    expect(root).toContain("ingestionSetupForApp(process.env, { isPackaged: app.isPackaged })");
    expect(root).toMatch(/^\s+ingestionConfig,$/mu);
  });
});
