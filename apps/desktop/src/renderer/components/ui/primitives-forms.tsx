import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { Checkbox } from "./checkbox";
import { ConfirmDialog } from "./confirm-dialog";
import { Disclosure } from "./disclosure";
import { RadioGroup } from "./radio-group";
import { Select } from "./select";
import { Textarea } from "./textarea";

/**
 * The forms gallery (T198): the form and feedback primitives of D17 in every state the screens tool
 * can show (rest, chosen, disabled, invalid, open; focus with `--focus`), for the captures and for
 * anyone choosing a control. Like the primitives sheet it is a developer reference: nothing imports
 * it except its screen module, and its words come from that module (`FormsGalleryCopy`, in the
 * capture's language), not from the product's locales.
 *
 * The confirmation is live: it loads the records it would delete and shows the state that load is
 * in, which is what the frame reports: working (loading), failed (error), nothing to delete (empty)
 * and ready, its title counting the records (success).
 */
/** Every word the gallery shows. */
export interface FormsGalleryCopy {
  title: string;
  select: {
    heading: string;
    kind: string;
    kinds: { book: string; article: string; page: string; video: string };
    language: string;
    languageValue: string;
    license: string;
    licensePlaceholder: string;
    licenseError: string;
  };
  checkbox: {
    heading: string;
    summary: string;
    summaryHelp: string;
    quotes: string;
    chapters: string;
    chaptersHelp: string;
    audio: string;
    audioHelp: string;
    rights: string;
    rightsError: string;
  };
  radio: {
    heading: string;
    mode: string;
    fast: string;
    fastHelp: string;
    full: string;
    fullHelp: string;
    local: string;
    localHelp: string;
    visibility: string;
    private: string;
    shared: string;
    visibilityError: string;
  };
  textarea: {
    heading: string;
    description: string;
    descriptionValue: string;
    descriptionCount: (count: number) => string;
    note: string;
    noteError: string;
    transcript: string;
    transcriptValue: string;
  };
  disclosure: {
    heading: string;
    details: string;
    detailsMeta: string;
    detailsRows: readonly (readonly [string, string])[];
    more: string;
    moreMeta: string;
  };
  confirm: {
    heading: string;
    /** The state the capture shows, after the heading. */
    states: { loading: string; error: string; empty: string; success: string };
    title: (count: number) => string;
    /** The title while the count is not known (loading, failed). */
    pendingTitle: string;
    description: string;
    action: string;
    working: string;
    emptyTitle: string;
    emptyDescription: string;
  };
}

type RecordsState =
  { status: "loading" } | { status: "error" } | { status: "ready"; ids: readonly string[] };

