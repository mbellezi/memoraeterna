import { useId, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { Button } from "./button";
import { ErrorState } from "./error-state";
import { Input } from "./input";
import { NumberField } from "./number-field";
import { Block } from "./primitives-forms";
import { Select } from "./select";
import { LoadingState, SkeletonRows } from "./skeleton";
import { RunningRing } from "./solid-glyphs";
import { TagInput } from "./tag-input";
import { galleryFrame, useGalleryLoad, type GalleryLoad } from "./use-gallery-load";
import { Field, FieldDescription, FieldError, TextField } from "./text-field";

/**
 * The controls gallery (T199): the second half of D17's primitives (text and number fields, tag field) and the button in every state it can rest in (rest,
 * disabled, working, unavailable, pressed; focus with `--focus`; hover is not capturable), for the
 * captures and for anyone choosing a control. Like the other galleries it is a developer reference:
 * nothing imports it except its screen module, and its words come from that module
 * (`ControlsGalleryCopy`, in the capture's language), not from the product's locales.
 *
 * The tag field is live: it loads the source's tags and shows the state that load is in, which is what
 * the frame reports (loading, failed, no tags yet, the tags); every other control rests in its states at once.
 * The sliders, switches, Meter, table and toasts are in the feedback gallery (`primitives-feedback.tsx`).
 */
/** Every word the gallery shows. */
export interface ControlsGalleryCopy {
  title: string;
  /** The title of the feedback gallery (meters, table, toasts). */
  feedbackTitle: string;
  /** The language of numbers (the decimal mark): `pt-BR` or `en`. */
  locale: string;
  buttons: {
    heading: string;
    rest: string;
    disabled: string;
    variants: {
      primary: string;
      secondary: string;
      ghost: string;
      link: string;
      danger: string;
      dangerOutline: string;
    };
    /** The label every variant's button carries, by variant. */
    labels: {
      primary: string;
      secondary: string;
      ghost: string;
      link: string;
      danger: string;
      dangerOutline: string;
    };
    chips: { heading: string; books: string; articles: string; videos: string; off: string };
    working: { heading: string; action: string; words: string };
    unavailable: { heading: string; action: string; reason: string };
    row: { heading: string; field: string; placeholder: string; save: string; small: string };
    wrap: { heading: string; label: string };
  };
  text: {
    heading: string;
    title: string;
    titleValue: string;
    titleHelp: string;
    titleCount: (count: number) => string;
    summary: string;
    summaryError: string;
    language: string;
    languageValue: string;
    languageHelp: string;
    origin: string;
    originValue: string;
    author: string;
    authorPlaceholder: string;
  };
  number: {
    heading: string;
    from: string;
    to: string;
    pages: string;
    budget: string;
    currency: string;
    confidence: string;
    year: string;
    yearError: string;
    cap: string;
    capHelp: string;
    count: string;
    countValue: string;
    unreadable: string;
  };
  slider: {
    heading: string;
    threshold: string;
    thresholdHelp: string;
    radius: string;
    radiusHelp: string;
  };
  toggle: {
    heading: string;
    pause: string;
    pauseHelp: string;
    sync: string;
    sendUsage: string;
    sendUsageHelp: string;
    lock: string;
    lockHelp: string;
    on: string;
    off: string;
  };
  meter: {
    heading: string;
    importing: string;
    importingValue: string;
    inProgress: string;
    done: string;
    doneValue: string;
    finished: string;
    counting: string;
    countingValue: string;
    topics: string;
    within: string;
    over: string;
    overWord: string;
    budget: string;
    budgetValue: string;
    budgetWord: string;
  };
  table: {
    heading: string;
    states: { loading: string; error: string; empty: string; success: string };
    caption: string;
    name: string;
    kind: string;
    notes: string;
    updated: string;
    errorMessage: string;
    errorKept: string;
    emptyHeadline: string;
    emptyBody: string;
    emptyAction: string;
  };
  tags: {
    heading: string;
    label: string;
    states: { loading: string; error: string; empty: string; success: string };
    errorMessage: string;
    errorKept: string;
    values: readonly string[];
    off: string;
    offValues: readonly string[];
    offHelp: string;
  };
  toasts: {
    heading: string;
    dismiss: string;
    success: string;
    error: string;
    info: string;
  };
}

const noop = () => undefined;

const buttonVariants = [
  ["primary", "primary"],
  ["secondary", "secondary"],
  ["ghost", "ghost"],
  ["link", "link"],
  ["danger", "danger"],
  ["dangerOutline", "danger-outline"]
] as const;

function ButtonsBlock({ copy }: { copy: ControlsGalleryCopy["buttons"] }) {
  const [books, setBooks] = useState(true);
  const [articles, setArticles] = useState(false);
  const [kind, setKind] = useState<string | null>("pdf");
  const reasonId = useId();
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 grid-cols-[minmax(0,5.5rem)_repeat(2,minmax(0,1fr))] items-center gap-x-3 gap-y-2">
        <span />
        <span className="text-xs text-muted-foreground">{copy.rest}</span>
        <span className="text-xs text-muted-foreground">{copy.disabled}</span>
        {buttonVariants.map(([key, variant]) => (
          <div key={key} className="contents">
            <span className="min-w-0 text-xs font-medium text-secondary-foreground">
              {copy.variants[key]}
            </span>
            <span className="flex min-w-0">
              <Button variant={variant}>{copy.labels[key]}</Button>
            </span>
            <span className="flex min-w-0">
              <Button variant={variant} disabled>
                {copy.labels[key]}
              </Button>
            </span>
          </div>
        ))}
      </div>
      <div className="grid min-w-0 gap-2">
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">{copy.chips.heading}</h3>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            variant="chip"
            size="sm"
            data-sample="chip"
            aria-pressed={books}
            onClick={() => setBooks((value) => !value)}
          >
            {copy.chips.books}
          </Button>
          <Button
            variant="chip"
            size="sm"
            aria-pressed={articles}
            onClick={() => setArticles((value) => !value)}
          >
            {copy.chips.articles}
          </Button>
          <Button variant="chip" size="sm" aria-pressed="false" disabled>
            {copy.chips.videos}
          </Button>
          <Button variant="chip" size="sm" aria-pressed="true" disabled>
            {copy.chips.off}
          </Button>
        </div>
      </div>
      <div className="grid min-w-0 gap-2">
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">
          {copy.working.heading}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="primary" busy>
            {copy.working.action}
          </Button>
          <span
            role="status"
            className="flex min-w-0 items-center gap-2 text-sm text-secondary-foreground"
          >
            <RunningRing />
            {copy.working.words}
          </span>
        </div>
      </div>
      <div className="grid min-w-0 gap-2">
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">
          {copy.unavailable.heading}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            variant="danger"
            unavailable
            aria-describedby={reasonId}
            data-sample="unavailable"
          >
            {copy.unavailable.action}
          </Button>
        </div>
        <FieldDescription id={reasonId}>{copy.unavailable.reason}</FieldDescription>
      </div>
      <div className="grid min-w-0 gap-2">
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">{copy.row.heading}</h3>
        {/* A field and a button in one row: one height, so the edges line up. */}
        <div className="flex min-w-0 items-center gap-2" data-sample="field-row">
          <Input
            aria-label={copy.row.field}
            placeholder={copy.row.placeholder}
            className="flex-1"
          />
          <Button variant="primary">{copy.row.save}</Button>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <Select
            aria-label={copy.row.field}
            value={kind}
            onValueChange={setKind}
            options={[
              { value: "pdf", label: "PDF" },
              { value: "epub", label: "EPUB" }
            ]}
            className="flex-1"
          />
          <Button>{copy.row.save}</Button>
          <Button size="sm">{copy.row.small}</Button>
        </div>
      </div>
      <div className="grid min-w-0 gap-2">
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">{copy.wrap.heading}</h3>
        <div className="w-44 min-w-0">
          <Button variant="secondary" className="w-full">
            {copy.wrap.label}
          </Button>
        </div>
      </div>
    </Block>
  );
}

