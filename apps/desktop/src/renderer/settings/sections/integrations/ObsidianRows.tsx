import { useState } from "react";
import { FolderOpen } from "lucide-react";

import type { ObsidianSyncStatus, StorageSettings } from "../../../../shared/ipc";
import type { SettingEntryV2 } from "../../../../shared/settings-registry";
import { Button } from "../../../components/ui/button";
import { Meter } from "../../../components/ui/meter";
import { Skeleton } from "../../../components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import {
  obsidianSyncModeOf,
  obsidianSyncModePatch
} from "../../../components/settings/merged-controls";
import { InlineAction } from "../../InlineAction";
import { ReadProblem, StatusLine } from "../../SettingControls";
import { RegistryRow } from "../../SettingRow";
import { useSettings } from "../../settings-context";
import { labelOf } from "../../settings-model";
import {
  obsidianSyncModes,
  syncLine,
  syncModeLabel,
  syncModeOfValue,
  type ObsidianSyncMode
} from "./integrations-model";
import type { Loaded } from "./use-integrations-data";

interface StorageProps {
  storage: Loaded<StorageSettings>;
  apply: (value: StorageSettings) => void;
  retry: () => void;
}

/**
 * The vault folder (Settings › Integrations › Obsidian): where it is, and "Choose folder", which
 * opens the system's folder picker through main (the renderer never receives a path from the
 * picker, only the stored setting). Choosing first is what lets the sync switch on.
 */
export function VaultRow({
  entry,
  storage,
  apply,
  retry
}: StorageProps & { entry: SettingEntryV2 }) {
  const { t } = useSettings();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const path = storage.status === "ready" ? storage.value.obsidianVaultPath?.trim() || null : null;

  const choose = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const next = await window.app.settings.selectObsidianVault();
      if (next) apply(next);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <RegistryRow
      entry={entry}
      defaultLabel={t("settingsIntegrations.vault.none")}
      control={
        <Button disabled={busy || storage.status !== "ready"} onClick={() => void choose()}>
          <FolderOpen aria-hidden="true" />
          {t(path ? "settingsIntegrations.vault.change" : "settingsIntegrations.vault.choose")}
        </Button>
      }
      note={
        <div className="grid gap-1">
          {storage.status === "loading" ? (
            <Skeleton className="h-3.5 w-56" />
          ) : storage.status === "failed" ? (
            <ReadProblem
              t={t}
              message={t("settingsIntegrations.vault.readFailed")}
              onRetry={retry}
            />
          ) : path ? (
            <span title={path} className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">
              {path}
            </span>
          ) : (
            <span className="grid gap-1">
              <span className="text-sm text-muted-foreground">
                {t("settingsIntegrations.vault.none")}
              </span>
              {/* The one place that says what the rows below wait for. */}
              <span>{t("settingsIntegrations.sync.needsVault")}</span>
            </span>
          )}
          {failed ? (
            <StatusLine tone="warn" role="status">
              {t("settingsIntegrations.vault.pickFailed")}
            </StatusLine>
          ) : null}
        </div>
      }
    />
  );
}

/**
 * Off, On or Paused (the two stored switches as one control): Paused keeps everything configured and
 * synchronizes nothing. On and Paused wait for a vault. Under it, how the last run went and "Sync now".
 */
