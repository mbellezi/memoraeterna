import { describe, expect, it } from "vitest";

import {
  buildLiveScreensReport,
  liveScreenListSchema,
  liveScreenSessions,
  liveScreensSummary,
  liveSurfaceLine,
  defaultKeyPresses,
  keyTokenRefusal,
  parseKeyToken,
  pressKeyStep,
  reasonOf,
  type LiveSurfaceResult
} from "./live-screens.js";
import { pressHistoryKey, pressShortcut } from "./shortcuts.js";

describe("liveScreenSessions", () => {
  it("gives every surface its own session, opened once and captured at 960 then 1440 px", () => {
    // A toggle (the context panel) must not be pressed again at 1440, and a dialog a surface
    // leaves open (the palette) must not cover the next one.
    const screens = liveScreenListSchema.parse([
      { id: "context-panel", keys: ["Meta+Shift+\\"] },
      { id: "palette", keys: ["Meta+K"] },
      { id: "destination-library", profile: "empty", keys: ["Meta+3"] }
    ]);
    const sessions = liveScreenSessions(screens);
    expect(sessions.map((session) => session.screen.id)).toEqual([
      "context-panel",
      "palette",
      "destination-library"
    ]);
    expect(new Set(sessions.map((session) => session.profileName)).size).toBe(3);
    expect(sessions.map((session) => session.captures)).toEqual([
      [
        { width: 960, index: 1 },
        { width: 1440, index: 2 }
      ],
      [
        { width: 960, index: 3 },
        { width: 1440, index: 4 }
      ],
      [
        { width: 960, index: 5 },
        { width: 1440, index: 6 }
      ]
    ]);
    expect(sessions.map((session) => session.source)).toEqual(["base", "base", "base-empty"]);
  });

  it("opens the first-run surface on a new, never-onboarded userData", () => {
    const [session] = liveScreenSessions(
      liveScreenListSchema.parse([{ id: "onboarding", profile: "first-run" }])
    );
    expect(session!.source).toBeNull();
  });

  it("refuses an unknown profile and a malformed address", () => {
    expect(() => liveScreenListSchema.parse([{ id: "x", profile: "fresh" }])).toThrow();
    expect(() => liveScreenListSchema.parse([{ id: "x", address: "memora://note/1" }])).toThrow();
  });
});

describe("parseKeyToken", () => {
  it("sends a native-menu accelerator through the menu and any other chord as a plain press", () => {
    for (const combo of ["Meta+1", "Meta+5", "Meta+,", "Meta+K", "Meta+Shift+\\", "Meta+\\"])
      expect(parseKeyToken(combo), combo).toEqual({ kind: "key", combo, menu: true });
    for (const combo of [
      "Tab",
      "Enter",
      "ArrowDown",
      "Space",
      "Meta+f",
      "Shift+Tab",
      "?",
      // Main does not take these: a page press is right.
      "Meta+Shift+[",
      "Alt+ArrowLeft",
      "Control+["
    ])
      expect(parseKeyToken(combo), combo).toEqual({ kind: "key", combo, menu: false });
  });

  it("reads Cmd-[ and Cmd-] as the history chords main takes before the page", () => {
    expect(parseKeyToken("Meta+[")).toEqual({ kind: "history", combo: "Meta+[" });
    expect(parseKeyToken("Meta+]")).toEqual({ kind: "history", combo: "Meta+]" });
    expect(parseKeyToken("ControlOrMeta+[")).toEqual({ kind: "history", combo: "Meta+[" });
    expect(parseKeyToken("ControlOrMeta+]")).toEqual({ kind: "history", combo: "Meta+]" });
  });

  it("reads the same chords by key code, which main also matches", () => {
    expect(parseKeyToken("Meta+BracketLeft")).toEqual({ kind: "history", combo: "Meta+[" });
    expect(parseKeyToken("Meta+BracketRight")).toEqual({ kind: "history", combo: "Meta+]" });
    expect(parseKeyToken("ControlOrMeta+BracketLeft")).toEqual({
      kind: "history",
      combo: "Meta+["
    });
    expect(parseKeyToken("ControlOrMeta+BracketRight")).toEqual({
      kind: "history",
      combo: "Meta+]"
    });
  });

  it("refuses the keys main takes as history with no chord, which no helper can send", () => {
    for (const token of ["BrowserBack", "BrowserForward", "Alt+BrowserBack"]) {
      expect(parseKeyToken(token), token).toBeNull();
      expect(keyTokenRefusal(token), token).toMatch(/main takes Browser(Back|Forward) as history/);
    }
    expect(() => liveScreenListSchema.parse([{ id: "x", keys: ["BrowserBack"] }])).toThrow(
      /main takes BrowserBack as history, and no helper can send it/
    );
    expect(keyTokenRefusal("two words")).toMatch(/a key token is a key chord/);
  });

  it("reads wait: and click: with the selector after the prefix, kept whole", () => {
    expect(parseKeyToken('wait:[data-surface="settings"] input[role="searchbox"]')).toEqual({
      kind: "wait",
      selector: '[data-surface="settings"] input[role="searchbox"]'
    });
    expect(parseKeyToken('click:[data-section="ai"]')).toEqual({
      kind: "click",
      selector: '[data-section="ai"]'
    });
    // A selector may itself hold a colon.
    expect(parseKeyToken("click:button:nth-child(2)")).toEqual({
      kind: "click",
      selector: "button:nth-child(2)"
    });
  });

  it("refuses an empty selector, an unknown prefix and anything that is no chord", () => {
    for (const token of [
      "wait:",
      "click:",
      "wait:   ",
      "hover:.x",
      "Meta+",
      "Meta+Shift+",
      "Meta+nothing here",
      "a+b",
      "two words",
      ".css-selector",
      ""
    ])
      expect(parseKeyToken(token), token).toBeNull();
  });
});

