import { useId, useState, type ReactNode } from "react";
import { BookOpen, FileText, Mic, Video } from "lucide-react";
import type { Translator } from "@app/i18n";
import { Button } from "./button";
import { ErrorState } from "./error-state";
import { Input } from "./input";
import { Block } from "./primitives-forms";
import { Select } from "./select";
import { LoadingState, SkeletonRows } from "./skeleton";
import { RunningRing } from "./solid-glyphs";
import { TagInput } from "./tag-input";
import { galleryFrame, useGalleryLoad, type GalleryLoad } from "./use-gallery-load";
import { FieldDescription, TextField } from "./text-field";

/**
 * The controls gallery (T199): the button in every state it can rest in (rest, disabled, selected chip,
 * working, unavailable; focus with `--focus`; hover is not capturable), the text fields and the tag
 * field, for the captures and for anyone choosing a control. Like the other galleries it is a developer reference:
 * nothing imports it except its screen module, and its words come from that module
 * (`ControlsGalleryCopy`, in the capture's language), not from the product's locales.
 *
 * The tag field is live: it loads the source's tags and shows the state that load is in, which is what
 * the frame reports (loading, failed, no tags yet, the tags); every other control rests in its states at once.
 * Two columns with a fixed set of cards each, in every state and at both widths; a card takes its own height and the columns align at the top. The number fields,
 * sliders, switches and toasts are in `primitives-settings.tsx`; the Meter and the table in
 * `primitives-feedback.tsx`.
 */
