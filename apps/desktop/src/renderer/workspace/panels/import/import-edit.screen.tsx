import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { title } from "../import.panel";
import { sourceFixtureAddress, sourcePanelFixtures } from "../source/source-panel-fixtures";
import { ImportHost } from "./ImportHost";
import type { SourceEditFormProps } from "./SourceEditForm";
import { FramedImportNext, screenT as t } from "./screen-frame";
import { screenVariant } from "./screen-variant";

export const surface = "import-edit";

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "conflict": the save met a newer version (frame 9c);
 * - "processing": the source is being processed and its text is locked (frame 9d).
 */
const variant = screenVariant;
const block = variant === "conflict" || variant === "processing" ? variant : null;

const sourceId = sourceFixtureAddress.replace("memora://source/", "");
/** The Source panel's "Editar fonte" opens this address. */
const address = `memora://import?source=${sourceId}`;
const noop = () => undefined;
/**
 * Two fields changed, as the design draws it: the dots and the footer count agree; in the run's
 * language. A source generating notes is locked before any typing (9d), so it has none.
 */
const changes: NonNullable<SourceEditFormProps["initialChanges"]> | null =
  block === "processing"
    ? null
    : t.locale === "pt-BR"
      ? { subtitle: "Notas da aula", tags: "memória, testagem" }
      : { subtitle: "Lecture notes", tags: "memory, testing" };

export const fixtures: ScreenModule["fixtures"] = {
  // "Editar fonte" (frame 9a) with two fields changed: the dots and the footer count agree.
  success: {
    ...sourcePanelFixtures(false),
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true }
  },
  // The source to edit is gone: the panel says so and offers the Library.
  empty: {
    ...sourcePanelFixtures(true),
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true }
  }
  // Every call fails: the form could not open, in the page's own anatomy with "Tentar de novo".
};

function ImportEditNextScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={title(null, t, address)}>
      {(report) => (
        <ImportHost
          t={t}
          address={address}
          active
          onState={report}
          onOpen={noop}
          onCancel={noop}
          portal={false}
          {...(changes ? { editChanges: changes } : {})}
          {...(block ? { editBlock: block } : {})}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ImportEditNextScreen />;
}
