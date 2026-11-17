import type { NotePage } from "@app/domain";

import { fixtureId, notePage, relationItem } from "../../components/note-page/note-page-fixtures";
import type { ScreenModule } from "../surfaces";
import { Component } from "./note.panel";
import { located, PanelStackScreen, placePath } from "./panel-screen-parts";

export const surface = "note";

const top = fixtureId(1);
const previous = fixtureId(2);

const topAddress = `memora://note/${top}`;
const previousAddress = `memora://note/${previous}`;

const alsoIn = [{ kind: "topic" as const, id: fixtureId(7), title: "Fermented foods" }];

/** The note of design record 17 (the fermentation library), in English: content, not chrome. */
function page(id: string): NotePage {
  const base = notePage();
  const first = id === top;
  const title = first
    ? "Lactic acid inhibits pathogens by lowering the pH"
    : "Temperature controls the final acidity";
  return {
    ...base,
    note: {
      ...base.note,
      id,
      title,
      // The title is the name every list calls the note by; the idea statement is a sentence of
      // its own, as the generator writes them, so the page shows both (heading and lead line).
      ideaStatement: first
        ? "Once lactic acid bacteria bring a food's pH below 4.2, most pathogens in it can no longer multiply."
        : title,
      bodyMarkdown: first
        ? [
            "When lactic acid bacteria consume the sugars of a food, the lactic acid they produce brings the pH down to about 4. ",
            "At that acidity most of the bacteria that spoil food cannot multiply[1].\n\n",
            "That is why sauerkraut and pickled vegetables keep for weeks outside the fridge: the fermentation itself builds the barrier that protects the food[2]."
          ].join("")
        : "A cooler ferment ends less acid and more aromatic.",
      generationModel: "Qwen3 14B"
    },
    evidence: {
      total: 2,
      items: [
        {
          ...base.evidence.items[0]!,
          sourceTitle: "Food microbiology, ch. 3",
          excerpt:
            "…a pH below 4.2 the growth of common pathogens is practically inhibited, which explains the stability of fermented vegetables…",
          page: 47
        },
        {
          ...base.evidence.items[0]!,
          chunkId: fixtureId(43),
          primary: false,
          // A sectioned work: its long chapter title wraps in Evidence's 264 px margin.
          workTitle: "Preserves and salting in the 19th century",
          sourceTitle: "Salted cabbage, sauerkraut and the cellars that kept them through winter",
          excerpt: "“Salted cabbage crossed the winter in cellars, with no ice and no spoilage.”",
          page: 112
        }
      ]
    },
    relations: {
      total: 5,
      items: [
        relationItem({
          id: fixtureId(60),
          type: "supports",
          band: "apply",
          probability: 0.92,
          decidedBy: { model: "Qwen3 14B", kind: "local" },
          explainedBy: { model: "Qwen3 14B", kind: "local" },
          explanation: { text: "Both describe food kept without ice.", writtenBy: "Qwen3 14B" },
          other: {
            ...relationItem().other,
            title: "Salt and acidity preserved food before ice",
            ideaStatement: "In the 19th century, salt and acidity preserved food without ice.",
            sourceTitle: "Preserves and salting in the 19th century"
          }
        }),
        relationItem({
          id: fixtureId(64),
          type: "extends",
          band: "apply",
          probability: 0.9,
          decidedBy: { model: "Qwen3 14B", kind: "local" },
          other: {
            ...relationItem().other,
            id: fixtureId(65),
            title: "Temperature controls the final acidity",
            ideaStatement: "Temperature controls the final acidity.",
            sourceTitle: "Food microbiology, ch. 3"
          }
        }),
        relationItem({
          id: fixtureId(66),
          type: "depends_on",
          decidedBy: { model: "Qwen3 14B", kind: "local" },
          other: {
            ...relationItem().other,
            id: fixtureId(67),
            title: "Lactic bacteria tolerate an acid medium",
            ideaStatement: "Lactic bacteria tolerate an acid medium.",
            sourceTitle: "Food microbiology, ch. 3"
          }
        }),
        relationItem({
          id: fixtureId(68),
          type: "supports",
          state: "suggested",
          band: "suggest",
          probability: 0.7,
          decidedBy: { model: "Qwen3 14B", kind: "local" },
          other: {
            ...relationItem().other,
            id: fixtureId(69),
            title: "Kefir inhibits Salmonella in lab tests",
            ideaStatement: "Kefir inhibits Salmonella in laboratory tests.",
            sourceTitle: "Fermented milks"
          }
        }),
        // A type that reads both ways, suggested: its stance phrase is the longest one in pt-BR
        // ("está relacionada a esta nota"), and its row says the confidence the card repeats.
        relationItem({
          id: fixtureId(70),
          type: "related",
          direction: "unknown",
          state: "suggested",
          band: "suggest",
          probability: 0.64,
          decidedBy: { model: "Qwen/Qwen3-Reranker-0.6B", kind: "local" },
          other: {
            ...relationItem().other,
            id: fixtureId(71),
            title: "Sauerkraut keeps for weeks outside the fridge",
            ideaStatement: "Sauerkraut keeps for weeks outside the fridge because of its acidity.",
            sourceTitle: "Preserves and salting in the 19th century"
          }
        })
      ]
    },
    placement: located("note", id, title, { alsoIn })
  };
}

/** Where the related notes sit (the root left out, as the read does): each row's path line. */
const otherPaths: Record<string, string[]> = {
  [fixtureId(65)]: ["Life sciences", "Microbiology", "Fermentation"],
  [fixtureId(67)]: ["Life sciences", "Microbiology", "Fermentation", "Lactic acid bacteria"],
  [fixtureId(69)]: ["Nutrition", "Fermented foods"],
  [fixtureId(71)]: ["History of science", "Food preservation"]
};

function resolveMany({ addresses }: { addresses: string[] }) {
  const items = Object.fromEntries(
    addresses.map((address, index) => {
      const id = address.slice(-36);
      const crumbs = otherPaths[id] ?? ["History of science", "Food preservation"];
      return [
        address,
        {
          address,
          kind: "note",
          title: "",
          status: "current",
          preview: "",
          updatedAt: "2026-11-03T10:00:00.000Z",
          path: crumbs.map((title, at) => ({
            kind: "topic",
            id: fixtureId(200 + index * 10 + at),
            title
          }))
        }
      ];
    })
  );
  return { items, missing: [] };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "notes.page": ({ noteId }: { noteId: string }) => page(noteId),
    "notes.relations": { items: [], total: 0 },
    "objects.resolveMany": resolveMany,
    "objects.locate": ({ address }: { address: string }) =>
      located(
        "note",
        address.slice(-36),
        address.endsWith(top) ? "Lactic acid inhibits pathogens by lowering the pH" : "Note",
        {
          alsoIn: address.endsWith(top) ? alsoIn : []
        }
      ),
    "viewHistory.record": null,
    "knowledge.reviewNote": null
  },
  // A note that is gone: merged into another or removed.
  empty: {
    "notes.page": null,
    "notes.relations": { items: [], total: 0 },
    "objects.locate": ({ address }: { address: string }) =>
      located("note", address.slice(-36), "Note", { path: placePath.slice(0, 2) }),
    "viewHistory.record": null
  }
};

export function render() {
  return (
    <PanelStackScreen
      surface={surface}
      kind="note"
      Component={Component}
      previous={{ address: previousAddress, title: "Temperature controls the final acidity" }}
      top={{ address: topAddress, title: "Lactic acid inhibits pathogens by lowering the pH" }}
    />
  );
}
