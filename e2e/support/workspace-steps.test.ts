import { describe, expect, it, vi } from "vitest";

import { pairKey, pickFreePairs } from "./seed-inbox.js";
import {
  focusedAddress,
  noteAddress,
  overviewOutcome,
  stackOf,
  StepLog,
  topicRowKey,
  unnamedFoldKey
} from "./workspace-steps.js";

const panel = (...history: string[]) => ({ id: history[0], history, index: history.length - 1 });

describe("stackOf", () => {
  const state = {
    version: 1,
    destination: "explore",
    stacks: {
      explore: {
        root: "memora://explore",
        focus: 1,
        panels: [panel("memora://note/a"), panel("memora://note/b0", "memora://note/b")]
      }
    }
  };

  it("lists the address each panel shows now, left to right, with the focus", () => {
    expect(stackOf(state, "explore")).toEqual({
      root: "memora://explore",
      panels: ["memora://note/a", "memora://note/b"],
      focus: 1
    });
  });

  it("is null for a destination or a shape it does not know", () => {
    expect(stackOf(state, "inbox")).toBeNull();
    expect(stackOf(null, "explore")).toBeNull();
    expect(stackOf({ stacks: { explore: { root: "x", panels: [{}] } } }, "explore")).toBeNull();
    expect(stackOf({ stacks: { explore: { panels: [] } } }, "explore")).toBeNull();
  });

  it("names the focused panel's address as the top, wherever it stands, and none for the root", () => {
    const stack = { root: "memora://explore", panels: ["memora://note/a", "memora://note/b"] };
    expect(focusedAddress({ ...stack, focus: 1 })).toBe("memora://note/b");
    // An address already open is focused where it stands (D8): the top is then not the rightmost.
    expect(focusedAddress({ ...stack, focus: 0 })).toBe("memora://note/a");
    expect(focusedAddress({ ...stack, focus: -1 })).toBeNull();
    expect(focusedAddress({ ...stack, focus: 5 })).toBeNull();
  });

  it("names a note address", () => {
    expect(noteAddress("0f1e")).toBe("memora://note/0f1e");
  });
});

describe("a Topic panel's overview", () => {
  it("is on its way until written and checked, then reads ready, absent or failed", () => {
    expect(overviewOutcome(null)).toBeNull();
    expect(overviewOutcome({})).toBeNull();
    expect(overviewOutcome({ status: "writing" })).toBeNull();
    // Not asked yet: the panel asks once it is up.
    expect(overviewOutcome({ status: "absent", canWrite: true })).toBeNull();
    // The support check after the writing runs a ranker call of the same launch.
    expect(overviewOutcome({ status: "ready", support: { status: "checking" } })).toBeNull();
    for (const support of ["verified", "partial", "unchecked"])
      expect(overviewOutcome({ status: "ready", support: { status: support } })).toBe("ready");
    expect(overviewOutcome({ status: "absent", canWrite: false })).toBe("absent");
    expect(overviewOutcome({ status: "failed", messageKey: "topics.overview.errors.failed" })).toBe(
      "failed (topics.overview.errors.failed)"
    );
    expect(overviewOutcome({ status: "failed" })).toBe("failed (no message)");
  });
});

describe("the Inbox seed's note pairs", () => {
  it("takes the first pairs that no relation links yet, in order, each once", () => {
    const ids = ["a", "b", "c", "d"];
    const taken = new Set([pairKey("b", "a"), pairKey("c", "d")]);
    expect(pickFreePairs(ids, taken, 3)).toEqual([
      ["a", "c"],
      ["a", "d"],
      ["b", "c"]
    ]);
  });

  it("keys a pair the same way in either order", () => {
    expect(pairKey("x", "y")).toBe(pairKey("y", "x"));
  });

  it("refuses when the notes make fewer pairs than asked", () => {
    expect(() => pickFreePairs(["a", "b", "c"], new Set([pairKey("a", "b")]), 3)).toThrow(
      /Only 2 free note pairs among 3 notes; 3 needed/u
    );
  });
});

describe("StepLog", () => {
  const scan = (drawnTheme: "light" | "dark") => ({
    checked: 1,
    failures: [],
    unverifiable: [],
    drawnTheme
  });
  const fake = () => {
    const calls: string[] = [];
    const session = {
      electronApp: { evaluate: async () => undefined },
      page: { bringToFront: async () => undefined }
    };
    const capture = async (_session: unknown, _spec: string, _index: number, step: string) => {
      calls.push(`capture ${step}`);
      return { step, screenshots: [], contrast: { light: scan("light"), dark: scan("dark") } };
    };
    const followTheme = async () => {
      calls.push("follow system theme");
    };
    return { calls, session, capture, followTheme };
  };

  it("makes the app follow the window's scheme once, before its first capture", async () => {
    const { calls, session, capture, followTheme } = fake();
    const steps = new StepLog(session as never, "j4", {
      capture: capture as never,
      followTheme
    });
    await steps.step("origin-note");
    await steps.step("hover-card");
    expect(calls).toEqual(["follow system theme", "capture origin-note", "capture hover-card"]);
    expect(steps.contrastFailures()).toEqual([]);
  });

  it("raises the window before a capture only in a front run", async () => {
    for (const [mode, raised] of [
      ["", 0],
      ["background", 0],
      ["front", 1]
    ] as const) {
      vi.stubEnv("MEMORA_JOURNEYS_WINDOW", mode);
      const { session, capture, followTheme } = fake();
      let evaluated = 0;
      session.electronApp.evaluate = async () => {
        evaluated += 1;
        return undefined;
      };
      await new StepLog(session as never, "j4", { capture: capture as never, followTheme }).step(
        "origin-note"
      );
      expect(evaluated, mode || "unset").toBe(raised);
    }
    vi.unstubAllEnvs();
  });

  it("leaves the theme alone when the journey sets it itself", async () => {
    const { calls, session, capture, followTheme } = fake();
    const steps = new StepLog(session as never, "j7", {
      themeSetByJourney: true,
      capture: capture as never,
      followTheme
    });
    await steps.step("general-theme-system");
    expect(calls).toEqual(["capture general-theme-system"]);
  });

  it("notes a theme whose colours were still moving at the deadline, without failing the gate", async () => {
    const { session, followTheme } = fake();
    const capture = async (_session: unknown, _spec: string, _index: number, step: string) => ({
      step,
      screenshots: [],
      contrast: { light: scan("light"), dark: scan("dark") },
      ...(step === "import-running"
        ? {
            unsettled: {
              dark: "colours still moving after 3001 ms (1 finite transitions or animations running)"
            }
          }
        : {})
    });
    const steps = new StepLog(session as never, "j2", { capture: capture as never, followTheme });
    await steps.step("library");
    await steps.step("import-running");
    expect(steps.recordedNotes()).toEqual([
      "import-running dark: colours still moving after 3001 ms (1 finite transitions or animations running)"
    ]);
    expect(steps.contrastFailures()).toEqual([]);
  });
});

describe("the navigator's row keys", () => {
  it("names a topic's row and the fold of a branch's unnamed topics as the app keys them", () => {
    expect(topicRowKey("abc")).toBe("t:abc");
    expect(unnamedFoldKey(null)).toBe("u:root");
    expect(unnamedFoldKey("abc")).toBe("u:t:abc");
  });
});
