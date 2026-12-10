import { useLayoutEffect, useState, type ReactNode } from "react";
import { HandGrab, MouseRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { relationTypeView } from "../../../../lib/relation-stance";
import { TopicSwatch } from "../../../../components/graph/topic-swatch";
import { LineSample } from "../../../../components/graph/LineSamples";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import { Kbd } from "../../../../components/ui/kbd";
import {
  countPhrase,
  HowToRead,
  kind as kindScale,
  tableMeasure,
  type HowToReadItem
} from "../../../../components/viz";
import { KeyDisclosure } from "../branch/RamoLens";
import { pluralize } from "../../../../components/viz/headline";
import { linksOutOf, type BranchModel } from "./branch-model";
import type { BranchView } from "./RelationsCanvas";

/**
 * The Grafo branch scope's key (F6 D8, D17; design §4.6): "Como ler" draws every mark the picture
 * uses and says it in words, with the topic swatches in a group of their own (Q4: topic hue is the
 * dots' and the legend's, relation hue the lines' glyphs and words). One line at 1440 when it fits;
 * a key that wraps never ends in a lone item (`packKeyLines`); under 1200 px it is the Ramo's "Como
 * ler ›" disclosure, closed at first.
 */

/** The 12 px interface text of a key item, measured with the committed metrics. */
const keyFont = { family: "ui", size: 12, weight: 400 } as const;
const separatorRoom = 16;
const markGap = 6;
const wrapMargin = 1.04;

/** One item of a key as the packer sees it: its marks and words, in CSS pixels. */
export interface KeyItemWidth {
  id: string;
  /** The drawn mark's width (0 for an item with none). */
  mark: number;
  /** The words' width. */
  text: number;
}

const itemWidth = (item: KeyItemWidth) =>
  separatorRoom + (item.mark > 0 ? item.mark + markGap : 0) + item.text * wrapMargin;

/**
 * The lines a key breaks into in `room` px (after its lead word, when it has one): items in order,
 * each taking its own width and the separator's room, a new line when the next does not fit. A key
 * that wraps never ends in a lone item: the last line takes one more from the line before while
 * that one keeps two or more. Returns the item ids per line; never an empty line.
 */
export function packKeyLines(items: readonly KeyItemWidth[], room: number): string[][] {
  const lines: string[][] = [[]];
  let x = -separatorRoom;
  for (const item of items) {
    const width = itemWidth(item);
    if (x + width > room && lines.at(-1)!.length > 0) {
      lines.push([]);
      x = -separatorRoom;
    }
    lines.at(-1)!.push(item.id);
    x += width;
  }
  if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-2)!.length > 2)
    lines.at(-1)!.unshift(lines.at(-2)!.pop()!);
  return lines.filter((line) => line.length > 0);
}

interface KeyEntry {
  item: HowToReadItem;
  width: KeyItemWidth;
}

/** A small arrowhead, in the neutral ink: the mark of "a ponta indica a nota de destino". */
function ArrowMark() {
  return (
    <svg
      width={22}
      height={10}
      viewBox="0 0 22 10"
      className="block"
      style={{ color: "var(--border-strong)" }}
    >
      <line x1={0} y1={5} x2={14} y2={5} stroke="currentColor" strokeWidth={2} />
      <path d="M13 1.5 L21 5 L13 8.5 Z" fill="currentColor" />
    </svg>
  );
}

/** A dot of the notes view: its size tells its connections. */
function SizeMark() {
  return (
    <svg
      width={22}
      height={12}
      viewBox="0 0 22 12"
      className="block"
      style={{ color: "var(--border-strong)" }}
    >
      <circle cx={4} cy={6} r={2.5} fill="currentColor" />
      <circle cx={15} cy={6} r={5} fill="currentColor" />
    </svg>
  );
}