describe("pressKeyStep", () => {
  it("presses with the harness's own helpers unless a test gives others", () => {
    expect(defaultKeyPresses.pressHistoryKey).toBe(pressHistoryKey);
    expect(defaultKeyPresses.pressShortcut).toBe(pressShortcut);
  });

  const session = {} as Parameters<typeof pressKeyStep>[0];
  function spies(contextHidden = true) {
    const calls: string[] = [];
    return {
      calls,
      presses: {
        contextHidden: async () => {
          calls.push("read context");
          return contextHidden;
        },
        pressShortcut: async (_session: unknown, combo: string) => {
          calls.push(`shortcut ${combo}`);
        },
        pressHistoryKey: async (_session: unknown, combo: string) => {
          calls.push(`history ${combo}`);
        }
      }
    };
  }

  it("runs main's own handler for Cmd-[ and Cmd-], never a page press", async () => {
    const { calls, presses } = spies();
    for (const token of ["Meta+[", "Meta+]", "ControlOrMeta+["]) {
      const step = parseKeyToken(token);
      if (step?.kind !== "history") throw new Error(`${token} is not a history token`);
      await pressKeyStep(session, step, presses);
    }
    expect(calls).toEqual(["history Meta+[", "history Meta+]", "history Meta+["]);
  });

  it("presses Cmd-Shift-Backslash only when the context panel is hidden: the panel starts shown (D8)", async () => {
    const token = parseKeyToken("Meta+Shift+\\");
    if (token?.kind !== "key") throw new Error("not a key token");
    // Shown (a fresh profile): the read finds it shown and nothing is pressed, which would hide it.
    const shown = spies(false);
    await pressKeyStep(session, token, shown.presses);
    expect(shown.calls).toEqual(["read context"]);
    // Hidden (a profile that stored the choice): the chord is pressed once, after the read.
    const hidden = spies(true);
    await pressKeyStep(session, token, hidden.presses);
    expect(hidden.calls).toEqual(["read context", "shortcut Meta+Shift+\\"]);
    // The other spelling of the same chord is the same toggle.
    const other = parseKeyToken("ControlOrMeta+Shift+\\");
    if (other?.kind !== "key") throw new Error("not a key token");
    const again = spies(false);
    await pressKeyStep(session, other, again.presses);
    expect(again.calls).toEqual(["read context"]);
  });

  it("presses every other chord through pressShortcut", async () => {
    const { calls, presses } = spies();
    for (const token of ["Meta+1", "Tab", "Meta+Shift+["]) {
      const step = parseKeyToken(token);
      if (step?.kind !== "key") throw new Error(`${token} is not a key token`);
      await pressKeyStep(session, step, presses);
    }
    // No other chord reads the context panel first.
    expect(calls).toEqual(["shortcut Meta+1", "shortcut Tab", "shortcut Meta+Shift+["]);
  });
});

describe("the schema's keys", () => {
  it("accepts chords and both prefixes together", () => {
    const [screen] = liveScreenListSchema.parse([
      {
        id: "settings-ai",
        keys: ["Meta+,", 'wait:[data-surface="settings"]', 'click:[data-section="ai"]']
      }
    ]);
    expect(screen!.keys).toHaveLength(3);
  });

  it("refuses a bad token before any launch", () => {
    expect(() => liveScreenListSchema.parse([{ id: "x", keys: ["Meta+1", "wait:"] }])).toThrow(
      /key token/u
    );
    expect(() => liveScreenListSchema.parse([{ id: "x", keys: ["scroll:down"] }])).toThrow();
  });

  it("takes object addresses only: a view address is refused", () => {
    const uuid = "0f1e2d3c-4b5a-4968-8776-655443322110";
    expect(() =>
      liveScreenListSchema.parse([{ id: "x", address: `memora://note/${uuid}` }])
    ).not.toThrow();
    expect(() =>
      liveScreenListSchema.parse([{ id: "x", address: `memora://source/${uuid}#passage=${uuid}` }])
    ).not.toThrow();
    for (const view of [
      "memora://home",
      "memora://library?tab=questions",
      "memora://map/shape",
      "memora://settings/ai"
    ])
      expect(() => liveScreenListSchema.parse([{ id: "x", address: view }]), view).toThrow();
  });

  it("takes ready for a surface with no frame of its own (the first-run view)", () => {
    const [screen] = liveScreenListSchema.parse([
      { id: "onboarding", profile: "first-run", ready: "main form select" }
    ]);
    expect(screen!.ready).toBe("main form select");
  });
});

