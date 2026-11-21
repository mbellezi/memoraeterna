import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Meter } from "./meter";
import type { ControlsGalleryCopy } from "./primitives-controls";
import { Block } from "./primitives-forms";
import { LoadingState, SkeletonRows } from "./skeleton";
import { Slider } from "./slider";
import { Switch } from "./switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";
import { FieldDescription, Field } from "./text-field";
import { ToastCard, type ToastItem } from "./toast";

/**
 * The settings and feedback gallery (T199): the slider and the switch, the Meter in each state it can
 * show, the data table and the toasts, for the captures and for anyone choosing a control. A developer reference like the other galleries:
 * nothing imports it except its screen module, and its words come from that module
 * (`ControlsGalleryCopy`, in the capture's language), not from the product's locales.
 *
 * The table and the first meter are live: they load a short list and show the state that load is in,
 * which is what the frame reports (loading: the unknown-share meter and bars, empty, failed, ready).
 */
export interface TableRecord {
  id: string;
  name: string;
  kind: string;
  notes: number;
  updated: string;
}

type RowsState =
  { status: "loading" } | { status: "error" } | { status: "ready"; rows: readonly TableRecord[] };

function useRows(load: () => Promise<readonly TableRecord[]>) {
  const [state, setState] = useState<RowsState>({ status: "loading" });
  const fetchRows = useCallback(() => {
    load().then(
      (rows) => setState({ status: "ready", rows }),
      () => setState({ status: "error" })
    );
  }, [load]);
  useEffect(() => {
    fetchRows();
  }, [fetchRows]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    fetchRows();
  }, [fetchRows]);
  return { state, retry };
}

const frameState = (state: RowsState): "loading" | "error" | "empty" | "success" =>
  state.status === "ready" ? (state.rows.length === 0 ? "empty" : "success") : state.status;

const noop = () => undefined;

function SliderBlock({ copy, locale }: { copy: ControlsGalleryCopy["slider"]; locale: string }) {
  const [threshold, setThreshold] = useState(0.35);
  const percent = (value: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value);
  return (
    <Block title={copy.heading}>
      <Field label={copy.threshold} description={copy.thresholdHelp}>
        {({ id, describedBy }) => (
          <Slider
            id={id}
            aria-describedby={describedBy}
            value={threshold}
            onValueChange={setThreshold}
            data-sample="slider"
            min={0}
            max={1}
            step={0.05}
            format={percent}
          />
        )}
      </Field>
      <Field label={copy.radius} description={copy.radiusHelp}>
        {({ id, describedBy }) => (
          <Slider
            id={id}
            aria-describedby={describedBy}
            value={0.6}
            disabled
            onValueChange={noop}
            min={0}
            max={1}
            step={0.05}
            format={percent}
          />
        )}
      </Field>
    </Block>
  );
}

function ToggleBlock({ copy }: { copy: ControlsGalleryCopy["toggle"] }) {
  const [pause, setPause] = useState(true);
  const [sync, setSync] = useState(false);
  const pauseHelpId = useId();
  const usageHelpId = useId();
  const lockHelpId = useId();
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 gap-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="grid min-w-0 gap-0.5">
            <span className="text-sm text-foreground">{copy.pause}</span>
            <FieldDescription id={pauseHelpId}>{copy.pauseHelp}</FieldDescription>
          </div>
          <Switch
            checked={pause}
            onCheckedChange={setPause}
            label={copy.pause}
            onLabel={copy.on}
            offLabel={copy.off}
            aria-describedby={pauseHelpId}
          />
        </div>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <span className="min-w-0 text-sm text-foreground">{copy.sync}</span>
          <Switch
            checked={sync}
            data-sample="switch"
            onCheckedChange={setSync}
            label={copy.sync}
            onLabel={copy.on}
            offLabel={copy.off}
          />
        </div>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="grid min-w-0 gap-0.5">
            <span className="text-sm text-secondary-foreground">{copy.sendUsage}</span>
            <FieldDescription id={usageHelpId}>{copy.sendUsageHelp}</FieldDescription>
          </div>
          <Switch
            checked={false}
            disabled
            onCheckedChange={noop}
            label={copy.sendUsage}
            onLabel={copy.on}
            offLabel={copy.off}
            aria-describedby={usageHelpId}
          />
        </div>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="grid min-w-0 gap-0.5">
            <span className="text-sm text-secondary-foreground">{copy.lock}</span>
            <FieldDescription id={lockHelpId}>{copy.lockHelp}</FieldDescription>
          </div>
          <Switch
            checked
            disabled
            onCheckedChange={noop}
            label={copy.lock}
            onLabel={copy.on}
            offLabel={copy.off}
            aria-describedby={lockHelpId}
          />
        </div>
      </div>
    </Block>
  );
}

