import type { RelationDetail } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../ui/button";
import { StanceGlyph } from "../../ui/glyphs";
import { formatCount } from "../headline";
import { bandWord, kind as kindScale } from "../scales";
import {
  confidenceText,
  sectorHeader,
  sectors,
  selectionPhrase,
  type DialBand,
  type DialModel,
  type DialNeighbour
} from "./dial-model";

/**
 * The dial's readout parts that stand apart from the figure: the selection line above the fold
 * (inspector under the chart), the 13-40 opening before a first pick, and "Leitura" at 13-40.
 */

/**
 * The selection above the fold when the inspector sits under the chart (T212 rounds 4-5): one line
 * under the standfirst, "Selecionada: <título> · apoia esta nota · confiança média (64%)", with
 * "Abrir ao lado" as a link; "Nada selecionado · escolha …" before the first selection at 13-40.
 * It is always there while stacked and ready and always two lines high (clamped, the whole text in
 * its `title`), so a selection never moves the chart. It stays in the header, before the chart in
 * the DOM: a screen reader reads the standfirst, then what is selected, then the figure, and Tab
 * reaches "Abrir ao lado" before the marks (the keyboard hint says so). Absent when the inspector
 * sits beside the chart.
 */
export function SelectedStrip({
  t,
  item,
  detail,
  onOpen
}: {
  t: Translator;
  item: DialNeighbour | undefined;
  detail: RelationDetail | undefined;
  onOpen: () => void;
}) {
  if (!item)
    return (
      <div className="min-h-10 text-sm text-secondary-foreground" data-dial-selected-strip="">
        <p className="m-0 line-clamp-2">
          <span className="text-muted-foreground">
            {t("map.grafo.center.readout.nothingSelected")}
          </span>
          {` · ${t("map.grafo.center.readout.nothingStrip")}`}
        </p>
      </div>
    );
  const scale = kindScale(item.kind);
  const words = selectionPhrase(t, item);
  const confidence = confidenceText(t, item.band, detail?.probability ?? null);
  const label = t("map.grafo.center.readout.selectedStrip");
  return (
    <div
      className="grid min-h-10 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 text-sm text-secondary-foreground"
      data-dial-selected-strip=""
    >
      <p
        className="m-0 line-clamp-2 min-w-0"
        title={`${label} ${item.title} · ${words.prefix}${words.phrase} · ${confidence}`}
      >
        <span className="text-muted-foreground">{label}</span>{" "}
        <span className="font-semibold text-foreground">{item.title}</span>
        {" · "}
        {words.prefix}
        <span style={{ color: scale.color }}>{words.phrase}</span>
        {" · "}
        <span className="whitespace-nowrap">{confidence}</span>
      </p>
      <button
        type="button"
        className="text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        onClick={onOpen}
        data-dial-strip-open=""
      >
        {t("map.grafo.center.readout.open")}
      </button>
    </div>
  );
}

/** The 13-40 opening: nothing is selected yet, and how to pick. */
export function NothingSelected({ t }: { t: Translator }) {
  return (
    <section className="grid gap-1" data-dial-nothing-selected="">
      <p className="m-0 text-xs text-muted-foreground">
        {t("map.grafo.center.readout.nothingSelected")}
      </p>
      <p className="m-0 text-sm text-secondary-foreground">
        {t("map.grafo.center.readout.nothingHint")}
      </p>
    </section>
  );
}

/** "Leitura" at 13-40 (design §5.1 "Readout"): counts by kind × band, suggestions, truncation. */
export function DenseReading({
  t,
  model,
  onShowAll
}: {
  t: Translator;
  model: DialModel;
  onShowAll: () => void;
}) {
  const bands: DialBand[] = ["high", "medium", "low"];
  if (model.neighbours.some((each) => each.band === "unknown")) bands.push("unknown");
  const suggested = model.neighbours.filter((each) => each.suggested).length;
  // "40 de 57" is said by the kicker, the footer and the button: not again here (round 3).
  return (
    <section
      aria-label={t("viz.readout.label")}
      className="grid min-w-0 content-start gap-5 border-t border-border pt-4"
      data-dial-reading=""
    >
      <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground">
        {t("viz.readout.label").toLocaleUpperCase(t.locale)}
      </p>
      <table className="w-full border-collapse text-xs">
        <caption className="pb-2 text-left font-semibold text-secondary-foreground">
          {t("map.grafo.center.readout.byKind")}
        </caption>
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="sr-only">
              {t("map.grafo.center.chart.listLabel")}
            </th>
            {bands.map((value) => (
              <th key={value} scope="col" className="w-14 pb-1 text-right font-normal">
                {value === "unknown" ? t("map.grafo.center.readout.noData") : bandWord(t, value)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sectors(model).map((sector) => {
            const scale = kindScale(sector.kind);
            return (
              <tr key={sector.kind} className="border-t border-border">
                <th
                  scope="row"
                  className="w-px whitespace-nowrap py-1 pr-3 text-left font-semibold"
                  style={{ color: scale.color }}
                >
                  {/* No suggested suffix: "Sugestões no desenho · N" counts them below. */}
                  <span className="inline-flex items-center gap-1.5">
                    <StanceGlyph stance={scale.glyph} size={12} />
                    {sectorHeader(t, sector.kind, sector.members)}
                  </span>
                </th>
                {bands.map((value) => (
                  <td key={value} className="py-1 text-right tabular-nums text-foreground">
                    {formatCount(
                      t.locale,
                      sector.members.filter((each) => each.band === value).length
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {suggested > 0 ? (
        <div className="grid gap-1">
          <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
            {`${t("map.grafo.center.readout.suggestionsInDrawing")} · ${formatCount(t.locale, suggested)}`}
          </h3>
          <p className="m-0 text-sm text-secondary-foreground">
            {t("map.grafo.center.readout.suggestionsBody")}
          </p>
        </div>
      ) : null}
      <div>
        <Button variant="secondary" onClick={onShowAll}>
          {t("map.grafo.center.seeAll", {
            values: { count: formatCount(t.locale, model.total) }
          })}
        </Button>
      </div>
    </section>
  );
}
