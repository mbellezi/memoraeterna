import type { CSSProperties } from "react";

import { destinationRoots } from "../../destinations";
import { screenTranslator } from "../../screen-locale";
import { layoutCustomProperties } from "../../shell-model";
import { defaultWorkspace } from "../../state";
import { AddSourceContext, WorkspaceBridgeContext } from "../../workspace-bridge";
import type { ScreenModule } from "../../surfaces";
import { homeDigest, sinceHours, unsortedShape } from "./home-fixtures";
import { HomeRoot } from "./HomeRoot";

/**
 * Home after a first import whose tree left notes on its root (T233 V2, round 3; the deep live
 * capture): 72 notes arrived, 69 have a place and 3 have none. The briefing says so and links the 3
 * to the "Sem lugar" listing; the strip draws four roots (the two smallest may fold) and a dashed
 * "Sem lugar 3" piece, and its line prints "72 notas: 69 em 8 tópicos e 3 sem lugar".
 */
export const fullWindow = true;

export const surface = "destination-home-unsorted";

const t = screenTranslator();
const noop = () => undefined;

/** One source arrived and made the 72 notes; nothing is generating any more. */
function firstImport(now: number) {
  const digest = homeDigest(now);
  const [arrival] = digest.new.sources.items;
  return {
    ...digest,
    new: {
      sources: { total: 1, items: arrival ? [arrival] : [] },
      notes: { ...digest.new.notes, total: 72, placed: 69, unplaced: 3 }
    },
    shape: unsortedShape
  };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "home.digest": () => firstImport(Date.now()),
    "library.rows": { rows: [], total: 0 },
    "library.sourceProgress": null,
    "objects.resolveMany": ({ addresses }: { addresses: string[] }) => ({
      items: Object.fromEntries(
        addresses.map((address) => [
          address,
          { address, kind: "topic", title: "Curva do esquecimento", status: "current", preview: "" }
        ])
      ),
      missing: []
    })
  },
  empty: {
    "home.digest": () => homeDigest(Date.now(), { firstRun: true }),
    "library.rows": { rows: [], total: 0 },
    "library.sourceProgress": null
  }
};

const bridge = {
  workspace: {
    ...defaultWorkspace("2026-11-11"),
    lastHomeOpenAt: new Date(Date.now() - sinceHours * 3_600_000).toISOString()
  },
  dispatch: noop
};

/** Home in the window's content area, the rail's width beside it, as `home.screen.tsx` draws it. */
export function render() {
  return (
    <WorkspaceBridgeContext.Provider value={bridge}>
      <AddSourceContext.Provider value={noop}>
        <div
          className="flex h-screen bg-background text-foreground"
          style={layoutCustomProperties(window.innerWidth) as CSSProperties}
        >
          <div
            aria-hidden="true"
            className="shrink-0 border-r border-border bg-surface"
            style={{ width: "var(--rail-w)" }}
          />
          <div className="min-w-0 flex-1">
            <HomeRoot
              t={t}
              address={destinationRoots.home}
              mode="full"
              active
              onState={noop}
              onPlace={noop}
              onOpen={noop}
              surface={surface}
            />
          </div>
        </div>
      </AddSourceContext.Provider>
    </WorkspaceBridgeContext.Provider>
  );
}
