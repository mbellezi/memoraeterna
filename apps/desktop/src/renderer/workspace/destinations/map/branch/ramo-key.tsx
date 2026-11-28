import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { StanceGlyph } from "../../../../components/ui/glyphs";
import { HowToRead, tableMeasure, type HowToReadItem } from "../../../../components/viz";
import { formatCount } from "../../../../components/viz/headline";
import {
  kind as kindScale,
  kindOrder,
  kindWord,
  type RelationKind
} from "../../../../components/viz/scales";
import type { RamoLayout } from "./ramo-layout";

/** Ramo's "Como ler": the key's marks, its items for the drawn branch, its line rule and its disclosure. */

/** The key's marks, as the chart draws them. */
/** Open and collapsed, one key item (round 4 item 3): the two chevrons 4 px apart. */
function KeyChevrons() {
  return (
    <span className="inline-flex items-center gap-1">
      <KeyChevron open />
      <KeyChevron open={false} />
    </span>
  );
}
/**
 * The chart's chevron on its plate. The plate is the box's own border and ground, not a shape of the
 * svg: the glyph is the chevron alone, so a scan that reads an icon by its largest filled shape reads
 * the chevron, not the plate (T233 V2: the live journeys read the plate, 1.07:1).
 */
function KeyChevron({ open }: { open: boolean }) {
  return (
    <span
      className="block size-4 rounded-[4px] border border-border-strong"
      style={{ background: "var(--surface-canvas)" }}
    >
      <svg width={14} height={14} viewBox="1 1 14 14" className="block">
        <path
          d={open ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4"}
          style={{
            fill: "none",
            stroke: "var(--text-primary)",
            strokeWidth: 1.5,
            strokeLinecap: "round",
            strokeLinejoin: "round"
          }}
        />
      </svg>
    </span>
  );
}
function KeyDirect() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" className="block">
      <rect
        x={0.5}
        y={0.5}
        width={13}
        height={13}
        rx={3}
        style={{
          fill: "none",
          stroke: "var(--border-strong)",
          strokeWidth: 1,
          strokeDasharray: "2 2"
        }}
      />
    </svg>
  );
}
function KeyPath() {
  return (
    <svg width={14} height={10} viewBox="0 0 14 10" className="block">
      <path d="M0 5h14" style={{ stroke: "var(--accent)", strokeWidth: 2 }} />
    </svg>
  );
}
/** A connection: its line and the dot where it arrives; dashed and hollow for a suggestion. */
function KeyLine({ dashed = false }: { dashed?: boolean }) {
  return (
    <svg width={18} height={10} viewBox="0 0 18 10" className="block">
      <path
        d="M1 5H12"
        style={{
          stroke: "var(--text-secondary)",
          strokeWidth: 1.75,
          strokeDasharray: dashed ? "4 3" : "none"
        }}
      />
      {dashed ? (
        // Hollow by its ring alone: no line runs under it in the key, so it needs no canvas fill,
        // which the live scan read as the mark's colour (1.07:1 and 1.09:1 at 1440, T233 V2 round 3).
        <circle
          cx={14.5}
          cy={5}
          r={2.25}
          style={{
            fill: "none",
            stroke: "var(--text-secondary)",
            strokeWidth: 1.25
          }}
        />
      ) : (
        <circle cx={14.5} cy={5} r={2.5} style={{ fill: "var(--text-secondary)" }} />
      )}
    </svg>
  );
}

/**
 * "Como ler" for the drawn branch (round 3 item 1): the marks the picture uses, each said once, in
 * this order: open, collapsed, direct notes, the path, a connection and its suggested form, "×N"
 * (only with a merged lane of one kind), the mixed lane (only when one is drawn).
 */
export function ramoKeyItems(t: Translator, layout: RamoLayout): HowToReadItem[] {
  const keyItems: HowToReadItem[] = [];
  // With a note picked and its ties drawn, the key says only the lines (T233 round 4 item 2: at
  // 960 it was cut to "mais 2 ›"): a connection, a suggestion, the way to the root, one line whole.
  // The outline's marks (chevrons, direct notes) are said before a note is picked.
  const tied = layout.arcs.length > 0;
  // Only when a chevron is drawn: a leaf drawn as the branch has none (T233 V2 round 3).
  if (!tied && layout.rows.some((entry) => entry.row.kind === "topic"))
    keyItems.push({ id: "chevrons", mark: <KeyChevrons />, text: t("map.ramo.key.openCollapsed") });
  if (!tied && layout.rows.some((entry) => entry.box))
    keyItems.push({ id: "direct", mark: <KeyDirect />, text: t("map.ramo.key.direct") });
  if (layout.segments.some((segment) => segment.path))
    keyItems.push({ id: "path", mark: <KeyPath />, text: t("map.ramo.key.path") });
  if (layout.arcs.length > 0)
    keyItems.push({ id: "connection", mark: <KeyLine />, text: t("map.ramo.key.connection") });
  const suggested =
    layout.arcs.some((arc) => arc.dashed || arc.endDashed || arc.ticksDashed.some(Boolean)) ||
    layout.rows.some((entry) => entry.phrase?.dashed);
  if (suggested)
    keyItems.push({ id: "suggested", mark: <KeyLine dashed />, text: t("map.ramo.key.suggested") });
  // The spine is neutral and carries no count (T233 round 4 item 1): it reads as the lines above,
  // so the key has no "tipos mistos" or "×N" line; the kinds are said in words under the headline.
  return keyItems;
}

