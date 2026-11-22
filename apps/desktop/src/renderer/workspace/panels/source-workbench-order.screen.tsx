import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { bookDetail, workbenchBookAddress } from "./source/source-workbench-fixtures";
import { workbenchOrderFixtures } from "./source/source-workbench-order-fixtures";

export const surface = "source-workbench-order";

const locale = screenLocale();

/**
 * The book with two chapters on one number and no draft (T240 r3). Its list shows both rows "3";
 * "Ordenar capítulos" opens on them outlined, with the line that names them, and "Salvar ordem" off
 * until one changes (`--interact order=click:[data-parts-order]`). With no draft, every planned row
 * offers "Escrever" on hover (`--interact write=hover:[data-planned-row="plan-7"]`).
 */
export const fixtures: ScreenModule["fixtures"] = workbenchOrderFixtures(locale);

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={workbenchBookAddress}
      title={bookDetail(locale).title}
      workbenchState
    />
  );
}