/** A disc of the topic view: its area tells its notes. */
function DiscMark() {
  return (
    <svg
      width={24}
      height={14}
      viewBox="0 0 24 14"
      className="block"
      style={{ color: "var(--border-strong)" }}
    >
      <circle cx={5} cy={7} r={3.5} fill="currentColor" />
      <circle cx={17} cy={7} r={6.5} fill="currentColor" />
    </svg>
  );
}

/** The key of the view on screen (B5, A1): every mark the picture uses, said once. */
/** What the picture draws now, so the key says only what a person can see (R2, R7). */
export interface KeyShows {
  /** A note or a kind is chosen: the dots and lines show the choice (the notes view). */
  emphasised?: boolean;
  /** A label with a number in brackets (a shared title) is on screen. */
  twins: boolean;
  /** The topic view's lines count one kind or the suggestions only (V10). */
  lines?: { type: "kind" | "suggested"; key: string } | null;
  /** One topic's notes view: only its notes and the lines among them are drawn (V8c). */
  drill?: { topic: string; others: number } | null;
}

function kindEntries(
  t: Translator,
  model: BranchModel,
  view: BranchView,
  shows: KeyShows = { twins: false }
): KeyEntry[] {
  const entries: KeyEntry[] = [];
  const add = (id: string, mark: ReactNode | undefined, markWidth: number, text: string) =>
    entries.push({
      item: { id, ...(mark ? { mark } : {}), text },
      width: { id, mark: markWidth, text: tableMeasure(text, keyFont) }
    });
  if (model.groups.length >= 2) add("views", undefined, 0, t("mapRelations.key.views"));
  if (view === "topics") {
    add("disc", <DiscMark />, 24, t("mapRelations.key.disc"));
    add(
      "topicLine",
      <span style={{ color: "var(--border-strong)" }}>
        <svg width={32} height={10} viewBox="0 0 32 10" className="block">
          <line x1={0} y1={5} x2={32} y2={5} stroke="currentColor" strokeWidth={5} />
        </svg>
      </span>,
      32,
      t("mapRelations.key.topicLine")
    );
    // The lines count what the readout's filter lets through, and say so (V10).
    if (shows.lines)
      add(
        "linesFilter",
        undefined,
        0,
        shows.lines.type === "suggested"
          ? t("mapRelations.key.linesSuggested")
          : t("mapRelations.key.linesKind", {
              values: { kind: t(relationTypeView(shows.lines.key).wordKey) }
            })
      );
    // A branch drawn in part: the discs count the notes drawn, not the branch's (C4).
    if (model.capped) add("shown", undefined, 0, t("mapRelations.key.shown"));
    return entries;
  }
  if (shows.drill)
    add(
      "drill",
      undefined,
      0,
      t("mapRelations.key.drill", {
        values: {
          topic: shows.drill.topic,
          count: new Intl.NumberFormat(t.locale).format(shows.drill.others)
        }
      })
    );
  add(
    "line",
    <span style={{ color: "var(--border-strong)" }}>
      <LineSample suggested={false} />
    </span>,
    32,
    t("mapRelations.key.line")
  );
  if (model.edges.some((edge) => edge.directed))
    add("arrow", <ArrowMark />, 22, t("mapRelations.key.arrow"));
  add("size", <SizeMark />, 22, t("mapRelations.key.size"));
  // A label with a number in brackets is on screen: say what the number is (R7).
  if (shows.twins) add("twin", undefined, 0, t("mapRelations.key.twin"));
  // The two colour systems take turns on this canvas (D6 amended): said once. At rest, here, what a
  // choice will do; with a choice made, the line in view above the topics says what the canvas
  // shows now (`TopicKey`), and this clause goes.
  if (!shows.emphasised) add("colours", undefined, 0, t("mapRelations.key.colours"));
  // A note with no connection in this branch is a tiny dot; say so only where one is drawn.
  if (model.nodes.some((node) => node.degree === 0))
    add("rim", undefined, 0, t("mapRelations.key.rim"));
  return entries;
}

