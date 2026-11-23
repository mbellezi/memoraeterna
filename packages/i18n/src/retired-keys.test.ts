import { describe, expect, it } from "vitest";

import { messages } from "./index.js";

// Keys deleted because no source reads them. A listed key that comes back in any locale was
// restored by mistake (or its reader was removed again), so a locale cannot keep a dead string.
const retiredKeys: readonly string[] = [
  // The Map's "graph is on its way" placeholder; the Grafo lens replaced it (W3T L5, F6 T189).
  "map.relations.action",
  "map.relations.body",
  "map.relations.headline",
  // The three "first source" buttons became one shared component reading Home's key, and the
  // Explore keys list is named by its visible heading (W3T T222).
  "explore.root.addFirst",
  "libraryTable.actions.addFirst",
  "explore.root.keysLabel",
  // The icicle diff's words: the alluvial (T215) replaced it in the Inbox and the Map history.
  "topics.shape.diff",
  // The impact grid's two labels: one sentence says both counts now (T215 round 2).
  "inbox.structure.impact.newPathOne",
  "inbox.structure.impact.newPathOther",
  "inbox.structure.impact.movedOne",
  "inbox.structure.impact.movedOther",
  // The edit panel's own words: a source is edited where it is shown now, with the Source page's
  // keys (D47, T241); its stale line reads the source's text change.
  "sourcePage.stale",
  "import.edit.conflictTitle",
  "import.edit.conflictBody",
  "import.edit.conflictCopied",
  "import.edit.conflictCopy",
  "import.edit.conflictDiscard",
  "import.edit.conflictReload",
  "import.edit.content",
  "import.edit.contentWord",
  "import.edit.lockedTitle",
  "import.edit.lockedBody",
  "import.edit.saveNote",
  "import.edit.updated",
  "import.edit.textOverNewer",
  "import.edit.openFailedTitle",
  "import.edit.lockedFooter",
  "import.edit.showChanged",
  "import.leave.editBody",
  "import.leave.lockedBody",
  "addFlow.importPanel.editTitle",
  "addFlow.importPanel.errors.open"
];

const has = (node: unknown, key: string): boolean => {
  let current: unknown = node;
  for (const part of key.split(".")) {
    if (current === null || typeof current !== "object" || !(part in current)) return false;
    current = (current as Record<string, unknown>)[part];
  }
  return true;
};

describe("retired message keys", () => {
  it.each(Object.keys(messages))("are absent from %s", (locale) => {
    const present = retiredKeys.filter((key) =>
      has(messages[locale as keyof typeof messages], key)
    );
    expect(present).toEqual([]);
  });

  it("the helper sees a key that is there", () => {
    expect(has(messages.en, "map.lens.relations")).toBe(true);
    expect(has(messages.en, "map.relations.headline")).toBe(false);
  });
});
