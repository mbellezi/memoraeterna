import { useLayoutEffect, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { relationTypeView } from "../../../../lib/relation-stance";
import { graphTopicTokenName } from "../../../../components/graph/graph-tokens";
import { LineSample } from "../../../../components/graph/LineSamples";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import {
  HowToRead,
  kind as kindScale,
  tableMeasure,
  type HowToReadItem
} from "../../../../components/viz";
import { KeyDisclosure } from "../branch/RamoLens";
import type { BranchModel } from "./branch-model";
import { superNodeRatio } from "./branch-sigma";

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

/** The kind key: the line at rest, each kind's glyph and word, the dashed suggestion, the zoom note. */
function kindEntries(t: Translator, model: BranchModel): KeyEntry[] {
  const entries: KeyEntry[] = [];
  const add = (id: string, mark: ReactNode | undefined, markWidth: number, text: string) =>
    entries.push({
      item: { id, ...(mark ? { mark } : {}), text },
      width: { id, mark: markWidth, text: tableMeasure(text, keyFont) }
    });
  add(
    "line",
    <span style={{ color: "var(--border-strong)" }}>
      <LineSample suggested={false} />
    </span>,
    32,
    t("mapRelations.key.line")
  );
  for (const stance of model.stances) {
    const scale = kindScale(stance);
    add(
      `kind:${stance}`,
      <span style={{ color: scale.color }}>
        <StanceGlyph stance={stance} size={12} />
      </span>,
      12,
      t(relationTypeView(stance).wordKey)
    );
  }
  if (model.hasSuggestions)
    add(
      "suggested",
      <span style={{ color: "var(--border-strong)" }}>
        <LineSample suggested />
      </span>,
      32,
      t("mapRelations.legend.suggested")
    );
  if (superNodeRatio(model) !== null)
    add("thickness", undefined, 0, t("mapRelations.legend.thickness"));
  return entries;
}

/** The kind key's items, each starting a line where `packKeyLines` breaks (`width`: the key's room). */
export function branchKeyItems(
  t: Translator,
  model: BranchModel,
  width: number | null,
  lead = true
): HowToReadItem[] {
  const entries = kindEntries(t, model);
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
  /** The `--graph-topic-N` token of its dots; null for notes the tree has not placed. */
  token: string | null;
}

function topicEntries(t: Translator, model: BranchModel): TopicEntry[] {
  const topics: TopicEntry[] = model.groups.map((group) => ({
    id: group.id,
    text: group.legendLabel,
    token: graphTopicTokenName(group.colourIndex)
  }));
  if (model.unplaced > 0)
    topics.push({ id: "unplaced", text: t("mapRelations.legend.unplaced"), token: null });
  return topics;
}

/**
 * "Cor do ponto = tópico:" and each topic with its swatch, in a group of their own under the kind
 * key. Its lines are packed like the key's, so no line ends in a lone name; each name stays whole.
 */
export function TopicKey({
  t,
  model,
  width
}: {
  t: Translator;
  model: BranchModel;
  width: number | null;
}) {
  const topics = topicEntries(t, model);
  if (topics.length === 0) return null;
  const lead = t("mapRelations.legend.topics");
  const leadWidth = tableMeasure(lead, { ...keyFont, weight: 650 }) + markGap * 2;
  const widths: KeyItemWidth[] = topics.map((topic) => ({
    id: topic.id,
    mark: 10,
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
      className="grid min-w-0 gap-y-1 text-xs text-muted-foreground"
    >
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
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2.5 shrink-0 rounded-full",
                    topic.token === null && "bg-secondary-foreground"
                  )}
                  style={topic.token === null ? undefined : { background: `var(${topic.token})` }}
                />
                {topic.text}
              </span>
            );
          })}
        </p>
      ))}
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
  folds
}: {
  t: Translator;
  model: BranchModel;
  /** The window is under 1200 px: the key is a disclosure. */
  folds: boolean;
}) {
  const [width, ref] = useBoxWidth();
  const [open, setOpen] = useState(false);
  const label = t("viz.howToRead.label");
  const items = branchKeyItems(t, model, width, !folds);
  const topics = <TopicKey t={t} model={model} width={width} />;
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t("mapRelations.legend.label")}
      className="grid min-w-0 gap-1.5"
      data-branch-key=""
    >
      {folds ? (
        <KeyDisclosure
          label={label}
          items={items}
          open={open}
          onOpenChange={setOpen}
          extra={topics}
        />
      ) : (
        <>
          <HowToRead label={label} items={items} />
          {topics}
        </>
      )}
    </div>
  );
}
