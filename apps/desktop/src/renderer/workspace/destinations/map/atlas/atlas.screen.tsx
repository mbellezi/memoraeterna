import { TopicsAtlasSchema } from "../../../../../shared/ipc-topics-atlas";
import { screenTranslator } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import library from "./__fixtures__/atlas-library.json";
import { AtlasLens, surfaceId } from "./AtlasLens";

export const surface = surfaceId;

const t = screenTranslator();
const noop = () => undefined;

/**
 * Map › Atlas (F7): a fictitious library of twelve areas laid out by the product's own layout
 * (`scripts/fixtures/atlas-lens.ts` writes the fixture), drawn with relief.
 */
const atlas = () => TopicsAtlasSchema.parse(library);

export const fixtures: ScreenModule["fixtures"] = {
  success: { "topics.atlas": atlas },
  // A library with no tree, or a tree with no note: the read answers null.
  empty: { "topics.atlas": () => null }
};

export function render() {
  return (
    // The Map page's box: as tall as the window, the lens bounded inside it.
    <div className="flex h-full min-h-0 flex-col bg-background px-6 py-5 max-[1179px]:px-4">
      <AtlasLens t={t} active onOpenNote={noop} onOpenTopic={noop} frame={{ surface }} />
    </div>
  );
}
