import { useEffect, useRef } from "react";

import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import {
  budgetSnapshot,
  changeSet,
  idleStatus,
  inboxCounts,
  runningStatus
} from "./activity-fixtures";
import { ActivityHost } from "./ActivityHost";

export const surface = "activity";

const t = screenTranslator();
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "gardener.status": runningStatus,
    "budget.snapshot": budgetSnapshot(),
    "inbox.counts": inboxCounts(3),
    "jobs.list": [{ status: "queued" }, { status: "queued" }, { status: "running" }],
    "changes.list": {
      // Three different changes at three different times, newest first, as the drawer lists them.
      items: [
        changeSet(1, { at: "2026-10-24T11:30:00.000Z" }),
        changeSet(2, {
          titleKey: "topics.changeSets.naming",
          titleParams: { topics: 3 },
          origin: "naming",
          at: "2026-10-24T09:10:00.000Z"
        }),
        changeSet(3, { titleParams: { items: 4 }, at: "2026-10-23T18:45:00.000Z" }),
        // A relation-link job whose discovery the input budget stopped and left two pairs undecided
        // (T189): the row says so under its time, the budget warning first.
        changeSet(4, {
          kind: "relation",
          titleKey: "changes.titles.relation.link",
          titleParams: {},
          origin: "link",
          jobId: "00000000-0000-4000-8000-0000000000a4",
          at: "2026-10-23T09:05:00.000Z",
          coverage: {
            judgedPairs: 7,
            candidatePairs: 9,
            budgetExhausted: true,
            undecidedPairs: 2
          }
        })
      ],
      nextCursor: null
    },
    "changes.undo": { status: "undone" },
    "knowledgeControls.update": null,
    "budget.continue": null
  },
  empty: {
    "gardener.status": idleStatus,
    "budget.snapshot": budgetSnapshot(),
    "inbox.counts": inboxCounts(0),
    // A settled library: only the daily housekeeping, queued for tomorrow, which nothing waits on.
    "jobs.list": [
      {
        status: "queued",
        attempts: 0,
        runAfter: new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString()
      }
    ],
    "changes.list": { items: [], nextCursor: null }
  }
};

/** The pill lives in the title bar and the drawer opens from it: the screen opens it, as a click would. */
function OpenActivity() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pill = host.current?.querySelector<HTMLButtonElement>("button[aria-expanded]");
    if (pill && pill.getAttribute("aria-expanded") === "false") pill.click();
  }, []);
  return (
    // The title bar's status slot is at most 420 px: the pill steps down its levels inside it, as in the shell.
    <div ref={host} className="ml-auto w-full max-w-[420px]">
      <ActivityHost t={t} onNavigate={noop} onOpenInbox={noop} />
    </div>
  );
}

export function render() {
  return <OpenActivity />;
}
