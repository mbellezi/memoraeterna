import { useId, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { ErrorState } from "./error-state";
import { percent, percentUnit } from "./gallery-format";
import { NumberField } from "./number-field";
import type { ControlsGalleryCopy } from "./primitives-controls";
import { Block } from "./primitives-forms";
import { LoadingState, SkeletonRows } from "./skeleton";
import { Slider } from "./slider";
import { Switch } from "./toggle-switch";
import { Field, FieldDescription, FieldError } from "./text-field";
import { ToastCard, type ToastItem } from "./toast";
import { galleryFrame, useGalleryLoad, type GalleryLoad } from "./use-gallery-load";

/**
 * The settings gallery (T199): the number fields, the sliders, the switches and the toasts, for the
 * captures and for anyone choosing a control. A developer reference like the other galleries: nothing
 * imports it except its screen module, and its words come from that module (`ControlsGalleryCopy`, in
 * the capture's language), not from the product's locales.
 *
 * The read-only count of notes is live: it loads a number and shows the state that load is in, which is
 * what the frame reports (loading, failed, no value yet, the number). Two columns with a fixed set of
 * cards each, in every state and at both widths.
 */
const noop = () => undefined;

function NumberBlock({
  t,
  copy,
  locale,
  state,
  retry
}: {
  t: Translator;
  copy: ControlsGalleryCopy["number"];
  locale: string;
  state: GalleryLoad<number>;
  retry: () => void;
}) {
  const [from, setFrom] = useState<number | null>(1);
  const [to, setTo] = useState<number | null>(24);
  const [budget, setBudget] = useState<number | null>(12.5);
  const [confidence, setConfidence] = useState<number | null>(80);
  const yearErrorId = useId();
  const count = state.status === "ready" ? (state.items[0] ?? null) : null;
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <Field label={copy.from}>
          {({ id }) => (
            <NumberField
              id={id}
              value={from}
              onValueChange={setFrom}
              min={1}
              max={900}
              suffix={copy.pages}
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
        <Field label={copy.to}>
          {({ id }) => (
            <NumberField
              id={id}
              value={to}
              onValueChange={setTo}
              min={1}
              max={900}
              suffix={copy.pages}
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
        <Field label={copy.budget}>
          {({ id }) => (
            <NumberField
              id={id}
              data-sample="number"
              value={budget}
              onValueChange={setBudget}
              min={0}
              step={0.5}
              prefix={copy.currency}
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
        <Field label={copy.confidence}>
          {({ id }) => (
            <NumberField
              id={id}
              value={confidence}
              onValueChange={setConfidence}
              min={0}
              max={100}
              step={5}
              suffix={percentUnit(locale)}
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
        <div className="grid min-w-0 content-start gap-1.5">
          <Field label={copy.year}>
            {({ id }) => (
              <NumberField
                id={id}
                aria-describedby={yearErrorId}
                value={null}
                invalid
                onValueChange={noop}
                invalidMessage={copy.unreadable}
                locale={locale}
                className="w-full"
              />
            )}
          </Field>
          <FieldError id={yearErrorId}>{copy.yearError}</FieldError>
        </div>
        <Field label={copy.cap} description={copy.capHelp}>
          {({ id, describedBy }) => (
            <NumberField
              id={id}
              aria-describedby={describedBy}
              value={4}
              disabled
              onValueChange={noop}
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        {/* The count is read first: loading, failed, none yet, or the number. */}
        {state.status === "loading" ? (
          <LoadingState t={t}>
            <SkeletonRows rows={1} className="h-12" />
          </LoadingState>
        ) : state.status === "error" ? (
          <ErrorState
            t={t}
            message={copy.countErrorMessage}
            kept={copy.countErrorKept}
            onRetry={retry}
          />
        ) : (
          <Field label={copy.count} description={count === null ? copy.countEmpty : copy.countHelp}>
            {({ id, describedBy }) => (
              <NumberField
                id={id}
                aria-describedby={describedBy}
                value={count}
                readOnly
                placeholder="—"
                onValueChange={noop}
                invalidMessage={copy.unreadable}
                locale={locale}
              />
            )}
          </Field>
        )}
      </div>
    </Block>
  );
}

function SliderBlock({ copy, locale }: { copy: ControlsGalleryCopy["slider"]; locale: string }) {
  const [threshold, setThreshold] = useState(0.35);
  const format = (value: number) => percent(locale, value);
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
            format={format}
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
            format={format}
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

function ToastBlock({ copy }: { copy: ControlsGalleryCopy["toasts"] }) {
  const toasts: ToastItem[] = [
    { id: 1, tone: "success", text: copy.success },
    { id: 2, tone: "error", text: copy.error },
    { id: 3, tone: "info", text: copy.info },
    { id: 4, tone: "info", text: copy.long }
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
 * The number fields, sliders, switches and toasts. `load` answers the count of notes (the screen
 * module's fake `window.app`); the frame follows that load.
 */
export function PrimitivesSettings({
  t,
  copy,
  load
}: {
  t: Translator;
  copy: ControlsGalleryCopy;
  load: () => Promise<readonly number[]>;
}): ReactNode {
  const { state, retry } = useGalleryLoad(load);
  return (
    <div
      data-surface="primitives-settings"
      data-state={galleryFrame(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.settingsTitle}</h1>
      <div className="grid min-w-0 grid-cols-2 items-stretch gap-4">
        <div className="flex min-w-0 flex-col gap-4 [&>section:last-child]:flex-1">
          <NumberBlock t={t} copy={copy.number} locale={copy.locale} state={state} retry={retry} />
          <SliderBlock copy={copy.slider} locale={copy.locale} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 [&>section:last-child]:flex-1">
          <ToggleBlock copy={copy.toggle} />
          <ToastBlock copy={copy.toasts} />
        </div>
      </div>
    </div>
  );
}
