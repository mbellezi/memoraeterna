import { createElement, useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { LibraryRow } from "../../../../shared/ipc-library";
import { subscribeAppEvent } from "../../../lib/app-events";
import { cn } from "../../../lib/cn";
import { Skeleton } from "../../../components/ui/skeleton";
import { kindIcon } from "./KindChip";
import { SectionLabel } from "./page-parts";

/** One source added today or yesterday, with what its processing is doing now. */
export interface RecentImport {
  id: string;
  title: string;
  kind: SourceItemType;
  addedAt: string;
  status: "generating" | "done" | "failed" | "waiting";
  /** While generating: the notes so far and about how many there will be. */
  soFar?: number;
  estimate?: number | null;
  noteCount: number;
}

const shown = 5;

const startOfYesterday = (now: Date) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();

function statusOf(row: LibraryRow): RecentImport["status"] {
  if (row.status === "processing") return "generating";
  if (row.status === "failed") return "failed";
  if (row.status === "needsYou") return "waiting";
  return "done";
}

/** The rows of "Adicionadas hoje e ontem" from the library's newest sources and their progress. */
export async function readRecentImports(now: Date): Promise<RecentImport[]> {
  const page = await window.app.library.rows({ sort: "added", dir: "desc", limit: 10 });
  const since = startOfYesterday(now);
  const rows = page.rows.filter((row) => Date.parse(row.addedAt) >= since).slice(0, shown);
  return Promise.all(
    rows.map(async (row): Promise<RecentImport> => {
      const base: RecentImport = {
        id: row.id,
        title: row.title,
        kind: row.type,
        addedAt: row.addedAt,
        status: statusOf(row),
        noteCount: row.noteCount
      };
      if (base.status !== "generating") return base;
      const progress = await window.app.library
        .sourceProgress({ sourceId: row.id })
        .catch(() => null);
      return progress
        ? { ...base, soFar: progress.steps.notes.soFar, estimate: progress.steps.notes.estimate }
        : base;
    })
  );
}

/**
 * The recent imports, read when the start page shows and again when a job moves or a source
 * changes (never on a timer). Null while the first read is out; empty when there is none or the
 * read failed (the section then stays away).
 */
export function useRecentImports(active: boolean): RecentImport[] | null {
  const [recents, setRecents] = useState<RecentImport[] | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: number | null = null;
    const load = () => {
      void readRecentImports(new Date())
        .then((rows) => live && setRecents(rows))
        .catch(() => live && setRecents([]));
    };
    const later = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(load, 800);
    };
    load();
    const stopJobs = subscribeAppEvent(true, () => window.app, "job.progress", later);
    const stopObjects = subscribeAppEvent(true, () => window.app, "object.changed", later);
    return () => {
      live = false;
      if (timer !== null) window.clearTimeout(timer);
      stopJobs();
      stopObjects();
    };
  }, [active]);
  return recents;
}

function timeOf(t: Translator, addedAt: string, now: Date): string {
  const at = new Date(addedAt);
  if (now.getTime() - at.getTime() < 2 * 60_000) return t("import.flow.recentNow");
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at.getTime() < today) return t("import.flow.recentYesterday");
  return new Intl.DateTimeFormat(t.locale, { hour: "2-digit", minute: "2-digit" }).format(at);
}

function statusText(t: Translator, item: RecentImport): string {
  if (item.status === "generating")
    return item.soFar !== undefined && item.estimate
      ? t("import.flow.recentGenerating", { values: { done: item.soFar, total: item.estimate } })
      : t("import.flow.recentGeneratingNoCount");
  if (item.status === "failed") return t("import.flow.recentFailed");
  if (item.status === "waiting") return t("import.flow.recentWaiting");
  return t(item.noteCount === 1 ? "import.flow.recentNotesOne" : "import.flow.recentNotes", {
    values: { count: item.noteCount }
  });
}

/**
 * "Adicionadas hoje e ontem" (frame 1b, adjustment 9): at most five sources added since yesterday,
 * each with its kind, what its processing is doing ("gerando notas · 3 de 13", "19 notas") and
 * when it came in; a row opens its source. Nothing shows when there is none.
 */
export function RecentImports({
  t,
  recents,
  onOpen,
  now = new Date()
}: {
  t: Translator;
  recents: readonly RecentImport[] | null;
  onOpen?: (sourceId: string) => void;
  now?: Date;
}) {
  if (recents === null)
    return (
      <div className="grid gap-2.5" aria-hidden="true">
        <Skeleton className="h-3 w-40" />
        <div className="grid border-t border-border">
          {[0.5, 0.65, 0.45].map((width, index) => (
            <div key={index} className="flex items-center gap-3 border-b border-border py-3">
              <Skeleton className="size-4" />
              <Skeleton className="h-3" style={{ width: `${width * 100}%` }} />
              <Skeleton className="ml-auto h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  if (recents.length === 0) return null;
  return (
    <section aria-labelledby="start-recents" className="grid gap-2.5">
      <SectionLabel id="start-recents">{t("import.flow.recentTitle")}</SectionLabel>
      <ul className="m-0 grid list-none border-t border-border p-0">
        {recents.slice(0, shown).map((item) => {
          const running = item.status === "generating";
          return (
            <li key={item.id} className="border-b border-border">
              <button
                type="button"
                disabled={!onOpen}
                onClick={() => onOpen?.(item.id)}
                className={cn(
                  "grid w-full min-w-0 grid-cols-[1.25rem_minmax(0,1fr)_auto_3.5rem] items-center gap-x-3 px-2 py-2.5 text-left",
                  "hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:hover:bg-transparent"
                )}
              >
                <span className="flex text-secondary-foreground [&>svg]:size-4">
                  {running ? (
                    <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
                  ) : (
                    createElement(kindIcon(item.kind), { "aria-hidden": true })
                  )}
                </span>
                <span className="min-w-0 truncate text-sm text-foreground">
                  {item.title}
                  <span className="text-xs text-secondary-foreground">
                    {" · "}
                    {t(`import.sourceTypes.${item.kind}` as MessageKey)}
                  </span>
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-xs tabular-nums",
                    item.status === "failed" || item.status === "waiting"
                      ? "text-foreground"
                      : "text-secondary-foreground"
                  )}
                  {...(running ? { "aria-live": "polite" as const } : {})}
                >
                  {statusText(t, item)}
                </span>
                <span className="whitespace-nowrap text-right text-xs tabular-nums text-secondary-foreground">
                  {timeOf(t, item.addedAt, now)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
