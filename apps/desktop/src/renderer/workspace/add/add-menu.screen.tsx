import { useEffect, useState } from "react";

import { writeDraft } from "../panels/import/composer/draft-store";
import { clearRecents, rememberContainer } from "../panels/import/composer/recents";
import { WorkbenchStatus, workbenchStatus } from "../panels/import/composer/workbench-status";
import { screenVariant } from "../panels/import/screen-variant";
import { screenTranslator } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { AddFailureNotice } from "./AddFailureNotice";
import { AddMenu } from "./AddMenu";
import { writerFixtures } from "./add-screen-fixtures";
import { AddFlow } from "./add-flow";

export const surface = "add-menu";

const t = screenTranslator();
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...writerFixtures(true),
    // The picker was canceled: nothing is added and nothing is said.
    "ingestion.extractFileMetadata": null
  },
  empty: {
    ...writerFixtures(false),
    "ingestion.extractFileMetadata": null
  },
  // The picker fails and nothing else does: one failure, told once in the status slot. (The menu's
  // own "could not read the mode" notice is one cause of its own, tested in add-dom.test.tsx.)
  error: writerFixtures(true)
};

/**
 * The variants (`screen-variant.ts`): "continue", Add's "Continuar" group (D47, frame 4a) with three
 * recent containers, the first holding a draft of its chapter 6; "noRecent", ⌘⌥N with no recent
 * container: the status line at the workspace's foot (frame 4c), nothing opened.
 */
const variant = screenVariant;

function seedRecents() {
  clearRecents();
  workbenchStatus.reset();
  if (variant === "noRecent") {
    workbenchStatus.show(t("addFlow.continue.noRecent"));
    return;
  }
  if (variant !== "continue") return;
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000d1",
    title: "Raízes do Brasil",
    type: "Book",
    at: at(50),
    next: { number: "1", title: "Fronteiras da Europa" }
  });
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000c1",
    title: "Piauí nº 218",
    type: "PeriodicalIssue",
    at: at(26)
  });
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000b1",
    title: "Uma breve história do tempo",
    type: "Book",
    at: at(1),
    next: { number: "6", title: "Buracos negros" }
  });
  writeDraft(
    {
      kind: "BookChapter",
      title: "Buracos negros",
      titleEdited: false,
      text: "O termo buraco negro é de origem muito recente.",
      fields: { chapterNumber: "6" },
      savedAt: at(16)
    },
    "00000000-0000-4000-8000-0000000000b1"
  );
}

function newFlow() {
  return new AddFlow({
    api: () => window.app,
    openSource: noop,
    openImportPanel: noop,
    storage: null
  });
}

/**
 * The title bar's right end: the status slot, where a failed add is told, and Adicionar, on one
 * centre line as the bar draws them (W3T L28).
 */
function Strip({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-12 min-w-0 flex-1 items-center justify-end gap-3 pr-1">{children}</div>
  );
}

/**
 * Adicionar over the window's desk. On the left, one whose file picker is used the moment it shows:
 * reading in the loading state, canceled in the others, failed in the error state, told in the
 * status slot beside the button. On the right, the menu held open (its state is the reading of the
 * mode: loading, no model ready, or all well). The first surface in the page gives the capture's
 * state, so the picker's comes first.
 */
function AddScreen() {
  useState(() => {
    seedRecents();
    return null;
  });
  const [menuFlow] = useState(newFlow);
  const [pickFlow] = useState(newFlow);
  useEffect(() => {
    void menuFlow.ensureReadiness();
    void pickFlow.pickFile();
  }, [menuFlow, pickFlow]);
  return (
    <div className="flex min-h-[560px] gap-6 bg-background">
      <Strip>
        <AddFailureNotice t={t} flow={pickFlow} />
        <AddMenu t={t} flow={pickFlow} portal={false} />
      </Strip>
      <Strip>
        <AddMenu t={t} flow={menuFlow} portal={false} openMenu />
      </Strip>
      <WorkbenchStatus label={t("addFlow.continue.statusLabel")} />
    </div>
  );
}

export function render() {
  return <AddScreen />;
}
