import { describe, expect, it } from "vitest";
import {
  describeBackgroundWindow,
  mainWindowOptions,
  readWindowBackgroundKnob,
  showWindowInBackground,
  startWindowBackground,
  windowBackgroundKnob,
  windowBackgroundSwitches,
  type BackgroundWindow
} from "./window-background.js";

const dev = { isPackaged: false };

describe("readWindowBackgroundKnob", () => {
  it("is off when unset or blank", () => {
    expect(readWindowBackgroundKnob({}, dev)).toBe(false);
    expect(readWindowBackgroundKnob({ [windowBackgroundKnob]: " " }, dev)).toBe(false);
  });

  it("is on for exactly 1", () => {
    expect(readWindowBackgroundKnob({ [windowBackgroundKnob]: "1" }, dev)).toBe(true);
    expect(readWindowBackgroundKnob({ [windowBackgroundKnob]: " 1 " }, dev)).toBe(true);
  });

  it.each(["0", "true", "yes", "background", "2"])("refuses %s", (value) => {
    expect(() => readWindowBackgroundKnob({ [windowBackgroundKnob]: value }, dev)).toThrow(
      "MEMORA_WINDOW_BACKGROUND must be 1 (or unset)"
    );
  });

  it("is ignored by a packaged build, whatever its value", () => {
    expect(readWindowBackgroundKnob({ [windowBackgroundKnob]: "1" }, { isPackaged: true })).toBe(
      false
    );
    expect(readWindowBackgroundKnob({ [windowBackgroundKnob]: "x" }, { isPackaged: true })).toBe(
      false
    );
  });
});

describe("startWindowBackground", () => {
  const fakeApp = () => {
    const calls: string[] = [];
    return {
      calls,
      app: {
        commandLine: { appendSwitch: (name: string) => calls.push(`switch ${name}`) },
        setActivationPolicy: (policy: string) => calls.push(`policy ${policy}`)
      }
    };
  };

  it("keeps a covered window rendering and makes the app an accessory on macOS", () => {
    const { app, calls } = fakeApp();
    startWindowBackground(app, "darwin");
    expect(calls).toEqual([
      "switch disable-renderer-backgrounding",
      "switch disable-backgrounding-occluded-windows",
      "policy accessory"
    ]);
    expect(windowBackgroundSwitches).toHaveLength(2);
  });

  it("sets only the switches elsewhere", () => {
    const { app, calls } = fakeApp();
    startWindowBackground(app, "linux");
    expect(calls.some((call) => call.startsWith("policy"))).toBe(false);
  });
});

describe("mainWindowOptions", () => {
  const base = { title: "Memora Eterna", preload: "/out/preload/index.cjs" };

  it("is the normal window without the knob", () => {
    const options = mainWindowOptions({ ...base, background: null });
    expect(options).toMatchObject({ width: 1600, height: 1200, minWidth: 960, show: false });
    expect(options).not.toHaveProperty("x");
    expect(options.webPreferences).not.toHaveProperty("backgroundThrottling");
    expect(options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true });
  });

  it("opens at the work area's top-left, same size, never throttled, under the knob", () => {
    const options = mainWindowOptions({ ...base, background: { x: 0, y: 30 } });
    expect(options).toMatchObject({ x: 0, y: 30, width: 1600, height: 1200, show: false });
    expect(options.webPreferences).toMatchObject({ backgroundThrottling: false, sandbox: true });
  });
});

function fakeWindow(start: [number, number] = [200, 300]) {
  const calls: string[] = [];
  let position: [number, number] = start;
  let size: [number, number] = [1600, 1200];
  let visible = false;
  let lowered = false;
  const listeners: (() => void)[] = [];
  const window: BackgroundWindow = {
    setAlwaysOnTop: (flag, level, relative) => {
      lowered = flag;
      calls.push(`level ${level} ${relative}`);
    },
    showInactive: () => {
      visible = true;
      calls.push("showInactive");
    },
    getPosition: () => [...position],
    setPosition: (x, y) => {
      position = [x, y];
      calls.push(`position ${x},${y}`);
    },
    getBounds: () => ({ x: position[0], y: position[1], width: size[0], height: size[1] }),
    isFocused: () => false,
    isVisible: () => visible,
    isAlwaysOnTop: () => lowered,
    on: (_event, listener) => listeners.push(listener)
  };
  const resize = (width: number, height: number, moved: [number, number]) => {
    size = [width, height];
    position = moved;
    for (const listener of listeners) listener();
  };
  return { window, calls, resize };
}

describe("showWindowInBackground", () => {
  it("lowers the window before and after showing it inactive, at the origin, on macOS", () => {
    const { window, calls } = fakeWindow();
    const line = showWindowInBackground(window, { x: 0, y: 30 }, "darwin");
    expect(calls).toEqual(["level normal -1", "position 0,30", "showInactive", "level normal -1"]);
    expect(calls.join(" ")).not.toMatch(/focus|show\b|moveTop/u);
    expect(line).toBe(
      "Window background: bounds 0,30 1600x1200, level normal-1, focused false, visible true"
    );
  });

  it("keeps the top-left origin when a journey resizes the window", () => {
    const { window, calls, resize } = fakeWindow([0, 30]);
    showWindowInBackground(window, { x: 0, y: 30 }, "darwin");
    calls.length = 0;
    resize(1440, 932, [0, 298]);
    expect(calls).toEqual(["position 0,30"]);
    resize(1280, 832, [0, 30]);
    expect(calls).toEqual(["position 0,30"]);
  });

  it("does not change the level outside macOS", () => {
    const { window, calls } = fakeWindow([0, 0]);
    const line = showWindowInBackground(window, { x: 0, y: 0 }, "linux");
    expect(calls).toEqual(["showInactive"]);
    expect(line).toContain("level normal (not macOS)");
  });
});

describe("describeBackgroundWindow", () => {
  it("says when the lowering did not hold", () => {
    const { window } = fakeWindow([0, 30]);
    expect(describeBackgroundWindow(window, "darwin")).toContain("level normal (lowering failed)");
  });
});
