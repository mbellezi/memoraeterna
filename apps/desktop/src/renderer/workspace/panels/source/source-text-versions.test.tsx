import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { resolvePassage } from "../../../lib/object-navigation";
import { sourceFixture } from "./source-panel-fixtures";
import { currentDocuments, deletePlan } from "./source-panel-model";
import { ContentTab } from "./source-tab-bodies";

// MNOTES: after a text edit the detail carries the replaced text too (its history row is not
// current) until the update makes the new one consultable. The page reads and counts the current
// text only; a citation into the replaced text still lands, under a line naming the version.

const en = createTranslator("en");
const now = new Date(2026, 10, 22, 23, 0).getTime();
const base = sourceFixture(now);
const previous = base.documents[0]!;
const editedMarkdown = "The edited text, saved and not updated yet.";
const edited: SourceDetail["documents"][number] = {
  id: "00000000-0000-4000-8000-000000000902",
  title: previous.title,
  canonicalMarkdown: editedMarkdown,
  language: "en",
  chunks: [],
  assets: []
};
const afterSave: SourceDetail = {
  ...base,
  documents: [edited, previous],
  history: [
    { id: edited.id, title: edited.title, createdAt: base.updatedAt, isCurrent: true },
    { ...base.history[0]!, isCurrent: false }
  ]
};
const cited = previous.chunks[1]!;

describe("a source whose edited text awaits its update", () => {
  it("reads only the current text; the delete dialog counts every text's passages", () => {
    expect(currentDocuments(afterSave).map((document) => document.id)).toEqual([edited.id]);
    // The delete dialog counts what the deletion removes: the replaced text's passages too.
    expect(deletePlan(afterSave, false).passages).toBe(previous.chunks.length);
    const html = renderToString(<ContentTab t={en} detail={afterSave} cited={null} asked={null} />);
    expect(html).toContain("The edited text");
    expect(html).not.toContain(cited.content);
    expect(html).not.toContain('data-version="previous"');
  });

  it("still lands a citation into the replaced text, and says which version it is", () => {
    const html = renderToString(
      <ContentTab
        t={en}
        detail={afterSave}
        cited={resolvePassage(afterSave.documents, {
          chunkId: cited.id,
          sourceSpanId: null,
          documentId: null
        })}
        asked={cited.id}
      />
    );
    expect(html).toContain("The edited text");
    expect(html).toContain('data-version="previous"');
    expect(html).toContain(en("sourcePage.reader.previousVersion"));
  });

  it("reads every text as before when nothing awaits an update", () => {
    expect(currentDocuments(base)).toEqual(base.documents);
  });
});
