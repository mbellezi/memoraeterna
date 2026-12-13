import { inboxKinds, type InboxItem } from "@app/domain";

import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { countsOf, item, page, resolvedToday, topicDiff, uuid } from "./inbox-fixtures";
import { InboxScreen } from "./InboxScreen";

export const surface = "inbox";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The page is by risk, oldest first. A suggestion is always a medium risk, as the read model files it
 * (`inboxRepository`): the 64% one is the oldest of them; another, whose decider wrote no probability
 * (D33: "unknown confidence", no number), follows; then one item of every other kind, so the
 * capture opens on the first high-risk item.
 */
const items: InboxItem[] = [
  item("suggestion", { risk: "medium", at: "2026-10-23T05:00:00.000000Z" }),
  item("suggestion", {
    id: uuid(83),
    params: { relationType: "extends", probability: null },
    objects: [
      { kind: "note", id: uuid(84), title: "Magnesium and sleep depth" },
      { kind: "note", id: uuid(85), title: "Evening routines" }
    ]
  }),
  ...inboxKinds
    .filter((kind) => kind !== "suggestion")
    .map((kind) =>
      // A withdrawn connection joins two titled notes (the base fixture's second note is untitled).
      kind === "withdrawn"
        ? item(kind, {
            objects: [
              { kind: "note", id: uuid(31), title: "Cafeína e qualidade do sono" },
              { kind: "note", id: uuid(32), title: "Café depois do almoço" }
            ]
          })
        : item(kind)
    )
];

const riskRank = { high: 0, medium: 1, low: 2 } as const;

/** The page as the repository gives it: by risk (high first), then oldest first. */
const list =
  (all: readonly InboxItem[]) => (query: { kind?: string | null; risk?: string | null }) =>
    page(
      all
        .filter(
          (entry) =>
            (!query?.kind || entry.kind === query.kind) &&
            (!query?.risk || entry.risk === query.risk)
        )
        .sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || a.at.localeCompare(b.at))
    );

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "inbox.list": list(items),
    "inbox.counts": countsOf(items),
    "changes.diff": topicDiff(),
    "inbox.act": { status: "done" },
    // Decided today: the foot of the list ("Resolvidas hoje").
    "inbox.resolved": () => resolvedToday(Date.now()),
    // A selected connection reads its two notes whole and asks why the AI connected them.
    "notes.page": (input: { noteId: string }) => ({
      note: {
        id: input.noteId,
        ideaStatement: "Morning light moves the body clock earlier.",
        bodyMarkdown:
          "Morning light moves the body clock earlier.\n\nAn hour of daylight before noon advances " +
          "sleep timing by about half an hour within a week.",
        language: "en"
      }
    }),
    "relations.explain": (input: { relationId: string }) => ({
      relationId: input.relationId,
      text: "Both notes describe how daylight sets the timing of sleep.",
      writtenBy: "fixture-writer",
      writtenAt: new Date(Date.now() - 3_600_000).toISOString()
    }),
    "relations.cancelExplain": true
  },
  empty: {
    "inbox.list": list([]),
    "inbox.counts": countsOf([]),
    "changes.diff": null,
    // Something was decided today, so "Ver resolvidas" has rows to show.
    "inbox.resolved": () => resolvedToday(Date.now())
  }
};

export function render() {
  return <InboxScreen t={t} active onNavigate={noop} onOpenConnections={noop} />;
}
