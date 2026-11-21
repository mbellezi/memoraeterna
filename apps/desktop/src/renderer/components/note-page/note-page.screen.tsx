import { screenLocale, screenTranslator } from "../../workspace/screen-locale";
import { dialNeighbourhood, dialSet } from "../viz/dial/__fixtures__/dial-fixtures";
import type { ScreenModule } from "../../workspace/surfaces";
import { fixtureId, notePage } from "./note-page-fixtures";
import { NotePage } from "./NotePage";

export const surface = "note-page";

const t = screenTranslator();
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "notes.page": notePage(),
    "notes.relations": { items: [], total: 0 },
    "objects.locate": null,
    "viewHistory.record": null,
    "knowledge.reviewNote": null,
    // The Relations section's Graph tab draws the small dial (F6 T212): the record's eleven around
    // this page's note.
    "objects.neighborhood": () => {
      const input = dialSet("neighbours-11", screenLocale() === "pt-BR" ? "pt-BR" : "en");
      return dialNeighbourhood({ ...input, center: { ...input.center, id: fixtureId(1) } });
    }
  },
  empty: {
    // A note that nothing supports or connects yet: no evidence and no relations.
    "notes.page": notePage({
      evidence: { items: [], total: 0 },
      relations: { items: [], total: 0 }
    }),
    "notes.relations": { items: [], total: 0 },
    "objects.locate": null,
    "viewHistory.record": null
  }
};

export function render() {
  return (
    <NotePage
      noteId={fixtureId(1)}
      active
      backLabel="Back to library"
      t={t}
      onBack={noop}
      onOpenNote={noop}
      onOpenPassage={noop}
      onNavigate={noop}
    />
  );
}
