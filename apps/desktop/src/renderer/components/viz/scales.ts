import type { MessageKey, Translator } from "@app/i18n";

import { isSingular } from "../../lib/plural";
import { stances, type Stance } from "../../lib/relation-stance";
import { relationKindTokenName } from "../graph/graph-tokens";

/**
 * The scales every chart encodes with (F6 T200, D17; design §3.6 and §4.6). Hue means the relation
 * kind and nothing else (`kind`); ordered quantities use one cyan ramp (`seq`), the Árvore's cell
 * steps (`cell`) and one loss pair against the ramp's gain (`delta`). A scale answers token names
 * only (`--stance-supports`), never a colour value: the theme decides the value, and a chart writes
 * `var(<token>)`. Colour is never alone: a kind brings its glyph and its word, a delta its sign.
 */

export type RelationKind = Stance;

/** The relation kinds in sector order (clockwise from 12 o'clock on the dial, design §5.1). */
export const kindOrder: readonly RelationKind[] = [
  "supports",
  "extends",
  "example_of",
  "depends_on",
  "related",
  "contradicts"
];

const kindWordKeys: Readonly<Record<RelationKind, { one: MessageKey; other: MessageKey }>> = {
  supports: { one: "viz.kinds.supportsOne", other: "viz.kinds.supportsOther" },
  contradicts: { one: "viz.kinds.contradictsOne", other: "viz.kinds.contradictsOther" },
  extends: { one: "viz.kinds.extendsOne", other: "viz.kinds.extendsOther" },
  depends_on: { one: "viz.kinds.dependsOnOne", other: "viz.kinds.dependsOnOther" },
  example_of: { one: "viz.kinds.exampleOfOne", other: "viz.kinds.exampleOfOther" },
  related: { one: "viz.kinds.relatedOne", other: "viz.kinds.relatedOther" }
};

export interface KindScale {
  kind: RelationKind;
  /** The hue token (`--stance-*`): lines on emphasis, kind glyphs and kind words. */
  token: string;
  /** `var(<token>)`, ready for an SVG `style`. */
  color: string;
  /** The glyph: `<StanceGlyph stance={glyph} />` (or the same path drawn in a chart). */
  glyph: Stance;
  /** The kind's noun, singular and plural ("apoio" / "apoios"); pick with `kindWord`. */
  wordOne: MessageKey;
  wordOther: MessageKey;
  /** Its place in the sector order. */
  order: number;
}

/** A relation kind → its token, glyph and word. */
export function kind(k: RelationKind): KindScale {
  const token = relationKindTokenName(k);
  return {
    kind: k,
    token,
    color: `var(${token})`,
    glyph: k,
    wordOne: kindWordKeys[k].one,
    wordOther: kindWordKeys[k].other,
    order: kindOrder.indexOf(k)
  };
}

/** The kind's noun for a count, in the translator's language ("1 apoio", "2 apoios": the noun only). */
export function kindWord(t: Translator, k: RelationKind, count: number): string {
  const keys = kindWordKeys[k];
  return t(isSingular(t.locale, count) ? keys.one : keys.other);
}

/** Every kind is a stance the app knows (the legend's six). */
export const allKinds: readonly RelationKind[] = stances;

export type SeqStep = 1 | 2 | 3 | 4 | 5;

/** The sequential ramp (`--viz-seq-1..5`, cyan ending in the accent): growth, moved notes, new cells. */
export function seq(step: number): string {
  const clamped = Math.min(5, Math.max(1, Math.round(step))) as SeqStep;
  return `--viz-seq-${clamped}`;
}

/** The ramp step of a value against a maximum, 1..`steps` (0 and below take step 1). */
export function seqStepOf(value: number, max: number, steps = 5): number {
  if (!(max > 0) || !(value > 0)) return 1;
  return Math.min(steps, Math.max(1, Math.ceil((value / max) * steps)));
}

export type CellStep = 0 | 1 | 2;

/** The Árvore's cell steps (`--viz-cell-0..2`): none, a little, a lot (the thresholds are T213's). */
export function cell(step: CellStep): string {
  return `--viz-cell-${step}`;
}

export interface DeltaScale {
  /** −1, 0 or 1. */
  sign: -1 | 0 | 1;
  /** The signed number as printed: "+3", "−2" (a true minus), "0", in the locale's digits. */
  text: string;
  /** Gain on the ramp (`--viz-seq-4`), loss on the loss pair (`--viz-loss-2`); zero has no bar. */
  token: string | null;
  /** The bar's length from the zero tick, in CSS pixels. */
  length: number;
}

/** A change: a bar from a zero tick and a signed number (design §5.5: 4 px per note by default). */
export function delta(
  n: number,
  options: { locale?: string; pxPerUnit?: number } = {}
): DeltaScale {
  const locale = options.locale ?? "en";
  const pxPerUnit = options.pxPerUnit ?? 4;
  const sign = n > 0 ? 1 : n < 0 ? -1 : 0;
  const magnitude = new Intl.NumberFormat(locale).format(Math.abs(n));
  return {
    sign,
    text: sign > 0 ? `+${magnitude}` : sign < 0 ? `−${magnitude}` : magnitude,
    token: sign > 0 ? "--viz-seq-4" : sign < 0 ? "--viz-loss-2" : null,
    length: Math.abs(n) * pxPerUnit
  };
}
