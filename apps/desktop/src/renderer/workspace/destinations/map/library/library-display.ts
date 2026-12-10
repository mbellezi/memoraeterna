import type { LivingDisplay } from "../../../../components/graph/living/types";
import {
  libraryConfig,
  libraryDisplayDefaults,
  libraryDisplaySliders,
  type LibraryDisplaySlider
} from "./library-config";

/**
 * The "Exibição" group as the person left it (names, note size, line strength, arrows), kept in the
 * browser's storage under a versioned key (presentation state, like the pins): the whole-library
 * views open drawn the way they were last drawn (F7, the owner's request of 2026-12-10). A value
 * that cannot be read, or lies outside its slider, gives way to the default; a store that cannot be
 * written keeps the choice for the visit and nothing more.
 */
export interface DisplayStore {
  read(): LivingDisplay;
  write(display: LivingDisplay): void;
}

/** What the store needs of `localStorage`. */
export interface DisplayStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const sliders = Object.keys(libraryDisplaySliders) as LibraryDisplaySlider[];

/** `value` as a display: each field kept when it is of its kind and inside its range. */
export function displayIn(value: unknown): LivingDisplay {
  const record =
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const display = { ...libraryDisplayDefaults };
  for (const name of sliders) {
    const stored = record[name];
    const range = libraryDisplaySliders[name];
    if (typeof stored === "number" && stored >= range.min && stored <= range.max)
      display[name] = stored;
  }
  if (typeof record.arrows === "boolean") display.arrows = record.arrows;
  return display;
}

function defaultStorage(): DisplayStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A store over `storage` (the window's `localStorage` by default; memory when there is none). */
export function createDisplayStore(
  storage: DisplayStorage | null = defaultStorage(),
  key: string = libraryConfig.displayStorageKey
): DisplayStore {
  let memory: LivingDisplay | null = null;
  return {
    read() {
      if (memory) return memory;
      try {
        const raw = storage?.getItem(key) ?? null;
        return displayIn(raw === null ? null : JSON.parse(raw));
      } catch {
        return { ...libraryDisplayDefaults };
      }
    },
    write(display) {
      memory = display;
      try {
        storage?.setItem(key, JSON.stringify(display));
      } catch {
        // A full or refused storage keeps nothing: the choice lasts the visit.
      }
    }
  };
}