/** The kind key's items, each starting a line where `packKeyLines` breaks (`width`: the key's room). */
export function branchKeyItems(
  t: Translator,
  model: BranchModel,
  width: number | null,
  lead = true,
  view: BranchView = "notes",
  shows: KeyShows = { twins: false }
): HowToReadItem[] {
  const entries = kindEntries(t, model, view, shows);
  if (width === null) return entries.map((entry) => entry.item);
  const room = Math.max(
    1,
    width - (lead ? tableMeasure(t("viz.howToRead.label"), { ...keyFont, weight: 650 }) + 12 : 0)
  );
  const starts = new Set(
    packKeyLines(
      entries.map((entry) => entry.width),
      room
    )
      .slice(1)
      .map((line) => line[0])
  );
  return entries.map(({ item }) => (starts.has(item.id) ? { ...item, breakBefore: true } : item));
}

/** What the topic group is made of: its lead words, then one swatch and name per topic drawn. */
interface TopicEntry {
  id: string;
  text: string;
  /** The topic's colour index (its tint and ink); null for notes the tree has not placed. */
  hue: number | null;
}

function topicEntries(t: Translator, model: BranchModel): TopicEntry[] {
  // The notes the tree has not placed are a group of their own in the model (V9), in neutral ink.
  // Each name carries its count, as the canvas's names do (T233 round 3): a dense cluster's size is
  // read here when its name on the canvas could not carry it.
  return model.groups.map((group) => ({
    id: group.id,
    text: t("mapRelations.phrase.pair", {
      values: { first: group.legendLabel, second: countPhrase(t, "notes", group.notes) }
    }),
    hue: group.colourIndex
  }));
}

/**
 * "Tópicos" and each topic with its swatch, in a group of their own inside "Como ler". Its lines are
 * packed like the key's, so no line ends in a lone name; each name stays whole. A branch of one
 * group has nothing to tell apart: no group (the owner's finding of 2026-12-03).
 */
export function TopicKey({
  t,
  model,
  width,
  emphasised = false
}: {
  t: Translator;
  model: BranchModel;
  width: number | null;
  /** Connections are emphasised: the canvas shows kinds, not topics, so the swatches step to ink and the line says so. */
  emphasised?: boolean;
}) {
  const topics = topicEntries(t, model);
  if (topics.length < 2) return null;
  // A titled group, "Tópicos", beside the kinds' "Tipos de conexão" (T233 round 3c: the two families
  // are told apart by the form of their marks; a topic is always a filled dot).
  const lead = t("mapRelations.key.topicsTitle");
  const leadWidth = groupLeadWidth(t);
  const widths: KeyItemWidth[] = topics.map((topic) => ({
    id: topic.id,
    mark: 14,
    text: tableMeasure(topic.text, keyFont)
  }));
  const lines =
    width === null
      ? [topics.map((topic) => topic.id)]
      : packKeyLines(widths, Math.max(1, width - leadWidth));
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  return (
    <section
      aria-label={t("mapRelations.legend.topics")}
      data-branch-topic-key=""
      // A rule and a gap set the topic colours apart from the connection kinds above them (T233
      // round 3b: the two colour families met with nothing between them); the kinds are drawn with
      // their glyph and word, the topics with dot swatches only.
      className="grid min-w-0 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground"
    >
      {emphasised ? null : (
        // The canvas draws the topics' areas where there are two topics or more (its `hasTopics`),
        // which is when this group is drawn at all.
        <p className="m-0" data-branch-key-area="">
          {t("mapRelations.key.topicsArea")}
        </p>
      )}
      {lines.map((line, index) => (
        <p key={index} className="m-0 flex min-w-0 items-center gap-x-4">
          <span
            className={cn(
              "shrink-0 font-semibold text-secondary-foreground",
              index > 0 && "invisible"
            )}
            aria-hidden={index > 0 ? true : undefined}
            style={{ width: leadWidth - markGap * 2 }}
          >
            {index === 0 ? lead : ""}
          </span>
          {line.map((id) => {
            const topic = byId.get(id)!;
            return (
              <span key={id} className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                {/* Option B: the topic's area tint with one dot of its ink ("área e pontos =
                    tópico"); the ink dot is the mark the contrast reading judges on the tint. */}
                <TopicSwatch hue={emphasised ? null : topic.hue} />
                {topic.text}
              </span>
            );
          })}
        </p>
      ))}
      {model.hueShared ? (
        <p className="m-0" data-branch-hue-shared="">
          {t("mapRelations.key.hueShared")}
        </p>
      ) : null}
    </section>
  );
}

