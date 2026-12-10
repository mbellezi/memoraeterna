import { useId, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ArrowUpRight, ChevronLeft, FileText, FolderTree, Search, X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { Switch } from "../../../../components/ui/toggle-switch";
import { Tooltip } from "../../../../components/ui/tooltip";
import { formatCount } from "../../../../components/viz";
import { cn } from "../../../../lib/cn";
import { degradedNotice } from "../../../panels/search/search-model";
import { libraryConfig } from "./library-config";
import { placeOf, type LibraryModel, type SearchHit } from "./library-model";
import { AreaSwatch, actionRow, sectionTitle } from "./library-panel";

/**
 * The panel's search (F7, the owner's request of 2026-12-10): the app's own engine
 * (`search.omni`, full mode, notes, topics and sources), its results in the panel, best first, and
 * in the picture the notes they hold at full strength while the rest recedes exactly as around a
 * chosen note ("Só os resultados" turns that into a filter).
 */

/** The field: always on top of the panel; `/` and ⌘F come here, Esc or "×" clears it. */
export function SearchField({
  t,
  value,
  busy,
  onChange,
  onClear,
  onEnter,
  inputRef
}: {
  t: Translator;
  value: string;
  /** A query is on its way: a quiet mark in the field. */
  busy: boolean;
  onChange: (value: string) => void;
  onClear: () => void;
  /** Enter: the first note of the results. */
  onEnter: () => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onEnter();
    } else if (event.key === "Escape" && value !== "") {
      // The query goes first; the lens's own Esc waits for the next one.
      event.preventDefault();
      event.stopPropagation();
      onClear();
    }
  };
  return (
    <div className="relative min-w-0" data-library-search="">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={inputRef}
        type="search"
        aria-label={t("mapLibrary.search.label")}
        aria-keyshortcuts="/"
        aria-busy={busy}
        placeholder={t("mapLibrary.search.placeholder")}
        className="pl-8 pr-9 [&::-webkit-search-cancel-button]:hidden"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {busy ? (
          <span
            aria-hidden="true"
            data-library-search-busy=""
            className="size-3 animate-spin rounded-full border-2 border-border-strong border-t-accent motion-reduce:animate-none"
          />
        ) : null}
        {value === "" ? (
          <Kbd aria-hidden="true" className="pointer-events-none mr-0.5">
            /
          </Kbd>
        ) : (
          <Tooltip label={t("mapLibrary.search.clear")}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={t("mapLibrary.search.clear")}
              data-library-search-clear=""
              onClick={onClear}
            >
              <X aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
      </span>
    </div>
  );
}

export type SearchStatus = "loading" | "ready" | "error";

/**
 * The results, in the panel's body while a query is active: a back line to the filters, the count
 * with "Só os resultados", then the notes (title, ramo, the snippet), the topics and the sources as
 * compact rows. Pointing at a topic or a source holds up its notes in the picture.
 */
export function SearchResults({
  t,
  model,
  colours,
  query,
  status,
  hits,
  degraded,
  only,
  onOnly,
  onChooseNote,
  onOpenNote,
  onPoint,
  onTopic,
  onOpenAddress,
  onRetry,
  onBack
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  query: string;
  /** `loading` keeps the previous list on screen. */
  status: SearchStatus;
  hits: readonly SearchHit[];
  degraded: readonly ("ann" | "fts")[];
  only: boolean;
  onOnly: (only: boolean) => void;
  onChooseNote: (node: number) => void;
  /** A note out of the picture opens. */
  onOpenNote: (id: string) => void;
  /** A topic's or a source's row pointed at (its notes held up), or left. */
  onPoint: (hit: SearchHit | null) => void;
  /** A topic's row pressed: its ramo in focus. */
  onTopic: (hit: SearchHit) => void;
  onOpenAddress: ((address: string) => void) | undefined;
  onRetry: () => void;
  onBack: () => void;
}) {
  const [shown, setShown] = useState<number>(libraryConfig.findPageRows);
  const headingId = useId();
  const notes = hits.filter((hit) => hit.kind === "note");
  const topics = hits.filter((hit) => hit.kind === "topic");
  const sources = hits.filter((hit) => hit.kind === "source");
  const notice = degradedNotice(degraded);
  const point = (hit: SearchHit | null) => () => onPoint(hit);
  const group = (title: string, children: ReactNode) => (
    <section className="grid min-w-0 gap-0.5">
      <h4 className={cn(sectionTitle, "px-2")}>{title}</h4>
      <ul aria-label={title} className="m-0 grid min-w-0 list-none gap-0.5 p-0">
        {children}
      </ul>
    </section>
  );
  return (
    <section
      aria-labelledby={headingId}
      className="grid min-w-0 content-start gap-3"
      data-library-results={status}
    >
      <div className="-ml-2 flex min-w-0">
        <Button variant="ghost" size="sm" data-library-results-back="" onClick={onBack}>
          <ChevronLeft aria-hidden="true" />
          {t("mapLibrary.search.backToFilters")}
        </Button>
      </div>
      <header className="grid min-w-0 gap-1">
        <h3 id={headingId} className="m-0 text-sm font-semibold text-foreground">
          {t("mapLibrary.search.results")}
          <span className="font-normal tabular-nums text-muted-foreground">
            {` · ${formatCount(t.locale, hits.length)}`}
          </span>
        </h3>
        <div className="flex min-h-8 min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 text-sm text-foreground">
            {t("mapLibrary.search.only")}
          </span>
          <Tooltip label={t("mapLibrary.search.onlyHelp")} tone="raised" side="left">
            <Switch
              data-library-only=""
              checked={only}
              onCheckedChange={onOnly}
              label={t("mapLibrary.search.only")}
              onLabel={t("settingsShell.row.valueOn")}
              offLabel={t("settingsShell.row.valueOff")}
              className="text-xs text-secondary-foreground"
            />
          </Tooltip>
        </div>
      </header>
      {notice ? (
        <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
          {t(notice === "fts" ? "palette.results.degradedFts" : "palette.results.degradedAnn")}
        </p>
      ) : null}
      {status === "error" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary-foreground"
        >
          <span>{t("mapLibrary.search.failed")}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("ui.retry")}
          </Button>
        </div>
      ) : hits.length === 0 && status === "ready" ? (
        <p className="m-0 text-sm text-secondary-foreground [overflow-wrap:anywhere]">
          {t("mapLibrary.search.none", { values: { query } })}
        </p>
      ) : (
        <div className="grid min-w-0 gap-3" onMouseLeave={point(null)}>
          {notes.length > 0
            ? group(
                t("mapLibrary.search.groupNotes"),
                notes.slice(0, shown).map((hit) => {
                  const area = hit.node === null ? null : placeOf(model, hit.node).area;
                  return (
                    <li key={hit.address} className="min-w-0">
                      <button
                        type="button"
                        data-library-hit={hit.id}
                        className={cn(actionRow, "items-start")}
                        onMouseEnter={point(null)}
                        onClick={() =>
                          hit.node === null ? onOpenNote(hit.id) : onChooseNote(hit.node)
                        }
                      >
                        <span className="mt-1.5 flex w-2.5 shrink-0">
                          {area ? (
                            <AreaSwatch colour={colours[area.index]} hue={area.hue} size="sm" />
                          ) : null}
                        </span>
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="[overflow-wrap:break-word]">{hit.title}</span>
                          {hit.node === null ? (
                            <span className="text-xs text-muted-foreground">
                              {t("mapLibrary.search.outside")}
                            </span>
                          ) : area ? (
                            <span className="text-xs text-muted-foreground">{area.title}</span>
                          ) : null}
                          {hit.snippet ? (
                            <span className="line-clamp-2 text-xs leading-snug text-secondary-foreground [overflow-wrap:break-word]">
                              {hit.snippet}
                            </span>
                          ) : null}
                        </span>
                        {hit.node === null ? (
                          <ArrowUpRight
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          />
                        ) : null}
                      </button>
                    </li>
                  );
                })
              )
            : null}
          {notes.length > shown ? (
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShown((value) => value + libraryConfig.findPageRows)}
              >
                {t("mapLibrary.presets.more", {
                  values: {
                    count: formatCount(
                      t.locale,
                      Math.min(libraryConfig.findPageRows, notes.length - shown)
                    )
                  }
                })}
              </Button>
            </div>
          ) : null}
          {topics.length > 0
            ? group(
                t("mapLibrary.search.groupTopics"),
                topics.map((hit) => (
                  <li key={hit.address} className="min-w-0">
                    <button
                      type="button"
                      data-library-hit={hit.id}
                      className={actionRow}
                      onMouseEnter={point(hit)}
                      onFocus={point(hit)}
                      onBlur={point(null)}
                      onClick={() => onTopic(hit)}
                    >
                      <FolderTree
                        aria-hidden="true"
                        className="size-4 shrink-0 text-secondary-foreground"
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:break-word]">{hit.title}</span>
                      <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">
                        {formatCount(t.locale, hit.notes.length)}
                      </span>
                    </button>
                  </li>
                ))
              )
            : null}
          {sources.length > 0
            ? group(
                t("mapLibrary.search.groupSources"),
                sources.map((hit) => (
                  <li key={hit.address} className="flex min-w-0 items-center gap-1">
                    <button
                      type="button"
                      data-library-hit={hit.id}
                      className={cn(actionRow, "flex-1")}
                      onMouseEnter={point(hit)}
                      onFocus={point(hit)}
                      onBlur={point(null)}
                      onClick={() => onOpenAddress?.(hit.address)}
                      disabled={!onOpenAddress}
                    >
                      <FileText
                        aria-hidden="true"
                        className="size-4 shrink-0 text-secondary-foreground"
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:break-word]">{hit.title}</span>
                      {hit.notes.length > 0 ? (
                        <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">
                          {formatCount(t.locale, hit.notes.length)}
                        </span>
                      ) : null}
                      <ArrowUpRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                ))
              )
            : null}
        </div>
      )}
    </section>
  );
}
