import { createContext, useCallback, useContext, useMemo, useState } from "react";

import { layoutConfig, type LayoutTier } from "./layout-config";

/**
 * The widths the person gives the navigator and the docked context panel by dragging their borders
 * (F7 finding 11, the owner's request): the tier's own width is each side's least, the stack between
 * them keeps the top panel's floor (`layoutConfig.topMin`), and the chosen widths are kept on this
 * device, like the workspace layout (a convenience in `localStorage`, not a setting).
 */

export type Side = "navigator" | "context";

/** What the person chose; null keeps the tier's width. */
export interface ChosenWidths {
  navigator: number | null;
  context: number | null;
}

const sideWidthsVersion = 1;
/** `memora.sideWidths.v1`: a device-local layout key, not a setting (like `memora.workspace.v1`). */
export const sideWidthsStorageKey = `memora.sideWidths.v${sideWidthsVersion}`;
/** One arrow key's step on a focused border. */
export const sideWidthStep = 16;

const noChoice: ChosenWidths = { navigator: null, context: null };

export interface SideRoom {
  /** The window's width. */
  viewport: number;
  tier: LayoutTier;
  /** Which sides take room beside the stack now. */
  shown: { navigator: boolean; context: boolean };
}

/** The tier's width of a side: its least, and what a double click gives back. */
export const sideMinimum = (side: Side, tier: LayoutTier): number =>
  side === "navigator" ? tier.navW : tier.ctxW;

/**
 * The widths both sides are drawn at: each chosen one (at least the side's least), then, when the
 * window cannot hold them and the stack's floor, the context panel gives room back first and the
 * navigator after it, never under their least. A narrower window narrows them without forgetting
 * the choice.
 */
export function drawnWidths(chosen: ChosenWidths, room: SideRoom): Record<Side, number> {
  const want = (side: Side) =>
    Math.max(sideMinimum(side, room.tier), Math.round(chosen[side] ?? 0));
  const drawn = { navigator: want("navigator"), context: want("context") };
  const taken = (side: Side) => (room.shown[side] ? drawn[side] : 0);
  let excess =
    room.tier.railW + taken("navigator") + taken("context") + layoutConfig.topMin - room.viewport;
  for (const side of ["context", "navigator"] as const) {
    if (excess <= 0 || !room.shown[side]) continue;
    const give = Math.min(excess, drawn[side] - sideMinimum(side, room.tier));
    drawn[side] -= give;
    excess -= give;
  }
  return drawn;
}

/** The width a side is drawn at now. */
export const sideWidth = (side: Side, chosen: ChosenWidths, room: SideRoom): number =>
  drawnWidths(chosen, room)[side];

/**
 * The widest a side may be dragged to: what the window leaves once the rail, the other side as it is
 * drawn and the stack's floor are taken; never under the side's least.
 */
export function sideMaximum(side: Side, chosen: ChosenWidths, room: SideRoom): number {
  const other: Side = side === "navigator" ? "context" : "navigator";
  const otherWidth = room.shown[other] ? drawnWidths(chosen, room)[other] : 0;
  const free = room.viewport - room.tier.railW - otherWidth - layoutConfig.topMin;
  return Math.max(sideMinimum(side, room.tier), Math.floor(free));
}

/** The choices read back from this device; anything malformed is no choice. */
export function readChosenWidths(storage: Pick<Storage, "getItem"> | null): ChosenWidths {
  try {
    const raw = storage?.getItem(sideWidthsStorageKey);
    if (!raw) return noChoice;
    const parsed = JSON.parse(raw) as Partial<Record<Side, unknown>>;
    const read = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
    return { navigator: read(parsed.navigator), context: read(parsed.context) };
  } catch {
    return noChoice;
  }
}

export function writeChosenWidths(storage: Pick<Storage, "setItem"> | null, chosen: ChosenWidths) {
  try {
    storage?.setItem(sideWidthsStorageKey, JSON.stringify(chosen));
  } catch {
    // A device that keeps nothing still resizes for this session.
  }
}

const deviceStorage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export interface SideWidths {
  /** The width each side is drawn at now. */
  width: (side: Side) => number;
  minimum: (side: Side) => number;
  maximum: (side: Side) => number;
  /** Sets a side's width while it is dragged (held to its bounds); `keep` saves it on this device. */
  set: (side: Side, width: number, keep: boolean) => void;
  /** Gives a side its tier's width back. */
  reset: (side: Side) => void;
}

/** The shell's widths: the chosen ones, read once from this device and saved when a drag ends. */
export function useSideWidths(room: SideRoom): SideWidths {
  const [chosen, setChosen] = useState<ChosenWidths>(() => readChosenWidths(deviceStorage()));
  const width = useCallback((side: Side) => sideWidth(side, chosen, room), [chosen, room]);
  const minimum = useCallback((side: Side) => sideMinimum(side, room.tier), [room]);
  const maximum = useCallback((side: Side) => sideMaximum(side, chosen, room), [chosen, room]);
  const set = useCallback(
    (side: Side, next: number, keep: boolean) => {
      setChosen((current) => {
        const held = Math.min(
          Math.max(Math.round(next), sideMinimum(side, room.tier)),
          sideMaximum(side, current, room)
        );
        const updated = current[side] === held ? current : { ...current, [side]: held };
        if (keep) writeChosenWidths(deviceStorage(), updated);
        return updated;
      });
    },
    [room]
  );
  const reset = useCallback((side: Side) => {
    setChosen((current) => {
      const updated = { ...current, [side]: null };
      writeChosenWidths(deviceStorage(), updated);
      return updated;
    });
  }, []);
  return useMemo(
    () => ({ width, minimum, maximum, set, reset }),
    [width, minimum, maximum, set, reset]
  );
}

export const SideWidthsContext = createContext<SideWidths | null>(null);

/** The shell's widths, for a border's handle; null outside the shell (a screen, a test). */
export const useSideWidthsContext = () => useContext(SideWidthsContext);
