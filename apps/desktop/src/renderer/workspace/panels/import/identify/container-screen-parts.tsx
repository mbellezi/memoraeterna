import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SourceItemType } from "@app/domain";

import { importChunkBasis } from "../../../../components/onboarding/import-estimate";
import { planOfMode } from "../../../add/add-model";
import type { PanelLoadState } from "../../../PanelFrame";
import { Composer } from "../Composer";
import type { SaveOutcome } from "../composer/composer-save";
import { composerSession } from "../composer/composer-session";
import { ModeChip } from "../composer/ModeChip";
import type { FormValues } from "../descriptor-values";
import { ImportEstimate } from "../ImportEstimate";
import { screenT as t } from "../screen-frame";

/**
 * Screens only (T242): the container entry as the import panel opens it from Add's "Novo livro,
 * revista ou artigo…", with the direct save the app gives it (a save that answers at once), and a
 * wrapper that reports the state only once the page shows what the frame is about (the records of a
 * title wait 900 ms).
 */

const noop = () => undefined;

export function EntryComposer({
  kind = "Book",
  entry,
  enrichment,
  values = {}
}: {
  kind?: SourceItemType;
  entry: string;
  enrichment: boolean;
  values?: FormValues;
}) {
  useState(() => {
    composerSession.reset();
    return null;
  });
  const save = (): Promise<SaveOutcome> => Promise.resolve({ status: "saved" });
  return (
    <Composer
      t={t}
      initialKind={kind}
      initialFocus="catalogue"
      enrichmentEnabled={enrichment}
      modeName={t("addFlow.modes.secondBrain.name")}
      initialCatalogueEntry={entry}
      initialValues={values}
      onContinue={noop}
      onCancel={noop}
      onOpenSettings={noop}
      direct={{
        save,
        modeChip: (
          <ModeChip
            t={t}
            mode="secondBrain"
            modeName={t("addFlow.modes.secondBrain.name")}
            readiness={{ status: "ready", writer: true }}
            onMode={noop}
          />
        ),
        estimate: (text) => (
          <ImportEstimate
            t={t}
            variant="caption"
            note
            plan={planOfMode("secondBrain")}
            model="gpt-4.1"
            basis={importChunkBasis({ origin: "manual", content: text, file: null })}
            onOpenAiSettings={noop}
          />
        ),
        notice: null,
        restore: null,
        onDiscardDraft: noop,
        onOpenSource: noop,
        portal: false
      }}
    />
  );
}

/** Reports "loading" until `ready` holds for the page's own box, then the given state. */
export function ReportWhen({
  report,
  ready,
  state,
  children
}: {
  report: (state: PanelLoadState) => void;
  ready: (box: HTMLElement) => boolean;
  state: PanelLoadState;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    report("loading");
    const check = () => {
      if (ready(element)) report(state);
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [report, ready, state]);
  return (
    <div ref={host} className="contents">
      {children}
    </div>
  );
}