function TextBlock({ copy }: { copy: ControlsGalleryCopy["text"] }) {
  const [title, setTitle] = useState(copy.titleValue);
  const [summary, setSummary] = useState("");
  const [author, setAuthor] = useState("");
  return (
    <Block title={copy.heading}>
      <TextField
        data-sample="text"
        label={copy.title}
        value={title}
        onValueChange={setTitle}
        aside={copy.titleCount(title.length)}
        description={copy.titleHelp}
        autoComplete="off"
      />
      <TextField
        label={copy.summary}
        value={summary}
        onValueChange={setSummary}
        error={copy.summaryError}
      />
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <TextField
          label={copy.language}
          value={copy.languageValue}
          onValueChange={noop}
          disabled
          description={copy.languageHelp}
        />
        <TextField label={copy.origin} value={copy.originValue} onValueChange={noop} readOnly />
      </div>
      <TextField
        label={copy.author}
        value={author}
        onValueChange={setAuthor}
        placeholder={copy.authorPlaceholder}
      />
    </Block>
  );
}

function NumberBlock({ copy, locale }: { copy: ControlsGalleryCopy["number"]; locale: string }) {
  const [from, setFrom] = useState<number | null>(1);
  const [to, setTo] = useState<number | null>(24);
  const [budget, setBudget] = useState<number | null>(12.5);
  const [confidence, setConfidence] = useState<number | null>(80);
  const yearErrorId = useId();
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
              suffix="%"
              invalidMessage={copy.unreadable}
              locale={locale}
              className="w-full"
            />
          )}
        </Field>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-3">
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
      <Field label={copy.count}>
        {({ id }) => (
          <NumberField
            id={id}
            value={Number(copy.countValue)}
            readOnly
            onValueChange={noop}
            invalidMessage={copy.unreadable}
            locale={locale}
          />
        )}
      </Field>
    </Block>
  );
}

