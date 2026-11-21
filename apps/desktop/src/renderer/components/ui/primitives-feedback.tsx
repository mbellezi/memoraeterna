import { useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { ageText } from "../inbox/inbox-model";
import { Button } from "./button";
import { ErrorState } from "./error-state";
import { galleryNow, percent } from "./gallery-format";
import { Meter } from "./meter";
import type { ControlsGalleryCopy } from "./primitives-controls";
import { Block } from "./primitives-forms";
import { LoadingState, SkeletonRows } from "./skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useRovingRows
} from "./table";
import { galleryFrame, useGalleryLoad, type GalleryLoad } from "./use-gallery-load";

/**
 * The feedback gallery (T199): the Meter in each state it can show and the data table, for the captures
 * and for anyone choosing a control. A developer reference like the other galleries: nothing imports it
 * except its screen module, and its words come from that module (`ControlsGalleryCopy`, in the
 * capture's language), not from the product's locales.
 *
 * The table and the first meter are live: they load a short list and show the state that load is in,
 * which is what the frame reports (loading: the unknown-share meter and bars, empty, failed, ready).
 * Two columns with a fixed card each, in every state and at both widths.
 */
export interface TableRecord {
  id: string;
  name: string;
  kind: string;
  notes: number;
  /** When it was last updated (ISO); the table says it as a relative date in the person's language. */
  updatedAt: string;
}

const noop = () => undefined;

function MeterBlock({
  copy,
  locale,
  state
}: {
  copy: ControlsGalleryCopy["meter"];
  locale: string;
  state: GalleryLoad<TableRecord>;
}) {
  return (
    <Block title={copy.heading}>
      {/* The first meter follows the load: unknown share while counting, the measured share when ready. */}
      {state.status === "loading" ? (
        <Meter label={copy.importing} value={0} valueText={copy.countingValue} indeterminate />
      ) : (
        <Meter
          label={copy.importing}
          value={42}
          valueText={percent(locale, 0.42)}
          stateWord={copy.inProgress}
        />
      )}
      <Meter
        label={copy.done}
        value={100}
        valueText={percent(locale, 1)}
        stateWord={copy.finished}
        done
      />
      <Meter label={copy.topics} value={4} max={12} limit={6} valueText={copy.within} />
      <Meter
        label={copy.topics}
        value={7}
        max={12}
        limit={6}
        valueText={copy.over}
        stateWord={copy.overWord}
      />
      <Meter
        label={copy.arrivals}
        value={7}
        max={18}
        valueText={copy.arrivalsValue}
        kind="measure"
      />
      <Meter
        label={copy.budgetWithin}
        value={18}
        max={40}
        limit={30}
        valueText={copy.budgetWithinValue}
      />
      <Meter
        label={copy.budget}
        value={31}
        max={40}
        limit={30}
        valueText={copy.budgetValue}
        stateWord={copy.budgetWord}
      />
    </Block>
  );
}

function TableBlock({
  t,
  copy,
  state,
  retry
}: {
  t: Translator;
  copy: ControlsGalleryCopy["table"];
  state: GalleryLoad<TableRecord>;
  retry: () => void;
}) {
  const [selected, setSelected] = useState("r2");
  const [descending, setDescending] = useState(true);
  const rows =
    state.status === "ready"
      ? [...state.items].sort((a, b) => (descending ? b.notes - a.notes : a.notes - b.notes))
      : [];
  const roving = useRovingRows(rows.length);
  return (
    <Block title={copy.heading}>
      {state.status === "loading" ? (
        <LoadingState t={t}>
          <SkeletonRows rows={4} className="h-32" />
        </LoadingState>
      ) : state.status === "error" ? (
        <ErrorState t={t} message={copy.errorMessage} kept={copy.errorKept} onRetry={retry} />
      ) : rows.length === 0 ? (
        // A plain solid edge: a dashed one means "cannot be used" on a control, and this is not one.
        <div className="grid min-w-0 justify-items-start gap-2 rounded-lg border border-border-strong p-4">
          <p className="m-0 text-sm font-semibold text-foreground">{copy.emptyHeadline}</p>
          <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {copy.emptyBody}
          </p>
          <Button variant="primary">{copy.emptyAction}</Button>
        </div>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <Table caption={copy.caption} captionVisible data-sample="table">
            <TableHeader>
              <tr>
                <TableHead onSort={noop}>{copy.name}</TableHead>
                <TableHead onSort={noop}>{copy.kind}</TableHead>
                <TableHead
                  numeric
                  sort={descending ? "descending" : "ascending"}
                  onSort={() => setDescending((value) => !value)}
                >
                  {copy.notes}
                </TableHead>
                <TableHead nowrap numeric>
                  {copy.updated}
                </TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow
                  key={row.id}
                  {...roving.getRowProps(index)}
                  selected={row.id === selected}
                  onActivate={() => setSelected(row.id)}
                >
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell className="text-secondary-foreground">{row.kind}</TableCell>
                  <TableCell numeric>{row.notes}</TableCell>
                  <TableCell nowrap numeric className="text-secondary-foreground">
                    {ageText(t, row.updatedAt, galleryNow)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}

/**
 * The Meter and the table. `load` answers the table's records (the screen module's fake
 * `window.app`); the table and the first meter follow that load.
 */
export function PrimitivesFeedback({
  t,
  copy,
  load
}: {
  t: Translator;
  copy: ControlsGalleryCopy;
  load: () => Promise<readonly TableRecord[]>;
}): ReactNode {
  const { state, retry } = useGalleryLoad(load);
  return (
    <div
      data-surface="primitives-feedback"
      data-state={galleryFrame(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.feedbackTitle}</h1>
      <div className="grid min-w-0 grid-cols-2 items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4">
          <MeterBlock copy={copy.meter} locale={copy.locale} state={state} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <TableBlock t={t} copy={copy.table} state={state} retry={retry} />
        </div>
      </div>
    </div>
  );
}
