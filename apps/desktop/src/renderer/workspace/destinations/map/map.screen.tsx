import { screenTranslator } from "../../screen-locale";
import { screenVariant } from "../../screen-variant";
import { formatView } from "../../route";
import type { ScreenModule } from "../../surfaces";
import { AddSourceContext } from "../../workspace-bridge";
import { MapRoot } from "./MapRoot";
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

/** The Map opened from a note's path: the topic it came from is the origin ("aqui"). */
const sampleOrigin = { kind: "topic", id: shapeId(sample.forgetting) } as const;

const emptyShape = sampleShape({
  nodes: [],
  warnings: [],
  changedToday: [],
  summary: {
    items: 0,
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
  const fixture = arvoreVariant();
  return fixture ? fixtureHistory(fixture.daily, input) : sampleHistory(input);
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.shape": () => arvoreVariant()?.shape ?? sampleShape(),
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
            title: arvoreVariant()?.originTitle ?? "Forgetting curve",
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
  const variant = arvoreVariant();
  const origin =
    variant === null
      ? sampleOrigin
      : variant.originId === null
        ? null
        : ({ kind: "topic", id: variant.originId } as const);
  const address = formatView(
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
        />
      </div>
    </AddSourceContext.Provider>
  );
}
