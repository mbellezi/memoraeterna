import { createSettledLayout } from "../../../../components/graph/living/settled-layout";
import { screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { branchTopics, sampleBranch, unconnectedBranch } from "./branch-fixtures";
import { forgetBranchViews, RelationsLens, surfaceId } from "./RelationsLens";
import { densityBranch, densityScopeId, settledLayout } from "./screen-fixtures";

export const surface = surfaceId;

const t = screenTranslator();
const noop = () => undefined;

const settings = { graphWheelZoomSensitivity: 1 };

/**
 * The Map › Grafo's branch scope (design record 7.5; F6 T214). A run with
 * `--variant density-10|100|1000` draws the harness's branch (the 1,000 set is the one the read
 * truncates, with its super-nodes); a run without one draws the Fermentação branch. A capture of a
 * choice is an `--interact` run (focus the canvas and press Home, or click a table row).
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "relations.branch": () => densityBranch()?.result ?? sampleBranch(),
    "settings.getApp": settings
  },
  empty: {
    "relations.branch": unconnectedBranch(),
    "settings.getApp": settings
  }
};

export function render() {
  forgetBranchViews();
  const variant = densityBranch();
  return (
    // The Map page's box: as tall as the window, the lens bounded inside it (F6 OVF).
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <RelationsLens
        t={t}
        active
        scope={{ kind: "topic", id: variant ? densityScopeId : branchTopics.fermentation }}
        onOpenNote={noop}
        onShowTree={noop}
        createLayout={settledLayout}
        createElastic={createSettledLayout}
        frame={{ surface }}
      />
    </div>
  );
}
