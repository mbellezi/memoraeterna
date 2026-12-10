import { useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CornerDownLeft,
  Crosshair,
  Eye,
  EyeOff,
  MouseRight,
  Pin,
  PinOff,
  RotateCcw,
  X
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { LivingForces } from "../../../../components/graph/living/contract";
import { LineSample } from "../../../../components/graph/LineSamples";
import { TopicSwatch } from "../../../../components/graph/topic-swatch";
import { MarkdownPreview } from "../../../../components/reading/MarkdownEditor";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import { Kbd } from "../../../../components/ui/kbd";
import { Skeleton, SkeletonRows } from "../../../../components/ui/skeleton";
import { Slider } from "../../../../components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { Tooltip } from "../../../../components/ui/tooltip";
import {
  countPhrase,
  formatCount,
  kind as kindScale,
  kindWord,
  pluralize,
  sentenceCase,
  type RelationKind
} from "../../../../components/viz";
import { relationPhrase } from "../../../../components/viz/dial/dial-model";
import { cn } from "../../../../lib/cn";
import { suggestionWords } from "../../../../lib/connection-words";
import {
  connectionDetail,
  useNoteDetails,
  type NoteDetailsState,
  type NotePageCache,
  type ReadNotePage
} from "../relations/note-details";
import { libraryConfig, libraryForces, type LibraryForce } from "./library-config";
import {
  connectionGroups,
  countLine,
  placeOf,
  repeatsTitle,
  type CrossAreaRow,
  type LibraryConnection,
  type LibraryModel
} from "./library-model";

/**
 * The panel beside the Grafo's whole-library views (F7). With nothing chosen: the presets, the key of
 * the ramos (a focused ramo says its links with the others), then the filters, and folded the
 * display, the arrangement and how to read the picture (`library-filters.tsx`); the search is above them all
 * (`library-search.tsx`). With a note chosen: the note, its place, its count, its actions, how far
 * its neighbourhood reaches, its connections by kind (a row chooses the note at the other end, its
 * own button opens it) and its summary and text. The panel says in words what the canvas draws, so
 * with no canvas (no WebGL) the library is still read here.
 */

/** A kind's glyph in its hue (or the muted ink, off): the relation hue is on glyphs and words, never on a fill. */
export function KindGlyph({
  stance,
  size = 14,
  muted = false
}: {
  stance: RelationKind;
  size?: number;
  muted?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex", muted && "text-muted-foreground")}
      style={muted ? undefined : { color: kindScale(stance).color }}
    >
      <StanceGlyph stance={stance} size={size} />
    </span>
  );
}

/** Every section title of the panel ("Atalhos", "Ramos", "Filtros", the folded groups' lines). */
export const sectionTitle = "m-0 text-xs font-semibold text-secondary-foreground";
/** The press, the hover tint and the keyboard's ring of a row that acts. */
const rowActs = cn(
  "cursor-pointer transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:hover:bg-transparent",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
);
/**
 * A row of the panel that acts (a result, a note of a list, a connection): words and marks, the
 * hover tint, the pointer, the keyboard's ring.
 */
export const actionRow = cn(
  "flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-foreground",
  rowActs
);
/**
 * A row of the key and the filters (the legend's row): a lead mark, the words, a count in the
 * panel's one count column (`rowCount`), and room at the right end for the row's own control
 * (`rowTrail`: a ramo's eye, a switch), so every count of the panel stands on the same x.
 */
export const keyRow =
  "relative flex min-h-6 w-full min-w-0 items-center gap-2 rounded-md py-0.5 pl-2 pr-13 text-left text-sm text-foreground";
/** `keyRow` that acts. */
export const keyActionRow = cn(keyRow, rowActs);
/** The lead mark's slot: a check, a swatch, a line sample. */
export const rowLead = "inline-flex w-5 shrink-0 items-center justify-center";
/** The panel's one count column: quiet, tabular, right-aligned, never wrapping. */
export const rowCount =
  "w-9 shrink-0 text-right text-xs font-normal tabular-nums text-muted-foreground";
/** The right end of a `keyRow`, over its reserved room: the row's eye or switch. */
export const rowTrail =
  "absolute right-2 top-1/2 flex w-9 -translate-y-1/2 items-center justify-end";
/** A row marked as the one in focus (a ramo, the keyboard's connection). */
export const markedRow =
  "bg-surface-selected font-semibold [box-shadow:inset_3px_0_0_var(--accent)]";

/** A section of the panel: its title (and what stands at the title's right), then its rows. */
export function PanelSection({
  title,
  aside,
  children,
  ...data
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
} & { [key: `data-${string}`]: string }) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-1" {...data}>
      <div className="flex min-h-5 min-w-0 items-center gap-2 pl-2 pr-2">
        <h3 className={sectionTitle}>{title}</h3>
        {aside ? (
          <span className="ml-auto flex min-w-0 items-center gap-2 text-xs">{aside}</span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A switch alone: its state is its thumb and fill and `aria-checked`, with no word beside it. */
export const switchOnly = "gap-0 p-0 [&>span:first-child]:hidden";

/** A quiet link in a section's title line ("Limpar", "Mostrar todos"). */
export const titleLink = "focus-ring rounded-sm text-xs font-semibold text-accent hover:underline";

/** The check of a row that is on (a preset, a kind drawn); nothing when it is off. */
export function RowCheck({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className={cn(rowLead, "text-accent")}>
      {on ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
    </span>
  );
}

/**
 * An area's colour in the key, the search and the chosen note's path: a dot of exactly the colour
 * its notes take on the canvas (`livingAreaColours`, the scene's own function), so two areas that
 * share a hue are told apart here as there. The area's name is always beside it. Without its colour
 * (no palette yet) the topic's swatch stands in.
 */
export function AreaSwatch({
  colour,
  hue,
  size = "md",
  className
}: {
  colour: string | undefined;
  hue: number | null;
  size?: "sm" | "md";
  className?: string;
}) {
  if (!colour) return <TopicSwatch hue={hue} size={size} {...(className ? { className } : {})} />;
  return (
    <span
      aria-hidden="true"
      data-area-swatch={colour}
      className={cn(
        "inline-block shrink-0 rounded-full align-[-1px]",
        size === "sm" ? "size-2.5" : "size-3",
        className
      )}
      style={{ background: colour }}
    />
  );
}

/**
 * "Ramos": each area with its swatch, its name and its notes in the panel's count column, and at the
 * row's right end an eye that takes its notes out of the picture or brings them back. Pointing at a
 * row marks the area in the picture; a press focuses it (the rest recedes and the camera frames it),
 * a second press or the row's "×" lets it go. The first `areaRowsShown` rows show; the rest (the
 * group with no place last, apart and neutral) wait behind "+ N ramos". A focused ramo says right
 * under the list what the person is asking: its links with the other ramos, each pair a way to see
 * the notes that make those links.
 */
export function AreaKey({
  t,
  model,
  colours,
  focused,
  hidden,
  links,
  pair,
  onHint,
  onFocus,
  onHide,
  onShowAll,
  onPair
}: {
  t: Translator;
  model: LibraryModel;
  /** Each area's colour, by index (`livingAreaColours`). */
  colours: readonly string[];
  focused: number | null;
  /** The areas whose notes are out of the picture. */
  hidden: ReadonlySet<number>;
  /** The focused area's links with the others (`crossAreaLinks`); empty with none focused. */
  links: readonly CrossAreaRow[];
  /** The other ramo of the pair whose bridges are held up, or null. */
  pair: number | null;
  onHint: (area: number | null) => void;
  onFocus: (area: number | null) => void;
  onHide: (area: number, hide: boolean) => void;
  onShowAll: () => void;
  onPair: (area: number | null) => void;
}) {
  const title = t("mapLibrary.areas.title");
  const [open, setOpen] = useState(false);
  const limit = libraryConfig.areaRowsShown;
  // Folding one row away saves nothing: a key one row past the limit shows whole.
  const folds = model.areas.length > limit + 1;
  const rest = folds ? model.areas.length - limit : 0;
  // A ramo in focus or hidden behind the fold opens it, so its row is never out of sight.
  const behind = folds && focused !== null && focused >= limit;
  const shown = !folds || open || behind ? model.areas : model.areas.slice(0, limit);
  return (
    <PanelSection
      title={title}
      data-library-areas=""
      aside={
        hidden.size > 0 ? (
          <button
            type="button"
            data-library-areas-show-all=""
            onClick={onShowAll}
            className={titleLink}
          >
            {t("mapLibrary.areas.showAll")}
          </button>
        ) : null
      }
    >
      <ul className="m-0 grid min-w-0 list-none p-0" onMouseLeave={() => onHint(null)}>
        {shown.map((area) => {
          const on = focused === area.index;
          const off = hidden.has(area.index);
          const neutral = area.topicId === null;
          const eye = t(off ? "mapLibrary.areas.show" : "mapLibrary.areas.hide", {
            values: { area: area.title }
          });
          return (
            <li
              key={area.topicId ?? "no-place"}
              className={cn(
                "group/area relative min-w-0",
                neutral && model.areas.length > 1 && "mt-1 border-t border-border pt-1"
              )}
            >
              <button
                type="button"
                aria-pressed={on}
                aria-label={`${area.title}, ${countPhrase(t, "notes", area.notes)}`}
                data-library-area={area.index}
                onClick={() => onFocus(on ? null : area.index)}
                onMouseEnter={() => onHint(area.index)}
                onFocus={() => onHint(area.index)}
                onBlur={() => onHint(null)}
                className={cn(
                  keyActionRow,
                  on && markedRow,
                  (off || neutral) && !on && "text-secondary-foreground"
                )}
              >
                <span aria-hidden="true" className={rowLead}>
                  {off ? (
                    <span className="inline-block size-3 rounded-full border-[1.5px] border-border-strong" />
                  ) : (
                    <AreaSwatch colour={colours[area.index]} hue={area.hue} />
                  )}
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:break-word]">{area.title}</span>
                <span aria-hidden="true" className={rowCount}>
                  {formatCount(t.locale, area.notes)}
                </span>
              </button>
              <span className={rowTrail}>
                {on ? (
                  <Tooltip label={t("mapLibrary.areas.clear")} side="left">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={t("mapLibrary.areas.clear")}
                      data-library-area-clear=""
                      onClick={() => onFocus(null)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </Tooltip>
                ) : (
                  <Tooltip label={eye} side="left">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={eye}
                      aria-pressed={off}
                      data-library-area-eye={area.index}
                      className={cn(
                        "text-secondary-foreground",
                        // Quiet until the row is pointed at or reached by the keyboard; a hidden ramo's stays.
                        !off &&
                          "opacity-0 focus-visible:opacity-100 group-hover/area:opacity-100 group-focus-within/area:opacity-100"
                      )}
                      onClick={() => onHide(area.index, !off)}
                    >
                      {off ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                    </Button>
                  </Tooltip>
                )}
              </span>
            </li>
          );
        })}
        {folds && !behind ? (
          <li className="min-w-0">
            <button
              type="button"
              aria-expanded={open}
              data-library-areas-more=""
              className={cn(keyActionRow, "text-secondary-foreground")}
              onClick={() => setOpen(!open)}
            >
              <span aria-hidden="true" className={rowLead}>
                <ChevronDown
                  className={cn("size-3.5 transition-transform", open && "rotate-180")}
                />
              </span>
              <span className="min-w-0 flex-1">
                {open
                  ? t("mapLibrary.areas.fewer")
                  : pluralize(
                      t,
                      { one: "mapLibrary.areas.moreOne", other: "mapLibrary.areas.moreOther" },
                      rest
                    )}
              </span>
            </button>
          </li>
        ) : null}
      </ul>
      {focused !== null ? (
        <CrossAreaLinks
          t={t}
          model={model}
          colours={colours}
          area={focused}
          links={links}
          pair={pair}
          onPair={onPair}
        />
      ) : null}
    </PanelSection>
  );
}

/**
 * "Ligações com outros ramos": the focused ramo's relations with each other ramo, the most first,
 * each row in words ("Linguagem e escrita · 10 ligações · 1 sugestão"). A press holds up that pair's
 * bridges (both ramos' notes that take part in those links); a second press lets them go.
 */
function CrossAreaLinks({
  t,
  model,
  colours,
  area: focused,
  links,
  pair,
  onPair
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  area: number;
  links: readonly CrossAreaRow[];
  pair: number | null;
  onPair: (area: number | null) => void;
}) {
  const title = t("mapLibrary.areas.cross.title");
  const from = model.areas[focused]!.title;
  return (
    <section
      aria-label={title}
      className="mt-2 grid min-w-0 gap-1 border-t border-border pt-3"
      data-library-cross=""
    >
      <h4 className={cn(sectionTitle, "px-2")}>{title}</h4>
      {links.length === 0 ? (
        <p className="m-0 px-2 text-sm text-secondary-foreground [text-wrap:pretty]">
          {t("mapLibrary.areas.cross.none")}
        </p>
      ) : (
        <ul className="m-0 grid min-w-0 list-none p-0">
          {links.map((row) => {
            const area = model.areas[row.area]!;
            const on = pair === row.area;
            const words = crossLinkWords(t, row);
            return (
              <li key={area.topicId ?? "no-place"} className="min-w-0">
                <Tooltip
                  label={t("mapLibrary.areas.cross.show", {
                    values: { first: from, second: area.title }
                  })}
                  side="left"
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    data-library-cross-area={row.area}
                    aria-label={`${area.title} · ${words}`}
                    className={cn(actionRow, "min-h-6 items-start py-0.5", on && markedRow)}
                    onClick={() => onPair(on ? null : row.area)}
                  >
                    <span aria-hidden="true" className={cn(rowLead, "h-5")}>
                      <AreaSwatch colour={colours[row.area]} hue={area.hue} size="sm" />
                    </span>
                    {/* The ramo, then its links in words on their own line (read as one phrase). */}
                    <span className="grid min-w-0 flex-1 font-normal">
                      <span className="[overflow-wrap:break-word]">{area.title}</span>
                      <span className="text-xs text-muted-foreground">
                        <span className="sr-only"> · </span>
                        {words}
                      </span>
                    </span>
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** "10 ligações · 1 sugestão": a pair's relations in words, the suggestions only when there are some. */
export function crossLinkWords(t: Translator, row: CrossAreaRow): string {
  const parts: string[] = [];
  if (row.connections > 0 || row.suggestions === 0)
    parts.push(
      pluralize(
        t,
        { one: "mapLibrary.areas.cross.linksOne", other: "mapLibrary.areas.cross.linksOther" },
        row.connections
      )
    );
  if (row.suggestions > 0) parts.push(suggestionWords(t, row.suggestions));
  return parts.join(" · ");
}

/**
 * A folded group of the panel ("Exibição", "Arranjo", "Como ler"): its line in the section titles'
 * style; opened, it asks `onReveal` to bring its content into view in the panel's own scroller.
 */
export function PanelFold({
  title,
  onReveal,
  children,
  ...data
}: {
  title: string;
  onReveal?: ((group: HTMLElement) => void) | undefined;
  children: ReactNode;
} & { [key: `data-${string}`]: string }) {
  const ref = useRef<HTMLDetailsElement | null>(null);
  return (
    <Disclosure
      ref={ref}
      summary={<span className={sectionTitle}>{title}</span>}
      onOpenChange={(open) => {
        if (open && ref.current) onReveal?.(ref.current);
      }}
      {...data}
    >
      {children}
    </Disclosure>
  );
}

const forceKeys: Readonly<Record<LibraryForce, { label: MessageKey; help: MessageKey }>> = {
  repulsion: { label: "mapLibrary.physics.repulsion", help: "mapLibrary.physics.repulsionHelp" },
  linkDistance: {
    label: "mapLibrary.physics.linkDistance",
    help: "mapLibrary.physics.linkDistanceHelp"
  },
  linkStrength: {
    label: "mapLibrary.physics.linkStrength",
    help: "mapLibrary.physics.linkStrengthHelp"
  },
  gravity: { label: "mapLibrary.physics.gravity", help: "mapLibrary.physics.gravityHelp" }
};

/**
 * "Arranjo": the four forces in the product's words, each slider with its value ("padrão" at the
 * default, else a quiet number) and a one-sentence tooltip; "Reorganizar" and "Restaurar padrão".
 * Folded by default.
 */
export function ArrangeGroup({
  t,
  forces,
  defaults,
  onForce,
  onReset,
  onReheat,
  onReveal
}: {
  t: Translator;
  forces: LivingForces;
  /** The mode's own defaults: a slider at its default says "padrão". */
  defaults: LivingForces;
  onForce: (force: LibraryForce, value: number) => void;
  onReset: () => void;
  onReheat: () => void;
  /** Opened: its content is brought into view in the panel. */
  onReveal?: (group: HTMLElement) => void;
}) {
  const prefix = useId();
  const number = new Intl.NumberFormat(t.locale, { maximumFractionDigits: 2 });
  const atDefaults = libraryForces.every((force) => forces[force] === defaults[force]);
  return (
    <PanelFold title={t("mapLibrary.physics.title")} onReveal={onReveal} data-library-physics="">
      <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
        {t("mapLibrary.physics.help")}
      </p>
      {libraryForces.map((force) => {
        const range = libraryConfig.sliders[force];
        const id = `${prefix}-${force}`;
        const format = (value: number) =>
          value === defaults[force] ? t("mapLibrary.physics.default") : number.format(value);
        return (
          <div key={force} className="grid min-w-0 gap-0.5">
            <label htmlFor={id} className="text-xs font-medium text-foreground">
              {t(forceKeys[force].label)}
            </label>
            <Tooltip label={t(forceKeys[force].help)} side="left" tone="raised">
              <Slider
                id={id}
                data-library-force={force}
                min={range.min}
                max={range.max}
                step={range.step}
                value={forces[force]}
                format={format}
                className="w-full"
                onValueChange={(value) => onForce(force, value)}
              />
            </Tooltip>
          </div>
        );
      })}
      <div className="flex min-w-0 flex-wrap gap-2 pt-1">
        <Button size="sm" onClick={onReheat}>
          {t("mapLibrary.physics.reheat")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={atDefaults}
          data-library-physics-reset=""
          onClick={onReset}
        >
          <RotateCcw aria-hidden="true" />
          {t("mapLibrary.physics.reset")}
        </Button>
      </div>
    </PanelFold>
  );
}

/** A mark of the key, drawn in the ink of its row (the scene draws the same marks in colour). */
function Mark({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex w-8 shrink-0 items-center justify-center text-secondary-foreground"
    >
      {children}
    </span>
  );
}

const marks: readonly { key: MessageKey; mark: ReactNode }[] = [
  {
    key: "mapLibrary.key.dot",
    mark: (
      <svg width="28" height="12" viewBox="0 0 28 12" focusable="false">
        <circle cx="4" cy="6" r="2.5" fill="currentColor" />
        <circle cx="16" cy="6" r="4.5" fill="currentColor" />
      </svg>
    )
  },
  { key: "mapLibrary.key.colour", mark: <TopicSwatch hue={0} /> },
  { key: "mapLibrary.key.line", mark: <LineSample suggested={false} /> },
  { key: "mapLibrary.key.dashed", mark: <LineSample suggested /> },
  { key: "mapLibrary.key.arrow", mark: <LineSample suggested={false} arrow /> },
  {
    key: "mapLibrary.key.ring",
    mark: (
      <svg width="16" height="16" viewBox="0 0 16 16" focusable="false" className="text-accent">
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
        <circle cx="8" cy="8" r="2.5" fill="currentColor" />
      </svg>
    )
  },
  { key: "mapLibrary.key.pin", mark: <Pin className="size-3.5" /> }
];

/** A shortcut: its keycap (or the pointer's move in words) and what it does. */
function Shortcut({ cap, words }: { cap: ReactNode; words: string }) {
  return (
    <li className="flex min-w-0 items-start gap-2" data-key-unit="">
      <span className="inline-flex min-w-16 shrink-0 flex-wrap gap-1">{cap}</span>
      <span className="min-w-0 [text-wrap:pretty]">{words}</span>
    </li>
  );
}

/**
 * "Como ler": what each mark means (the kinds' glyphs in their hues, as the filter rows draw them),
 * what the pointer does (the globe's three camera gestures) and what the keys do. Folded at first:
 * the canvas's strip teaches the first three moves.
 */
export function HowToReadLibrary({
  t,
  globe,
  kinds,
  onReveal
}: {
  t: Translator;
  globe: boolean;
  /** The kinds drawn, in the legend's order. */
  kinds: readonly RelationKind[];
  onReveal?: (group: HTMLElement) => void;
}) {
  const move = (key: MessageKey) => <span className="font-medium text-foreground">{t(key)}</span>;
  const list = "m-0 grid min-w-0 list-none gap-1.5 p-0 text-xs text-secondary-foreground";
  return (
    <PanelFold title={t("viz.howToRead.label")} onReveal={onReveal} data-library-how="">
      <ul className={list}>
        {marks.map(({ key, mark }) => (
          <li key={key} className="flex min-w-0 items-center gap-2">
            <Mark>{mark}</Mark>
            <span className="min-w-0 [text-wrap:pretty]">{t(key)}</span>
          </li>
        ))}
      </ul>
      {kinds.length > 0 ? (
        <>
          <h4 className={cn(sectionTitle, "pt-2")}>{t("mapLibrary.filters.kinds")}</h4>
          <ul className={list} data-library-how-kinds="">
            {kinds.map((kind) => (
              <li key={kind} className="flex min-w-0 items-center gap-2">
                <span className="inline-flex w-8 shrink-0 justify-center">
                  <KindGlyph stance={kind} />
                </span>
                <span className="min-w-0">{sentenceCase(kindWord(t, kind, 2), t.locale)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h4 className={cn(sectionTitle, "pt-2")}>{t("mapLibrary.key.shortcuts")}</h4>
      <ul className={list}>
        <Shortcut cap={move("mapLibrary.key.click")} words={t("mapLibrary.key.clickDoes")} />
        <Shortcut
          cap={move("mapLibrary.key.doubleClick")}
          words={t("mapLibrary.key.doubleClickDoes")}
        />
        <Shortcut cap={move("mapLibrary.key.dragNote")} words={t("mapLibrary.key.dragNoteDoes")} />
        <Shortcut
          cap={
            <Kbd
              aria-label={t("mapRelations.key.rightClick")}
              title={t("mapRelations.key.rightClick")}
            >
              <MouseRight aria-hidden="true" className="size-3" />
            </Kbd>
          }
          words={t("mapLibrary.key.rightClickDoes")}
        />
        <Shortcut
          cap={move(globe ? "mapLibrary.key.dragGlobe" : "mapLibrary.key.dragFlat")}
          words={t(globe ? "mapLibrary.key.dragGlobeDoes" : "mapLibrary.key.dragFlatDoes")}
        />
        <Shortcut
          cap={move("mapLibrary.key.spaceDrag")}
          words={t(
            globe ? "mapLibrary.key.spaceDragGlobeDoes" : "mapLibrary.key.spaceDragFlatDoes"
          )}
        />
        <Shortcut
          cap={move("mapLibrary.key.wheel")}
          words={t(globe ? "mapLibrary.key.wheelGlobeDoes" : "mapLibrary.key.wheelFlatDoes")}
        />
        {globe ? (
          <Shortcut
            cap={move("mapLibrary.key.shiftDrag")}
            words={t("mapLibrary.key.shiftDragDoes")}
          />
        ) : null}
        <Shortcut
          cap={
            <Kbd aria-label={t("mapRelations.key.shiftKey")} title={t("mapRelations.key.shiftKey")}>
              ⇧
            </Kbd>
          }
          words={t("mapLibrary.key.shiftDoes")}
        />
        <Shortcut
          cap={
            <>
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
            </>
          }
          words={t("mapLibrary.key.arrowsDoes")}
        />
        <Shortcut
          cap={<Kbd>{t("mapLibrary.key.space")}</Kbd>}
          words={t("mapLibrary.key.spaceDoes")}
        />
        <Shortcut cap={<Kbd>↵</Kbd>} words={t("mapLibrary.key.enterDoes")} />
        <Shortcut cap={<Kbd>/</Kbd>} words={t("mapLibrary.key.slashDoes")} />
        <Shortcut cap={<Kbd>Home</Kbd>} words={t("mapLibrary.key.homeDoes")} />
        <Shortcut cap={<Kbd>Esc</Kbd>} words={t("mapLibrary.key.escapeDoes")} />
      </ul>
    </PanelFold>
  );
}

/** One connection of the chosen note: the row chooses the note at the other end; its button opens it. */
function ConnectionRow({
  t,
  model,
  colours,
  row,
  ownArea,
  marked,
  meta,
  detail,
  onChoose,
  onOpen
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  row: LibraryConnection;
  /** The chosen note's area: a neighbour elsewhere says its ramo by name. */
  ownArea: number;
  marked: boolean;
  meta: string;
  detail: string | null;
  onChoose: () => void;
  onOpen: () => void;
}) {
  const title = model.data.nodes[row.other]!.label;
  const area = placeOf(model, row.other).area;
  return (
    <li className="flex min-w-0 items-start gap-1" data-library-connection={row.id}>
      <Tooltip label={t("mapLibrary.note.choose")} side="left">
        <button
          type="button"
          aria-pressed={marked}
          className={cn(actionRow, "flex-1 items-start", marked && markedRow)}
          onClick={onChoose}
        >
          <span aria-hidden="true" className="mt-0.5 flex shrink-0">
            <KindGlyph stance={row.kind} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5 font-normal">
            <span className="text-sm text-foreground [overflow-wrap:break-word]">{title}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              <AreaSwatch colour={colours[area.index]} hue={area.hue} size="sm" />
              {area.index === ownArea ? null : (
                <span className="text-secondary-foreground">{area.title}</span>
              )}
              {area.index === ownArea ? null : <span aria-hidden="true">·</span>}
              <span>{meta}</span>
            </span>
            {detail ? (
              <span
                title={detail}
                data-readout-detail=""
                className="line-clamp-2 text-xs leading-snug text-secondary-foreground [overflow-wrap:break-word]"
              >
                {detail}
              </span>
            ) : null}
          </span>
        </button>
      </Tooltip>
      <Tooltip label={t("mapLibrary.note.openOne")} side="left">
        <Button
          variant="ghost"
          size="iconSm"
          className="mt-1"
          aria-label={t("mapLibrary.note.openNamed", { values: { title } })}
          data-library-connection-open=""
          onClick={onOpen}
        >
          <ArrowUpRight aria-hidden="true" />
        </Button>
      </Tooltip>
    </li>
  );
}

/**
 * The note's summary, clamped to two lines, unless it only repeats the title; its shape while the
 * page is read, a retry when the read failed, nothing when there is no page or no summary.
 */
function NoteSummary({
  t,
  state,
  title,
  onRetry
}: {
  t: Translator;
  state: NoteDetailsState;
  title: string;
  onRetry: () => void;
}) {
  if (state.status === "missing") return null;
  if (state.status === "loading")
    return (
      <div className="grid gap-1.5" data-note-details="loading" aria-busy="true">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-4/5" />
      </div>
    );
  if (state.status === "failed")
    return (
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary-foreground"
        data-note-details="failed"
      >
        <span>{t("mapRelations.readout.note.failed")}</span>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t("ui.retry")}
        </Button>
      </div>
    );
  const { note } = state.page;
  const summary = note.ideaStatement.trim();
  if (summary === "" || repeatsTitle(summary, title)) return null;
  return (
    <p
      lang={note.language ?? undefined}
      title={summary}
      data-library-summary=""
      className="m-0 line-clamp-2 text-sm leading-snug text-secondary-foreground [overflow-wrap:break-word]"
    >
      {summary}
    </p>
  );
}

/** The note's text, folded under "Texto" at the readout's end (nothing when it has none beyond its summary). */
function NoteTextFold({
  t,
  state,
  onReveal
}: {
  t: Translator;
  state: NoteDetailsState;
  onReveal: ((group: HTMLElement) => void) | undefined;
}) {
  if (state.status !== "ready") return null;
  const { note } = state.page;
  const text = note.bodyMarkdown.trim();
  if (text === "" || text === note.ideaStatement.trim()) return null;
  return (
    <div className="border-t border-border pt-3 pl-2">
      {/* Keyed by the note: another note's text starts folded. */}
      <PanelFold
        key={note.id}
        title={t("mapRelations.readout.note.text")}
        onReveal={onReveal}
        data-library-text=""
      >
        <div lang={note.language ?? undefined} className="min-w-0">
          <MarkdownPreview markdown={note.bodyMarkdown} emptyLabel="" compact />
        </div>
      </PanelFold>
    </div>
  );
}

/**
 * The chosen note, in reading order: its title, its place (links to the area and the topic) and its
 * count; its summary in two lines; its actions (open it, centre the Grafo's dial on it, let it go when
 * the person had pinned it); how far its neighbourhood reaches; its connections by kind; its text,
 * folded. "Limpar escolha" stays at the top right.
 */
export function ChosenNote({
  t,
  model,
  colours,
  node,
  rows,
  cursor,
  depth,
  pinned,
  readNote,
  cache,
  onChoose,
  onOpen,
  onOpenNote,
  onOpenTopic,
  onCentre,
  onUnpin,
  onDepth,
  onClear,
  onReveal
}: {
  t: Translator;
  model: LibraryModel;
  /** Each area's colour, by index (`livingAreaColours`). */
  colours: readonly string[];
  node: number;
  /** Its connections, in the order the keyboard walks them. */
  rows: readonly LibraryConnection[];
  /** The connection the keyboard stands on (its row is marked), or null. */
  cursor: string | null;
  depth: 1 | 2;
  /** Whether the person left this note in place. */
  pinned: boolean;
  readNote: ReadNotePage;
  cache: NotePageCache;
  /** Chooses a neighbour (the camera flies to it). */
  onChoose: (node: number) => void;
  /** Opens a neighbour. */
  onOpen: (node: number) => void;
  onOpenNote: () => void;
  onOpenTopic: (topicId: string) => void;
  onCentre: (() => void) | undefined;
  onUnpin: () => void;
  onDepth: (depth: 1 | 2) => void;
  onClear: () => void;
  /** The text's fold opened: its content brought into view. */
  onReveal?: (group: HTMLElement) => void;
}) {
  const note = model.data.nodes[node]!;
  const place = placeOf(model, node);
  const { state, retry } = useNoteDetails(note.id, readNote, cache, 0);
  const depthId = useId();
  // The page's relations by id: a drawn relation is the same row, with its explanation and state.
  const relations =
    state.status === "ready"
      ? new Map(state.page.relations.items.map((relation) => [relation.id, relation]))
      : null;
  const suggested = rows.filter((row) => row.suggested).length;
  const link =
    "focus-ring rounded-sm text-xs text-secondary-foreground underline-offset-2 hover:text-foreground hover:underline";
  return (
    <section
      aria-label={t("mapLibrary.note.label")}
      data-library-note={note.id}
      className="grid min-w-0 content-start gap-4"
    >
      <header className="grid min-w-0 gap-1">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="m-0 text-xs text-muted-foreground">{t("mapLibrary.note.kicker")}</p>
          <Button
            variant="ghost"
            size="sm"
            className="-mr-2"
            data-library-note-clear=""
            onClick={onClear}
          >
            <X aria-hidden="true" />
            {t("mapLibrary.note.clear")}
          </Button>
        </div>
        <h2 className="m-0 font-reading text-lg font-semibold text-foreground [overflow-wrap:break-word]">
          {note.label}
        </h2>
        <p
          className="m-0 flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-secondary-foreground"
          data-library-note-path=""
        >
          <AreaSwatch
            colour={colours[place.area.index]}
            hue={place.area.hue}
            size="sm"
            className="mr-1"
          />
          {place.area.topicId ? (
            <button type="button" className={link} onClick={() => onOpenTopic(place.area.topicId!)}>
              {place.area.title}
            </button>
          ) : (
            <span>{place.area.title}</span>
          )}
          {place.topic ? (
            <>
              <span aria-hidden="true">›</span>
              <button type="button" className={link} onClick={() => onOpenTopic(place.topic!.id)}>
                {place.topic.title}
              </button>
            </>
          ) : null}
        </p>
        <p className="m-0 text-xs text-muted-foreground" data-library-note-counts="">
          {countLine(t, rows.length - suggested, suggested)}
        </p>
      </header>
      <NoteSummary t={t} state={state} title={note.label} onRetry={retry} />
      <div className="flex min-w-0 flex-wrap gap-2" data-library-note-actions="">
        <Button variant="primary" onClick={onOpenNote}>
          {t("mapLibrary.note.open")}
          <CornerDownLeft aria-hidden="true" />
        </Button>
        {onCentre ? (
          <Button onClick={onCentre}>
            <Crosshair aria-hidden="true" />
            {t("mapLibrary.note.centre")}
          </Button>
        ) : null}
        {pinned ? (
          <Button data-library-note-unpin="" onClick={onUnpin}>
            <PinOff aria-hidden="true" />
            {t("mapLibrary.note.unpin")}
          </Button>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-library-depth="">
          <span id={depthId} className={sectionTitle}>
            {t("mapLibrary.note.depth")}
          </span>
          <ToggleGroup
            label={t("mapLibrary.note.depth")}
            aria-labelledby={depthId}
            value={String(depth) as "1" | "2"}
            onValueChange={(value) => onDepth(value === "2" ? 2 : 1)}
          >
            <ToggleGroupItem value="1" className="tabular-nums">
              1
            </ToggleGroupItem>
            <ToggleGroupItem value="2" className="tabular-nums">
              2
            </ToggleGroupItem>
          </ToggleGroup>
          <span className="min-w-0 text-xs text-muted-foreground [text-wrap:pretty]">
            {t("mapLibrary.note.depthHint")}
          </span>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-secondary-foreground">{t("mapLibrary.note.none")}</p>
      ) : (
        connectionGroups(rows).map((group) => {
          const word = kindWord(t, group.kind, group.rows.length);
          return (
            <section
              key={group.kind}
              className="grid min-w-0 gap-1"
              data-library-group={group.kind}
            >
              <h3 className={cn(sectionTitle, "px-2")}>
                {`${sentenceCase(word, t.locale)} · ${formatCount(t.locale, group.rows.length)}`}
              </h3>
              <ul aria-label={word} className="m-0 grid min-w-0 list-none gap-0.5 p-0">
                {group.rows.map((row) => {
                  const phrase = relationPhrase(t, row.kind, row.direction);
                  const detail = connectionDetail(t, relations?.get(row.id), note.id);
                  const said = detail
                    ? detail.state
                    : row.suggested
                      ? t("mapRelationsTable.suggested")
                      : null;
                  return (
                    <ConnectionRow
                      key={row.id}
                      t={t}
                      model={model}
                      colours={colours}
                      row={row}
                      ownArea={place.area.index}
                      marked={row.id === cursor}
                      meta={
                        said
                          ? t("mapRelations.phrase.pair", {
                              values: { first: phrase, second: said }
                            })
                          : phrase
                      }
                      detail={detail?.explanation ?? null}
                      onChoose={() => onChoose(row.other)}
                      onOpen={() => onOpen(row.other)}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
      <NoteTextFold t={t} state={state} onReveal={onReveal} />
    </section>
  );
}

/** The panel while the library is read: the shapes of the search, the key and the groups. */
export function PanelSkeleton() {
  return (
    <div className="grid min-w-0 gap-4" aria-hidden="true" data-library-panel-skeleton="">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-3 w-16" />
      <SkeletonRows rows={7} />
      <Skeleton className="h-3 w-20" />
      <SkeletonRows rows={2} />
      <Skeleton className="h-3 w-20" />
      <SkeletonRows rows={4} />
    </div>
  );
}
