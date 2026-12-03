import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { LibraryPanel } from "./atlas-panel";
import type { AtlasIndex } from "./atlas-model";

const pt = createTranslator("pt-BR");
const panel = () =>
  renderToStaticMarkup(
    <LibraryPanel
      t={pt}
      index={{ areas: [] } as unknown as AtlasIndex}
      inks={null}
      totals={{ notes: 74, fresh: 0, areas: 1, topics: 7 }}
      onTopic={() => undefined}
      onRefresh={() => undefined}
    />
  );

describe("the relief's How to read (the owner's request of 2026-12-03)", () => {
  it("names the section, keeps the legend line, and folds what the height is", () => {
    const html = panel();
    const section = html.slice(html.indexOf("data-atlas-how-to-read"));
    expect(section).toContain(pt("map.atlas.key.title"));
    expect(section).toContain(pt("map.atlas.legend"));
    // Folded at first: a native <details> without `open`, the summary in view.
    const details = section.slice(section.indexOf("<details"), section.indexOf("</details>"));
    expect(details).toContain("data-atlas-height");
    expect(details).not.toMatch(/<details[^>]*\sopen/);
    expect(details).toContain(pt("map.atlas.height.title"));
    expect(details).toContain(pt("map.atlas.height.how"));
    expect(details).toContain(pt("map.atlas.height.read"));
  });

  it("says the height in each locale, short", () => {
    for (const locale of ["pt-BR", "en", "es", "fr", "it"] as const) {
      const t = createTranslator(locale);
      expect(t("map.atlas.height.how").length).toBeLessThan(260);
      expect(t("map.atlas.height.read").length).toBeLessThan(200);
    }
  });
});
