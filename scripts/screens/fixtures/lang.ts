/**
 * The language of a fixture's text and the seeded random numbers the synthetic generators use.
 * The fixtures carry titles in pt-BR and en only (no locale keys, F6 T201): `--locale es|fr|it`
 * renders the interface in that language and the fixture text in English, and the capture's
 * sidecar says so (`fixtureLanguage`), so nothing falls back in silence.
 *
 * This file runs inside the screens page (a browser bundle) and in the tests: it imports no
 * Node module and nothing that is not a type.
 */
import type { LanguageCode } from "../../../packages/i18n/src/index";

export type FixtureLanguage = "pt-BR" | "en";

/** Text in both fixture languages: `[pt-BR, en]`. */
export type Text = readonly [pt: string, en: string];

export function fixtureLanguage(locale: LanguageCode): FixtureLanguage {
  return locale === "pt-BR" ? "pt-BR" : "en";
}

export function text(value: Text, language: FixtureLanguage): string {
  return language === "pt-BR" ? value[0] : value[1];
}

/** A stable object id: `00000000-0000-4000-8000-<12 digits of n>` (never random, never a clock). */
export function fixtureId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** A small deterministic generator (mulberry32): the same seed gives the same sequence everywhere. */
export interface Random {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [min, max]. */
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  /** An index drawn by weight. */
  weighted(weights: readonly number[]): number;
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)] as (typeof items)[number],
    weighted(weights) {
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      let at = next() * total;
      for (let index = 0; index < weights.length; index += 1) {
        at -= weights[index] ?? 0;
        if (at < 0) return index;
      }
      return weights.length - 1;
    }
  };
}
