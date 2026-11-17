import { useEffect, useId, useRef } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import type { CodexDisconnect } from "./ai-model";
import { AreaNotice } from "./ai-parts";
import { routeLabel } from "./route-labels";

export type DisconnectState = "loading" | "empty" | "error" | "success";

/**
 * The state the confirmation reports: the request running, then its failure, then "no job uses it"
 * (only the models and the sign-in go), else the jobs that lose their model.
 */
export function disconnectState(
  plan: CodexDisconnect,
  working: boolean,
  problem: string | undefined
): DisconnectState {
  if (working) return "loading";
  if (problem) return "error";
  return plan.routes.length === 0 ? "empty" : "success";
}

/**
 * The question under the ChatGPT row before it is disconnected (design record §7.6): what goes, which
 * jobs lose their model and what stays, in the person's words. Cancel has the focus, Escape cancels,
 * and the destructive button is last. A failure is said in place and the question stays open; no
 * credential is ever shown. It carries its own `data-surface` and `data-state`, as the overlays do.
 */
export function CodexDisconnectAsk({
  t,
  plan,
  working,
  problem,
  onConfirm,
  onCancel
}: {
  t: Translator;
  plan: CodexDisconnect;
  working: boolean;
  /** The failure of the last try, in the person's words. */
  problem: string | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Cancel is the default: Enter never reaches the destructive button first.
  useEffect(() => cancelRef.current?.focus(), []);

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-busy={working || undefined}
      data-surface="settings-ai-disconnect"
      data-state={disconnectState(plan, working, problem)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || working) return;
        event.stopPropagation();
        onCancel();
      }}
      className="grid max-w-[30rem] gap-2 rounded-lg border border-border-strong bg-soft p-3 text-sm text-secondary-foreground"
    >
      <p id={titleId} className="m-0 font-semibold text-foreground">
        {t("settingsAi.providers.disconnect.title")}
      </p>
      <p className="m-0 [text-wrap:pretty]">{t("settingsAi.providers.disconnect.body")}</p>
      {plan.routes.length > 0 ? (
        <div className="grid gap-1">
          <p className="m-0 [text-wrap:pretty]">
            {t("settingsAi.providers.disconnect.routesLead")}
          </p>
          <ul className="m-0 grid list-none gap-1 p-0">
            {plan.routes.map(({ route, modelId }) => (
              <li key={route} className="flex min-w-0 items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-2 size-1 flex-none rounded-full bg-border-strong"
                />
                <span className="min-w-0 break-words text-foreground">
                  {routeLabel(t, route)}
                  {modelId ? (
                    <span className="text-muted-foreground">{` · ${modelId}`}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="m-0 [text-wrap:pretty]">{t("settingsAi.providers.disconnect.noRoutes")}</p>
      )}
      <p className="m-0 text-xs text-muted-foreground [text-wrap:pretty]">
        {t("settingsAi.providers.disconnect.stays")}
      </p>
      <AreaNotice message={problem} />
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button ref={cancelRef} disabled={working} onClick={onCancel}>
          {t("shell.actions.cancel")}
        </Button>
        <Button variant="danger" disabled={working} onClick={onConfirm}>
          {working
            ? t("settingsAi.providers.action.disconnecting")
            : t("settingsAi.providers.action.disconnect")}
        </Button>
      </div>
    </div>
  );
}
