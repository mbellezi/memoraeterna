import { screenTranslator } from "../../screen-locale";
import { anyScreenVariant, screenVariant } from "../../screen-variant";
import { formatView } from "../../route";
import type { ScreenModule } from "../../surfaces";
import { AddSourceContext } from "../../workspace-bridge";
import { MapRoot } from "./MapRoot";
import { sampleBranch } from "./relations/branch-fixtures";
import { densityBranch, densityScopeId, settledLayout } from "./relations/screen-fixtures";
import { forgetBranchViews } from "./relations/RelationsLens";
import {
  ramoNeighbourhood,
  ramoNotesPage,
  toRamoReads,
  type RamoFixtureInput,
  type RamoReads
} from "./branch/__fixtures__/ramo-fixtures";
import {
  fixtureHistory,
  toArvoreFixture,
  type ArvoreFixture,
  type TreeFixtureInput
} from "./shape/__fixtures__/tree-fixtures";
import {
  sample,
  sampleChangeSet,
  sampleHistory,
  sampleShape,
  shapeId
} from "./shape/shape-fixtures";

export const surface = "destination-map";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The run's `topics` variant (`--variant topics-30|300|1975`, the record's trees) as the reads the
 * Map makes, or null without one: the module's own sample then.
 */
const built = new Map<string, ArvoreFixture>();
export function arvoreVariant(): ArvoreFixture | null {
  const variant = screenVariant<TreeFixtureInput>("topics");
  if (!variant) return null;
  const key = `${variant.name}:${variant.language}`;
  let fixture = built.get(key);
  if (!fixture) {
    fixture = toArvoreFixture(variant.data);
    built.set(key, fixture);
  }
  return fixture;
}

/**
 * A `ramo-*` run (`--variant ramo-19|40topics|300rows`, F6 T216) draws the Map with Ramo chosen
 * on the variant's selected note: the destination's title, its three lenses in order and Ramo in
 * the page. Any other run draws the Árvore as before.
 */
const ramoBuilt = new Map<string, RamoReads>();
function ramoVariant(): RamoReads | null {
  if (anyScreenVariant()?.family !== "ramo") return null;
  const variant = screenVariant<RamoFixtureInput>("ramo");
  if (!variant) return null;
  const key = `${variant.name}:${variant.language}`;
  let reads = ramoBuilt.get(key);
  if (!reads) {
    reads = toRamoReads(variant.data, variant.language);
    ramoBuilt.set(key, reads);
  }
  return reads;
}
/**
 * A `density-*` run (`--variant density-10|100|1000`, F6 T214) draws the Map with the Grafo chosen on
 * the variant's branch: the destination's title, its three lenses in order and the branch scope in
 * the page.
 */
const densityRun = () => anyScreenVariant()?.family === "density";
const treeVariant = () => (ramoVariant() || densityRun() ? null : arvoreVariant());

/** The Map opened from a note's path: the topic it came from is the origin ("aqui"). */
const sampleOrigin = { kind: "topic", id: shapeId(sample.forgetting) } as const;

const emptyShape = sampleShape({
  nodes: [],
  warnings: [],
  changedToday: [],
  summary: {
    items: 0,
    notes: 0,
    topics: 0,
    meanDepth: 0,
    reachable: 0,
    unsortedShare: 0,
    needsVector: 0,
    soft: 0,
    hard: 0
  }
});

const history = (input: { topicIds: readonly string[]; days: number }) => {
  const fixture = treeVariant();
  return fixture ? fixtureHistory(fixture.daily, input) : sampleHistory(input);
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": () => ramoVariant()?.shape ?? treeVariant()?.shape ?? sampleShape(),
    "topics.notes": (input: { id: string; limit?: number }) => {
      const reads = ramoVariant();
      return reads ? ramoNotesPage(reads, input) : { items: [], nextCursor: null };
    },
    "objects.neighborhood": (input: { objectId: string }) => {
      const reads = ramoVariant();
      return reads ? ramoNeighbourhood(reads, input) : null;
    },
    "relations.branch": () => densityBranch()?.result ?? sampleBranch(),
    "settings.getApp": { graphWheelZoomSensitivity: 1 },
    "topics.changeSet": sampleChangeSet(),
    "topics.review": null,
    "topics.undo": { status: "undone" },
    "topics.history": history,
    "objects.resolveMany": (input: { addresses: string[] }) => ({
      items: Object.fromEntries(
        input.addresses.map((entry) => [
          entry,
          {
            address: entry,
            kind: "topic",
            title: treeVariant()?.originTitle ?? "Forgetting curve",
            status: "live",
            preview: "",
            updatedAt: "2026-10-15T13:41:00.000Z"
          }
        ])
      ),
      missing: []
    })
  },
  empty: {
    "topics.shape": emptyShape,
    "topics.history": history,
    "objects.resolveMany": { items: {}, missing: [] }
  }
};

export function render() {
  forgetBranchViews();
  const ramo = ramoVariant();
  const variant = treeVariant();
  const origin =
    variant === null
      ? sampleOrigin
      : variant.originId === null
        ? null
        : ({ kind: "topic", id: variant.originId } as const);
  const address = densityRun()
    ? formatView({
        view: "map",
        lens: "relations",
        scope: { kind: "topic", id: densityScopeId }
      })
    : ramo
      ? formatView({ view: "map", lens: "branch", scope: { kind: "note", id: ramo.selectedId } })
      : formatView(
          origin ? { view: "map", lens: "shape", scope: origin } : { view: "map", lens: "shape" }
        );
  return (
    <AddSourceContext.Provider value={noop}>
      <div className="h-full min-h-[640px] bg-background">
        <MapRoot
          t={t}
          address={address}
          mode="full"
          active
          onState={noop}
          onPlace={noop}
          onOpen={noop}
          relationsLayout={settledLayout}
        />
      </div>
    </AddSourceContext.Provider>
  );
}
