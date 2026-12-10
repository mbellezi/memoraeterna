import { useCallback, useEffect, useRef, useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail, SourceReconvertResult } from "../../../../../shared/ipc";
import { Button } from "../../../../components/ui/button";
import { ownText } from "./edit-model";
import type { SourceEdit } from "./use-source-edit";

export type ReconvertSourceCall = (input: {
  sourceItemId: string;
}) => Promise<SourceReconvertResult>;

type ReconvertState =
  | { status: "idle" }
  | { status: "converting"; sourceId: string }
  | { status: "said"; sourceId: string; key: MessageKey; problem: boolean };

/** The message key a refused reconversion carries, else the plain failure. */
function reconvertErrorKey(error: unknown): MessageKey {
  const message = error instanceof Error ? error.message : "";
  const found = /\b((?:errors\.[A-Za-z0-9_.]+)|(?:sourcePage\.reconvert\.[A-Za-z]+))/u.exec(
    message
  );
  return (found?.[1] as MessageKey | undefined) ?? "sourcePage.reconvert.failed";
}

/**
 * A text as two conversions of one file compare: each conversion names its crops afresh, so the
 * crop ids are left out (the same file gives the same text with other ids).
 */
export function comparableText(markdown: string): string {
  return markdown.replace(/memora-asset:[0-9a-f-]{36}/gu, "memora-asset:").trim();
}

/** Whether the source keeps the file it was imported from (the page can convert it again). */
export function keepsOriginal(detail: SourceDetail): boolean {
  return detail.assets.some((asset) => asset.role === "original");
}

/**
 * "Reconverter do original" (F7, the owner's request of 12-10): the source's stored original file
 * converted again with today's conversion (the crops of its pictures, tables and formulas kept) and
 * saved in place of the text as a text edit, like "Ajustar transcrição": the earlier text stays
 * among the versions and the notes can be updated from the new one. Offered on a source with its own
 * text, a stored original and no parts (a source split into parts keeps its text in them). A text
 * that changed while the file was converted is not replaced.
 */
export function useSourceReconvert({
  detail,
  edit,
  hasParts,
  call
}: {
  detail: SourceDetail;
  edit: SourceEdit;
  hasParts: boolean;
  call?: ReconvertSourceCall;
}) {
  const [state, setState] = useState<ReconvertState>({ status: "idle" });
  const latest = useRef({ detail, edit });
  useEffect(() => {
    latest.current = { detail, edit };
  });
  const available = !hasParts && ownText(detail) !== null && keepsOriginal(detail);
  const shown = state.status !== "idle" && state.sourceId === detail.id ? state : null;
  const reconvert = useCallback(async () => {
    const start = latest.current.detail;
    const sent = ownText(start);
    if (sent === null) return;
    setState({ status: "converting", sourceId: start.id });
    const say = (key: MessageKey, problem: boolean) =>
      setState({ status: "said", sourceId: start.id, key, problem });
    try {
      const run = call ?? ((input) => window.app.ingestion.reconvertSource(input));
      const result = await run({ sourceItemId: start.id });
      const now = latest.current;
      if (now.detail.id !== start.id) return;
      if (ownText(now.detail) !== sent || now.edit.session.kind !== "none") {
        say("sourcePage.reconvert.changed", true);
        return;
      }
      if (comparableText(result.markdown) === comparableText(sent)) {
        say("sourcePage.reconvert.unchanged", false);
        return;
      }
      const saved = await now.edit.saveTextAs(result.markdown);
      if (!saved) {
        // The editor stays open on the converted text and says why it did not save.
        setState({ status: "idle" });
        return;
      }
      say("sourcePage.reconvert.done", false);
    } catch (error) {
      say(reconvertErrorKey(error), true);
    }
  }, [call]);
  return { available, state: shown, reconvert };
}

export type SourceReconvert = ReturnType<typeof useSourceReconvert>;

/** The button beside "Editar texto" and the line that says how the reconversion went. */
export function SourceReconvertButton({
  t,
  reconvert,
  unavailable,
  reasonId
}: {
  t: Translator;
  reconvert: SourceReconvert;
  /** Another edit is open or a run holds the source (the bar says why). */
  unavailable: boolean;
  reasonId: string;
}) {
  if (!reconvert.available) return null;
  const running = reconvert.state?.status === "converting";
  const said = reconvert.state?.status === "said" ? reconvert.state : null;
  return (
    <>
      <Button
        variant="secondary"
        data-source-reconvert=""
        unavailable={unavailable && !running}
        busy={running}
        aria-describedby={unavailable && !running ? reasonId : undefined}
        onClick={() => {
          if (!unavailable && !running) void reconvert.reconvert();
        }}
      >
        {running ? (
          <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
        ) : (
          <FileDown aria-hidden="true" />
        )}
        {t("sourcePage.reconvert.action")}
      </Button>
      <span
        role="status"
        aria-live="polite"
        data-source-reconvert-status={
          said ? (said.problem ? "problem" : "done") : running ? "running" : ""
        }
        className={said?.problem ? "text-sm text-danger" : "text-sm text-secondary-foreground"}
      >
        {running ? t("sourcePage.reconvert.converting") : said ? t(said.key) : ""}
      </span>
    </>
  );
}
