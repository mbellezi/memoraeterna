import { useId, useState, type ReactNode } from "react";
import { ChevronLeft, RotateCcw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { LivingDisplay, LivingFilter } from "../../../../components/graph/living/types";
import { LineSample } from "../../../../components/graph/LineSamples";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Slider } from "../../../../components/ui/slider";
import { Switch } from "../../../../components/ui/toggle-switch";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { Tooltip } from "../../../../components/ui/tooltip";
import {
  formatCount,
  kindOrder,
  kindWord,
  pluralize,
  sentenceCase,
  type RelationKind
} from "../../../../components/viz";
import { cn } from "../../../../lib/cn";
import { suggestionWords } from "../../../../lib/connection-words";
import {
  libraryConfig,
  libraryDisplayDefaults,
  libraryDisplaySliders,
  type LibraryDisplaySlider
} from "./library-config";
import { countLine, placeOf, type LibraryModel } from "./library-model";
import { AreaSwatch, KindGlyph, actionRow, rowCount, sectionTitle } from "./library-panel";

/**
 * The panel's filters (F7, the owner's request of 2026-12-10, "filtros inteligentes como no
 * Obsidian"): "Atalhos", one click each (a highlight in the picture and a list in the panel);
 * "Conexões" (the kinds, the suggestions, only the links between ramos); "Notas" (the least
 * connections, the notes with none); and "Exibição", how the picture is drawn.
 */

export type PresetKind = "bridges" | "hubs" | "orphans" | "suggested" | "recent";
export const presetKinds: readonly PresetKind[] = [
  "bridges",
  "hubs",
  "orphans",
  "suggested",
  "recent"
];

const presetName: Readonly<Record<PresetKind, MessageKey>> = {
  bridges: "mapLibrary.presets.bridges",
  hubs: "mapLibrary.presets.hubs",
  orphans: "mapLibrary.presets.orphans",
  suggested: "mapLibrary.presets.suggested",
  recent: "mapLibrary.presets.recent"
};
const presetNone: Readonly<Record<PresetKind, MessageKey>> = {
  bridges: "mapLibrary.presets.noneBridges",
  hubs: "mapLibrary.presets.noneHubs",
  orphans: "mapLibrary.presets.noneOrphans",
  suggested: "mapLibrary.presets.noneSuggested",
  recent: "mapLibrary.presets.noneRecent"
};

export const presetLabel = (t: Translator, kind: PresetKind): string => t(presetName[kind]);

/** One note of a preset's list: its words beneath the title ("liga 3 ramos", "12 conexões", a date). */
export interface PresetEntry {
  node: number;
  meta: string | null;
}

/** The note filters the person set, as the panel shows and changes them. */
export interface FilterState {
  /** The relation kinds drawn; null draws every kind. */
  kinds: ReadonlySet<RelationKind> | null;
  suggested: boolean;
  crossAreas: boolean;
  orphans: boolean;
  minConnections: number;
}

export const restingFilters: FilterState = {
  kinds: null,
  suggested: true,
  crossAreas: false,
  orphans: true,
  minConnections: 0
};

/** One row of a group: its mark, its words and count, and a real switch at the right. */
export function FilterSwitch({
  label,
  count,
  lead,
  checked,
  onLabel,
  offLabel,
  name,
  onChange
}: {
  label: string;
  count?: string;
  lead: ReactNode;
  checked: boolean;
  onLabel: string;
  offLabel: string;
  name: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-2 pl-2">
      <span
        aria-hidden="true"
        className="inline-flex w-4 shrink-0 justify-center text-secondary-foreground"
      >
        {lead}
      </span>
      <span className="min-w-0 flex-1 text-sm text-foreground">
        {label}
        {count !== undefined ? (
          <span className="pl-1.5 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
            {count}
          </span>
        ) : null}
      </span>
      <Switch
        data-library-filter={name}
        checked={checked}
        onCheckedChange={onChange}
        label={label}
        onLabel={onLabel}
        offLabel={offLabel}
        className="text-xs text-secondary-foreground"
      />
    </div>
  );
}

/** A quiet sub-heading inside "Filtros". */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-0.5">
      <h4 className={cn(sectionTitle, "font-medium text-muted-foreground")}>{title}</h4>
      {children}
    </section>
  );
}