describe("the per-surface report", () => {
  const sessions = liveScreenSessions(
    liveScreenListSchema.parse([
      { id: "shell" },
      { id: "topic" },
      { id: "destination-map", keys: ["Meta+5"] },
      { id: "palette", keys: ["Meta+K"] }
    ])
  );
  const shown = (width: number, findings: string[] = []) => ({
    width,
    shown: true,
    screenshots: [`/e/${width}-light.png`, `/e/${width}-dark.png`],
    contrastFailures: findings
  });
  const ok: LiveSurfaceResult = {
    opened: true,
    reason: null,
    captures: [shown(960), shown(1440)],
    diagnostics: []
  };

  it("lists every surface: one that did not open does not hide the ones after it", () => {
    const results = new Map<number, LiveSurfaceResult>([
      [0, ok],
      [
        1,
        {
          opened: false,
          reason: '960 px: the frame never showed (waited for [data-surface="topic"])',
          captures: [{ width: 960, shown: false, screenshots: [], contrastFailures: [] }],
          diagnostics: ["/e/03-topic-960-not-open.png"]
        }
      ],
      [
        2,
        {
          ...ok,
          captures: [shown(960, ['destination-map-960 dark: "x" 2:1 < 4.5:1']), shown(1440)]
        }
      ]
      // position 3 (palette): its test never finished
    ]);
    const report = buildLiveScreensReport(sessions, results);
    expect(report.surfaces.map((surface) => [surface.id, surface.status])).toEqual([
      ["shell", "ok"],
      ["topic", "not-open"],
      ["destination-map", "contrast"],
      ["palette", "not-tried"]
    ]);
    expect(report).toMatchObject({
      total: 4,
      opened: 2,
      notOpen: 1,
      notTried: 1,
      contrastFailures: 1,
      ok: false
    });
    expect(report.surfaces[0]!.captures[0]!.screenshots).toEqual([
      "/e/960-light.png",
      "/e/960-dark.png"
    ]);
    expect(report.surfaces[2]!.keys).toEqual(["Meta+5"]);
  });

  it("is ok only when every surface opened and no capture has a contrast failure", () => {
    const all = new Map<number, LiveSurfaceResult>(sessions.map((_, position) => [position, ok]));
    expect(buildLiveScreensReport(sessions, all)).toMatchObject({
      ok: true,
      opened: 4,
      contrastFailures: 0
    });
  });

  it("prints one line per surface naming its state, id, profile and reason", () => {
    const report = buildLiveScreensReport(sessions, new Map([[0, ok]]));
    expect(report.surfaces.map(liveSurfaceLine)).toEqual([
      "ok         01 shell (base): 4 png, no contrast failure",
      "NOT TRIED  02 topic (base): not tried: the surface's test did not finish",
      "NOT TRIED  03 destination-map (base): not tried: the surface's test did not finish",
      "NOT TRIED  04 palette (base): not tried: the surface's test did not finish"
    ]);
  });

  it("carries the captures with colours still moving into the report and counts them in the summary only when there are any", () => {
    const all = new Map<number, LiveSurfaceResult>(sessions.map((_, position) => [position, ok]));
    const clean = buildLiveScreensReport(sessions, all);
    expect(clean.unsettledCaptures).toBe(0);
    expect(liveScreensSummary(clean)).toBe(
      "live-screens: 4/4 opened, 0 not open, 0 not tried, 0 contrast failure(s): OK"
    );
    const sentence =
      "shell-960 dark: colours still moving after 3002 ms (1 finite transitions or animations running)";
    all.set(0, { ...ok, captures: [{ ...shown(960), unsettled: [sentence] }, shown(1440)] });
    const moving = buildLiveScreensReport(sessions, all);
    // Shown, never a failure: the surface stays ok and so does the run.
    expect(moving.surfaces[0]).toMatchObject({ status: "ok" });
    expect(moving.surfaces[0]!.captures[0]!.unsettled).toEqual([sentence]);
    expect(moving).toMatchObject({ ok: true, unsettledCaptures: 1 });
    expect(liveScreensSummary(moving)).toBe(
      "live-screens: 4/4 opened, 0 not open, 0 not tried, 0 contrast failure(s), " +
        "1 capture(s) with colours still moving: OK"
    );
  });
});

describe("reasonOf", () => {
  it("keeps the first non-empty line of an error, trimmed and bounded", () => {
    expect(
      reasonOf(new Error("\n  locator.click: Timeout 60000ms exceeded.\nCall log:\n - waiting"))
    ).toBe("locator.click: Timeout 60000ms exceeded.");
    expect(reasonOf("plain")).toBe("plain");
    expect(reasonOf(new Error("x".repeat(500)))).toHaveLength(300);
  });
});
