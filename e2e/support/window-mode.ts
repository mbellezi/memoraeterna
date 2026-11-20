// Where a journey's window opens (card BGWIN). The owner works on this Mac while the journeys run, so
// by default every launch sets the app's DEV knob `MEMORA_WINDOW_BACKGROUND=1`
// (`apps/desktop/src/main/window-background.ts`): the window opens at the top-left of the primary
// display, below every other window, is never activated, has no Dock icon and keeps rendering when
// covered. `MEMORA_JOURNEYS_WINDOW=front` is the opt-out for a person who wants to watch: the window
// is shown inactive above the others (`MEMORA_DEV_BACKGROUND=1`) and each captured step raises it.
// The run's `report.json` names the mode (`config.metadata.journeysWindow`), and each launch logs and
// annotates where its window stands (`describePlacement`).

export const journeysWindowKnob = "MEMORA_JOURNEYS_WINDOW";
export const journeysWindowModes = ["background", "front"] as const;
export type JourneysWindowMode = (typeof journeysWindowModes)[number];

/** The mode of a run: unset or blank means background; anything but the two modes is refused. */
export function journeysWindowMode(
  env: Readonly<Record<string, string | undefined>>
): JourneysWindowMode {
  const value = env[journeysWindowKnob]?.trim();
  if (!value) return "background";
  if ((journeysWindowModes as readonly string[]).includes(value))
    return value as JourneysWindowMode;
  throw new Error(
    `${journeysWindowKnob} must be background (the default: the window opens top-left, below every ` +
      `other window) or front (to watch the run), or unset; it is "${value}"`
  );
}

/** The app knobs of a mode. Both show the window without activating it. */
export function windowModeKnobs(mode: JourneysWindowMode): Record<string, string> {
  return mode === "background"
    ? { MEMORA_WINDOW_BACKGROUND: "1", MEMORA_DEV_BACKGROUND: "1" }
    : { MEMORA_DEV_BACKGROUND: "1" };
}

/** Where a launched window stands, as main and the page report it. */
export interface WindowPlacement {
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number };
  visible: boolean;
  focused: boolean;
  /** `isAlwaysOnTop()`: true for any level other than normal, so for level normal-1 too. */
  levelChanged: boolean;
  dockVisible: boolean | null;
  pageHasFocus: boolean;
  visibility: string;
}

/**
 * One line: `window background: bounds 0,30 1600x1200 (work area origin 0,30), level normal-1,
 * focused false, visible true, dock hidden, page focus true (emulated), visibility visible`.
 */
export function describePlacement(mode: JourneysWindowMode, placement: WindowPlacement): string {
  const { bounds, workArea } = placement;
  const level =
    mode === "background"
      ? placement.levelChanged
        ? "normal-1"
        : "normal (NOT lowered)"
      : placement.levelChanged
        ? "changed"
        : "normal";
  const dock =
    placement.dockVisible === null ? "n/a" : placement.dockVisible ? "shown" : "hidden";
  return (
    `window ${mode}: bounds ${bounds.x},${bounds.y} ${bounds.width}x${bounds.height} ` +
    `(work area origin ${workArea.x},${workArea.y}), level ${level}, focused ${placement.focused}, ` +
    `visible ${placement.visible}, dock ${dock}, page focus ${placement.pageHasFocus}, ` +
    `visibility ${placement.visibility}`
  );
}

/** What a background launch got wrong, or an empty list (the owner's request, in checks). */
export function placementProblems(
  mode: JourneysWindowMode,
  placement: WindowPlacement,
  platform: string
): string[] {
  if (mode !== "background") return [];
  const problems: string[] = [];
  const { bounds, workArea } = placement;
  if (bounds.x !== workArea.x || bounds.y !== workArea.y)
    problems.push(`not at the work area's top-left (${bounds.x},${bounds.y})`);
  if (placement.focused) problems.push("the window took the focus");
  if (platform === "darwin" && !placement.levelChanged) problems.push("not below normal windows");
  if (platform === "darwin" && placement.dockVisible) problems.push("the Dock shows the app");
  if (placement.visibility !== "visible") problems.push(`the page is ${placement.visibility}`);
  return problems;
}
