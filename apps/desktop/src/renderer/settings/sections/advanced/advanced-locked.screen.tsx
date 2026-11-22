import { useEffect, useState } from "react";
import { recommendedMatchingConfiguration, recommendedMatchingPresetId } from "@app/domain";

import { defaultAppSettings, type AppSettings } from "../../../../shared/ipc";
import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { SettingsSurface } from "../../SettingsSurface";
import { section } from "./AdvancedSection";
// The group this screen shows in its locked state: `surfaces.ts` names it as its implementation.
import "./MatchingGroup";
import { describeEntries } from "./advanced.screen";

/** Settings fills the content area of the window: the rail's width stands empty beside it. */
export const fullWindow = true;

export const surface = "settings-advanced-locked";

const t = screenTranslator();

/**
 * Advanced with the built-in "Balanced" preset selected (T219's locked state): the matching values
 * are read-only, drawn dashed on the soft field, the section says so above them and the two preset
 * actions that cannot apply say why.
 */
const locked: AppSettings = {
  ...defaultAppSettings,
  ...recommendedMatchingConfiguration,
  language: t.locale,
  matchingPresets: [],
  activeMatchingPresetId: recommendedMatchingPresetId,
  updatedAt: "2026-11-12T09:00:00.000Z"
};

/**
 * Balanced is the default preset and the calibrated values are its own: nothing here differs from the
 * default, so no row shows "Alterado" for the preset or for a matching value (the other screen's
 * custom preset and its 0,80 are what the changed marks belong to).
 */
const atDefault = new Set(["activeMatchingPresetId", "sourceRelationSettings.minConfidence"]);
const lockedEntries = () =>
  describeEntries().map((entry) =>
    atDefault.has(entry.id)
      ? { ...entry, value: entry.default ?? entry.value, changed: false }
      : entry
  );

export const fixtures: ScreenModule["fixtures"] = {
  success: { "settings.describe": { entries: lockedEntries() }, "settings.getApp": locked },
  // "Nothing found": the surface starts from a search that no setting answers.
  empty: { "settings.describe": { entries: [] }, "settings.getApp": locked }
};

/** As the Advanced screen: the "empty" mode starts from a search that nothing answers. */
function Screen() {
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.app.settings
      .describe()
      .then((result) => live && setQuery(result.entries.length === 0 ? "impressora" : ""))
      .catch(() => live && setQuery(""));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="h-screen bg-background text-foreground">
      <SettingsSurface
        key={query ?? "waiting"}
        t={t}
        surface={surface}
        initialSection="advanced"
        sections={{ advanced: section }}
        initialQuery={query ?? ""}
      />
    </div>
  );
}

export function render() {
  return <Screen />;
}