/**
 * What the canvas shows while connections are emphasised: said in view, never behind "Como ler"
 * (it is the line that tells a person how to read the state they are in).
 */
export function EmphasisNote({ t }: { t: Translator }) {
  return (
    <p className="m-0 text-xs text-muted-foreground" data-branch-key-emphasis="">
      {t("mapRelations.key.emphasis")}
    </p>
  );
}

/** The groups' titles share one column, so their swatches, glyphs and words start at one x. */
function groupLeadWidth(t: Translator): number {
  const bold = { ...keyFont, weight: 650 } as const;
  return (
    Math.max(
      tableMeasure(t("mapRelations.key.topicsTitle"), bold),
      tableMeasure(t("mapRelations.key.kinds"), bold),
      tableMeasure(t("mapRelations.key.shortcuts"), bold)
    ) +
    markGap * 2
  );
}

/**
 * "Tipos de conexão": each kind drawn on the canvas as its glyph (in the kind's colour) and its word
 * (in the neutral ink), never as a filled dot, so no kind reads as a topic swatch (T233 round 3c).
 * The dashed line is said once here, as a suggestion.
 */
export function KindKey({ t, model }: { t: Translator; model: BranchModel }) {
  if (model.stances.length === 0 && !model.hasSuggestions) return null;
  const lead = t("mapRelations.key.kinds");
  return (
    <section
      aria-label={lead}
      data-branch-kind-key=""
      className="flex min-w-0 items-start gap-x-4 border-t border-border pt-2 text-xs text-muted-foreground"
    >
      <span
        className="shrink-0 font-semibold text-secondary-foreground"
        style={{ width: groupLeadWidth(t) - markGap * 2 }}
      >
        {lead}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        {model.stances.map((stance) => (
          <span
            key={stance}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
            data-branch-kind-key-item={stance}
          >
            <span aria-hidden="true" style={{ color: kindScale(stance).color }}>
              <StanceGlyph stance={stance} size={12} />
            </span>
            {t(relationTypeView(stance).wordKey)}
          </span>
        ))}
        {model.hasSuggestions ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" style={{ color: "var(--border-strong)" }}>
              <LineSample suggested />
            </span>
            {t("mapRelations.key.dashed")}
          </span>
        ) : null}
      </span>
    </section>
  );
}

/**
 * "Atalhos": what the pointer's quiet moves do on the notes view, said once and apart from the
 * marks (the owner's requests of 2026-11-30): Shift held names every note, a right click centres;
 * and since F7 (2026-12-10) a note dragged stays where it is let go, Option-click frees it, and
 * Space held makes every drag a pan that touches no note.
 * Each is its keycap and a few words, as the app's other key hints draw them (2026-12-03); a keycap
 * and its words are one unit, so a wrap never splits them.
 */
