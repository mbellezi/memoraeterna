import { screenLocale } from "../../../../screen-locale";
import type { ScreenModule } from "../../../../surfaces";
import { FramedSource, useModeSeed } from "../../../source-screen-frame";
import {
  emptyBookDetail,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source-workbench-fixtures";
import { pdfContents, pdfContentsEn, stableReads as stable } from "./contents-fixtures";
import { PlannerSeedContext, type PlannerSeed } from "./Planner";

export const surface = "source-plan-problems";

const locale = screenLocale();
const pt = locale.startsWith("pt");

/**
 * The planner's two moments that stop a save (T242 G5). Success: the PDF's contents pasted and
 * "Guardar plano" refused by a failure: the status says so, the text and the choices stay, nothing
 * was written. Empty: a paste with no line read as a part (a list of front and back matter): every
 * line waits in its place as doubtful, and the status says nothing can be saved yet.
 */
const refused: PlannerSeed = {
  text: pt ? pdfContents : pdfContentsEn,
  choices: { 8: { kind: "keep", number: "" } },
  open: true,
  refused: "failed",
  // G3: main's own reason, said in the line.
  refusedReason: "errors.common.timeout"
};
const unread: PlannerSeed = {
  text: (pt
    ? ["Sumário", "Prefácio", "Agradecimentos", "Notas", "Bibliografia", "Índice remissivo"]
    : ["Contents", "Foreword", "Acknowledgements", "Notes", "Bibliography", "Index"]
  ).join("\n"),
  open: true
};

export const fixtures: ScreenModule["fixtures"] = {
  success: { ...stable(workbenchFixtures({ locale, emptyBook: true })), "screens.seed": refused },
  empty: { ...stable(workbenchFixtures({ locale, emptyBook: true })), "screens.seed": unread }
};

function SeededPlanner() {
  const seed = useModeSeed<PlannerSeed>();
  return (
    <PlannerSeedContext.Provider value={seed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={emptyBookDetail(locale).title}
        workbenchState
      />
    </PlannerSeedContext.Provider>
  );
}

export function render() {
  return <SeededPlanner />;
}
