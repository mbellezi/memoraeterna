import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, WandSparkles } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail, TranscriptTidyResult } from "../../../../../shared/ipc";
import { Button } from "../../../../components/ui/button";
import { isSingular } from "../../../../lib/plural";
import { ownText } from "./edit-model";
import { transcriptSection, withTranscript } from "./transcript-section";
import type { SourceEdit } from "./use-source-edit";

export type TidyTranscriptCall = (input: {
  sourceItemId: string;
  text: string;
  language: string;
}) => Promise<TranscriptTidyResult>;

type TidyState =
  | { status: "idle" }
  | { status: "tidying"; sourceId: string }
  | { status: "said"; sourceId: string; key: MessageKey; count?: number; problem: boolean };

/** The message key a refused tidy carries, else the plain failure. */
function tidyErrorKey(error: unknown): MessageKey {
  const message = error instanceof Error ? error.message : "";
  const found = /\b((?:errors\.[A-Za-z0-9_.]+)|(?:sourcePage\.transcript\.[A-Za-z]+))/u.exec(
    message
  );
  return (found?.[1] as MessageKey | undefined) ?? "sourcePage.transcript.failed";
}

/**
 * "Ajustar transcrição" (F7, the owner's request of 11-29): a video source's transcript tidied by
 * the writing model (punctuation, case, paragraphs; the words are kept by the main process) and
 * saved in its place as a text edit, so the earlier text stays among the versions and the notes can
 * be updated from the new one. The page holds the state, so a tab change does not lose a tidy that
 * is running; another source in the page drops it.
 */
export function useTranscriptTidy({
  detail,
  edit,
  call
}: {
  detail: SourceDetail;
  edit: SourceEdit;
  call?: TidyTranscriptCall;
}) {
  const [state, setState] = useState<TidyState>({ status: "idle" });
  const latest = useRef({ detail, edit });
  useEffect(() => {
    latest.current = { detail, edit };
  });
  const section = detail.type === "Video" ? transcriptSection(ownText(detail)) : null;
  const shown = state.status !== "idle" && state.sourceId === detail.id ? state : null;

  const tidy = useCallback(async () => {
    const start = latest.current.detail;
    const sent = transcriptSection(ownText(start));
    if (!sent) return;
    setState({ status: "tidying", sourceId: start.id });
    const say = (key: MessageKey, problem: boolean, count?: number) =>
      setState({
        status: "said",
        sourceId: start.id,
        key,
        problem,
        ...(count === undefined ? {} : { count })
      });
    try {
      const run = call ?? ((input) => window.app.ingestion.tidyTranscript(input));
      const result = await run({
        sourceItemId: start.id,
        text: sent.body,
        language: start.documents[0]?.language ?? start.language
      });
      const now = latest.current;
      if (now.detail.id !== start.id) return;
      const text = ownText(now.detail);
      const current = transcriptSection(text);
      if (text === null || current?.body !== sent.body || now.edit.session.kind !== "none") {
        say("sourcePage.transcript.changed", true);
        return;
      }
      if (result.text.trim() === current.body) {
        say("sourcePage.transcript.unchanged", false);
        return;
      }
      const saved = await now.edit.saveTextAs(withTranscript(text, current, result.text));
      if (!saved) {
        // The editor stays open on the tidied text and says why it did not save.
        setState({ status: "idle" });
        return;
      }
      if (result.kept === 0) say("sourcePage.transcript.tidied", false);
      // How many passages stayed as they were; the button picks the singular or plural line.
      else say("sourcePage.transcript.partialOther", false, result.kept);
    } catch (error) {
      say(tidyErrorKey(error), true);
    }
  }, [call]);

  return { available: section !== null, state: shown, tidy };
}

export type TranscriptTidy = ReturnType<typeof useTranscriptTidy>;

/** The button beside "Editar texto" and the line that says how the tidy went. */
export function TranscriptTidyButton({
  t,
  tidy,
  unavailable,
  reasonId
}: {
  t: Translator;
  tidy: TranscriptTidy;
  /** Another edit is open or a run holds the source (the bar says why). */
  unavailable: boolean;
  reasonId: string;
}) {
  if (!tidy.available) return null;
  const running = tidy.state?.status === "tidying";
  const said = tidy.state?.status === "said" ? tidy.state : null;
  return (
    <>
      <Button
        variant="secondary"
        data-transcript-tidy=""
        unavailable={unavailable && !running}
        busy={running}
        aria-describedby={unavailable && !running ? reasonId : undefined}
        onClick={() => {
          if (!unavailable && !running) void tidy.tidy();
        }}
      >
        {running ? (
          <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
        ) : (
          <WandSparkles aria-hidden="true" />
        )}
        {t("sourcePage.transcript.tidy")}
      </Button>
      <span
        role="status"
        aria-live="polite"
        data-transcript-tidy-status={
          said ? (said.problem ? "problem" : "done") : running ? "running" : ""
        }
        className={said?.problem ? "text-sm text-danger" : "text-sm text-secondary-foreground"}
      >
        {running
          ? t("sourcePage.transcript.tidying")
          : said
            ? said.count === undefined
              ? t(said.key)
              : t(
                  isSingular(t.locale, said.count)
                    ? "sourcePage.transcript.partialOne"
                    : "sourcePage.transcript.partialOther",
                  { values: { count: said.count } }
                )
            : ""}
      </span>
    </>
  );
}