function MeterBlock({ copy, state }: { copy: ControlsGalleryCopy["meter"]; state: RowsState }) {
  return (
    <Block title={copy.heading}>
      {/* The first meter follows the load: unknown share while counting, the measured share when ready. */}
      {state.status === "loading" ? (
        <Meter
          label={copy.counting}
          value={0}
          valueText={copy.countingValue}
          stateWord={copy.inProgress}
          indeterminate
        />
      ) : (
        <Meter
          label={copy.importing}
          value={42}
          valueText={copy.importingValue}
          stateWord={copy.inProgress}
        />
      )}
      <Meter
        label={copy.done}
        value={100}
        valueText={copy.doneValue}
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
  state: RowsState;
  retry: () => void;
}) {
  const [selected, setSelected] = useState("r2");
  const [descending, setDescending] = useState(true);
  const shown = frameState(state);
  const rows =
    state.status === "ready"
      ? [...state.rows].sort((a, b) => (descending ? b.notes - a.notes : a.notes - b.notes))
      : [];
  return (
    <Block title={copy.heading} meta={copy.states[shown]}>
      {state.status === "loading" ? (
        <LoadingState t={t}>
          <SkeletonRows rows={4} className="h-32" />
        </LoadingState>
      ) : state.status === "error" ? (
        <ErrorState t={t} message={copy.errorMessage} kept={copy.errorKept} onRetry={retry} />
      ) : rows.length === 0 ? (
        <EmptyState
          headline={copy.emptyHeadline}
          variant="compact"
          action={<Button variant="primary">{copy.emptyAction}</Button>}
        >
          {copy.emptyBody}
        </EmptyState>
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
                <TableHead numeric>{copy.updated}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  selected={row.id === selected}
                  onActivate={() => setSelected(row.id)}
                >
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell className="text-secondary-foreground">{row.kind}</TableCell>
                  <TableCell numeric>{row.notes}</TableCell>
                  <TableCell numeric className="text-secondary-foreground">
                    {row.updated}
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

function ToastBlock({ copy }: { copy: ControlsGalleryCopy["toasts"] }) {
  const toasts: ToastItem[] = [
    { id: 1, tone: "success", text: copy.success },
    { id: 2, tone: "error", text: copy.error },
    { id: 3, tone: "info", text: copy.info }
  ];
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 gap-2">
        {toasts.map((toast) => (
          <ToastCard
            key={toast.id}
            toast={toast}
            dismissLabel={copy.dismiss}
            onDismiss={noop}
            announce={false}
          />
        ))}
      </div>
    </Block>
  );
}

/**
 * The feedback primitives: meters, the table and toasts. `load` answers the table's records (the
 * screen module's fake `window.app`); the table and the first meter follow that load.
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
  const { state, retry } = useRows(load);
  return (
    <div
      data-surface="primitives-feedback"
      data-state={frameState(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.feedbackTitle}</h1>
      <div className="min-w-0 columns-2 gap-4 xl:columns-3 [&>section]:mb-4 [&>section]:break-inside-avoid">
        <SliderBlock copy={copy.slider} locale={copy.locale} />
        <ToggleBlock copy={copy.toggle} />
        <MeterBlock copy={copy.meter} state={state} />
        <TableBlock t={t} copy={copy.table} state={state} retry={retry} />
        <ToastBlock copy={copy.toasts} />
      </div>
    </div>
  );
}
