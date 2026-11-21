import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { ErrorState } from "../../../components/ui/error-state";
import { LoadingState } from "../../../components/ui/skeleton";
import { PanelFrame, type PanelLoadState } from "../../PanelFrame";
import { screenTranslator } from "../../screen-locale";
import { layoutCustomProperties } from "../../shell-model";
import { useViewportWidth } from "../../use-workspace";
import { ImportPageSkeleton } from "./page-parts";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The rebuilt import's screens in their real panel frame, on the desk beside one spine (as the old
 * import screens were). `children` gets the frame's state setter; a screen reports what its
 * surface shows.
 */
export function FramedImportNext({
  surface,
  address,
  title,
  children
}: {
  surface: string;
  address: string;
  title: string;
  children: (report: (state: PanelLoadState) => void) => ReactNode;
}) {
  const [state, setState] = useState<PanelLoadState>("loading");
  const report = useCallback((next: PanelLoadState) => setState(next), []);
  const [focusMode, setFocusMode] = useState(false);
  const width = useViewportWidth();
  return (
    <div
      className="flex h-full bg-background"
      style={layoutCustomProperties(width) as CSSProperties}
    >
      <div className="w-(--spine-w) shrink-0 border-r border-border" aria-hidden="true" />
      <div className="flex min-w-0 flex-1">
        <PanelFrame
          t={t}
          surface={surface}
          address={address}
          kind={null}
          kindLabel={title}
          title={title}
          mode="full"
          top
          state={state}
          canBack={false}
          canForward={false}
          onBack={noop}
          onForward={noop}
          onClose={noop}
          focusMode={focusMode}
          onToggleFocusMode={() => setFocusMode((value) => !value)}
          onOpen={noop}
        >
          {children(report)}
        </PanelFrame>
      </div>
    </div>
  );
}

/**
 * A screen of one part of the import (the structure editor, the composer, the options): `probe`
 * reads what the part needs from the fake `window.app`; while it is out the part's skeleton shows,
 * a failure shows the panel's error with "Tentar de novo", and its answer renders the part.
 */
export function ScreenGate<T>({
  probe,
  report,
  render,
  renderError,
  stateOf = () => "success",
  skeleton
}: {
  probe: () => Promise<T>;
  report: (state: PanelLoadState) => void;
  render: (value: T) => ReactNode;
  /** The part's own error, when it has one (a file that could not be read). */
  renderError?: (retry: () => void) => ReactNode;
  stateOf?: (value: T) => PanelLoadState;
  /** The part's own skeleton while it loads (the structure's rows); the page's by default. */
  skeleton?: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [answered, setAnswered] = useState<{
    attempt: number;
    answer: { value: T } | "error";
  } | null>(null);
  const answer = answered?.attempt === attempt ? answered.answer : null;
  useEffect(() => {
    let live = true;
    probe()
      .then((value) => live && setAnswered({ attempt, answer: { value } }))
      .catch(() => live && setAnswered({ attempt, answer: "error" }));
    return () => {
      live = false;
    };
    // The probe is the screen's own constant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  const state: PanelLoadState =
    answer === null ? "loading" : answer === "error" ? "error" : stateOf(answer.value);
  useEffect(() => report(state), [report, state]);
  if (answer === null)
    return <LoadingState t={t}>{skeleton ?? <ImportPageSkeleton />}</LoadingState>;
  if (answer === "error" && renderError) return renderError(() => setAttempt(attempt + 1));
  if (answer === "error")
    return (
      <ErrorState
        t={t}
        message={t("import.flow.openFailed")}
        kept={t("addFlow.importPanel.errors.kept")}
        retryLabel={t("shell.actions.retry")}
        onRetry={() => setAttempt(attempt + 1)}
      />
    );
  return render(answer.value);
}

export { t as screenT };
