import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { sourceFixtureAddress, sourcePanelFixtures } from "../source/source-panel-fixtures";
import { ImportHost } from "./ImportHost";
import type { SourceEditFormProps } from "./SourceEditForm";
import { FramedImportNext, screenT as t } from "./screen-frame";

export const surface = "import-edit-next";

const sourceId = sourceFixtureAddress.replace("memora://source/", "");
/** The Source panel's "Editar fonte" opens this address. */
const address = `memora://import?source=${sourceId}`;
const noop = () => undefined;
/** Two fields changed, as the design draws it: the dots and the footer count agree. */
const changes: NonNullable<SourceEditFormProps["initialChanges"]> = {
  subtitle: "Notas da aula",
  tags: "memória, testagem"
};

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
};

function ImportEditNextScreen() {
  return (
    <FramedImportNext
      surface={surface}
      address={address}
      title={t("addFlow.importPanel.editTitle")}
    >
      {(report) => (
        <ImportHost
          t={t}
          address={address}
          active
          onState={report}
          onOpen={noop}
          onCancel={noop}
          portal={false}
          editChanges={changes}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ImportEditNextScreen />;
}