export function ShortcutKey({ t }: { t: Translator }) {
  const lead = t("mapRelations.key.shortcuts");
  return (
    <section
      aria-label={lead}
      data-branch-shortcut-key=""
      className="flex min-w-0 items-start gap-x-4 border-t border-border pt-2 text-xs text-muted-foreground"
    >
      <span
        className="shrink-0 font-semibold text-secondary-foreground"
        style={{ width: groupLeadWidth(t) - markGap * 2 }}
      >
        {lead}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Kbd aria-label={t("mapRelations.key.shiftKey")} title={t("mapRelations.key.shiftKey")}>
            ⇧
          </Kbd>
          {t("mapRelations.key.shift")}
        </span>
        <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Kbd
            aria-label={t("mapRelations.key.rightClick")}
            title={t("mapRelations.key.rightClick")}
          >
            <MouseRight aria-hidden="true" className="size-3" />
          </Kbd>
          {t("mapRelations.key.centre")}
        </span>
        <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Kbd aria-label={t("mapRelations.key.dragKey")} title={t("mapRelations.key.dragKey")}>
            <HandGrab aria-hidden="true" className="size-3" />
          </Kbd>
          {t("mapRelations.key.drag")}
        </span>
        <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Kbd aria-label={t("mapRelations.key.optionKey")} title={t("mapRelations.key.optionKey")}>
            ⌥
          </Kbd>
          {t("mapRelations.key.optionClick")}
        </span>
        <span data-key-unit="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <Kbd>{t("mapRelations.key.spaceKey")}</Kbd>
          {t("mapRelations.key.spaceDrag")}
        </span>
      </span>
    </section>
  );
}

