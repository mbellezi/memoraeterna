import type { InboxItem } from "@app/domain";

import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { fixtureDiffSummary } from "../viz/__fixtures__/diff-fixtures";
import {
  screenAppLanguage,
  screenTopicDiff
} from "../viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { countsOf, item, page, resolvedToday } from "./inbox-fixtures";
import type { InboxDiffProps } from "./InboxDiff";
import { InboxScreen } from "./InboxScreen";

/**
 * The Inbox on a structure proposal (F6 T215): the alluvial of its notes before and after, with its
 * impact numbers and "O que muda" table, in the selected item's detail. `--variant diff-6|diff-12`
 * draws the harness's proposals; without one the record's proposal (`diff-6`'s shape) is drawn.
 */
export const surface = "inbox-structure";

const t = screenTranslator();
const noop = () => undefined;
const language = () => screenAppLanguage(t.locale);

const summary = { ...fixtureDiffSummary, risk: "high" as const };

/** The diff `InboxDiff` draws once its read is ready: the alluvial's proposal with its summary. */
type ReadyDiff = Extract<NonNullable<InboxDiffProps["load"]>, { status: "ready" }>["diff"];
const proposal = (): ReadyDiff => ({ ...screenTopicDiff(language()), summary });

/** The proposal first (high risk), then two items of the list's other kinds below it. */
const items = (): InboxItem[] => {
  const diff = screenTopicDiff(language());
  const scope = diff.nodes.find((node) => node.titleAfter !== null && node.change === "context");
  return [
    item("review", {
      id: `topic:${summary.id}`,
      risk: "high",
      variant: "topic",
      changeSet: summary,
      objects: scope ? [{ kind: "topic", id: scope.id, title: scope.titleAfter }] : [],
      actions: ["apply", "dismiss"],
      at: "2026-11-21T21:30:00.000000Z"
    }),
    item("suggestion", { risk: "medium", at: "2026-11-20T05:00:00.000000Z" }),
    item("duplicate", { risk: "low", at: "2026-11-19T05:00:00.000000Z" })
  ];
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "inbox.list": () => page(items()),
    "inbox.counts": () => countsOf(items()),
    "changes.diff": () => proposal(),
    "inbox.act": { status: "done" },
    "inbox.resolved": () => resolvedToday(Date.now())
  },
  empty: {
    "inbox.list": page([]),
    "inbox.counts": countsOf([]),
    "changes.diff": null,
    "inbox.resolved": () => resolvedToday(Date.now())
  }
};

export function render() {
  return <InboxScreen t={t} active onNavigate={noop} onOpenConnections={noop} />;
}
