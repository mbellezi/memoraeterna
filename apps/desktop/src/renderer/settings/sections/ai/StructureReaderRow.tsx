import { useId } from "react";
import { CloudUpload } from "lucide-react";

import type { AiClassRoutes, AiProfile } from "../../../../shared/ipc";
import type { SettingEntryV2 } from "../../../../shared/settings-registry";
import { Skeleton } from "../../../components/ui/skeleton";
import { SettingRow } from "../../SettingRow";
import { followsWriteFastValue, structureReaderView } from "./ai-model";
import { NativeSelect, StatusLine } from "./ai-parts";
import { useRowProps } from "./ai-rows";
import { providerNamesOf } from "./provider-names";

/**
 * "Structure reading" (F7): the model that reads a document's divisions when the person asks for it
 * in a structure review. By default it follows Quick writing; the person may give it another writing
 * model, local or a provider's. Choosing writes at once and leaves the setup as it is. While its
 * model is a provider's, the row says what that provider receives and when; the review says it again,
 * with the size of the request, before each reading.
 */
export function StructureReaderRow({
  entry,
  routes,
  profiles,
  providers,
  waiting,
  busy,
  onChoose
}: {
  entry: SettingEntryV2;
  /** Null until the routes are read: the row shows a bar where its select will be. */
  routes: AiClassRoutes | null;
  profiles: readonly AiProfile[];
  providers: readonly { id: string; provider: string; displayName: string }[];
  waiting: boolean;
  busy: boolean;
  onChoose: (profileId: string | null) => void;
}) {
  const row = useRowProps(entry);
  const { t } = row;
  const selectId = useId();
  if (!routes)
    return (
      <SettingRow
        {...row}
        control={
          waiting ? <Skeleton className="h-8 w-[18.5rem] max-w-full rounded-md" /> : undefined
        }
      />
    );
  const view = structureReaderView(routes, profiles);
  // The profile chosen stays in the list even when it could not be chosen now.
  const current =
    view.value === followsWriteFastValue
      ? undefined
      : profiles.find((profile) => profile.id === view.value);
  const options =
    current && !view.options.some((option) => option.id === current.id)
      ? [current, ...view.options]
      : view.options;
  const storedName = view.providerName ?? "";
  const provider = providerNamesOf(t, providers).get(storedName) ?? storedName;
  return (
    <SettingRow
      {...row}
      defaultLabel={t("settingsAi.routes.followsWriteFast")}
      control={
        <NativeSelect
          id={selectId}
          aria-label={row.label}
          wrapperClassName="w-[18.5rem]"
          value={view.value}
          disabled={busy}
          onChange={(event) =>
            onChoose(event.target.value === followsWriteFastValue ? null : event.target.value)
          }
        >
          <option value={followsWriteFastValue}>{t("settingsAi.routes.followsWriteFast")}</option>
          {options.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </NativeSelect>
      }
      note={
        <div className="grid gap-1.5">
          {view.modelId ? (
            <span className="text-muted-foreground">
              {view.remote
                ? t("settingsAi.routes.where.remote")
                : t("settingsAi.routes.where.local")}
            </span>
          ) : (
            <span className="text-muted-foreground [text-wrap:pretty]">
              {t("settingsAi.routes.noModel")}
            </span>
          )}
          {view.remote && provider ? (
            <StatusLine
              tone="idle"
              icon={
                <CloudUpload aria-hidden="true" className="size-3.5 text-secondary-foreground" />
              }
            >
              {t("settingsAi.routes.structureSends", { values: { provider } })}
            </StatusLine>
          ) : null}
        </div>
      }
    />
  );
}