export function SyncRow({
  entry,
  storage,
  apply,
  sync,
  retrySync,
  waiting
}: Omit<StorageProps, "retry"> & {
  entry: SettingEntryV2;
  sync: Loaded<ObsidianSyncStatus>;
  retrySync: () => void;
  /** How many things wait in "Vault reviews" below: the sync line names that count, not its own. */
  waiting: number;
}) {
  const settings = useSettings();
  const { t } = settings;
  const [choice, setChoice] = useState<ObsidianSyncMode | null>(null);
  const [failed, setFailed] = useState(false);
  const [runFailed, setRunFailed] = useState(false);
  const [starting, setStarting] = useState(false);
  const stored: ObsidianSyncMode =
    storage.status === "ready"
      ? obsidianSyncModeOf(storage.value)
      : syncModeOfValue(settings.describe(entry.id)?.value);
  const mode = choice ?? stored;
  const hasVault = storage.status === "ready" && Boolean(storage.value.obsidianVaultPath?.trim());
  const label = labelOf(t, entry);
  // The row waits for a vault: its words and its segments say so together (the Vault row above says what to do).
  const needsVault = storage.status === "ready" && !hasVault;

  const pick = async (next: ObsidianSyncMode) => {
    if (next === mode) return;
    setChoice(next);
    setFailed(false);
    try {
      apply(await window.app.settings.update(obsidianSyncModePatch(next)));
    } catch {
      setFailed(true);
    } finally {
      setChoice(null);
    }
  };

  const line = sync.status === "ready" ? syncLine(t, mode, sync.value, new Date(), waiting) : null;
  const runNow = async () => {
    setStarting(true);
    setRunFailed(false);
    try {
      await window.app.obsidian.startSync();
    } catch {
      setRunFailed(true);
    } finally {
      setStarting(false);
    }
  };

  return (
    <RegistryRow
      entry={entry}
      unavailable={needsVault && mode === "off"}
      unavailableReason={t("settingsIntegrations.vault.waits")}
      defaultLabel={t(syncModeLabel.off)}
      control={
        storage.status === "loading" ? (
          <Skeleton className="h-8 w-56 rounded-lg" />
        ) : (
          <ToggleGroup<ObsidianSyncMode>
            label={label}
            value={mode}
            onValueChange={(next) => void pick(next)}
          >
            {obsidianSyncModes.map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                disabled={
                  storage.status !== "ready" || (value !== "off" && !hasVault && value !== mode)
                }
              >
                {t(syncModeLabel[value])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )
      }
      note={
        <div className="grid gap-1.5">
          {failed ? (
            <StatusLine tone="warn" role="status">
              {t("settingsIntegrations.sync.saveFailed")}
            </StatusLine>
          ) : null}
          {runFailed ? (
            <StatusLine tone="warn" role="status">
              {t("settingsIntegrations.sync.runFailed")}
            </StatusLine>
          ) : null}
          {mode !== "off" && sync.status === "loading" ? <Skeleton className="h-3.5 w-48" /> : null}
          {mode !== "off" && sync.status === "failed" ? (
            <ReadProblem
              t={t}
              message={t("settingsIntegrations.sync.statusFailed")}
              onRetry={retrySync}
            />
          ) : null}
          {line ? (
            <div className="grid gap-1.5">
              <StatusLine tone={line.tone} role="status" plain>
                {line.review ? (
                  <>
                    {/* The count never splits: it moves to the next line whole. */}
                    {line.review.lead}&nbsp;·{" "}
                    <span className="whitespace-nowrap">{line.review.count}</span>
                  </>
                ) : (
                  line.text
                )}
                {line.canRun ? (
                  <>
                    {/* No dot between, and a space instead of a margin: a margin would indent the
                        action when it wraps to the next line, a space collapses there. */}{" "}
                    <span className="inline-block whitespace-nowrap">
                      <InlineAction size="xs" disabled={starting} onClick={() => void runNow()}>
                        {t("settingsIntegrations.sync.now")}
                      </InlineAction>
                    </span>
                  </>
                ) : null}
              </StatusLine>
              {line.progress !== null ? (
                <Meter
                  label={line.text}
                  hideLabel
                  value={Math.round(line.progress * 100)}
                  valueText={new Intl.NumberFormat(t.locale, {
                    style: "percent",
                    maximumFractionDigits: 0
                  }).format(line.progress)}
                  className="w-56 max-w-full"
                />
              ) : null}
            </div>
          ) : null}
        </div>
      }
    />
  );
}