function TagsBlock({
  t,
  copy,
  state,
  retry
}: {
  t: Translator;
  copy: ControlsGalleryCopy["tags"];
  state: GalleryLoad<string>;
  retry: () => void;
}) {
  const id = useId();
  const [added, setAdded] = useState<string[] | null>(null);
  const offHelpId = useId();
  const tags = added ?? (state.status === "ready" ? [...state.items] : []);
  return (
    <Block title={copy.heading} meta={copy.states[galleryFrame(state)]}>
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={id} className="text-xs font-medium text-secondary-foreground">
          {copy.label}
        </label>
        {/* The tags of the source are read first: loading, failed, none yet, or the tags. */}
        {state.status === "loading" ? (
          <LoadingState t={t}>
            <SkeletonRows rows={2} className="h-16" />
          </LoadingState>
        ) : state.status === "error" ? (
          <ErrorState t={t} message={copy.errorMessage} kept={copy.errorKept} onRetry={retry} />
        ) : (
          <div data-sample="tags" className="min-w-0">
            <TagInput id={id} value={tags} onChange={setAdded} t={t} />
          </div>
        )}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-off`} className="text-xs font-medium text-secondary-foreground">
          {copy.off}
        </label>
        <TagInput
          id={`${id}-off`}
          value={[...copy.offValues]}
          onChange={noop}
          t={t}
          disabled
          aria-describedby={offHelpId}
        />
        <FieldDescription id={offHelpId}>{copy.offHelp}</FieldDescription>
      </div>
    </Block>
  );
}

/** The form controls: buttons, text and number fields, sliders, switches and the tag field. */
export function PrimitivesControls({
  t,
  copy,
  load
}: {
  t: Translator;
  copy: ControlsGalleryCopy;
  load: () => Promise<readonly string[]>;
}): ReactNode {
  const { state, retry } = useGalleryLoad(load);
  return (
    <div
      data-surface="primitives-controls"
      data-state={galleryFrame(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.title}</h1>
      {/* Balanced columns, two at 960 and three from 1280; a block never breaks across them. */}
      <div className="min-w-0 columns-2 gap-4 xl:columns-3 [&>section]:mb-4 [&>section]:break-inside-avoid">
        <ButtonsBlock copy={copy.buttons} />
        <TextBlock copy={copy.text} />
        <NumberBlock copy={copy.number} locale={copy.locale} />
        <TagsBlock t={t} copy={copy.tags} state={state} retry={retry} />
      </div>
    </div>
  );
}
