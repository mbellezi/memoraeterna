import type { LivingMode, LivingPinStore } from "../../../../components/graph/living/types";
import { libraryConfig } from "./library-config";

/**
 * Where the notes the person left in place on the whole-library views are kept between openings
 * (F7): by note id and per mode, in the browser's storage. Pins are presentation state
 * (`rules/frontend.md`, Visualizations), never the library's: a store that cannot be read or written
 * (no storage, a full quota, a value written by something else) loses the pins and nothing more.
 */

type Pin = readonly [number, number, number];
type Pins = Readonly<Record<string, Pin>>;

/** What the store needs of `localStorage`. */
export interface PinStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const modes: readonly LivingMode[] = ["flat", "globe"];

/** The pins of one mode in a stored value, every entry checked; anything else is none. */
function pinsIn(value: unknown): Record<string, Pin> {
  const pins: Record<string, Pin> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return pins;
  for (const [id, pin] of Object.entries(value)) {
    if (
      id !== "" &&
      Array.isArray(pin) &&
      pin.length === 3 &&
      pin.every((part) => typeof part === "number" && Number.isFinite(part))
    )
      pins[id] = [pin[0], pin[1], pin[2]];
  }
  return pins;
}

/** The newest `max` pins (an object keeps its insertion order: the last written are the newest). */
function bounded(pins: Pins, max: number): Record<string, Pin> {
  const entries = Object.entries(pinsIn(pins));
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - max)));
}

function defaultStorage(): PinStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A pin store over `storage` (the window's `localStorage` by default; memory when there is none). */
export function createLibraryPinStore(
  storage: PinStorage | null = defaultStorage(),
  options: { key?: string; max?: number } = {}
): LivingPinStore {
  const key = options.key ?? libraryConfig.pinStorageKey;
  const max = options.max ?? libraryConfig.pinsPerModeMax;
  let memory: Partial<Record<LivingMode, Record<string, Pin>>> = {};
  const readAll = (): Partial<Record<LivingMode, Record<string, Pin>>> => {
    if (!storage) return memory;
    try {
      const raw = storage.getItem(key);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      const record =
        typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
      return Object.fromEntries(modes.map((mode) => [mode, pinsIn(record[mode])]));
    } catch {
      return {};
    }
  };
  return {
    read: (mode) => readAll()[mode] ?? {},
    write(mode, pins) {
      const next = { ...readAll(), [mode]: bounded(pins, max) };
      if (!storage) {
        memory = next;
        return;
      }
      try {
        storage.setItem(key, JSON.stringify(next));
      } catch {
        // A full or refused storage keeps nothing: the scene still holds the pins while it lives.
      }
    }
  };
}
