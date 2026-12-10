import { useId, useState, type ReactNode } from "react";
import { ChevronLeft, List, RotateCcw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { LivingDisplay, LivingFilter } from "../../../../components/graph/living/types";
import { LineSample } from "../../../../components/graph/LineSamples";
import { Button } from "../../../../components/ui/button";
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
import {
  countLine,
  placeOf,
  presetKinds,
  type FilterConflicts,
  type FilterState,
  type LibraryModel,
  type PresetKind
} from "./library-model";
import {
  AreaSwatch,
  KindGlyph,
  PanelFold,
  PanelSection,
  RowCheck,
  actionRow,
  keyActionRow,
  keyRow,
  rowCount,
  rowLead,
  rowTrail,
  sectionTitle,
  switchOnly,
  titleLink
} from "./library-panel";

/**
 * The panel's filters (F7, the owner's request of 2026-12-10, "filtros inteligentes como no
 * Obsidian"), every one a row in the legend's style (a lead mark, the words, the count in the
 * panel's one count column): "Atalhos", one click each (a highlight in the picture and a list in the
 * panel); "Filtros" (the kinds, the suggestions, only the bridges between ramos, the least
 * connections, the notes with none), with real switches only for what is simply on or off; and
 * "Exibição", how the picture is drawn. Settings that cancel each other say why in one line.
 */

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

/** One note of a preset's list: its words beneath the title ("12 conexões", a date), the ramos a bridge reaches. */
export interface PresetEntry {
  node: number;
  meta: string | null;
  /** A bridge: the ramos it reaches (indices into `areas`), drawn as swatches. */
  reached?: readonly number[];
}

/** A line under a row that says why it cannot do what it says (a conflict of two settings). */
function Reason({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p
      id={id}
      className="m-0 pb-1 pl-9 pr-2 text-xs text-secondary-foreground [text-wrap:pretty]"
      data-library-reason=""
    >
      {children}
    </p>
  );
}

/**
 * One row with a real switch at its right end (a setting simply on or off): its mark, its words, its
 * count in the count column. The switch says its state by its thumb and fill and to assistive
 * technology (`aria-checked`); no word beside it. Disabled, the line under it says why.
 */
export function SwitchRow({
  label,
  count,
  lead,
  checked,
  name,
  disabled = false,
  reason,
  help,
  t,
  onChange
}: {
  t: Translator;
  label: string;
  /** What on and off do, on the switch's tooltip. */
  help?: string;
  count?: string;
  lead: ReactNode;
  checked: boolean;
  name: string;
  disabled?: boolean;
  /** Why it cannot apply, or what it cancels: a line under the row. */
  reason?: string | null;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const reasonId = `${id}-why`;
  const toggle = (
    <Switch
      id={id}
      data-library-filter={name}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      label={label}
      // The state is the thumb's side and the track's fill, and `aria-checked`: the word stays out.
      onLabel={t("settingsShell.row.valueOn")}
      offLabel={t("settingsShell.row.valueOff")}
      className={switchOnly}
      {...(reason ? { "aria-describedby": reasonId } : {})}
    />
  );
  return (
    <div className="min-w-0" data-library-switch-row={name}>
      <div className={cn(keyRow, disabled && "text-secondary-foreground")}>
        <span aria-hidden="true" className={cn(rowLead, "text-secondary-foreground")}>
          {lead}
        </span>
        <label htmlFor={id} className="min-w-0 flex-1 [overflow-wrap:break-word]">
          {label}
        </label>
        {count !== undefined ? (
          <span aria-hidden="true" className={rowCount}>
            {count}
          </span>
        ) : null}
        <span className={rowTrail}>
          {help ? (
            <Tooltip label={help} tone="raised" side="left">
              {toggle}
            </Tooltip>
          ) : (
            toggle
          )}
        </span>
      </div>
      {reason ? <Reason id={reasonId}>{reason}</Reason> : null}
    </div>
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
const atLeastMark = (
  <span className="text-sm leading-none" aria-hidden="true">
    ≥
  </span>
);

/**
 * "Atalhos": the five presets as rows, one on at a time (its check, its notes held up in the
 * picture); the one on offers its list at the row's right end.
 */
export function PresetsSection({
  t,
  counts,
  preset,
  conflicts,
  onPreset,
  onShowList
}: {
  t: Translator;
  /** Each preset's notes; null hides it (no dates in the read for "Novas"). */
  counts: Readonly<Record<PresetKind, number | null>>;
  preset: PresetKind | null;
  conflicts: Pick<FilterConflicts, "orphanPresetHidden">;
  onPreset: (kind: PresetKind | null) => void;
  onShowList: () => void;
}) {
  const title = t("mapLibrary.presets.title");
  const reasonId = useId();
  return (
    <PanelSection title={title} data-library-presets="">
      <ul role="group" aria-label={title} className="m-0 grid min-w-0 list-none p-0">
        {presetKinds.map((kind) => {
          const count = counts[kind];
          if (count === null) return null;
          const on = preset === kind;
          const hidden = on && kind === "orphans" && conflicts.orphanPresetHidden;
          return (
            <li key={kind} className="relative min-w-0">
              <button
                type="button"
                aria-pressed={on}
                data-library-preset={kind}
                className={cn(keyActionRow, on && "font-semibold")}
                {...(hidden ? { "aria-describedby": reasonId } : {})}
                onClick={() => onPreset(on ? null : kind)}
              >
                <RowCheck on={on} />
                <span className="min-w-0 flex-1 [overflow-wrap:break-word]">
                  {presetLabel(t, kind)}
                </span>
                <span className={rowCount}>{formatCount(t.locale, count)}</span>
              </button>
              {on ? (
                <span className={rowTrail}>
                  <Tooltip label={t("mapLibrary.presets.showList")} side="left">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("mapLibrary.presets.showList")}
                      data-library-preset-list=""
                      onClick={onShowList}
                    >
                      <List aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </span>
              ) : null}
              {hidden ? (
                <Reason id={reasonId}>{t("mapLibrary.presets.orphansHidden")}</Reason>
              ) : null}
            </li>
          );
        })}
      </ul>
    </PanelSection>
  );
}

/**
 * "Filtros": its title says how many are on and clears them all; then the kinds (a check each, its
 * glyph, its count), the suggestions, only the bridges between ramos, the least connections and the
 * notes with none. A setting another one cancels is disabled or explained in one line.
 */
export function FiltersSection({
  t,
  model,
  filter,
  onFilter,
  minMax,
  active,
  conflicts,
  onClearAll
}: {
  t: Translator;
  model: LibraryModel;
  filter: FilterState;
  onFilter: (filter: FilterState) => void;
  /** The slider's top: the most connections a note has drawn, bounded. */
  minMax: number;
  /** How many filters are on and do something (`activeFilters`). */
  active: number;
  conflicts: FilterConflicts;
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
  const { suggestions, orphans } = model.counts;
  const minValue = Math.min(filter.minConnections, minMax);
  return (
    <PanelSection
      title={title}
      data-library-filters=""
      aside={
        active > 0 ? (
          <>
            <span className="tabular-nums text-muted-foreground" data-library-active="">
              {pluralize(
                t,
                { one: "mapLibrary.filters.activeOne", other: "mapLibrary.filters.activeOther" },
                active
              )}
            </span>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <button
              type="button"
              data-library-clear-filters=""
              aria-label={t("mapLibrary.filters.clearAll")}
              onClick={onClearAll}
              className={titleLink}
            >
              {t("mapLibrary.status.clear")}
            </button>
          </>
        ) : null
      }
    >
      {present.length > 0 ? (
        <ul
          role="group"
          aria-label={t("mapLibrary.filters.kinds")}
          className="m-0 grid min-w-0 list-none p-0"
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
                  className={cn(keyActionRow, !shown && "text-secondary-foreground")}
                  onClick={() => toggleKind(kind)}
                >
                  <RowCheck on={shown} />
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <KindGlyph stance={kind} muted={!shown} />
                    <span className="min-w-0">
                      {sentenceCase(kindWord(t, kind, count), t.locale)}
                    </span>
                  </span>
                  <span className={rowCount}>{formatCount(t.locale, count)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="grid min-w-0">
        {suggestions > 0 ? (
          <SwitchRow
            t={t}
            label={t("mapLibrary.filters.suggestions")}
            count={formatCount(t.locale, suggestions)}
            lead={<LineSample suggested className="w-5" />}
            checked={filter.suggested}
            name="suggested"
            onChange={(next) => onFilter({ ...filter, suggested: next })}
          />
        ) : null}
        {model.data.edges.length > 0 ? (
          <SwitchRow
            t={t}
            label={t("mapLibrary.filters.crossAreas")}
            lead={bridgeMark}
            checked={filter.crossAreas}
            name="crossAreas"
            // Off with no pair to bridge, it cannot help; on, it stays so it can be turned off.
            disabled={conflicts.noBridges && !filter.crossAreas}
            reason={conflicts.noBridges ? t("mapLibrary.filters.noBridges") : null}
            onChange={(next) => onFilter({ ...filter, crossAreas: next })}
          />
        ) : null}
        <div className={keyRow}>
          <span aria-hidden="true" className={cn(rowLead, "text-secondary-foreground")}>
            {atLeastMark}
          </span>
          <label htmlFor={sliderId} className="min-w-0 flex-1">
            {t("mapLibrary.filters.minConnections")}
          </label>
        </div>
        <div className="min-w-0 pl-9 pr-2">
          <Tooltip label={t("mapLibrary.filters.minConnectionsHelp")} side="left" tone="raised">
            <Slider
              id={sliderId}
              data-library-min-connections=""
              min={0}
              max={minMax}
              step={1}
              value={minValue}
              format={(value) => minConnectionsWords(t, value)}
              className="h-7 w-full"
              onValueChange={(value) => onFilter({ ...filter, minConnections: value })}
            />
          </Tooltip>
        </div>
        {orphans > 0 ? (
          <SwitchRow
            t={t}
            label={t("mapLibrary.filters.orphans")}
            count={formatCount(t.locale, orphans)}
            lead={ringMark}
            checked={filter.orphans}
            name="orphans"
            disabled={conflicts.orphansCovered}
            reason={conflicts.orphansCovered ? t("mapLibrary.filters.orphansCovered") : null}
            onChange={(next) => onFilter({ ...filter, orphans: next })}
          />
        ) : null}
      </div>
    </PanelSection>
  );
}

/** "Qualquer número" at 0, else "3 ou mais": the slider's value and the status line's. */
export function minConnectionsWords(t: Translator, value: number): string {
  return value <= 0
    ? t("mapLibrary.filters.minAny")
    : t("mapLibrary.filters.minOrMore", { values: { count: formatCount(t.locale, value) } });
}

/** A preset's list, by its kind: the notes in order and the words beneath each title. */
export function presetEntries(
  t: Translator,
  model: LibraryModel,
  kind: PresetKind,
  lists: {
    bridges: readonly { node: number; areas: number; reached: readonly number[] }[];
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
        ),
        reached: row.reached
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
 * The ramos a bridge reaches, as the key's swatches (up to `bridgeSwatches`, then "+N"), its own
 * ramo first and apart, then the words ("liga 6 ramos"); the names are said to assistive technology.
 */
function BridgeReach({
  t,
  model,
  colours,
  entry
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  entry: PresetEntry;
}) {
  const reached = entry.reached ?? [];
  const shown = reached.slice(0, libraryConfig.bridgeSwatches);
  const more = reached.length - shown.length;
  const names = reached.map((area) => model.areas[area]!.title).join(", ");
  return (
    <span
      className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground"
      data-library-bridge-reach={reached.length}
    >
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        {shown.map((area) => (
          <AreaSwatch key={area} colour={colours[area]} hue={model.areas[area]!.hue} size="sm" />
        ))}
        {more > 0 ? (
          <span className="tabular-nums">{`+${formatCount(t.locale, more)}`}</span>
        ) : null}
      </span>
      <span className="tabular-nums">{entry.meta}</span>
      <span className="sr-only">{`: ${names}`}</span>
    </span>
  );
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
            {entry.reached ? (
              <BridgeReach t={t} model={model} colours={colours} entry={entry} />
            ) : entry.meta ? (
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
 * each slider saying "padrão" at its default, else a share of it; "Restaurar padrão". Folded; opened,
 * it brings its sliders into view (`onReveal`).
 */
export function DisplayGroup({
  t,
  display,
  onDisplay,
  onReveal
}: {
  t: Translator;
  display: LivingDisplay;
  onDisplay: (display: LivingDisplay) => void;
  onReveal?: (group: HTMLElement) => void;
}) {
  const prefix = useId();
  const percent = new Intl.NumberFormat(t.locale, { style: "percent", maximumFractionDigits: 0 });
  const atDefaults =
    displaySliders.every((name) => display[name] === libraryDisplayDefaults[name]) &&
    display.arrows === libraryDisplayDefaults.arrows;
  return (
    <PanelFold title={t("mapLibrary.display.title")} onReveal={onReveal} data-library-display="">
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
                className="h-7 w-full"
                onValueChange={(value) => onDisplay({ ...display, [name]: value })}
              />
            </Tooltip>
          </div>
        );
      })}
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <label
          htmlFor={`${prefix}-arrows`}
          className="min-w-0 flex-1 text-xs font-medium text-foreground"
        >
          {t("mapLibrary.display.arrows")}
        </label>
        <LineSample suggested={false} arrow className="w-5 text-secondary-foreground" />
        <Switch
          id={`${prefix}-arrows`}
          data-library-filter="arrows"
          checked={display.arrows}
          onCheckedChange={(arrows) => onDisplay({ ...display, arrows })}
          label={t("mapLibrary.display.arrows")}
          onLabel={t("settingsShell.row.valueOn")}
          offLabel={t("settingsShell.row.valueOff")}
          className={switchOnly}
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
    </PanelFold>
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