function useRecords(load: () => Promise<readonly string[]>) {
  const [state, setState] = useState<RecordsState>({ status: "loading" });
  const fetchRows = useCallback(() => {
    load().then(
      (ids) => setState({ status: "ready", ids }),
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

const frameState = (state: RecordsState): "loading" | "error" | "empty" | "success" =>
  state.status === "ready" ? (state.ids.length === 0 ? "empty" : "success") : state.status;

const noop = () => undefined;

function Block({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-lg border border-border bg-surface p-4 [box-shadow:var(--shadow-sheet)]">
      <h2 className="m-0 text-xs font-semibold text-secondary-foreground">
        {title}
        {meta ? <span className="font-normal text-muted-foreground"> · {meta}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** A label over its control, with the reason under it when the value fails its check. */
function Field({
  label,
  aside,
  error,
  children
}: {
  label: string;
  /** Quiet words at the end of the label's line (a count). */
  aside?: ReactNode;
  error?: string;
  children: (ids: { id: string; describedBy?: string }) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="grid min-w-0 content-start gap-1">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-xs font-medium text-secondary-foreground">
          {label}
        </label>
        {aside !== undefined ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{aside}</span>
        ) : null}
      </div>
      {children(error ? { id, describedBy: errorId } : { id })}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}

function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="m-0 text-xs text-danger [text-wrap:pretty]">
      {children}
    </p>
  );
}

function SelectBlock({ copy }: { copy: FormsGalleryCopy["select"] }) {
  const [kind, setKind] = useState<string>("book");
  const kinds = [
    { value: "book", label: copy.kinds.book },
    { value: "article", label: copy.kinds.article },
    { value: "page", label: copy.kinds.page },
    { value: "video", label: copy.kinds.video }
  ];
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <Field label={copy.kind}>
          {({ id }) => <Select id={id} value={kind} onValueChange={setKind} options={kinds} />}
        </Field>
        <Field label={copy.language}>
          {({ id }) => (
            <Select
              id={id}
              disabled
              value="pt-BR"
              onValueChange={noop}
              options={[{ value: "pt-BR", label: copy.languageValue }]}
            />
          )}
        </Field>
      </div>
      <Field label={copy.license} error={copy.licenseError}>
        {({ id, describedBy }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            invalid
            value={null}
            placeholder={copy.licensePlaceholder}
            onValueChange={noop}
            options={[
              { value: "cc-by", label: "CC BY 4.0" },
              { value: "all-rights", label: "©" }
            ]}
          />
        )}
      </Field>
    </Block>
  );
}

function CheckboxBlock({ copy }: { copy: FormsGalleryCopy["checkbox"] }) {
  const [summary, setSummary] = useState(true);
  const [quotes, setQuotes] = useState(false);
  const [chapters, setChapters] = useState<boolean | "indeterminate">("indeterminate");
  return (
    <Block title={copy.heading}>
      <div className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3">
        <Checkbox
          checked={summary}
          onCheckedChange={setSummary}
          label={copy.summary}
          description={copy.summaryHelp}
        />
        <Checkbox
          checked={chapters}
          onCheckedChange={setChapters}
          label={copy.chapters}
          description={copy.chaptersHelp}
        />
        <Checkbox checked={quotes} onCheckedChange={setQuotes} label={copy.quotes} />
        <Checkbox
          checked
          disabled
          onCheckedChange={noop}
          label={copy.audio}
          description={copy.audioHelp}
        />
      </div>
      <div className="grid min-w-0 gap-1">
        <Checkbox checked={false} invalid onCheckedChange={noop} label={copy.rights} />
        <FieldError>
          <span className="pl-6">{copy.rightsError}</span>
        </FieldError>
      </div>
    </Block>
  );
}

function RadioBlock({ copy }: { copy: FormsGalleryCopy["radio"] }) {
  const [mode, setMode] = useState<"fast" | "full" | "local">("full");
  return (
    <Block title={copy.heading}>
      <RadioGroup
        label={copy.mode}
        value={mode}
        onValueChange={setMode}
        options={[
          { value: "fast", label: copy.fast, description: copy.fastHelp },
          { value: "full", label: copy.full, description: copy.fullHelp },
          { value: "local", label: copy.local, description: copy.localHelp, disabled: true }
        ]}
      />
      <div className="grid min-w-0 gap-1">
        <RadioGroup
          label={copy.visibility}
          orientation="horizontal"
          invalid
          value={null}
          onValueChange={noop}
          options={[
            { value: "private", label: copy.private },
            { value: "shared", label: copy.shared }
          ]}
        />
        <FieldError>{copy.visibilityError}</FieldError>
      </div>
    </Block>
  );
}

function TextareaBlock({ copy }: { copy: FormsGalleryCopy["textarea"] }) {
  const [description, setDescription] = useState(copy.descriptionValue);
  return (
    <Block title={copy.heading}>
      <Field label={copy.description} aside={copy.descriptionCount(description.length)}>
        {({ id }) => (
          <Textarea
            id={id}
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
        )}
      </Field>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <Field label={copy.note} error={copy.noteError}>
          {({ id, describedBy }) => (
            <Textarea id={id} aria-describedby={describedBy} rows={2} invalid defaultValue="" />
          )}
        </Field>
        <Field label={copy.transcript}>
          {({ id }) => <Textarea id={id} rows={2} disabled defaultValue={copy.transcriptValue} />}
        </Field>
      </div>
    </Block>
  );
}

function DisclosureBlock({ copy }: { copy: FormsGalleryCopy["disclosure"] }) {
  return (
    <Block title={copy.heading}>
      <Disclosure summary={copy.details} meta={copy.detailsMeta} defaultOpen>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {copy.detailsRows.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-secondary-foreground">{term}</dt>
              <dd className="m-0 min-w-0 text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
      <Disclosure summary={copy.more} meta={copy.moreMeta}>
        <p className="m-0 text-sm text-secondary-foreground">{copy.moreMeta}</p>
      </Disclosure>
    </Block>
  );
}

/**
 * The confirmation, standing open on a stage of its own: the dialog's box sits in the stage's flow
 * (its fixed centring undone), so the stage takes the dialog's height in every state, and a drawn
 * scrim over a sketched page stands for the window behind it. Its
 * state follows the records load (see the file's comment); confirming after a failure loads again.
 */
function ConfirmBlock({
  t,
  copy,
  state,
  retry
}: {
  t: Translator;
  copy: FormsGalleryCopy["confirm"];
  state: RecordsState;
  retry: () => void;
}) {
  const shown = frameState(state);
  const count = state.status === "ready" ? state.ids.length : 0;
  const empty = shown === "empty";
  return (
    <Block title={copy.heading} meta={copy.states[shown]}>
      <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] place-items-center overflow-hidden rounded-md border border-border bg-background p-4">
        <div aria-hidden="true" className="absolute inset-x-0 top-0 grid gap-2 p-4">
          <div className="h-3 w-2/5 rounded-sm bg-soft" />
          <div className="h-3 w-4/5 rounded-sm bg-soft" />
          <div className="h-3 w-3/5 rounded-sm bg-soft" />
        </div>
        <div aria-hidden="true" className="absolute inset-0 bg-[var(--scrim)]" />
        <ConfirmDialog
          t={t}
          open
          modal={false}
          portal={false}
          onOpenChange={noop}
          danger
          title={
            empty
              ? copy.emptyTitle
              : state.status === "ready"
                ? copy.title(count)
                : copy.pendingTitle
          }
          description={empty ? copy.emptyDescription : copy.description}
          confirmLabel={copy.action}
          busyLabel={copy.working}
          busy={state.status === "loading"}
          error={state.status === "error" ? t("ui.confirm.failed") : null}
          canConfirm={!empty}
          onConfirm={() => {
            if (state.status === "error") retry();
          }}
          className="relative! top-auto! left-auto! z-10 max-w-full! translate-x-0! translate-y-0!"
        />
      </div>
    </Block>
  );
}

/** The gallery. `load` answers the records' ids (the screen module's fake `window.app`). */
export function PrimitivesForms({
  t,
  copy,
  load
}: {
  t: Translator;
  copy: FormsGalleryCopy;
  load: () => Promise<readonly string[]>;
}) {
  const { state, retry } = useRecords(load);
  return (
    <div
      data-surface="primitives-forms"
      data-state={frameState(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.title}</h1>
      {/* Balanced columns, two at 960 and three from 1280; a block never breaks across them. */}
      <div className="min-w-0 columns-2 gap-4 xl:columns-3 [&>section]:mb-4 [&>section]:break-inside-avoid">
        <SelectBlock copy={copy.select} />
        <CheckboxBlock copy={copy.checkbox} />
        <RadioBlock copy={copy.radio} />
        <DisclosureBlock copy={copy.disclosure} />
        <TextareaBlock copy={copy.textarea} />
        <ConfirmBlock t={t} copy={copy.confirm} state={state} retry={retry} />
      </div>
    </div>
  );
}