/** Every word the gallery shows. */
export interface ControlsGalleryCopy {
  title: string;
  /** The title of the settings gallery (numbers, sliders, switches, toasts). */
  settingsTitle: string;
  /** The title of the feedback gallery (meters, table). */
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
    chips: {
      heading: string;
      books: string;
      articles: string;
      videos: string;
      podcasts: string;
      /** What each chip's state is called, under it, as the columns above are. */
      states: { selected: string; rest: string; disabled: string; disabledSelected: string };
    };
    working: { heading: string; action: string; words: string };
    unavailable: { heading: string; action: string; reason: string };
    row: { heading: string; field: string; placeholder: string; save: string };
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
    /** The caption under a read-only field: read-only is told by words, not by the fill alone. */
    readOnlyHelp: string;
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
    /** The read-only count of notes, which loads; its caption says it cannot be edited. */
    count: string;
    countHelp: string;
    /** The caption when there is no count yet. */
    countEmpty: string;
    countErrorMessage: string;
    countErrorKept: string;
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
    inProgress: string;
    done: string;
    finished: string;
    /** What the first meter says while its share is not known yet. */
    countingValue: string;
    topics: string;
    within: string;
    over: string;
    overWord: string;
    arrivals: string;
    arrivalsValue: string;
    budgetWithin: string;
    budgetWithinValue: string;
    budget: string;
    budgetValue: string;
    budgetWord: string;
  };
  table: {
    heading: string;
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
    long: string;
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

function Caption({ children }: { children: ReactNode }) {
  return <h3 className="m-0 text-xs font-medium text-secondary-foreground">{children}</h3>;
}

function ButtonsBlock({ copy }: { copy: ControlsGalleryCopy["buttons"] }) {
  const [books, setBooks] = useState(true);
  const [articles, setArticles] = useState(false);
  const [kind, setKind] = useState<string | null>("pdf");
  const reasonId = useId();
  const chips = copy.chips;
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 gap-3">
        <div className="grid min-w-0 grid-cols-[minmax(0,6.5rem)_repeat(2,minmax(0,10rem))] content-start items-center gap-x-3 gap-y-1.5">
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
        <div className="contents">
          <div className="grid min-w-0 gap-2">
            <Caption>{chips.heading}</Caption>
            {/* One row at the chips' own gap; each chip carries the name of its state under it, as the
                columns above name theirs. The caption is as wide as its chip and wraps there. All four
                chips have one neutral icon: a disabled chip draws it in its own ink. */}
            <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-2">
              <div className="grid w-fit gap-1">
                <Button
                  variant="chip"
                  size="sm"
                  data-sample="chip"
                  aria-pressed={books}
                  onClick={() => setBooks((value) => !value)}
                >
                  <BookOpen aria-hidden="true" />
                  {chips.books}
                </Button>
                <span className="text-xs text-muted-foreground">{chips.states.selected}</span>
              </div>
              <div className="grid w-fit gap-1">
                <Button
                  variant="chip"
                  size="sm"
                  aria-pressed={articles}
                  onClick={() => setArticles((value) => !value)}
                >
                  <FileText aria-hidden="true" />
                  {chips.articles}
                </Button>
                <span className="text-xs text-muted-foreground">{chips.states.rest}</span>
              </div>
              <div className="grid w-fit gap-1">
                <Button variant="chip" size="sm" aria-pressed="false" disabled>
                  <Video aria-hidden="true" />
                  {chips.videos}
                </Button>
                <span className="text-xs text-muted-foreground">{chips.states.disabled}</span>
              </div>
              <div className="grid w-fit gap-1">
                <Button variant="chip" size="sm" aria-pressed="true" disabled>
                  <Mic aria-hidden="true" />
                  {chips.podcasts}
                </Button>
                <span className="w-0 min-w-full text-xs text-muted-foreground [text-wrap:balance]">
                  {chips.states.disabledSelected}
                </span>
              </div>
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 items-start gap-x-3">
            <div className="grid min-w-0 gap-2">
              <Caption>{copy.working.heading}</Caption>
              <Button variant="primary" busy className="justify-self-start">
                {copy.working.action}
              </Button>
              <span
                role="status"
                className="flex min-w-0 items-center gap-2 text-xs text-secondary-foreground"
              >
                <RunningRing />
                {copy.working.words}
              </span>
            </div>
            <div className="grid min-w-0 gap-2">
              <Caption>{copy.unavailable.heading}</Caption>
              <Button
                variant="danger"
                unavailable
                aria-describedby={reasonId}
                data-sample="unavailable"
                className="justify-self-start"
              >
                {copy.unavailable.action}
              </Button>
              <FieldDescription id={reasonId}>{copy.unavailable.reason}</FieldDescription>
            </div>
          </div>
          <div className="grid min-w-0 gap-2">
            <Caption>{copy.row.heading}</Caption>
            {/* A button beside a field is always the default 36 px: one height, so the edges line up. */}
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
            </div>
          </div>
          <div className="grid min-w-0 gap-2">
            <Caption>{copy.wrap.heading}</Caption>
            <div className="w-44 min-w-0">
              <Button variant="secondary" className="w-full" data-sample="wrap">
                {copy.wrap.label}
              </Button>
            </div>
          </div>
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
      <div className="grid min-w-0 grid-cols-2 items-start gap-3">
        <TextField
          label={copy.language}
          value={copy.languageValue}
          onValueChange={noop}
          disabled
          description={copy.languageHelp}
        />
        <TextField
          label={copy.origin}
          value={copy.originValue}
          onValueChange={noop}
          readOnly
          description={copy.readOnlyHelp}
        />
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
  const label = "text-xs font-medium text-secondary-foreground";
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 content-start gap-1.5">
        {/* The word the import screen uses for this field, in the person's language. */}
        <label htmlFor={id} className={label}>
          {t("import.metadataFields.tags")}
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
        <label htmlFor={`${id}-off`} className={label}>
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

/**
 * The buttons, the text fields and the tag field. `load` answers the tag field's tags (the screen
 * module's fake `window.app`); the frame follows that load.
 */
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
      {/* Two columns at both widths, the same cards in the same order in every state; the last card of each column grows to the column's end. */}
      <div className="grid min-w-0 grid-cols-2 items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4">
          <ButtonsBlock copy={copy.buttons} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <TextBlock copy={copy.text} />
          <TagsBlock t={t} copy={copy.tags} state={state} retry={retry} />
        </div>
      </div>
    </div>
  );
}
