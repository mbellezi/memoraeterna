// The window of an automated run (DEV knob `MEMORA_WINDOW_BACKGROUND=1`, card BGWIN): the owner works
// on this Mac while journeys and golden runs open the app, so their window must never get in his way.
// Under the knob the main window opens at the top-left corner of the primary display's work area, at
// its own size, shown without activation (`showInactive`, never `focus`, `moveTop` or `app.focus`),
// one window level below normal windows on macOS (`setAlwaysOnTop(true, "normal", -1)`: level -1, so
// every other app's window stays above it), and the app is an accessory (no Dock icon, no menu bar,
// never activated by a launch). A covered, never-key window must still render at full speed, because
// the journeys time key-to-paint and frames: the switches below and `backgroundThrottling: false`
// keep it drawing as a frontmost window does. Only an unpackaged build reads the knob.
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";

export const windowBackgroundKnob = "MEMORA_WINDOW_BACKGROUND";

/**
 * Chromium switches set before `ready` under the knob, process-wide:
 * - `disable-renderer-backgrounding`: a renderer whose window is not frontmost keeps its normal
 *   process priority (Chromium otherwise lowers it, which on macOS moves it to background QoS);
 * - `disable-backgrounding-occluded-windows`: a window another one covers counts as visible
 *   (`WebContentsImpl` maps OCCLUDED to VISIBLE), so it keeps producing frames and its page stays
 *   `visibilityState: "visible"`. On macOS this is also what neutralises the occlusion checker
 *   (`WebContentsOcclusionCheckerMac`): Chromium 150 has no `MacWebContentsOcclusion` feature left
 *   to disable.
 * Both cost battery and CPU for a window nobody sees, which is why only the DEV knob sets them.
 */
export const windowBackgroundSwitches: readonly string[] = [
  "disable-renderer-backgrounding",
  "disable-backgrounding-occluded-windows"
];

/** The level under the knob: `normal` and one below it (NSNormalWindowLevel - 1 on macOS). */
export const windowBackgroundLevel = { name: "normal", relative: -1 } as const;

/**
 * Reads `MEMORA_WINDOW_BACKGROUND=1` (DEV). A packaged build ignores it; any other value than "1" is
 * refused, so a typo never opens a window in the owner's way.
 */
export function readWindowBackgroundKnob(
  env: Readonly<Record<string, string | undefined>>,
  options: { isPackaged: boolean }
): boolean {
  if (options.isPackaged) return false;
  const value = env[windowBackgroundKnob]?.trim();
  if (!value) return false;
  if (value !== "1") throw new Error(`${windowBackgroundKnob} must be 1 (or unset)`);
  return true;
}

/** What `startWindowBackground` needs of Electron's `app` (before `ready`). */
export interface BackgroundApp {
  commandLine: { appendSwitch(name: string): void };
  setActivationPolicy?(policy: "regular" | "accessory" | "prohibited"): void;
}

/**
 * Before `ready`: the switches, and on macOS the accessory activation policy (no Dock icon, no menu
 * bar, no activation by the launch). Playwright's CDP attach, `Menu.getApplicationMenu()` and the
 * main process's `before-input-event` handlers do not depend on the policy; the journeys click menu
 * items and emit `before-input-event` in main (`e2e/support/shortcuts.ts`), never through the OS.
 */
export function startWindowBackground(app: BackgroundApp, platform: string): void {
  for (const name of windowBackgroundSwitches) app.commandLine.appendSwitch(name);
  if (platform === "darwin") app.setActivationPolicy?.("accessory");
}

/** The main window's options; under the knob, its origin and its throttling. */
export function mainWindowOptions(input: {
  title: string;
  preload: string;
  /** The primary display's work area under the knob (below the menu bar), else null. */
  background: Pick<Rectangle, "x" | "y"> | null;
}): BrowserWindowConstructorOptions {
  return {
    width: 1600,
    height: 1200,
    minWidth: 960,
    minHeight: 640,
    ...(input.background ? { x: input.background.x, y: input.background.y } : {}),
    show: false,
    // The dark theme's canvas (--surface-canvas): dark is the default theme, so a profile with no
    // stored choice never sees a white frame before the renderer paints.
    backgroundColor: "#10151d",
    title: input.title,
    webPreferences: {
      preload: input.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // A covered, never-key window keeps its timers and frames (the journeys time them).
      ...(input.background ? { backgroundThrottling: false } : {})
    }
  };
}

/** What `showWindowInBackground` needs of a `BrowserWindow`. */
export interface BackgroundWindow {
  setAlwaysOnTop(flag: boolean, level: "normal", relativeLevel: number): void;
  showInactive(): void;
  getPosition(): number[];
  setPosition(x: number, y: number): void;
  getBounds(): Rectangle;
  isFocused(): boolean;
  isVisible(): boolean;
  isAlwaysOnTop(): boolean;
  on(event: "resize", listener: () => void): unknown;
}

/**
 * Shows the window under the knob: placed at `origin`, below normal windows, never activated. The
 * level is set before the window is ordered in (so it never flashes above the others) and again after
 * (in case showing reset it). A later resize (the journeys' `setContentSize`) keeps the top-left
 * origin; a move by hand is left alone. Returns the line main logs.
 */
export function showWindowInBackground(
  window: BackgroundWindow,
  origin: Pick<Rectangle, "x" | "y">,
  platform: string
): string {
  const lower = () => {
    if (platform === "darwin")
      window.setAlwaysOnTop(true, windowBackgroundLevel.name, windowBackgroundLevel.relative);
  };
  const keepOrigin = () => {
    const [x, y] = window.getPosition();
    if (x !== origin.x || y !== origin.y) window.setPosition(origin.x, origin.y);
  };
  lower();
  keepOrigin();
  window.showInactive();
  lower();
  keepOrigin();
  window.on("resize", keepOrigin);
  return describeBackgroundWindow(window, platform);
}

/** `Window background: bounds 0,30 1600x1200, level normal-1, focused false, visible true`. */
export function describeBackgroundWindow(
  window: Pick<BackgroundWindow, "getBounds" | "isFocused" | "isVisible" | "isAlwaysOnTop">,
  platform: string
): string {
  const { x, y, width, height } = window.getBounds();
  const level =
    platform !== "darwin"
      ? "normal (not macOS)"
      : window.isAlwaysOnTop()
        ? `${windowBackgroundLevel.name}${windowBackgroundLevel.relative}`
        : "normal (lowering failed)";
  return `Window background: bounds ${x},${y} ${width}x${height}, level ${level}, focused ${window.isFocused()}, visible ${window.isVisible()}`;
}
