/**
 * The Settings fixtures (T188 R6): a read that repaired stored settings, as `settings.describe`
 * answers it. `settings-repaired-2` repairs two settings, one that lets the app look books up on the
 * internet and one cap of the matching values; Settings then shows its one quiet notice naming both
 * (the notice's words and the rows' labels come from `@app/i18n`). Only key paths are carried, as on
 * the real channel; `language` is the language of the run, so the dataset says which one it was
 * built for. Pure; no Node import (this file runs in the screens page).
 */
import type { FixtureLanguage } from "./lang";

export const settingsVariantNames = ["settings-repaired-2"] as const;
export type SettingsVariantName = (typeof settingsVariantNames)[number];

export interface SettingsFixture {
  language: FixtureLanguage;
  /** The key paths `settings.describe` reports as repaired. */
  repaired: readonly string[];
}

export function buildSettings(
  _name: SettingsVariantName,
  language: FixtureLanguage
): SettingsFixture {
  return {
    language,
    repaired: ["metadataEnrichmentEnabled", "sourceRelationSettings.maxInputTokens"]
  };
}
