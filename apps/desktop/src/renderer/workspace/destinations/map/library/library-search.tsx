import { useId, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ArrowUpRight, ChevronLeft, EyeOff, FileText, FolderTree, Search, X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { Tooltip } from "../../../../components/ui/tooltip";
import { formatCount, pluralize } from "../../../../components/viz";
import { cn } from "../../../../lib/cn";
import { degradedNotice } from "../../../panels/search/search-model";
import { libraryConfig } from "./library-config";
import { SwitchRow } from "./library-filters";
import {
  placeOf,
  snippetAdds,
  type HitPlace,
  type LibraryModel,
  type SearchHit
} from "./library-model";
import { AreaSwatch, actionRow, rowCount, sectionTitle } from "./library-panel";

/** "10 resultados · 7 no desenho": the results found and the notes of them drawn, the header's and the chip's words. */
export function searchCountWords(t: Translator, results: number, drawn: number): string {
  return [
    pluralize(
      t,
      { one: "mapLibrary.search.countOne", other: "mapLibrary.search.countOther" },
      results
    ),
    pluralize(
      t,
      { one: "mapLibrary.search.drawnOne", other: "mapLibrary.search.drawnOther" },
      drawn
    )
  ].join(" · ");
}

const whyKey = {
  filtered: "mapLibrary.search.whyFiltered",
  hiddenArea: "mapLibrary.search.whyHiddenArea",
  noPlace: "mapLibrary.search.whyNoPlace",
  cut: "mapLibrary.search.whyCut"
} as const;

/** The rows of the results the arrows walk (every note, topic and source row). */
const hitRows = (list: HTMLElement) => [
  ...list.querySelectorAll<HTMLElement>("[data-library-hit]:not(:disabled)")
];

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
  onArrowDown,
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
  /** ↓: into the results' list; says whether it went (a list is there). */
  onArrowDown?: () => boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onEnter();
    } else if (event.key === "ArrowDown" && value !== "") {
      if (onArrowDown?.()) event.preventDefault();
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
 * ("10 resultados · 7 no desenho") with "Só os resultados", then the notes (title, ramo, a snippet
 * when it adds to the title, and for a note out of the picture why), the topics and the sources as
 * compact rows. The list is one tab stop: ↓ from the field enters it, ↑ and ↓ walk its rows, ↑ on the
 * first goes back to the field, Enter chooses, Esc clears the query. Pointing at a topic or a source
 * holds up its notes in the picture.
 */
export function SearchResults({
  t,
  model,
  colours,
  query,
  status,
  hits,
  drawn,
  hitPlace,
  degraded,
  only,
  onOnly,
  onChooseNote,
  onOpenNote,
  onPoint,
  onTopic,
  onOpenAddress,
  onRetry,
  onBack,
  onField,
  onClear
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  query: string;
  /** `loading` keeps the previous list on screen. */
  status: SearchStatus;
  hits: readonly SearchHit[];
  /** The notes found that the picture holds. */
  drawn: number;
  /** Where a note found stands in the picture (`hitPlace` over the filters on). */
  hitPlace: (node: number | null) => HitPlace;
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
  /** ↑ on the first row: back to the field. */
  onField: () => void;
  /** Esc in the list: the query clears (the focus goes back to the field). */
  onClear: () => void;
}) {
  const [shown, setShown] = useState<number>(libraryConfig.findPageRows);
  // The row that holds the list's one tab stop.
  const [current, setCurrent] = useState(0);
  const headingId = useId();
  const notes = hits.filter((hit) => hit.kind === "note");
  const topics = hits.filter((hit) => hit.kind === "topic");
  const sources = hits.filter((hit) => hit.kind === "source");
  const notice = degradedNotice(degraded);
  const point = (hit: SearchHit | null) => () => onPoint(hit);
  let order = 0;
  /** The roving tab stop's attributes of the next row. */
  const rove = () => {
    const at = order;
    order += 1;
    return {
      "data-library-row": at,
      tabIndex: at === current ? 0 : -1,
      onFocusCapture: () => setCurrent(at)
    };
  };
  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClear();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = hitRows(event.currentTarget);
    const at = rows.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && at === 0) {
      onField();
      return;
    }
    rows[
      Math.min(rows.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))
    ]?.focus();
  };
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
        <h3
          id={headingId}
          className="m-0 px-2 text-sm font-semibold text-foreground tabular-nums"
          data-library-results-count=""
        >
          {searchCountWords(t, hits.length, drawn)}
        </h3>
        <SwitchRow
          t={t}
          label={t("mapLibrary.search.only")}
          lead={null}
          help={t("mapLibrary.search.onlyHelp")}
          checked={only}
          name="only"
          onChange={onOnly}
        />
      </header>
      {notice ? (
        <p className="m-0 px-2 text-xs text-secondary-foreground [text-wrap:pretty]">
          {t(notice === "fts" ? "palette.results.degradedFts" : "palette.results.degradedAnn")}
        </p>
      ) : null}
      {status === "error" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm text-secondary-foreground"
        >
          <span>{t("mapLibrary.search.failed")}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("ui.retry")}
          </Button>
        </div>
      ) : hits.length === 0 && status === "ready" ? (
        <p className="m-0 px-2 text-sm text-secondary-foreground [overflow-wrap:anywhere]">
          {t("mapLibrary.search.none", { values: { query } })}
        </p>
      ) : (
        <div
          className="grid min-w-0 gap-3"
          data-library-results-list=""
          onMouseLeave={point(null)}
          onKeyDown={onListKey}
        >
          {notes.length > 0
            ? group(
                t("mapLibrary.search.groupNotes"),
                notes.slice(0, shown).map((hit) => {
                  const where = hitPlace(hit.node);
                  const area = hit.node === null ? null : placeOf(model, hit.node).area;
                  const outside = where !== "drawn";
                  return (
                    <li key={hit.address} className="min-w-0">
                      <button
                        type="button"
                        data-library-hit={hit.id}
                        data-library-hit-place={where}
                        {...rove()}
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
                          <span
                            className={cn(
                              "[overflow-wrap:break-word]",
                              outside && "text-secondary-foreground"
                            )}
                          >
                            {hit.title}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {[area?.title, outside ? t(whyKey[where]) : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {snippetAdds(hit.snippet, hit.title) ? (
                            <span className="line-clamp-2 text-xs leading-snug text-secondary-foreground [overflow-wrap:break-word]">
                              {hit.snippet}
                            </span>
                          ) : null}
                        </span>
                        {where === "drawn" ? null : hit.node === null ? (
                          <ArrowUpRight
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          />
                        ) : (
                          <EyeOff
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          />
                        )}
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
                topics.map((hit) => {
                  const roving = rove();
                  return (
                    <li key={hit.address} className="min-w-0">
                      <button
                        type="button"
                        data-library-hit={hit.id}
                        {...roving}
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
                        <span className="min-w-0 flex-1 [overflow-wrap:break-word]">
                          {hit.title}
                        </span>
                        <span className={rowCount}>{formatCount(t.locale, hit.notes.length)}</span>
                      </button>
                    </li>
                  );
                })
              )
            : null}
          {sources.length > 0
            ? group(
                t("mapLibrary.search.groupSources"),
                sources.map((hit) => {
                  const roving = rove();
                  return (
                    <li key={hit.address} className="flex min-w-0 items-center gap-1">
                      <button
                        type="button"
                        data-library-hit={hit.id}
                        {...roving}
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
                        <span className="min-w-0 flex-1 [overflow-wrap:break-word]">
                          {hit.title}
                        </span>
                        {hit.notes.length > 0 ? (
                          <span className={rowCount}>
                            {formatCount(t.locale, hit.notes.length)}
                          </span>
                        ) : null}
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      </button>
                    </li>
                  );
                })
              )
            : null}
        </div>
      )}
    </section>
  );
}