const ringMark = (
  <svg width="12" height="12" viewBox="0 0 12 12" focusable="false">
    <circle cx="6" cy="6" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);
const bridgeMark = (
  <svg width="16" height="10" viewBox="0 0 16 10" focusable="false">
    <circle cx="2.5" cy="5" r="2" fill="currentColor" />
    <circle cx="13.5" cy="5" r="2" fill="currentColor" />
    <path d="M4.5 5 H11.5" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

/**
 * "Filtros": its header says how many are on and clears them all; "Atalhos" (one at a time, each a
 * highlight and a list); "Conexões" and "Notas". Every row in the legend's style.
 */
export function FiltersSection({
  t,
  model,
  presetCounts,
  preset,
  onPreset,
  onShowList,
  filter,
  onFilter,
  minMax,
  active,
  onClearAll
}: {
  t: Translator;
  model: LibraryModel;
  /** Each preset's notes; null hides it (no dates in the read for "Novas"). */
  presetCounts: Readonly<Record<PresetKind, number | null>>;
  preset: PresetKind | null;
  onPreset: (kind: PresetKind | null) => void;
  onShowList: () => void;
  filter: FilterState;
  onFilter: (filter: FilterState) => void;
  /** The slider's top: the most connections a note has drawn, bounded. */
  minMax: number;
  /** How many filters are on. */
  active: number;
  onClearAll: () => void;
}) {
  const present = kindOrder.filter((kind) => model.counts.kinds.has(kind));
  const kindOn = (kind: RelationKind) => filter.kinds === null || filter.kinds.has(kind);
  const toggleKind = (kind: RelationKind) => {
    const next = new Set(filter.kinds ?? present);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    onFilter({ ...filter, kinds: present.every((each) => next.has(each)) ? null : next });
  };
  const sliderId = useId();
  const title = t("mapLibrary.filters.section");
  const on = t("settingsShell.row.valueOn");
  const off = t("settingsShell.row.valueOff");
  const { suggestions, orphans } = model.counts;
  return (
    <section className="grid min-w-0 gap-3" aria-label={title} data-library-filters="">
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2">
        <h3 className={sectionTitle}>{title}</h3>
        {active > 0 ? (
          <>
            <span className="text-xs tabular-nums text-muted-foreground" data-library-active="">
              {pluralize(
                t,
                { one: "mapLibrary.filters.activeOne", other: "mapLibrary.filters.activeOther" },
                active
              )}
            </span>
            <button
              type="button"
              data-library-clear-filters=""
              onClick={onClearAll}
              className="focus-ring ml-auto rounded-sm text-xs font-semibold text-accent hover:underline"
            >
              {t("mapLibrary.filters.clearAll")}
            </button>
          </>
        ) : null}
      </div>
      <Group title={t("mapLibrary.presets.title")}>
        <div
          role="group"
          aria-label={t("mapLibrary.presets.title")}
          className="flex min-w-0 flex-wrap gap-1.5 pt-0.5"
        >
          {presetKinds.map((kind) => {
            const count = presetCounts[kind];
            if (count === null) return null;
            return (
              <Button
                key={kind}
                variant="chip"
                size="sm"
                aria-pressed={preset === kind}
                data-library-preset={kind}
                onClick={() => onPreset(preset === kind ? null : kind)}
              >
                {presetLabel(t, kind)}
                {kind === "hubs" ? null : (
                  <span className="tabular-nums font-normal text-muted-foreground">
                    {formatCount(t.locale, count)}
                  </span>
                )}
              </Button>
            );
          })}
        </div>
        {preset !== null ? (
          <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 pt-1 text-xs text-secondary-foreground">
            <span>{presetLabel(t, preset)}</span>
            <button
              type="button"
              data-library-preset-list=""
              onClick={onShowList}
              className="focus-ring rounded-sm font-semibold text-accent hover:underline"
            >
              {t("mapLibrary.presets.showList")}
            </button>
          </p>
        ) : null}
      </Group>
      {present.length > 0 || suggestions > 0 ? (
        <Group title={t("mapLibrary.filters.title")}>
          <ul
            role="group"
            aria-label={t("mapLibrary.filters.kinds")}
            className="m-0 grid min-w-0 list-none gap-0.5 p-0"
          >
            {present.map((kind) => {
              const count = model.counts.kinds.get(kind) ?? 0;
              const shown = kindOn(kind);
              return (
                <li key={kind} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={shown}
                    data-library-kind={kind}
                    className={cn(actionRow, !shown && "text-muted-foreground")}
                    onClick={() => toggleKind(kind)}
                  >
                    <KindGlyph stance={kind} muted={!shown} />
                    <span className="min-w-0 flex-1">
                      {sentenceCase(kindWord(t, kind, count), t.locale)}
                    </span>
                    <span className={rowCount}>{formatCount(t.locale, count)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {suggestions > 0 ? (
            <FilterSwitch
              label={t("mapLibrary.filters.suggestions")}
              count={formatCount(t.locale, suggestions)}
              lead={<LineSample suggested />}
              checked={filter.suggested}
              onLabel={t("mapLibrary.filters.suggestionsOn")}
              offLabel={t("mapLibrary.filters.suggestionsOff")}
              name="suggested"
              onChange={(next) => onFilter({ ...filter, suggested: next })}
            />
          ) : null}
          <FilterSwitch
            label={t("mapLibrary.filters.crossAreas")}
            lead={bridgeMark}
            checked={filter.crossAreas}
            onLabel={on}
            offLabel={off}
            name="crossAreas"
            onChange={(next) => onFilter({ ...filter, crossAreas: next })}
          />
        </Group>
      ) : null}
      <Group title={t("mapLibrary.filters.notes")}>
        <div className="grid min-w-0 gap-0.5 pl-2">
          <label htmlFor={sliderId} className="text-sm text-foreground">
            {t("mapLibrary.filters.minConnections")}
          </label>
          <Tooltip label={t("mapLibrary.filters.minConnectionsHelp")} side="left" tone="raised">
            <Slider
              id={sliderId}
              data-library-min-connections=""
              min={0}
              max={minMax}
              step={1}
              value={Math.min(filter.minConnections, minMax)}
              format={(value) =>
                value === 0 ? t("mapLibrary.filters.minAll") : formatCount(t.locale, value)
              }
              className="w-full"
              onValueChange={(value) => onFilter({ ...filter, minConnections: value })}
            />
          </Tooltip>
        </div>
        {orphans > 0 ? (
          <FilterSwitch
            label={t("mapLibrary.filters.orphans")}
            count={formatCount(t.locale, orphans)}
            lead={ringMark}
            checked={filter.orphans}
            onLabel={t("mapLibrary.filters.orphansOn")}
            offLabel={t("mapLibrary.filters.orphansOff")}
            name="orphans"
            onChange={(next) => onFilter({ ...filter, orphans: next })}
          />
        ) : null}
      </Group>
    </section>
  );
}

/** A preset's list, by its kind: the notes in order and the words beneath each title. */
export function presetEntries(
  t: Translator,
  model: LibraryModel,
  kind: PresetKind,
  lists: {
    bridges: readonly { node: number; areas: number }[];
    hubs: readonly { node: number; value: number }[];
    orphans: readonly number[];
    suggested: readonly { node: number; value: number }[];
    recent: readonly { node: number; value: number }[];
  }
): PresetEntry[] {
  switch (kind) {
    case "bridges":
      // A bridge says how many ramos it joins: its own (when it has one) and the others it reaches.
      return lists.bridges.map((row) => ({
        node: row.node,
        meta: pluralize(
          t,
          { one: "mapLibrary.presets.reachOne", other: "mapLibrary.presets.reachOther" },
          row.areas + (placeOf(model, row.node).area.topicId === null ? 0 : 1)
        )
      }));
    case "hubs":
      return lists.hubs.map((row) => ({ node: row.node, meta: countLine(t, row.value, 0) }));
    case "orphans":
      return lists.orphans.map((node) => ({ node, meta: null }));
    case "suggested":
      return lists.suggested.map((row) => ({
        node: row.node,
        meta: suggestionWords(t, row.value)
      }));
    case "recent": {
      const date = new Intl.DateTimeFormat(t.locale, { day: "numeric", month: "short" });
      return lists.recent.map((row) => ({ node: row.node, meta: date.format(row.value) }));
    }
  }
}

/**
 * The list of the preset that is on, in the panel's body: "Voltar aos filtros", its title and count,
 * one line on what it holds (the period for "Novas"), its notes a page at a time (a press chooses
 * one, the camera flies to it). The notes with no connection stand under their ramo's name.
 */
export function PresetList({
  t,
  model,
  colours,
  kind,
  entries,
  days,
  onDays,
  onChoose,
  onBack
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  kind: PresetKind;
  entries: readonly PresetEntry[];
  /** "Novas": the period in days. */
  days: number;
  onDays: (days: number) => void;
  onChoose: (node: number) => void;
  onBack: () => void;
}) {
  const [shown, setShown] = useState<number>(libraryConfig.findPageRows);
  const headingId = useId();
  const total = entries.length;
  const more = Math.min(libraryConfig.findPageRows, total - shown);
  const title = presetLabel(t, kind);
  const help =
    kind === "hubs"
      ? t("mapLibrary.presets.hubsHelp", { values: { count: libraryConfig.hubCount } })
      : kind === "recent"
        ? t("mapLibrary.presets.recentHelp", { values: { days } })
        : t(
            kind === "bridges"
              ? "mapLibrary.presets.bridgesHelp"
              : kind === "orphans"
                ? "mapLibrary.presets.orphansHelp"
                : "mapLibrary.presets.suggestedHelp"
          );
  const noteRow = (entry: PresetEntry) => {
    const area = placeOf(model, entry.node).area;
    const note = model.data.nodes[entry.node]!;
    return (
      <li key={note.id} className="min-w-0">
        <button
          type="button"
          data-library-preset-note={note.id}
          className={cn(actionRow, "items-start")}
          onClick={() => onChoose(entry.node)}
        >
          <span className="mt-1.5 flex shrink-0">
            <AreaSwatch colour={colours[area.index]} hue={area.hue} size="sm" />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="[overflow-wrap:break-word]">{note.label}</span>
            {entry.meta ? (
              <span className="text-xs tabular-nums text-muted-foreground">{entry.meta}</span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };
  // The notes with no connection, under their ramo's name (the list is in the key's order).
  const byArea = () => {
    const groups: { area: number; entries: PresetEntry[] }[] = [];
    for (const entry of entries.slice(0, shown)) {
      const area = placeOf(model, entry.node).area.index;
      const last = groups.at(-1);
      if (last?.area === area) last.entries.push(entry);
      else groups.push({ area, entries: [entry] });
    }
    return groups;
  };
  return (
    <section
      aria-labelledby={headingId}
      className="grid min-w-0 content-start gap-3"
      data-library-preset-view={kind}
    >
      <div className="-ml-2 flex min-w-0">
        <Button variant="ghost" size="sm" data-library-preset-back="" onClick={onBack}>
          <ChevronLeft aria-hidden="true" />
          {t("mapLibrary.search.backToFilters")}
        </Button>
      </div>
      <header className="grid min-w-0 gap-1">
        <h3 id={headingId} className="m-0 text-sm font-semibold text-foreground">
          {title}
          <span className="font-normal tabular-nums text-muted-foreground">
            {` · ${formatCount(t.locale, total)}`}
          </span>
        </h3>
        <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">{help}</p>
        {kind === "recent" ? (
          <ToggleGroup
            label={t("mapLibrary.presets.period")}
            value={String(days)}
            onValueChange={(value) => onDays(Number(value))}
            className="mt-1"
          >
            {libraryConfig.recentDays.map((each) => (
              <ToggleGroupItem key={each} value={String(each)} className="tabular-nums">
                {pluralize(
                  t,
                  { one: "mapLibrary.presets.daysOne", other: "mapLibrary.presets.daysOther" },
                  each
                )}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
      </header>
      {total === 0 ? (
        <p className="m-0 text-sm text-secondary-foreground">{t(presetNone[kind])}</p>
      ) : kind === "orphans" ? (
        <div className="grid min-w-0 gap-3">
          {byArea().map((group) => {
            const area = model.areas[group.area]!;
            return (
              <section key={area.topicId ?? "no-place"} className="grid min-w-0 gap-0.5">
                <h4 className={cn(sectionTitle, "flex items-center gap-2 px-2")}>
                  <AreaSwatch colour={colours[area.index]} hue={area.hue} size="sm" />
                  {area.title}
                </h4>
                <ul aria-label={area.title} className="m-0 grid min-w-0 list-none gap-0.5 p-0">
                  {group.entries.map(noteRow)}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <ul aria-label={title} className="m-0 grid min-w-0 list-none gap-0.5 p-0">
          {entries.slice(0, shown).map(noteRow)}
        </ul>
      )}
      {more > 0 ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            data-library-preset-more=""
            onClick={() => setShown((value) => value + libraryConfig.findPageRows)}
          >
            {t("mapLibrary.presets.more", { values: { count: formatCount(t.locale, more) } })}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

const displayKeys: Readonly<Record<LibraryDisplaySlider, { label: MessageKey; help: MessageKey }>> =
  {
    names: { label: "mapLibrary.display.names", help: "mapLibrary.display.namesHelp" },
    noteSize: { label: "mapLibrary.display.noteSize", help: "mapLibrary.display.noteSizeHelp" },
    relationStrength: {
      label: "mapLibrary.display.relationStrength",
      help: "mapLibrary.display.relationStrengthHelp"
    }
  };
const displaySliders: readonly LibraryDisplaySlider[] = ["names", "noteSize", "relationStrength"];

/**
 * "Exibição": how the picture is drawn (names, the notes' size, the lines' strength, the arrows),
 * each slider saying "padrão" at its default, else a share of it; "Restaurar padrão". Folded.
 */
export function DisplayGroup({
  t,
  display,
  onDisplay
}: {
  t: Translator;
  display: LivingDisplay;
  onDisplay: (display: LivingDisplay) => void;
}) {
  const prefix = useId();
  const percent = new Intl.NumberFormat(t.locale, { style: "percent", maximumFractionDigits: 0 });
  const atDefaults =
    displaySliders.every((name) => display[name] === libraryDisplayDefaults[name]) &&
    display.arrows === libraryDisplayDefaults.arrows;
  return (
    <Disclosure summary={t("mapLibrary.display.title")} data-library-display="">
      {displaySliders.map((name) => {
        const range = libraryDisplaySliders[name];
        const id = `${prefix}-${name}`;
        const format = (value: number) =>
          value === libraryDisplayDefaults[name]
            ? t("mapLibrary.physics.default")
            : percent.format(value / libraryDisplayDefaults[name]);
        return (
          <div key={name} className="grid min-w-0 gap-0.5">
            <label htmlFor={id} className="text-xs font-medium text-foreground">
              {t(displayKeys[name].label)}
            </label>
            <Tooltip label={t(displayKeys[name].help)} side="left" tone="raised">
              <Slider
                id={id}
                data-library-display-slider={name}
                min={range.min}
                max={range.max}
                step={range.step}
                value={display[name]}
                format={format}
                className="w-full"
                onValueChange={(value) => onDisplay({ ...display, [name]: value })}
              />
            </Tooltip>
          </div>
        );
      })}
      <div className="-ml-2">
        <FilterSwitch
          label={t("mapLibrary.display.arrows")}
          lead={<LineSample suggested={false} arrow />}
          checked={display.arrows}
          onLabel={t("settingsShell.row.valueOn")}
          offLabel={t("settingsShell.row.valueOff")}
          name="arrows"
          onChange={(arrows) => onDisplay({ ...display, arrows })}
        />
      </div>
      <div className="flex min-w-0 flex-wrap gap-2 pt-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={atDefaults}
          data-library-display-reset=""
          onClick={() => onDisplay(libraryDisplayDefaults)}
        >
          <RotateCcw aria-hidden="true" />
          {t("mapLibrary.physics.reset")}
        </Button>
      </div>
    </Disclosure>
  );
}

/** The filters a person turned on, counted as the header says them. */
export function activeFilterCount(
  filter: FilterState,
  hiddenAreas: number,
  preset: PresetKind | null
): number {
  return (
    (filter.kinds !== null ? 1 : 0) +
    (filter.suggested ? 0 : 1) +
    (filter.crossAreas ? 1 : 0) +
    (filter.orphans ? 0 : 1) +
    (filter.minConnections > 0 ? 1 : 0) +
    (hiddenAreas > 0 ? 1 : 0) +
    (preset !== null ? 1 : 0)
  );
}

/** The scene's filter of the kinds, the suggestions, the links across, the notes with none, the notes kept. */
export function livingFilterOf(
  filter: FilterState,
  visible: ReadonlySet<number> | null
): LivingFilter {
  return {
    kinds: filter.kinds,
    suggested: filter.suggested,
    orphans: filter.orphans,
    crossAreas: filter.crossAreas,
    visible
  };
}
