import { useEffect, useState } from "react";

import type { SettingDescription } from "../../../../shared/ipc-settings-describe";
import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { SettingsSurface } from "../../SettingsSurface";
import { IntegrationsSection } from "./IntegrationsSection";
// The rows this screen shows (the Vault, Sync and Sources rows): `surfaces.ts` names them as its implementation.
import "./ObsidianRows";
import { fixtures as integrationsFixtures } from "./integrations.screen";

/** Settings fills the content area of the window: the rail's width stands empty beside it. */
export const fullWindow = true;

export const surface = "settings-integrations-no-vault";

const t = screenTranslator();

const section = {
  id: "integrations" as const,
  Section: () => <IntegrationsSection />
};

const shared = (integrationsFixtures?.success ?? {}) as Record<string, unknown>;
const described = (shared["settings.describe"] as { entries: SettingDescription[] }).entries;

/**
 * The Integrations section before any vault is chosen (T219's waiting rows): the Vault row says what
 * to do, and the sync, the sources and the chapters read as waiting, each in its own disabled look.
 */
const noVault: Record<string, SettingDescription["value"]> = {
  obsidianVaultPath: null,
  obsidianSync: "off",
  "obsidian.wiki.scope": null
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...shared,
    "settings.describe": {
      entries: described.map((entry) =>
        entry.id in noVault
          ? { ...entry, value: noVault[entry.id], default: noVault[entry.id], changed: false }
          : entry
      )
    },
    "settings.get": {
      obsidianVaultPath: null,
      managedRoot: "Memora",
      obsidianSyncEnabled: false,
      obsidianSyncPaused: false,
      uploadCopiesEnabled: false,
      uploadCopiesFolderPath: null,
      updatedAt: new Date().toISOString()
    },
    "obsidian.getSyncStatus": null,
    "obsidian.wikiStatus": {
      active: false,
      job: null,
      delivery: { state: "idle", total: 0, delivered: 0, failed: 0 },
      scope: { sourceIds: [], includeDescendants: true },
      conflicts: [],
      retired: { archived: 0, absent: 0, keptTotal: 0, kept: [] }
    },
    "obsidian.editorialConflicts": []
  },
  // "Nothing found": the surface starts from a search that no setting answers.
  empty: { "settings.describe": { entries: [] } }
};

/** As the Integrations screen: the "empty" mode starts from a search that nothing answers. */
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
        initialSection="integrations"
        sections={{ integrations: section }}
        initialQuery={query ?? ""}
      />
    </div>
  );
}

export function render() {
  return <Screen />;
}
