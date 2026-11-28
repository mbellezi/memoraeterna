import { describe, expect, it } from "vitest";
import type { ObjectNeighborhood } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { buildDialModel } from "../../../../components/viz/dial/dial-model";
import { shapeId } from "../shape/shape-fixtures";
import { ramoTopicAreaId, ramoTopicPage, ramoTopicShape } from "./__fixtures__/ramo-topic-fixtures";
import {
  layoutRamo,
  ramoBandStrip,
  ramoFade,
  ramoFadeShort,
  ramoView,
  type RamoLayout
} from "./ramo-layout";
import { buildRamoModel, columnHead, ramoTopicsOf } from "./ramo-model";
import {
  restScroll,
  rowBottom,
  snapRowClear,
  snapToRows,
  snapTopClear,
  topFadeHeight
} from "./ramo-snap";
import { fixtures } from "./ramo-topic.screen";

// T233 round 4 item 2: with a note picked in the middle of a 20-note subtopic (the live deep base:
// an area of four subtopics with 20, 9, 7 and 4 notes), the "↑ N sugestões acima" strip cut the
// first visible row, because the pick scrolled to `entry.y - height / 3`, an arbitrary pixel.
const pt = createTranslator("pt-BR");
/** The figure's widths at a 960 window: compact (the live lens beside the side panel) and wide. */
const figure960 = [470, 500, 530] as const;

function pickedLayout(picked: number, width: number): { layout: RamoLayout; key: string } {
  const shape = ramoTopicShape("pt-BR");
  const pages = [0, 1, 2, 3].map((index) => ramoTopicPage("pt-BR", shapeId(401 + index), 48));
  const selected = pages[0]![picked]!;
  const call = fixtures.success!["objects.neighborhood"] as (input: {
    objectId: string;
  }) => ObjectNeighborhood | null;
  const neighbourhood = call({ objectId: selected.id });
  const dial = buildDialModel(neighbourhood!, "—");
  const model = buildRamoModel({
    topics: ramoTopicsOf(shape.nodes),
    rootId: ramoTopicAreaId,
    selected: { id: dial.focus.id, title: dial.focus.title, place: dial.focus.place },
    neighbours: dial.neighbours,
    neighbourTotal: dial.total,
    pages: new Map(
      pages.map((page, index) => [
        shapeId(401 + index),
        page.map((leaf) => ({ id: leaf.id, title: leaf.title }))
      ])
    ),
    open: new Set([ramoTopicAreaId, shapeId(401), shapeId(402)]),
    untitled: "—",
    locale: "pt-BR"
  });
  const layout = layoutRamo({
    model,
    width,
    t: pt,
    measure: tableMeasure,
    head: (depth) => columnHead(pt, depth)
  });
  return { layout, key: model.selectedKey! };
}

/** The rows' viewport the chart gets for a room (the lens's snap, less the two strips' room). */
const viewportFor = (layout: RamoLayout, room: number) =>
  snapToRows(layout, room - ramoBandStrip) + ramoBandStrip - 2 * ramoBandStrip;

describe("the rows at rest after a pick (T233 round 4 item 2)", () => {
  it("cuts no row at the top or the bottom, and shows the picked note whole", () => {
    let checked = 0;
    for (const width of figure960)
      for (const picked of [5, 7, 8, 9])
        for (let room = 300; room <= 460; room += 10) {
          const { layout, key } = pickedLayout(picked, width);
          const height = viewportFor(layout, room);
          if (layout.height <= height) continue;
          const s = restScroll(layout, key, height);
          const view = ramoView(layout, s, height, key, true);
          const spans = layout.rows.map((row) => ({
            key: row.key,
            top: row.y,
            bottom: rowBottom(row)
          }));
          // Nothing straddles the viewport's top edge or the dense half of the fade under the strip.
          if (s > 0)
            expect(
              spans
                .filter((span) => span.top < s + snapTopClear && span.bottom > s)
                .map((x) => x.key)
            ).toEqual([]);
          // Nothing straddles the opaque cover at the bottom.
          const cut = s + height - ramoFadeShort - snapRowClear;
          if (view.fadeBottom)
            expect(
              spans.filter((span) => span.top < cut && span.bottom > cut).map((x) => x.key)
            ).toEqual([]);
          // The top fade lies over the gap above the first row only, never over its words.
          if (s > 0) {
            const first = Math.min(...spans.filter((span) => span.top >= s).map((x) => x.top));
            expect(topFadeHeight(layout, s, ramoFade)).toBeLessThanOrEqual(first - s);
          }
          const own = layout.byKey.get(key)!;
          expect(own.y).toBeGreaterThanOrEqual(s);
          expect(rowBottom(own)).toBeLessThanOrEqual(view.fadeBottom ? cut : s + height);
          expect(view.selected).toBe("in");
          checked += 1;
        }
    expect(checked).toBeGreaterThan(20);
  });

  it("names a stuck topic on two lines at 960, cut after a whole word", () => {
    const { layout } = pickedLayout(8, figure960[0]);
    expect(layout.mode).toBe("compact");
    let plates = 0;
    for (const entry of layout.rows) {
      if (!entry.plate) continue;
      plates += 1;
      const title = entry.row.kind === "topic" ? entry.row.title : "";
      const words = new Set(title.split(" "));
      expect(entry.plate.lines.length).toBeLessThanOrEqual(2);
      const name = entry.plate.lines.map((line) => line.runs[0]!.text).join(" ");
      if (name.length > 0 && name !== title) {
        expect(name.endsWith("…")).toBe(true);
        for (const word of name.replace(/…$/u, "").split(" ")) expect(words.has(word)).toBe(true);
      }
      // "Replicação da curva do esquecimento" is more than one word on its plate.
      if (title.startsWith("Replicação")) expect(name.split(" ").length).toBeGreaterThan(1);
    }
    expect(plates).toBeGreaterThan(0);
  });

  it("names an open topic on two lines at the most, then an ellipsis after a whole word", () => {
    for (const width of figure960) {
      const { layout } = pickedLayout(8, width);
      let open = 0;
      for (const entry of layout.rows) {
        const row = entry.row;
        if (row.kind !== "topic" || !row.open || row.children.length === 0) continue;
        // The name's lines: the count line (meta) left out.
        const names = entry.lines.filter((line) => line.runs[0]!.text !== "" && line.lh !== 16);
        if (names.length === 0) continue;
        open += 1;
        expect(names.length).toBeLessThanOrEqual(2);
        const name = names.map((line) => line.runs[0]!.text).join(" ");
        if (name !== row.title) {
          expect(name.endsWith("…")).toBe(true);
          const words = new Set(row.title.split(" "));
          for (const word of name.replace(/…$/u, "").split(" ")) expect(words.has(word)).toBe(true);
        }
      }
      expect(open).toBeGreaterThan(0);
    }
  });
});