/** The width of a box, followed as it changes (null before the first measure). */
function useBoxWidth(): [number | null, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => {
      const next = Math.floor(node.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [width, setNode];
}

/**
 * The key under the drawing: the kind key and, apart, the topic key. At 1200 px and over both are
 * drawn; under it they sit behind the Ramo's "Como ler ›" disclosure, closed at first.
 */
export function BranchKey({
  t,
  model,
  folds,
  view = "notes",
  emphasised = false,
  twins = false,
  bundled = false,
  bandPairs = 0,
  bandsPrinted = 0,
  drilled = false,
  drillTopic = null,
  lines = null,
  defaultOpen = false
}: {
  t: Translator;
  model: BranchModel;
  /** The window is under 1200 px: the key is a disclosure. */
  folds: boolean;
  /** The view on screen: each has its own marks. */
  view?: BranchView;
  /** A note, a connection, a kind or the suggestions are emphasised (the canvas shows kinds, not topics). */
  emphasised?: boolean;
  /** A label with a number in brackets is on screen. */
  twins?: boolean;
  /** The connections between topics are drawn bundled (round 6, G1): the key says so, in view. */
  bundled?: boolean;
  /** The pairs of topics the bands join (the clause about the counted ones appears above `bandsCounted`). */
  bandPairs?: number;
  /** How many bands print a count in this frame: the clause names it, and is left out when every band has one (round 8, J3). */
  bandsPrinted?: number;
  /** One topic's notes view: the chip carries its name, the swatches are left out. */
  drilled?: boolean;
  /** The topic whose notes are open: the key says only its notes and the lines among them are drawn (V8c). */
  drillTopic?: string | null;
  /** The kind or the suggestions the topic view's lines count (V10). */
  lines?: { type: "kind" | "suggested"; key: string } | null;
  /** "Como ler" starts open (a test or a capture of the open key); it starts closed in the app. */
  defaultOpen?: boolean;
}) {
  const [width, ref] = useBoxWidth();
  const [open, setOpen] = useState(defaultOpen);
  const label = t("viz.howToRead.label");
  // The notes view's key is long (every kind, the arrow, the sizes): it stays behind "Como ler ›" at
  // every width and the topic swatches beside it are what shows (B7).
  const fold = folds || view === "notes";
  const drillGroup = drillTopic ? model.groups.find((group) => group.id === drillTopic) : undefined;
  // The key of one state: at rest (`on` false) or with connections emphasised (`on` true).
  const keyOf = (on: boolean) => {
    const shows: KeyShows = {
      emphasised: on && view === "notes",
      // Said in the visible lines below, not inside the disclosure (round 6, G8).
      twins: false,
      lines: view === "topics" ? lines : null,
      drill:
        drillGroup && view === "notes"
          ? { topic: drillGroup.legendLabel, others: linksOutOf(model, drillGroup.id) }
          : null
    };
    const items = branchKeyItems(t, model, width, !fold, view, shows);
    const topics = drilled ? null : (
      <TopicKey t={t} model={model} width={width} emphasised={on && view === "notes"} />
    );
    // In the notes view the lines carry the kinds: their glyph-and-word group sits under the topics,
    // apart, and opens with them in "Como ler" (2026-12-03); the shortcuts stay in view.
    const kinds = view === "notes" ? <KindKey t={t} model={model} /> : null;
    const shortcuts = view === "notes" ? <ShortcutKey t={t} /> : null;
    const emphasis = on && view === "notes" && !drilled ? <EmphasisNote t={t} /> : null;
    // What the picture needs said in view, not behind "Como ler": the bundled lines (G1) and the
    // number after a shared title (G8), each only while it is on screen.
    const visible = [
      // What a band is, while bands are drawn: in the key, out of the plot's way (T233 V2 round 2: in
      // the frame the caption stood on the first cluster's name; it was round 7's H3 caption).
      ...(view === "notes" && bundled && !drilled && !on && bandPairs > 0
        ? [t("mapRelations.canvas.caption")]
        : []),
      // Bands drawn and none with a number (a tight frame): where the numbers are (round 10, N2).
      ...(view === "notes" && bundled && !drilled && !on && bandPairs > 0 && bandsPrinted === 0
        ? [t("mapRelations.key.bandsUncounted")]
        : []),
      // Only the fact, only while the bands are drawn (not under a pressed kind, the suggestions or a chosen note).
      ...(view === "notes" &&
      bundled &&
      !drilled &&
      !on &&
      bandsPrinted > 0 &&
      bandsPrinted < bandPairs
        ? [
            pluralize(
              t,
              {
                one: "mapRelations.key.bandsCountedOne",
                other: "mapRelations.key.bandsCountedOther"
              },
              bandsPrinted,
              { total: bandPairs }
            )
          ]
        : []),
      ...(view === "notes" && twins ? [t("mapRelations.key.twin")] : [])
    ];
    const visibleLines =
      visible.length > 0 ? (
        <p className="m-0 text-xs text-muted-foreground" data-branch-key-notes="">
          {visible.join(" · ")}
        </p>
      ) : null;
    return fold ? (
      // The topics and the kinds open and close with the marks (the owner's finding of 2026-12-03:
      // they took three lines under the canvas at all times).
      <>
        <KeyDisclosure
          label={label}
          items={items}
          open={open}
          onOpenChange={setOpen}
          extra={
            topics || kinds ? (
              <>
                {topics}
                {kinds}
              </>
            ) : undefined
          }
        />
        {emphasis}
        {shortcuts}
        {visibleLines}
      </>
    ) : (
      <>
        <HowToRead label={label} items={items} />
        {topics}
        {kinds}
        {emphasis}
        {shortcuts}
        {visibleLines}
      </>
    );
  };
  // A hover changes what the key says (the swatches step to ink, the bands' lines go, the glyphs
  // come), and a key of another height resized the canvas above it, which fits its picture again:
  // the graph moved under the pointer (F7 finding 6). The key keeps the room of its taller state:
  // the other state is laid out in the same cell, unseen, unread and out of the tab order.
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t("mapRelations.legend.label")}
      className="grid min-w-0"
      data-branch-key=""
    >
      <div className="col-start-1 row-start-1 grid min-w-0 gap-1.5">{keyOf(emphasised)}</div>
      <div
        aria-hidden="true"
        inert
        className="invisible col-start-1 row-start-1 grid min-w-0 gap-1.5"
        data-branch-key-room=""
      >
        {keyOf(!emphasised)}
      </div>
    </div>
  );
}