/** The key's marks' widths (their SVGs), for the line rule. */
const keyMarkWidth: Readonly<Record<string, number>> = {
  chevrons: 36,
  direct: 14,
  path: 14,
  connection: 18,
  suggested: 18,
  merged: 12,
  mixed: 28
};

/**
 * The key's lines in a frame `width` wide, as the page wraps them (round 4 item 3): "Como ler",
 * then the items, each 16 px of separator room, its mark, 6 px and its words (the committed
 * metrics, 4 % margin). A key that wraps never ends in a lone item: the last line takes one more
 * from the line before. Returns the item ids per line.
 */
export function ramoKeyLines(
  t: Translator,
  items: readonly { id: string; text: string }[],
  width: number,
  label = true
): string[][] {
  const font = { family: "ui", size: 12, weight: 400 } as const;
  const room = Math.max(
    1,
    width - (label ? tableMeasure(t("viz.howToRead.label"), { ...font, weight: 650 }) + 12 : 0)
  );
  const lines: string[][] = [[]];
  let x = -16;
  for (const item of items) {
    const w = 16 + (keyMarkWidth[item.id] ?? 16) + 6 + tableMeasure(item.text, font) * 1.04;
    if (x + w > room && lines.at(-1)!.length > 0) {
      lines.push([]);
      x = -16;
    }
    lines.at(-1)!.push(item.id);
    x += w;
  }
  if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-2)!.length > 2)
    lines.at(-1)!.unshift(lines.at(-2)!.pop()!);
  return lines;
}

/** The room the "+N" control of `KeyFirstLine` keeps at the line's end. */
export const keyMoreRoom = 64;

/**
 * Ramo's key under 1200 px of window: its first line always shows (the marks a cold reader meets
 * first, without a click; T233 V2 round 3: a folded key hid the encoding exactly where room is
 * tight), the rest behind "+N" at the line's end, opened in place and not kept.
 */
export function KeyFirstLine({
  label,
  items,
  shown,
  open,
  onOpenChange,
  moreText,
  moreLabel,
  lessText
}: {
  label: string;
  items: readonly HowToReadItem[];
  /** How many items the first line holds. */
  shown: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  moreText: string;
  moreLabel: string;
  lessText: string;
}) {
  const hidden = items.length - shown;
  return (
    <div
      className="flex min-w-0 items-start gap-3"
      data-ramo-key-line={hidden <= 0 ? "whole" : open ? "open" : "first"}
    >
      <HowToRead
        label={label}
        items={open || hidden <= 0 ? items : items.slice(0, shown)}
        className="min-w-0 flex-1"
      />
      {hidden > 0 ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? lessText : moreLabel}
          onClick={() => onOpenChange(!open)}
          className="inline-flex min-h-6 shrink-0 items-center gap-1 rounded-sm text-xs font-semibold text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {open ? lessText : moreText}
          {open ? (
            <ChevronDown aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5" />
          )}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Under 1200 px of window the key is a one-line disclosure, "Como ler ▸": closed at first, it
 * opens in place, and its state is not kept (round 3 item 1).
 */
export function KeyDisclosure({
  label,
  items,
  open,
  onOpenChange,
  extra
}: {
  label: string;
  items: readonly HowToReadItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** More that opens with the key and closes with it (the Grafo's topic key, F6 T214). */
  extra?: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-1" data-ramo-key-disclosure={open ? "open" : "closed"}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="inline-flex min-h-6 w-fit items-center gap-1 rounded-sm text-xs font-semibold text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {label}
        {open ? (
          <ChevronDown aria-hidden="true" className="size-3.5" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-3.5" />
        )}
      </button>
      {open ? (
        <>
          <HowToRead label={label} items={items} className="[&>span:first-child]:sr-only" />
          {extra}
        </>
      ) : null}
    </div>
  );
}

/**
 * The picked note's ties with this branch by kind, in the kinds' order: every connection and
 * suggestion a drawn row ends (a collapsed topic's members each count), both sides summed.
 */
export function ramoRailKinds(layout: RamoLayout): { kind: RelationKind; count: number }[] {
  const sums = new Map<RelationKind, number>();
  for (const entry of layout.rows)
    for (const member of entry.row.target?.members ?? [])
      sums.set(member.kind, (sums.get(member.kind) ?? 0) + 1);
  return kindOrder
    .filter((kind) => sums.has(kind))
    .map((kind) => ({ kind, count: sums.get(kind)! }));
}

/**
 * The kinds said ONCE, in words, right under the headline (T233 round 4 item 1): each kind's glyph
 * in its colour and its count in words on the neutral ground ("↦ 6 estendem · ⊕ 2 apoiam"). The
 * drawing ties the rows with one neutral spine and carries no count of its own.
 */
export function RamoRailLegend({ t, layout }: { t: Translator; layout: RamoLayout }) {
  const kinds = ramoRailKinds(layout);
  if (kinds.length === 0) return null;
  return (
    <p
      className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-secondary-foreground"
      data-ramo-rail-legend=""
    >
      {kinds.map(({ kind, count }) => (
        <span key={kind} className="inline-flex items-center gap-1.5" data-rail-kind={kind}>
          <span className="inline-flex" style={{ color: kindScale(kind).color }}>
            <StanceGlyph stance={kind} size={12} />
          </span>
          {/* The rows' own noun with its count ("6 exemplos"), so the summary and the tags agree. */}
          {`${formatCount(t.locale, count)} ${kindWord(t, kind, count)}`}
        </span>
      ))}
    </p>
  );
}
